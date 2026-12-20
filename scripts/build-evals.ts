/**
 * Precomputes engine evals for every position the guide can show and writes src/data/evals.json.
 * Runs local Stockfish at low cost (1 thread, fixed depth) so the app needs no live engine for book positions.
 * Usage: npx tsx scripts/build-evals.ts  (incremental: only new positions are analysed)
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { OPENINGS } from '../src/data';

const OUT = 'public/evals.json';
const MATED = 100000;
const DEPTH = Number(process.env.EVAL_DEPTH ?? 14);
const ENGINE = process.env.STOCKFISH ?? 'stockfish';

const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

function positions(): Set<string> {
  const fens = new Set<string>();
  const walk = (sans: string[], start?: string) => {
    const c = start ? new Chess(start) : new Chess();
    fens.add(c.fen());
    for (const s of sans) {
      c.move(s);
      fens.add(c.fen());
    }
  };
  const split = (s: string) => s.trim().split(/\s+/).filter(Boolean);
  for (const o of OPENINGS) {
    for (const l of [o.mainLine, ...o.deviations]) walk(l.moves.map((m) => m.san));
    for (const p of [...o.placement, ...o.pawnBreaks]) (p.moves ? walk(split(p.moves)) : fens.add(p.fen!));
    for (const t of o.tactics) {
      const c = t.moves ? new Chess() : new Chess(t.fen!);
      if (t.moves) for (const s of split(t.moves)) c.move(s);
      walk(t.solution, c.fen());
    }
    walk(split(o.modelGame.moves));
  }
  return fens;
}

/** [cp from White's view] or [null, mate in N from White's view]. Checkmate on the board = ±MATED cp. */
type Entry = [number] | [null, number];

async function analyse(fens: string[]): Promise<Map<string, Entry>> {
  const out = new Map<string, Entry>();
  const sf = spawn(ENGINE, [], { stdio: ['pipe', 'pipe', 'inherit'] });
  const send = (s: string) => sf.stdin.write(s + '\n');
  let buf = '';
  let resolve: ((l: string[]) => void) | undefined;
  let lines: string[] = [];
  sf.stdout.on('data', (d: Buffer) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      lines.push(line);
      if (line.startsWith('bestmove') || line === 'readyok') {
        const r = resolve;
        resolve = undefined;
        const l = lines;
        lines = [];
        r?.(l);
      }
    }
  });
  const until = (cmd: string) => new Promise<string[]>((r) => ((resolve = r), send(cmd)));
  send('uci');
  send('setoption name Threads value 1');
  send('setoption name Hash value 32');
  await until('isready');
  let n = 0;
  for (const fen of fens) {
    const c = new Chess(fen);
    if (c.isGameOver()) {
      out.set(key(fen), c.isCheckmate() ? [c.turn() === 'w' ? -MATED : MATED] : [0]);
      continue;
    }
    send(`position fen ${fen}`);
    const res = await until(`go depth ${DEPTH}`);
    const info = res.filter((l) => l.startsWith('info') && l.includes(' score ')).pop() ?? '';
    const m = / score (cp|mate) (-?\d+)/.exec(info);
    const sign = c.turn() === 'w' ? 1 : -1;
    if (m) out.set(key(fen), m[1] === 'cp' ? [sign * Number(m[2])] : [null, sign * Number(m[2])]);
    if (++n % 50 === 0) console.log(`${n}/${fens.length}`);
  }
  send('quit');
  return out;
}

const existing: Record<string, Entry> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
const all = positions();
const wanted = new Set([...all].map(key));
const todo = [...all].filter((f) => !(key(f) in existing));
console.log(`${all.size} positions, ${todo.length} to analyse at depth ${DEPTH}`);
const fresh = await analyse(todo);
const merged: Record<string, Entry> = {};
for (const [k, v] of [...Object.entries(existing), ...fresh]) if (wanted.has(k)) merged[k] = v;
writeFileSync(OUT, JSON.stringify(merged));
console.log(`wrote ${Object.keys(merged).length} evals to ${OUT}`);
