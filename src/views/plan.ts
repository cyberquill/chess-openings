import { h, icon } from '../lib/dom';
import { MASTERY, OPENINGS, STAGES } from '../data';
import { mastered, score } from '../lib/mastery';

const ROUTINE = [
  'Lines → Learn: step through the main line. Read every note.',
  'Lines → Practice: play your side from memory until clean. Then the 3 deviations.',
  'Ideas: click each position; say the plan out loud.',
  'Tactics: solve all puzzles. Redo any you needed “Show move” for.',
  'Model game: jump between key moments; guess the next plan before reading.',
  'Play 5+ rapid games (10 min+). After each, compare your opening with the main line.',
];

export function renderPlan(root: HTMLElement): () => void {
  root.append(
    h(
      'div',
      { class: 'page' },
      h('h1', null, 'Learning path'),
      h(
        'ul',
        { class: 'bullets' },
        h('li', null, 'Self-paced. No calendar: move on when an opening is learned, not when a week ends.'),
        h('li', null, `“Learned” = ${Math.round(MASTERY * 100)}% of its lines practised without mistakes + puzzles solved.`),
        h('li', null, 'Each stage pairs one White opening with one Black defence for the same first move.'),
        h('li', null, 'Stages 1–2 = your primary repertoire. Stages 3–4 = backups for variety.'),
      ),
      h(
        'div',
        { class: 'weeks' },
        STAGES.map((st) => {
          const os = OPENINGS.filter((o) => o.stage === st.stage);
          const done = os.length > 0 && os.every(mastered);
          return h(
            'section',
            { class: `week ${done ? 'week--done' : ''}` },
            h('div', { class: 'week__no' }, done ? icon('check') : null, ' ', `Stage ${st.stage}`),
            h('div', { class: 'week__goal' }, st.title),
            h('p', { class: 'muted small' }, st.goal),
            h(
              'div',
              { class: 'week__openings' },
              os.map((o) =>
                h(
                  'a',
                  { class: 'week__opening', href: `#/o/${o.id}/lines` },
                  h('span', { class: `side-dot side-dot--${o.side === 'white' ? 'w' : 'b'}` }),
                  h('span', { class: 'week__name' }, o.name),
                  h('span', { class: 'week__pct muted small' }, `${Math.round(score(o) * 100)}%`),
                  h('div', { class: 'progress progress--sm week__bar' }, h('div', { class: 'progress__bar', style: `width:${Math.round(score(o) * 100)}%` })),
                ),
              ),
            ),
          );
        }),
      ),
      h('h2', null, 'Routine per opening'),
      h('ul', { class: 'bullets checklist' }, ROUTINE.map((r) => h('li', null, icon('check'), r))),
      h('h2', null, 'Study sheet: one tab each'),
      h(
        'ul',
        { class: 'bullets' },
        ['Main line (first 5–8 moves) → Lines', 'Three common opponent deviations → Lines', 'Ideal piece placement → Ideas', 'Typical pawn breaks → Ideas', 'Common tactical motifs → Tactics', 'One model game → Model game'].map((t) => h('li', null, t)),
      ),
    ),
  );
  return () => {};
}
