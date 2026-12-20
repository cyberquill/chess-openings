import { h } from '../../lib/dom';
import { sanNode } from '../../chess/sanview';
import type { Ply } from '../../chess/line';

export interface MoveListOptions {
  /** Plies to mark with a dot (0-based index). */
  marked?: Set<number>;
  /** Plies hidden (practice mode: not yet played). */
  revealedUpTo?: number;
  onSelect?: (index: number) => void;
}

/** chess.com-style two-column move list. `current` is the 0-based ply shown, -1 = start. */
export function renderMoveList(plies: Ply[], current: number, opts: MoveListOptions = {}): HTMLElement {
  const rows: HTMLElement[] = [];
  const reveal = opts.revealedUpTo ?? plies.length - 1;
  const firstBlack = plies[0]?.move.color === 'b';
  const cells: (HTMLElement | null)[] = [];
  if (firstBlack) cells.push(null);
  plies.forEach((p, i) => {
    const hidden = i > reveal;
    cells.push(
      h(
        'button',
        {
          class: `ml__move ${i === current ? 'is-current' : ''} ${opts.marked?.has(i) ? 'is-marked' : ''} ${hidden ? 'is-hidden' : ''}`,
          type: 'button',
          'data-ply': i,
          disabled: hidden || !opts.onSelect,
          onclick: () => opts.onSelect?.(i),
          'aria-label': hidden ? 'hidden move' : p.move.san,
        },
        hidden ? '?' : sanNode(p.move.san, p.move.color),
      ),
    );
  });
  const startNo = Number(plies[0]?.fen.split(' ')[5] ?? 1) - (firstBlack ? 1 : 0);
  for (let r = 0; r * 2 < cells.length; r++) {
    rows.push(
      h('div', { class: `ml__row ${r % 2 ? 'ml__row--alt' : ''}` }, h('span', { class: 'ml__no' }, `${startNo + r}.`), cells[r * 2] ?? h('span', { class: 'ml__move ml__move--empty' }, '…'), cells[r * 2 + 1] ?? h('span', { class: 'ml__move ml__move--empty' })),
    );
  }
  const list = h('div', { class: 'ml' }, rows);
  // Scroll only the list itself: scrollIntoView would also scroll the page and push the board off-screen on mobile.
  queueMicrotask(() => {
    const cur = list.querySelector<HTMLElement>('.is-current');
    if (!cur) return;
    const row = cur.parentElement!;
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  });
  return list;
}
