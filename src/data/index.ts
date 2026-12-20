import type { Family, Opening, Side, Stage } from './types';
import london from './openings/london';
import kingsIndian from './openings/kings-indian';
import italian from './openings/italian';
import caroKann from './openings/caro-kann';
import scotch from './openings/scotch';
import scandinavian from './openings/scandinavian';
import queensGambit from './openings/queens-gambit';
import qgd from './openings/qgd';

/**
 * Repertoire taxonomy: one primary + one secondary opening per (side × pawn family) cell.
 * Display order follows the learning path: stage 1 → 4.
 */
export const ORDER = [
  'london',
  'kings-indian',
  'italian',
  'caro-kann',
  'scotch',
  'scandinavian',
  'queens-gambit',
  'qgd',
] as const;

export interface StageInfo {
  stage: Stage;
  title: string;
  goal: string;
}

export const STAGES: StageInfo[] = [
  { stage: 1, title: 'Your 1.d4 game', goal: 'London as White, King’s Indian as Black. Same idea both sides: a fixed setup, then a plan.' },
  { stage: 2, title: 'Your 1.e4 game', goal: 'Italian as White, Caro-Kann as Black. After this your primary repertoire is complete.' },
  { stage: 3, title: 'Open alternatives', goal: 'Scotch and Scandinavian: open the centre early, play for the initiative.' },
  { stage: 4, title: 'Queen’s Gambit structures', goal: 'Queen’s Gambit and QGD: the same structure from both sides. Pure positional chess.' },
];

/** Move on once an opening reaches this share of lines practised cleanly + puzzles solved. */
export const MASTERY = 0.8;

const ALL: Opening[] = [london, kingsIndian, italian, caroKann, scotch, scandinavian, queensGambit, qgd];
const byId = new Map(ALL.map((o) => [o.id, o]));

export const OPENINGS: Opening[] = ORDER.flatMap((id) => {
  const o = byId.get(id);
  return o ? [o] : [];
});

export function getOpening(id: string): Opening | undefined {
  return byId.get(id);
}

export function familyOf(o: Opening): Family {
  if (o.side === 'black') return o.against === '1.e4' ? 'e4' : 'd4';
  return o.defining.startsWith('e4') ? 'e4' : 'd4';
}

export function cell(side: Side, family: Family): Opening[] {
  return OPENINGS.filter((o) => o.side === side && familyOf(o) === family).sort((a, b) => (a.priority === b.priority ? a.stage - b.stage : a.priority === 'primary' ? -1 : 1));
}
