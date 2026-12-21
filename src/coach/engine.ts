/**
 * Browser engine: stockfish.js lite single-threaded WASM in a lazily created Web Worker.
 * - Worker is created on the first search and terminated after IDLE_MS without work.
 * - One search at a time; a newer request aborts the running/queued older ones (they reject with EngineSupersededError).
 * - Results are memoised by fenKey|depth|multipv.
 * The UCI plumbing is transport-agnostic (`UciTransport`) so tests can drive the Node build of the same engine.
 */
import { Chess } from 'chess.js';
import type { EngineLine, EngineResult } from './types';
import { fenKey } from './types';

export const ENGINE_FILE = 'stockfish-19-lite-single.js';
const IDLE_MS = 30_000;
const CP_CLAMP = 1000;
const MAX_PV_PLIES = 8;
const MAX_REFUTATION_PLIES = 6;
const HASH_MB = 16;

export interface AnalyseOptions {
  depth?: number;
  /** Wall-clock cap in ms; whichever of depth / movetime is hit first ends the search. */
  movetime?: number;
  multipv?: number;
}

export interface MoveEvaluation {
  /** Engine's best line in `fen` (scores from the mover's view). */
  best: EngineLine;
  /** The played move scored like an engine line: `pv[0]` is the played move. */
  played: EngineLine;
  /** Best play after the played move, SAN, opponent first, at most 6 plies. */
  refutation: string[];
  depth: number;
}

/** What the coach needs from an engine; implemented here (browser) and by the Node precompute client. */
export interface CoachEngine {
  analyse(fen: string, opts?: AnalyseOptions): Promise<EngineResult>;
  evaluateMove(fen: string, san: string): Promise<MoveEvaluation>;
}

export class EngineSupersededError extends Error {
  constructor() {
    super('Engine search superseded by a newer request');
    this.name = 'EngineSupersededError';
  }
}

export interface UciTransport {
  send(cmd: string): void;
  onLine(cb: (line: string) => void): void;
  onError?(cb: (err: unknown) => void): void;
  terminate(): void;
}

interface RawLine {
  multipv: number;
  depth: number;
  cp?: number;
  mate?: number;
  pv: string[];
}

/** Parses `info ... multipv N score cp|mate X pv ...`; ignores bound scores and lines without a PV. */
export function parseInfo(line: string): RawLine | null {
  if (!line.startsWith('info ') || line.includes(' lowerbound') || line.includes(' upperbound')) return null;
  const t = line.split(' ');
  const at = (k: string) => t.indexOf(k);
  const si = at('score');
  const pi = at('pv');
  if (si < 0 || pi < 0) return null;
  const depth = Number(t[at('depth') + 1]);
  const mi = at('multipv');
  const val = Number(t[si + 2]);
  if (!Number.isFinite(depth) || !Number.isFinite(val)) return null;
  const raw: RawLine = { multipv: mi >= 0 ? Number(t[mi + 1]) : 1, depth, pv: t.slice(pi + 1) };
  if (t[si + 1] === 'cp') raw.cp = val;
  else if (t[si + 1] === 'mate') raw.mate = val;
  else return null;
  return raw;
}

/** UCI PV → SAN from `fen`; stops at the first illegal move. */
export function pvToSan(fen: string, uci: string[], maxPlies = MAX_PV_PLIES): string[] {
  const chess = new Chess(fen);
  const out: string[] = [];
  for (const u of uci.slice(0, maxPlies)) {
    try {
      out.push(chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san);
    } catch {
      break;
    }
  }
  return out;
}

export function toEngineLine(fen: string, raw: RawLine): EngineLine | null {
  const pv = pvToSan(fen, raw.pv);
  if (!pv.length) return null;
  const mate = raw.mate;
  const cp = mate !== undefined ? (mate > 0 ? CP_CLAMP : -CP_CLAMP) : Math.max(-CP_CLAMP, Math.min(CP_CLAMP, raw.cp ?? 0));
  return mate !== undefined ? { san: pv[0], pv, cp, mate } : { san: pv[0], pv, cp };
}

