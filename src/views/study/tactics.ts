import type { Move } from 'chess.js';
import { h, clear, icon, bullets } from '../../lib/dom';
import { fenAfter, replay, splitSan } from '../../chess/line';
import { figurine } from '../../chess/describe';
import { progress } from '../../lib/progress';
import { playSound } from '../../board/sound';
import type { Tactic } from '../../data/types';
import type { StudyContext, Tab } from './context';
import { coachAvatar } from './lines';

type State = 'solving' | 'wrong' | 'solved';

/** "Tactics" tab: chess.com-puzzle-style trainer for the opening's typical motifs. */
export class TacticsTab implements Tab {
  private panel!: HTMLElement;
  private idx = 0;
  private fen = '';
  private step = 0;
  private state: State = 'solving';
  private hint = 0;
  private wrongSan = '';

  constructor(private ctx: StudyContext) {}

  private get t(): Tactic {
    return this.ctx.opening.tactics[this.idx];
  }

  mount(panel: HTMLElement): void {
    this.panel = panel;
    this.load(Math.min(Number(this.ctx.query.get('puzzle') ?? 0), this.ctx.opening.tactics.length - 1));
  }

  unmount(): void {}

  private setupFen(t: Tactic): string {
    return t.moves ? fenAfter(splitSan(t.moves)) : t.fen!;
  }

  private load(i: number): void {
    this.idx = i;
    this.step = 0;
    this.state = 'solving';
    this.hint = 0;
    this.ctx.setQuery({ puzzle: String(i) });
    this.fen = this.setupFen(this.t);
    const lastMove = this.t.moves ? replay(splitSan(this.t.moves)).at(-1)?.move : undefined;
    const turn = this.fen.split(' ')[1] === 'w' ? 'white' : 'black';
    this.ctx.board.orientation = turn;
    this.ctx.evalbar.setOrientation(turn);
    this.ctx.show(this.fen, lastMove);
    this.await();
    this.render();
  }

  private await(): void {
    this.ctx.board.allowMoves(this.fen, (m) => this.onMove(m));
  }

  private onMove(m: Move): void {
    const want = this.t.solution[this.step];
    const plies = replay([want], this.fen);
    const expected = plies[0];
    // Accept any move that delivers mate even if it differs from the authored one.
    const isMate = m.san.endsWith('#');
    if (m.san === expected.move.san || (isMate && expected.move.san.endsWith('#'))) {
      this.ctx.play(m, m.after);
      this.fen = m.after;
      this.step++;
      if (this.step >= this.t.solution.length) {
        this.state = 'solved';
        if (this.hint < 2) progress.markTactic(this.ctx.opening.id, this.idx);
        playSound('success');
        this.render();
        return;
      }
      this.render();
      window.setTimeout(() => {
        const reply = replay([this.t.solution[this.step]], this.fen)[0];
        this.ctx.play(reply.move, reply.fen);
        this.fen = reply.fen;
        this.step++;
        this.await();
        this.render();
      }, 600);
      return;
    }
    this.state = 'wrong';
    this.wrongSan = m.san;
    playSound('error');
    this.ctx.show(this.fen, undefined, [{ orig: m.to as never, brush: 'red' }]);
    this.render();
    window.setTimeout(() => {
      if (this.state !== 'wrong') return;
      this.state = 'solving';
      this.ctx.show(this.fen);
      this.await();
      this.render();
    }, 1100);
  }

  private showHint(): void {
    this.hint = Math.min(2, this.hint + 1);
    const want = replay([this.t.solution[this.step]], this.fen)[0].move;
    this.ctx.board.setMarks((this.hint >= 2 ? [{ orig: want.from, dest: want.to, brush: 'blue' }] : [{ orig: want.from, brush: 'blue' }]) as never);
    this.render();
  }

  private render(): void {
    clear(this.panel);
    const o = this.ctx.opening;
    const turn = this.fen.split(' ')[1] === 'w' ? 'White' : 'Black';
    const n = o.tactics.length;

    const dots = h(
      'div',
      { class: 'puzzle-dots' },
      o.tactics.map((t, i) => h('button', { class: `puzzle-dot ${i === this.idx ? 'is-active' : ''} ${progress.tacticDone(o.id, i) ? 'is-done' : ''}`, type: 'button', title: t.title, onclick: () => this.load(i) }, progress.tacticDone(o.id, i) ? icon('check') : String(i + 1))),
    );

    let bubble: HTMLElement;
    if (this.state === 'solved') {
      bubble = h('div', { class: 'coach__bubble coach__bubble--success' }, h('p', null, h('b', null, 'Solved! '), this.hint >= 2 ? '(with help — try again later for credit)' : ''), bullets(this.t.explain));
    } else if (this.state === 'wrong') {
      bubble = h('div', { class: 'coach__bubble coach__bubble--error' }, h('p', null, h('b', null, `${figurine(this.wrongSan)} isn't it. `), 'Try again.'));
    } else {
      bubble = h(
        'div',
        { class: 'coach__bubble' },
        h('p', { class: 'puzzle-turn' }, h('span', { class: `side-dot side-dot--${turn === 'White' ? 'w' : 'b'}` }), h('b', null, `${turn} to move`), this.step > 0 ? ' — keep going!' : ''),
        this.hint > 0 ? h('p', { class: 'muted' }, icon('bulb'), ' ', this.t.hint) : null,
      );
    }

    this.panel.append(
      h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, `Puzzle ${this.idx + 1}/${n}: ${this.t.title}`)),
      dots,
      h('div', { class: 'coach' }, coachAvatar(), bubble),
      h(
        'div',
        { class: 'controls' },
        this.state !== 'solved' ? h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => this.showHint() }, icon('bulb'), this.hint === 0 ? 'Hint' : this.hint === 1 ? 'Show move' : 'Shown') : null,
        h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => this.load(this.idx) }, icon('restart'), 'Retry'),
        h('span', { class: 'controls__spacer' }),
        h('button', { class: `btn btn--sm ${this.state === 'solved' ? 'btn--primary' : 'btn--ghost'}`, type: 'button', onclick: () => this.load((this.idx + 1) % n) }, 'Next puzzle', icon('next')),
      ),
    );
  }
}
