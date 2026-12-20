import { MASTERY, OPENINGS } from '../data';
import type { Opening } from '../data/types';
import { progress } from './progress';

export function score(o: Opening): number {
  return progress.openingScore(o.id, [o.mainLine.id, ...o.deviations.map((d) => d.id)], o.tactics.length);
}

export const mastered = (o: Opening): boolean => score(o) >= MASTERY;

/** First opening on the path (stage order) that is not mastered yet. */
export function nextUp(): Opening | undefined {
  return [...OPENINGS].sort((a, b) => a.stage - b.stage).find((o) => !mastered(o)) ?? OPENINGS[0];
}
