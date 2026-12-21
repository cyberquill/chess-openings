/** Index of every learner-to-move position in the course (lines + tactics), keyed by fenKey. */
import { Chess } from 'chess.js';
import { OPENINGS } from '../../src/data/index';
import type { Opening } from '../../src/data/types';
import { fenKey } from '../../src/coach/types';

export interface CourseSpot {
  fen: string;
  openingId: string;
  openingName: string;
  /** Course line or "Tactic: <title>". */
  lineName: string;
  /** The book move the course expects here (SAN). */
  expected: string;
  /** The course's own note on the book move, if any. */
  note?: string;
  kind: 'line' | 'tactic';
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function collect(o: Opening, out: Map<string, CourseSpot[]>): void {
  const add = (fen: string, spot: Omit<CourseSpot, 'fen' | 'openingId' | 'openingName'>) => {
    const k = fenKey(fen);
    const list = out.get(k) ?? [];
    if (!list.some((s) => s.expected === spot.expected && s.lineName === spot.lineName)) list.push({ fen, openingId: o.id, openingName: o.name, ...spot });
    out.set(k, list);
  };
  for (const line of [o.mainLine, ...o.deviations]) {
    const chess = new Chess();
    for (const step of line.moves) {
      if (chess.turn() === o.side[0]) add(chess.fen(), { lineName: line.name, expected: step.san, ...(step.note ? { note: step.note } : {}), kind: 'line' });
      try {
        chess.move(step.san);
      } catch {
        break;
      }
    }
  }
  for (const t of o.tactics) {
    try {
      const chess = new Chess(t.fen ?? START);
      if (!t.fen) for (const san of (t.moves ?? '').split(/\s+/).filter(Boolean)) chess.move(san);
      const first = t.solution[0];
      if (first) add(chess.fen(), { lineName: `Tactic: ${t.title}`, expected: new Chess(chess.fen()).move(first).san, note: t.explain.join(' '), kind: 'tactic' });
    } catch {
      /* content errors are reported by the content tests */
    }
  }
}

let cached: Map<string, CourseSpot[]> | undefined;

export function courseSpots(openingId?: string): Map<string, CourseSpot[]> {
  if (!openingId) {
    if (!cached) {
      cached = new Map();
      for (const o of OPENINGS) collect(o, cached);
    }
    return cached;
  }
  const out = new Map<string, CourseSpot[]>();
  for (const o of OPENINGS) if (o.id === openingId) collect(o, out);
  return out;
}

/** Course context for a position; prefers the spot whose book move is `expected`. */
export function spotFor(fen: string, expected?: string): CourseSpot | undefined {
  const list = courseSpots().get(fenKey(fen));
  if (!list?.length) return undefined;
  if (!expected) return list[0];
  let san = expected;
  try {
    san = new Chess(fen).move(expected).san;
  } catch {
    return list[0];
  }
  return list.find((s) => s.expected === san) ?? list[0];
}
