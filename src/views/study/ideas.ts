import { h, clear, bullets, icon } from '../../lib/dom';
import { fenAfter, replay, splitSan } from '../../chess/line';
import type { Position } from '../../data/types';
import type { StudyContext, Tab } from './context';

/** "Ideas" tab: why/plan/mistakes plus clickable teaching positions (piece placement, pawn breaks). */
export class IdeasTab implements Tab {
  private panel!: HTMLElement;
  private active?: Position;

  constructor(private ctx: StudyContext) {}

  mount(panel: HTMLElement): void {
    this.panel = panel;
    const o = this.ctx.opening;
    const all = [...o.placement, ...o.pawnBreaks];
    const idx = Number(this.ctx.query.get('pos') ?? 0);
    this.showPosition(all[idx] ?? all[0]);
  }

  unmount(): void {}

  private showPosition(p: Position): void {
    this.active = p;
    const o = this.ctx.opening;
    const all = [...o.placement, ...o.pawnBreaks];
    this.ctx.setQuery({ pos: String(all.indexOf(p)) });
    if (p.moves) {
      const plies = replay(splitSan(p.moves));
      const last = plies[plies.length - 1];
      this.ctx.show(fenAfter(splitSan(p.moves)), last?.move, p);
    } else this.ctx.show(p.fen!, undefined, p);
    this.render();
  }

  private render(): void {
    clear(this.panel);
    const o = this.ctx.opening;
    const card = (title: string, ic: string, items: string[], cls = '') => h('section', { class: `idea-card ${cls}` }, h('h3', null, icon(ic), title), bullets(items));
    const posBtn = (p: Position) =>
      h(
        'button',
        { class: `pos ${p === this.active ? 'is-active' : ''}`, type: 'button', onclick: () => this.showPosition(p) },
        h('span', { class: 'pos__title' }, p.title),
        p === this.active ? bullets(p.bullets, 'bullets bullets--tight') : null,
      );

    this.panel.append(
      h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, 'Key ideas')),
      h('p', { class: 'muted small' }, 'Click a position to see it on the board. Arrows show where pieces and pawns want to go.'),
      h('h3', { class: 'section-label' }, icon('pieces'), 'Ideal piece placement'),
      h('div', { class: 'pos-list' }, o.placement.map(posBtn)),
      h('h3', { class: 'section-label' }, icon('break'), 'Typical pawn breaks'),
      h('div', { class: 'pos-list' }, o.pawnBreaks.map(posBtn)),
      card('Why play it', 'star', o.why),
      card('The plan', 'flag', o.plans),
      card('Common mistakes', 'warn', o.mistakes, 'idea-card--warn'),
    );
  }
}
