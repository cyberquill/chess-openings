import { VERDICT_THRESHOLDS, type Verdict } from './types';

const K = 0.00368208;
const CP_CLAMP = 1000;
/** Below this many lost points a move is as good as the engine's best. */
const BEST_EPSILON = 0.1;

/** Lichess winning chances (0-100) for the side whose centipawn score is `cp`. */
export function winPercent(cp: number): number {
  const c = Math.max(-CP_CLAMP, Math.min(CP_CLAMP, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-K * c)) - 1);
}

export function lossToVerdict(lossPoints: number): Verdict {
  if (lossPoints < BEST_EPSILON) return 'best';
  if (lossPoints < VERDICT_THRESHOLDS.excellent) return 'excellent';
  if (lossPoints < VERDICT_THRESHOLDS.good) return 'good';
  if (lossPoints < VERDICT_THRESHOLDS.inaccuracy) return 'inaccuracy';
  if (lossPoints < VERDICT_THRESHOLDS.mistake) return 'mistake';
  return 'blunder';
}

export interface Classification {
  verdict: Verdict;
  /** Winning-chance points lost by the mover (never negative). */
  loss: number;
  winBefore: number;
  winAfter: number;
}

/** Both scores are in centipawns from the mover's perspective. */
export function classify(bestCp: number, playedCp: number): Classification {
  const winBefore = winPercent(bestCp);
  const winAfter = winPercent(playedCp);
  const loss = Math.max(0, winBefore - winAfter);
  return { verdict: lossToVerdict(loss), loss, winBefore, winAfter };
}
