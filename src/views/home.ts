import { h, icon } from '../lib/dom';
import { Board } from '../board/board';
import { fenAfter, splitSan } from '../chess/line';
import { cell, STAGES } from '../data';
import type { Family, Opening, Side } from '../data/types';
import { mastered, nextUp, score } from '../lib/mastery';

function card(o: Opening, boards: Board[]): HTMLElement {
  const b = new Board({ mini: true, orientation: o.side });
  b.show(fenAfter(splitSan(o.defining)));
  boards.push(b);
  const pct = Math.round(score(o) * 100);
  return h(
    'a',
    { class: `ocard ${o.priority === 'primary' ? 'ocard--primary' : ''}`, href: `#/o/${o.id}/lines`, 'data-opening': o.id },
    h('div', { class: 'ocard__board' }, b.el),
    h(
      'div',
      { class: 'ocard__body' },
      h('div', { class: 'ocard__top' }, h('h3', null, o.name), mastered(o) ? h('span', { class: 'badge badge--primary' }, icon('check'), ' Learned') : o.priority === 'primary' ? h('span', { class: 'badge badge--primary' }, 'Primary') : h('span', { class: 'badge' }, 'Secondary')),
      h('p', { class: 'ocard__tag' }, o.tagline),
      h('div', { class: 'ocard__styles' }, h('span', { class: 'pill pill--week' }, `Stage ${o.stage}`), o.styles.map((s) => h('span', { class: 'pill' }, s))),
      h('div', { class: 'progress progress--sm', title: `${pct}% learned` }, h('div', { class: 'progress__bar', style: `width:${pct}%` })),
    ),
  );
}

const FAMILY_LABEL: Record<Family, [string, string]> = {
  d4: ['1.d4', 'Queen’s pawn'],
  e4: ['1.e4', 'King’s pawn'],
};

export function renderHome(root: HTMLElement): () => void {
  const boards: Board[] = [];
  const next = nextUp();
  const stage = next ? STAGES.find((s) => s.stage === next.stage) : undefined;

  const cellEl = (side: Side, fam: Family) => h('div', { class: 'rep__cell' }, cell(side, fam).map((o) => card(o, boards)));
  const matrix = h(
    'section',
    { class: 'rep' },
    h('div', { class: 'rep__corner' }),
    h('div', { class: 'rep__col' }, h('span', { class: 'side-dot side-dot--w' }), 'You play White'),
    h('div', { class: 'rep__col' }, h('span', { class: 'side-dot side-dot--b' }), 'You play Black'),
    (['d4', 'e4'] as Family[]).flatMap((fam) => [
      h('div', { class: 'rep__row' }, h('b', null, FAMILY_LABEL[fam][0]), h('span', { class: 'muted small' }, FAMILY_LABEL[fam][1])),
      cellEl('white', fam),
      cellEl('black', fam),
    ]),
  );

  root.append(
    h(
      'div',
      { class: 'home' },
      h(
        'section',
        { class: 'hero' },
        h('div', null, h('h1', null, 'Your opening repertoire'), h('p', { class: 'hero__sub' }, 'One main opening + one backup for each side, against both 1.d4 and 1.e4. No notation needed: every move plays on the board with a plain-English explanation.')),
        h(
          'div',
          { class: 'hero__actions' },
          next ? h('a', { class: 'btn btn--primary btn--lg', href: `#/o/${next.id}/lines` }, icon('play'), `Continue: ${next.name}`) : null,
          h('a', { class: 'btn btn--ghost', href: '#/plan' }, icon('calendar'), 'Learning path'),
          h('a', { class: 'btn btn--ghost', href: '#/notation' }, icon('book'), 'Read chess notation'),
        ),
        stage ? h('p', { class: 'hero__stage muted small' }, `Stage ${stage.stage}: ${stage.title}. ${stage.goal}`) : null,
      ),
      h('section', { class: 'how' }, [
        ['lines', 'Lines', 'Main line + 3 common deviations. Learn, then practise from memory.'],
        ['bulb', 'Ideas', 'Where pieces go, pawn breaks, plans, common mistakes.'],
        ['puzzle', 'Tactics', 'Puzzles with the traps and tricks of each opening.'],
        ['trophy', 'Model game', 'A master game, paused at the key moments.'],
      ].map(([ic, t, d]) => h('div', { class: 'how__item' }, icon(ic), h('div', null, h('b', null, t), h('span', { class: 'muted small' }, d))))),
      matrix,
    ),
  );
  return () => boards.forEach((b) => b.destroy());
}