interface SearchCtx {
  /** Runs one UCI `go`; resolves with the last complete line per MultiPV index (best first). */
  search(fen: string, go: string, multipv: number): Promise<{ lines: EngineLine[]; depth: number }>;
}

interface Job<T> {
  id: number;
  run: (ctx: SearchCtx) => Promise<T>;
  resolve: (v: T) => void;
  reject: (e: unknown) => void;
}

export class UciEngine implements CoachEngine {
  private transport?: UciTransport;
  private ready?: Promise<void>;
  private listener?: (line: string) => void;
  private currentMultipv = 1;
  private running?: { id: number; superseded: boolean; abort: () => void };
  private queued?: Job<unknown>;
  private seq = 0;
  private idleTimer?: ReturnType<typeof setTimeout>;
  private readonly cache = new Map<string, Promise<EngineResult>>();
  /** Finished MultiPV results, shared by analyse() and evaluateMove() so the same position is never searched twice. */
  private readonly done = new Map<string, EngineResult>();
  private readonly moveCache = new Map<string, Promise<MoveEvaluation>>();

  constructor(private readonly createTransport: () => UciTransport) {}

  analyse(fen: string, { depth = 14, movetime = 1500, multipv = 3 }: AnalyseOptions = {}): Promise<EngineResult> {
    const key = `${fenKey(fen)}|${depth}|${multipv}`;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const p = this.enqueue((ctx) => this.multiPv(ctx, fen, depth, movetime, multipv));
    this.cache.set(key, p);
    p.catch(() => this.cache.delete(key));
    return p;
  }

  evaluateMove(fen: string, san: string, { depth = 14, movetime = 1500, multipv = 3 }: AnalyseOptions = {}): Promise<MoveEvaluation> {
    const key = `${fenKey(fen)}|${san}|${depth}|${multipv}`;
    const hit = this.moveCache.get(key);
    if (hit) return hit;
    const p = this.enqueue(async (ctx) => {
      const board = new Chess(fen);
      const m = board.move(san);
      const uci = m.from + m.to + (m.promotion ?? '');
      const res = await this.multiPv(ctx, fen, depth, movetime, multipv);
      const best = res.lines[0];
      if (!best) throw new Error('No legal moves in position');
      let played = res.lines.find((l) => l.san === m.san);
      let usedDepth = res.depth;
      if (!played) {
        const only = await ctx.search(fen, `go depth ${depth} movetime ${movetime} searchmoves ${uci}`, 1);
        played = only.lines[0];
        usedDepth = Math.min(usedDepth, only.depth);
        if (!played) throw new Error('Engine returned no score for the played move');
      }
      return { best, played, refutation: played.pv.slice(1, 1 + MAX_REFUTATION_PLIES), depth: usedDepth };
    });
    this.moveCache.set(key, p);
    p.catch(() => this.moveCache.delete(key));
    return p;
  }

  private async multiPv(ctx: SearchCtx, fen: string, depth: number, movetime: number, multipv: number): Promise<EngineResult> {
    const key = `${fenKey(fen)}|${depth}|${multipv}`;
    const hit = this.done.get(key);
    if (hit) return { ...hit, fen };
    if (new Chess(fen).isGameOver()) return { fen, depth: 0, lines: [] };
    const r = await ctx.search(fen, `go depth ${depth} movetime ${movetime}`, multipv);
    const result = { fen, depth: r.depth, lines: r.lines };
    this.done.set(key, result);
    return result;
  }

  /** Stops the worker now (also called automatically after 30 s idle). */
  terminate(): void {
    clearTimeout(this.idleTimer);
    this.transport?.terminate();
    this.transport = undefined;
    this.ready = undefined;
    this.listener = undefined;
    this.currentMultipv = 1;
  }

