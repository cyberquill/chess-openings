import { Chess, type Move } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import { engine, EngineSupersededError } from '../../coach/engine';
import { lookupCoachBook, reviewMove } from '../../coach/explain';
import { SOFT_ACCEPT_LOSS, type MoveReview } from '../../coach/types';
import { marksToShapes } from '../../board/board';
import type { Ply } from '../../chess/line';

let warm = false;
/** False until the first search has completed, i.e. while the WASM engine may still be downloading. */
export const engineWarm = (): boolean => warm;

export interface ReviewResult {
  review: MoveReview;
  /** Score after the played move, from the point of view of the mover (side to move in `review.fen`). */
  score?: { cp: number; mate?: number };
  /** Engine's best reply for the opponent (SAN), when known. */
  reply?: string;
}

/**
 * Precomputed narration first, else the browser engine. Resolves null when a newer search superseded this one
 * (callers just ignore it) and rejects only on real failures such as the worker not loading.
 */
export async function reviewPlayed(fen: string, played: string, expected?: string): Promise<ReviewResult | null> {
  try {
    const review = (await lookupCoachBook(fen, played, { expected, engine })) ?? (await reviewMove({ fen, played, expected, engine }));
    warm = true;
    let score: ReviewResult['score'];
    let reply = review.refutation?.[0];
    try {
      // Memoised by the engine: no extra search.
      const ev = await engine.evaluateMove(fen, review.played);
      score = ev.played.mate !== undefined ? { cp: ev.played.cp, mate: ev.played.mate } : { cp: ev.played.cp };
      reply = ev.refutation[0] ?? reply;
    } catch (e) {
      if (e instanceof EngineSupersededError) throw e;
    }
    return { review, ...(score ? { score } : {}), ...(reply ? { reply } : {}) };
  } catch (e) {
    if (e instanceof EngineSupersededError) return null;
    throw e;
  }
}

export const lossOf = (r: MoveReview): number => Math.max(0, r.winBefore - r.winAfter);

/** Chessable-style soft-fail: an engine-approved alternative to the book move is not an error. */
export const isSoftAccept = (r: MoveReview): boolean => (r.verdict === 'best' || r.verdict === 'excellent' || r.verdict === 'good') && lossOf(r) < SOFT_ACCEPT_LOSS;

/**
 * Bullets for the soft-accept card: keep the coach's own explanation (it often says why the course
 * still prefers the book move, e.g. "e3 shuts in your c1 bishop"), capped at 3, then the no-penalty note.
 */
export const softAcceptBullets = (r: MoveReview, bookMovePlain: string): string[] => {
  // The coach usually has its own "The course plays …" bullet; don't repeat it in the no-penalty note.
  const coach = (r.bullets.length ? r.bullets : ['The engine rates it about as well as the book move.']).slice(0, 3);
  const mentionsCourse = coach.some((b) => /\bthe course plays\b/i.test(b));
  return [...coach, mentionsCourse ? 'No mistake counted.' : `No mistake counted. The course plays ${bookMovePlain} here.`];
};

/**
 * Mark convention (see coach/explain.ts): green/blue arrows belong to the position BEFORE the move,
 * red arrows and circles to the position AFTER it.
 */
export function splitMarks(r: MoveReview): { before: DrawShape[]; after: DrawShape[] } {
  const isRed = (s: string) => s.split(':')[1] === 'red';
  return {
    before: marksToShapes({ arrows: (r.arrows ?? []).filter((a) => !isRed(a)) }),
    after: marksToShapes({ arrows: (r.arrows ?? []).filter(isRed), circles: (r.circles ?? []).filter(isRed) }),
  };
}

/** SAN moves from `fen`, stopping at the first one that is not legal (stale or hand-edited data). */
export function safeReplay(fen: string, sans: string[]): Ply[] {
  const c = new Chess(fen);
  const out: Ply[] = [];
  for (const san of sans) {
    let move: Move;
    try {
      move = c.move(san);
    } catch {
      break;
    }
    out.push({ move, fen: c.fen() });
  }
  return out;
}
