import { h, clear, icon, bullets } from '../../lib/dom';
import { describeMove } from '../../chess/describe';
import { sanNode } from '../../chess/sanview';
import { replay, splitSan, START_FEN, type Ply } from '../../chess/line';
import type { Moment } from '../../data/types';
import type { StudyContext, Tab } from './context';
import { renderMoveList } from './movelist';
import { coachAvatar } from './lines';

/** "Model game" tab: replay a master game, pausing on annotated key moments. */
export class GameTab implements Tab {
  private panel!: HTMLElement;
  private plies: Ply[] = [];
  private cur = -1;
  private moments = new Map<number, Moment>();
  private autoplay?: number;

  constructor(private ctx: StudyContext) {}

  mount(panel: HTMLElement): void {
    this.panel = panel;
    const g = this.ctx.opening.modelGame;
    this.plies = replay(splitSan(g.moves));
    this.moments = new Map(g.moments.map((m) => [m.ply - 1, m]));
    this.goto(Math.min(Number(this.ctx.query.get('ply') ?? 0) - 1, this.plies.length - 1));
  }

  unmount(): void {
    this.stopAuto();
  }

  private goto(i: number, animate = false): void {
    const prev = this.cur;
    this.cur = Math.max(-1, i);
    const p = this.plies[this.cur];
    const m = this.moments.get(this.cur);
    if (this.cur < 0) this.ctx.show(START_FEN);
    else if (animate && this.cur === prev + 1) this.ctx.play(p.move, p.fen, m);
    else this.ctx.show(p.fen, p.move, m);
    this.ctx.setQuery({ ply: this.cur >= 0 ? String(this.cur + 1) : undefined });
    this.render();
  }

  private nextMoment(): void {
    const keys = [...this.moments.keys()].sort((a, b) => a - b);
    const k = keys.find((x) => x > this.cur);
    if (k !== undefined) this.goto(k);
  }

  private prevMoment(): void {
    const keys = [...this.moments.keys()].sort((a, b) => b - a);
    const k = keys.find((x) => x < this.cur);
    this.goto(k ?? -1);
  }

  private render(): void {
    clear(this.panel);
    const g = this.ctx.opening.modelGame;
    const m = this.moments.get(this.cur);
    const p = this.plies[this.cur];

    const header = h(
      'div',
      { class: 'game-head' },
      h('div', { class: 'player' }, h('span', { class: 'side-dot side-dot--w' }), h('b', null, g.white)),
      h('span', { class: 'game-head__result' }, g.result.replace('1/2', '½').replace('1/2', '½')),
      h('div', { class: 'player' }, h('span', { class: 'side-dot side-dot--b' }), h('b', null, g.black)),
      h('div', { class: 'game-head__event muted small' }, `${g.event}, ${g.year}`, g.source ? [' · ', h('a', { href: g.source, target: '_blank', rel: 'noopener' }, 'source')] : null),
    );

    let bubble: HTMLElement;
    if (this.cur < 0) bubble = h('div', { class: 'coach__bubble' }, bullets(g.summary), h('p', { class: 'muted small' }, 'Use ', h('b', null, 'Next key moment'), ' to jump between the annotated positions.'));
    else
      bubble = h(
        'div',
        { class: `coach__bubble ${m ? 'coach__bubble--moment' : ''}` },
        h('div', { class: 'coach__move' }, h('span', { class: `side-dot side-dot--${p.move.color}` }), h('span', { class: 'coach__san' }, sanNode(p.move.san, p.move.color)), m ? h('span', { class: 'tag tag--branch' }, 'Key moment') : null),
        h('p', { class: 'coach__plain' }, describeMove(p.move)),
        m ? h('p', { class: 'coach__note' }, m.note) : null,
      );

    const btn = (name: string, label: string, fn: () => void, disabled = false) => h('button', { class: 'ctrl', type: 'button', title: label, 'aria-label': label, disabled, onclick: fn }, icon(name));
    const n = this.plies.length;
    this.panel.append(
      h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, 'Model game')),
      header,
      h('div', { class: 'coach' }, coachAvatar(), bubble),
      renderMoveList(this.plies, this.cur, { marked: new Set(this.moments.keys()), onSelect: (i) => this.goto(i) }),
      h(
        'div',
        { class: 'controls' },
        btn('first', 'Start (Home)', () => this.goto(-1), this.cur < 0),
        btn('prev', 'Previous (←)', () => this.goto(this.cur - 1), this.cur < 0),
        this.autoplay ? btn('pause', 'Pause (space)', () => this.stopAuto()) : btn('play', 'Autoplay (space)', () => this.startAuto(), this.cur >= n - 1),
        btn('next', 'Next (→)', () => this.goto(this.cur + 1, true), this.cur >= n - 1),
        btn('last', 'End (End)', () => this.goto(n - 1), this.cur >= n - 1),
        h('span', { class: 'controls__spacer' }),
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => this.prevMoment() }, icon('prev')),
        h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => this.nextMoment(), disabled: ![...this.moments.keys()].some((k) => k > this.cur) }, 'Next key moment', icon('next')),
      ),
    );
  }

  private startAuto(): void {
    if (this.cur >= this.plies.length - 1) this.goto(-1);
    this.autoplay = window.setInterval(() => {
      if (this.cur >= this.plies.length - 1) return this.stopAuto();
      this.goto(this.cur + 1, true);
      if (this.moments.has(this.cur)) this.stopAuto();
    }, 1200);
    this.render();
  }

  private stopAuto(): void {
    if (!this.autoplay) return;
    window.clearInterval(this.autoplay);
    this.autoplay = undefined;
    if (this.panel?.isConnected) this.render();
  }

  onKey(e: KeyboardEvent): boolean {
    const n = this.plies.length;
    switch (e.key) {
      case 'ArrowRight':
        if (this.cur < n - 1) this.goto(this.cur + 1, true);
        return true;
      case 'ArrowLeft':
        if (this.cur >= 0) this.goto(this.cur - 1);
        return true;
      case 'ArrowDown':
        this.nextMoment();
        return true;
      case 'ArrowUp':
        this.prevMoment();
        return true;
      case 'Home':
        this.goto(-1);
        return true;
      case 'End':
        this.goto(n - 1);
        return true;
      case ' ':
        this.autoplay ? this.stopAuto() : this.startAuto();
        return true;
    }
    return false;
  }
}