  /** Newest request wins: abort the running search, drop any queued older job. */
  private enqueue<T>(run: (ctx: SearchCtx) => Promise<T>): Promise<T> {
    clearTimeout(this.idleTimer);
    return new Promise<T>((resolve, reject) => {
      const job: Job<T> = { id: ++this.seq, run, resolve, reject };
      this.queued?.reject(new EngineSupersededError());
      this.queued = job as Job<unknown>;
      if (this.running) {
        this.running.superseded = true;
        this.running.abort();
      } else void this.pump();
    });
  }

  private async pump(): Promise<void> {
    while (this.queued) {
      const job = this.queued;
      this.queued = undefined;
      const state = { id: job.id, superseded: false, abort: () => {} };
      this.running = state;
      try {
        await this.start();
        const ctx: SearchCtx = {
          search: (fen, go, multipv) => this.search(state, fen, go, multipv),
        };
        job.resolve(await job.run(ctx));
      } catch (e) {
        job.reject(state.superseded && !(e instanceof EngineSupersededError) ? new EngineSupersededError() : e);
      }
      this.running = undefined;
    }
    this.idleTimer = setTimeout(() => this.terminate(), IDLE_MS);
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    const t = this.createTransport();
    this.transport = t;
    t.onLine((line) => this.listener?.(line));
    this.ready = new Promise<void>((resolve, reject) => {
      t.onError?.((e) => {
        this.terminate();
        reject(e);
      });
      const wait = (token: string, then: () => void) => {
        this.listener = (l) => {
          if (l.trim() === token) then();
        };
      };
      wait('uciok', () => {
        t.send('setoption name Threads value 1');
        t.send(`setoption name Hash value ${HASH_MB}`);
        t.send('isready');
        wait('readyok', () => {
          this.listener = undefined;
          resolve();
        });
      });
      t.send('uci');
    });
    return this.ready;
  }

  private search(state: { superseded: boolean; abort: () => void }, fen: string, go: string, multipv: number) {
    return new Promise<{ lines: EngineLine[]; depth: number }>((resolve, reject) => {
      const t = this.transport;
      if (!t) return reject(new Error('Engine not running'));
      if (state.superseded) return reject(new EngineSupersededError());
      const latest = new Map<number, RawLine>();
      let aborted = false;
      state.abort = () => {
        aborted = true;
        t.send('stop');
      };
      this.listener = (line) => {
        if (line.startsWith('bestmove')) {
          this.listener = undefined;
          if (aborted || state.superseded) return reject(new EngineSupersededError());
          const raws = [...latest.values()].sort((a, b) => a.multipv - b.multipv);
          const lines = raws.flatMap((r) => toEngineLine(fen, r) ?? []);
          resolve({ lines, depth: raws.reduce((d, r) => Math.max(d, r.depth), 0) });
          return;
        }
        const raw = parseInfo(line);
        if (raw && (!latest.has(raw.multipv) || raw.depth >= latest.get(raw.multipv)!.depth)) latest.set(raw.multipv, raw);
      };
      if (multipv !== this.currentMultipv) {
        t.send(`setoption name MultiPV value ${multipv}`);
        this.currentMultipv = multipv;
      }
      t.send(`position fen ${fen}`);
      t.send(go);
    });
  }
}

function workerTransport(): UciTransport {
  const worker = new Worker(`${import.meta.env.BASE_URL}engine/${ENGINE_FILE}`);
  return {
    send: (cmd) => worker.postMessage(cmd),
    onLine: (cb) => {
      worker.onmessage = (ev: MessageEvent<unknown>) => {
        if (typeof ev.data === 'string') cb(ev.data);
      };
    },
    onError: (cb) => {
      worker.onerror = (ev) => cb(ev);
    },
    terminate: () => worker.terminate(),
  };
}

/** Shared in-browser engine (worker is created on the first call). */
export const engine = new UciEngine(workerTransport);
export const analyse = (fen: string, opts?: AnalyseOptions) => engine.analyse(fen, opts);
export const evaluateMove = (fen: string, san: string) => engine.evaluateMove(fen, san);
