import { Chess, type Move } from 'chess.js';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export const splitSan = (s: string): string[] => s.trim().split(/\s+/).filter(Boolean);

export interface Ply {
  move: Move;
  /** FEN after the move. */
  fen: string;
}

/** Replays SAN moves from a start position; throws on an illegal move. */
export function replay(sans: string[], startFen = START_FEN): Ply[] {
  const c = new Chess(startFen);
  return sans.map((san) => {
    const move = c.move(san);
    return { move, fen: c.fen() };
  });
}

export function fenAfter(sans: string[], startFen = START_FEN): string {
  const plies = replay(sans, startFen);
  return plies.length ? plies[plies.length - 1].fen : startFen;
}

/** "1." for White's ply 1, "1…" for Black's ply 2, given a 0-based ply index from a start FEN. */
export function moveNumberLabel(index: number, startFen = START_FEN): string {
  const parts = startFen.split(' ');
  const whiteToStart = parts[1] === 'w';
  const startNo = Number(parts[5] ?? 1);
  const offset = whiteToStart ? 0 : 1;
  const n = startNo + Math.floor((index + offset) / 2);
  return (index + offset) % 2 === 0 ? `${n}.` : `${n}…`;
}
