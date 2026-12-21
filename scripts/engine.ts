/**
 * Reusable Node UCI client: ONE persistent, niced, single-thread Stockfish process, lazily spawned,
 * with an on-disk result cache so re-runs only analyse new positions.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Readable, Writable } from 'node:stream';
import { Chess } from 'chess.js';
import type { EngineLine, EngineResult } from '../src/coach/types';
import { fenKey } from '../src/coach/types';

const CP_CLAMP = 1000;
const MAX_PV_PLIES = 8;
const FLUSH_EVERY = 25;

const LOCK_PATH = process.env.ENGINE_LOCK ?? 'scripts/.cache/engine.lock';
const LOCK_POLL_MS = 1000;
let lockHeld = false;

const pidAlive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};

/**
 * System-wide mutex: only one Stockfish may run at a time across all scripts (audit, coach, serve).
 * Exclusive-create lock file holding the owner pid; a lock whose owner is gone is taken over.
 */
async function acquireEngineLock(): Promise<void> {
  mkdirSync(dirname(LOCK_PATH), { recursive: true });
  let warned = false;
  for (;;) {
    try {
      const fd = openSync(LOCK_PATH, 'wx');
      writeFileSync(fd, String(process.pid));
      closeSync(fd);
      lockHeld = true;
      return;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
    let owner = NaN;
    try {
      owner = Number(readFileSync(LOCK_PATH, 'utf8').trim());
    } catch {
      continue; // released between the open and the read
    }
    if (Number.isInteger(owner) && owner > 0 && owner !== process.pid && !pidAlive(owner)) {
      try {
        unlinkSync(LOCK_PATH);
      } catch {
        /* another waiter took it over first */
      }
      continue;
    }
    if (!warned) {
      process.stderr.write(`[engine] waiting for the engine lock (held by pid ${owner})\n`);
      warned = true;
    }
    await new Promise((r) => setTimeout(r, LOCK_POLL_MS));
  }
}

function releaseEngineLock(): void {
  if (!lockHeld) return;
  lockHeld = false;
  try {
    if (Number(readFileSync(LOCK_PATH, 'utf8').trim()) === process.pid) unlinkSync(LOCK_PATH);
  } catch {
    /* already gone */
  }
}

process.on('exit', releaseEngineLock);

export interface AnalyseOptions {
  depth?: number;
  multipv?: number;
}

export interface EngineOptions {
  path?: string;
  cachePath?: string;
  hashMb?: number;
}

export class Engine {
  private proc?: ChildProcessByStdio<Writable, Readable, null>;
  private buf = '';
  private lines: string[] = [];
  private waiter?: { done: (l: string[]) => void; stop: (l: string) => boolean };
  private multipv = 1;
  private cache: Record<string, EngineResult> = {};
  private dirty = 0;
  private starting?: Promise<void>;
  private readonly path: string;
  private readonly cachePath: string;
  private readonly hashMb: number;
  /** Positions actually searched (cache misses) in this session. */
  searched = 0;

  constructor(opts: EngineOptions = {}) {
    this.path = opts.path ?? process.env.STOCKFISH ?? '/opt/homebrew/bin/stockfish';
    this.cachePath = opts.cachePath ?? 'scripts/.cache/engine.json';
    this.hashMb = opts.hashMb ?? 64;
    if (existsSync(this.cachePath)) this.cache = JSON.parse(readFileSync(this.cachePath, 'utf8'));
  }

  isCached(fen: string, depth: number, multipv: number): boolean {
    return `${fenKey(fen)}|${depth}|${multipv}` in this.cache;
  }

  async analyse(fen: string, { depth = 18, multipv = 3 }: AnalyseOptions = {}): Promise<EngineResult> {
    const key = `${fenKey(fen)}|${depth}|${multipv}`;
    const hit = this.cache[key];
    if (hit) return { ...hit, fen };
    const board = new Chess(fen);
    if (board.isGameOver()) return { fen, depth, lines: [] };
    await this.start();
    if (multipv !== this.multipv) {
      this.send(`setoption name MultiPV value ${multipv}`);
      this.multipv = multipv;
    }
    this.send(`position fen ${fen}`);
    const out = await this.until(`go depth ${depth}`, (l) => l.startsWith('bestmove'));
    const result: EngineResult = { fen, depth, lines: parseLines(out, fen) };
    this.cache[key] = result;
    this.searched++;
    if (++this.dirty >= FLUSH_EVERY) this.flush();
    return result;
  }

  flush(): void {
    mkdirSync(dirname(this.cachePath), { recursive: true });
    const tmp = `${this.cachePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.cache));
    renameSync(tmp, this.cachePath);
    this.dirty = 0;
  }

  async quit(): Promise<void> {
    if (this.dirty) this.flush();
    const p = this.proc;
    if (!p) return;
    this.proc = undefined;
    await new Promise<void>((resolve) => {
      const t = setTimeout(() => (p.kill('SIGKILL'), resolve()), 3000);
      p.once('exit', () => (clearTimeout(t), resolve()));
      p.stdin.write('quit\n');
    });
    releaseEngineLock();
  }

  private async start(): Promise<void> {
    if (this.proc || this.starting) return this.starting;
    this.starting = this.spawnEngine().finally(() => (this.starting = undefined));
    return this.starting;
  }

  private async spawnEngine(): Promise<void> {
    await acquireEngineLock();
    // Other scripts may have added results while we waited; flush() overwrites the file, so merge first.
    if (existsSync(this.cachePath)) this.cache = { ...JSON.parse(readFileSync(this.cachePath, 'utf8')), ...this.cache };
    // `nice` execs the engine, so killing this pid kills Stockfish itself.
    const p = spawn('nice', ['-n', '15', this.path], { stdio: ['pipe', 'pipe', 'inherit'] });
    this.proc = p;
    p.stdout.on('data', (d: Buffer) => this.onData(d.toString()));
    this.send('uci');
    await this.until(null, (l) => l === 'uciok');
    this.send('setoption name Threads value 1');
    this.send(`setoption name Hash value ${this.hashMb}`);
    await this.until('isready', (l) => l === 'readyok');
  }

  private send(cmd: string): void {
    this.proc?.stdin.write(cmd + '\n');
  }

  private until(cmd: string | null, stop: (l: string) => boolean): Promise<string[]> {
    return new Promise((done) => {
      this.waiter = { done, stop };
      if (cmd) this.send(cmd);
    });
  }

  private onData(chunk: string): void {
    this.buf += chunk;
    let i: number;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i).trim();
      this.buf = this.buf.slice(i + 1);
      this.lines.push(line);
      if (this.waiter?.stop(line)) {
        const { done } = this.waiter;
        const out = this.lines;
        this.waiter = undefined;
        this.lines = [];
        done(out);
      }
    }
  }
}

const INFO = /^info depth (\d+) .*?(?:multipv (\d+) )?score (cp|mate) (-?\d+)( lowerbound| upperbound)? .*? pv (.+)$/;

function parseLines(out: string[], fen: string): EngineLine[] {
  const byPv = new Map<number, { cp: number; mate?: number; pv: string[] }>();
  for (const l of out) {
    const m = INFO.exec(l);
    if (!m || m[5]) continue;
    const n = Number(m[2] ?? 1);
    const raw = Number(m[4]);
    const isMate = m[3] === 'mate';
    byPv.set(n, {
      cp: isMate ? Math.sign(raw) * CP_CLAMP : Math.max(-CP_CLAMP, Math.min(CP_CLAMP, raw)),
      mate: isMate ? raw : undefined,
      pv: m[6].split(' '),
    });
  }
  return [...byPv.entries()]
    .sort((a, b) => a[0] - b[0])
    .flatMap(([, v]) => {
      const sans = uciToSan(fen, v.pv);
      if (!sans.length) return [];
      const line: EngineLine = { san: sans[0], pv: sans, cp: v.cp };
      if (v.mate !== undefined) line.mate = v.mate;
      return [line];
    });
}

function uciToSan(fen: string, pv: string[]): string[] {
  const c = new Chess(fen);
  const sans: string[] = [];
  for (const u of pv.slice(0, MAX_PV_PLIES)) {
    try {
      sans.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
    } catch {
      break;
    }
  }
  return sans;
}
