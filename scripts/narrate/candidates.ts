/** Node engine adapter (scripts/engine.ts → CoachEngine) and candidate-move selection. */
import { Chess, type Move } from 'chess.js';
import type { AnalyseOptions, CoachEngine, MoveEvaluation } from '../../src/coach/engine';
import type { EngineLine, EngineResult } from '../../src/coach/types';
import type { Engine } from '../engine';

export const ENGINE_DEPTH = 14;
export const ENGINE_MULTIPV = 6;
const MAX_REFUTATION_PLIES = 6;

export function nodeEngineAdapter(eng: Engine): CoachEngine {
  const analyse = (fen: string, opts: AnalyseOptions = {}): Promise<EngineResult> =>
    eng.analyse(fen, { depth: opts.depth ?? ENGINE_DEPTH, multipv: opts.multipv ?? ENGINE_MULTIPV });

  return {
    analyse,
    async evaluateMove(fen: string, san: string): Promise<MoveEvaluation> {
      const root = await analyse(fen);
      const best = root.lines[0];
      if (!best) throw new Error('No legal moves in position');
      const board = new Chess(fen);
      const m = board.move(san);
      let played: EngineLine | undefined = root.lines.find((l) => l.san === m.san);
      let depth = root.depth;
      if (!played) {
        if (board.isCheckmate()) played = { san: m.san, pv: [m.san], cp: 1000, mate: 1 };
        else if (board.isGameOver()) played = { san: m.san, pv: [m.san], cp: 0 };
        else {
          // Score the move from the opponent's side: one search of the resulting position, negated.
          const child = await analyse(board.fen(), { depth: ENGINE_DEPTH - 1, multipv: 1 });
          const c = child.lines[0];
          if (!c) throw new Error('Engine returned no score for the played move');
          depth = Math.min(depth, child.depth);
          played = { san: m.san, pv: [m.san, ...c.pv].slice(0, 8), cp: -c.cp, ...(c.mate !== undefined ? { mate: -c.mate } : {}) };
        }
      }
      return { best, played, refutation: played.pv.slice(1, 1 + MAX_REFUTATION_PLIES), depth };
    },
  };
}

const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** How likely an 800-1000 player is to consider this move (higher = more plausible). */
function plausibility(m: Move): number {
  const white = m.color === 'w';
  const backRank = white ? '1' : '8';
  let s = 0;
  if (m.isKingsideCastle() || m.isQueensideCastle()) s = 3;
  else if (m.isCapture()) s = 3 + (VALUE[m.captured ?? 'p'] >= VALUE[m.piece] ? 1 : 0);
  else if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === backRank) s = 3 + (m.to[0] === 'a' || m.to[0] === 'h' ? -1 : 0);
  else if (m.piece === 'p') s = 'de'.includes(m.from[0]) ? 3 : m.from[0] === 'c' ? 2 : 'fgb'.includes(m.from[0]) ? 1 : 0.5;
  else if (m.piece === 'q') s = 2.5;
  else if (m.piece === 'n' || m.piece === 'b') s = 1.5;
  else s = 1;
  if (m.san.includes('+') || m.san.includes('#')) s = Math.max(s, 3) + 0.5;
  return s;
}

export interface CandidateOptions {
  fen: string;
  engine: EngineResult;
  /** Book moves at this position (SAN); never candidates. */
  book: readonly string[];
  cap?: number;
}

/** Engine MultiPV moves ∪ natural beginner moves (captures, checks, development, centre pawns), best 8 by plausibility. */
export function candidateMoves({ fen, engine, book, cap = 8 }: CandidateOptions): string[] {
  const skip = new Set(book);
  const scored = new Map<string, number>();
  for (const m of new Chess(fen).moves({ verbose: true })) scored.set(m.san, plausibility(m));
  engine.lines.forEach((l, i) => {
    if (scored.has(l.san)) scored.set(l.san, scored.get(l.san)! + 2.5 - 0.2 * i);
  });
  const ranked = [...scored].filter(([san]) => !skip.has(san)).sort((a, b) => b[1] - a[1]).map(([san]) => san);
  // The engine's own favourites always make the cut: they are the "also fine" explanations.
  const forced = engine.lines.map((l) => l.san).filter((san) => !skip.has(san)).slice(0, 2);
  return [...new Set([...forced, ...ranked])].slice(0, cap);
}
