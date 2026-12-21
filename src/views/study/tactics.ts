import type { Move } from 'chess.js';
import { h, clear, icon, bullets } from '../../lib/dom';
import { fenAfter, replay, splitSan } from '../../chess/line';
import { figurine } from '../../chess/describe';
import { progress } from '../../lib/progress';
import { playSound } from '../../board/sound';
import type { Tactic } from '../../data/types';
import type { StudyContext, Tab } from './context';
import { coachAvatar, coachBubble, coachCard, coachFallback, coachLoading, type CardAction } from './coachcard';
import { engineWarm, reviewPlayed, safeReplay, splitMarks, type ReviewResult } from './review';
import { LinePlayer, renderVariation } from './variation';
import type { Ply } from '../../chess/line';

type State = 'solving' | 'wrong' | 'solved';

/** Coach card for a wrong first-try move: loading → review (or failed), optionally playing the refutation. */
interface WrongCard {
  phase: 'loading' | 'review' | 'failed';
  move: Move;
  result?: ReviewResult;
  refuting?: { plies: Ply[]; idx: number };
}

/** "Tactics" tab: chess.com-puzzle-style trainer for the opening's typical motifs. */
export class TacticsTab implements Tab {
  private panel!: HTMLElement;
  private idx = 0;
  private fen = '';
  private step = 0;
  private state: State = 'solving';
  private hint = 0;
  private wrong?: WrongCard;
  private lastMove?: Move;
  private reviewGen = 0;
  private readonly player = new LinePlayer(700);

  constructor(private ctx: StudyContext) {}

  private get t(): Tactic {
    return this.ctx.opening.tactics[this.idx];
  }

  mount(panel: HTMLElement): void {
    this.panel = panel;
    this.load(Math.min(Number(this.ctx.query.get('puzzle') ?? 0), this.ctx.opening.tactics.length - 1));
  }

  unmount(): void {
    this.player.stop();
    this.reviewGen++;
  }

  private setupFen(t: Tactic): string {
    return t.moves ? fenAfter(splitSan(t.moves)) : t.fen!;
  }

  private load(i: number): void {
    this.idx = i;
    this.step = 0;
    this.state = 'solving';
    this.hint = 0;
    this.wrong = undefined;
    this.player.stop();
    this.reviewGen++;
    this.ctx.setQuery({ puzzle: String(i) });
    this.fen = this.setupFen(this.t);
    const lastMove = this.t.moves ? replay(splitSan(this.t.moves)).at(-1)?.move : undefined;
    this.lastMove = lastMove;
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
      this.lastMove = m;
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
        this.lastMove = reply.move;
        this.fen = reply.fen;
        this.step++;
        this.await();
        this.render();
      }, 600);
      return;
    }
    // Keep the wrong move on the board and let the coach explain it instead of resetting.
    this.state = 'wrong';
    const before = this.fen;
    const gen = ++this.reviewGen;
    this.wrong = { phase: 'loading', move: m };
    playSound('error');
    this.ctx.board.show(m.after, m);
    this.render();
    reviewPlayed(before, m.san, expected.move.san)
      .then((res) => {
        if (gen !== this.reviewGen || !this.wrong) return;
        if (!res) return this.reviewFailed(m);
        this.wrong = { phase: 'review', move: m, result: res };
        this.ctx.board.setMarks(splitMarks(res.review).after);
        this.render();
      })
      .catch(() => gen === this.reviewGen && this.reviewFailed(m));
  }

  private reviewFailed(move: Move): void {
    this.wrong = { phase: 'failed', move };
    this.render();
  }

  private retry(): void {
    this.player.stop();
    this.reviewGen++;
    this.wrong = undefined;
    this.state = 'solving';
    this.ctx.show(this.fen, this.lastMove);
    this.ctx.board.reveal();
    this.await();
    this.render();
  }

  private showRefutation(): void {
    const w = this.wrong;
    const sans = w?.result?.review.refutation;
    if (!w || !sans) return;
    const plies = safeReplay(w.move.after, sans);
    if (!plies.length) return;
    const refuting = { plies, idx: -1 };
    w.refuting = refuting;
    this.ctx.board.show(w.move.after, w.move);
    this.ctx.board.reveal();
    this.render();
    this.player.start(
      plies,
      (i) => {
        refuting.idx = i;
        this.ctx.board.play(plies[i].move, plies[i].fen);
        this.render();
      },
      () => this.render(),
    );
  }

  private hideRefutation(): void {
    const w = this.wrong;
    if (!w) return;
    this.player.stop();
    w.refuting = undefined;
    this.ctx.board.show(w.move.after, w.move, w.result ? splitMarks(w.result.review).after : undefined);
    this.render();
  }

  private wrongBubble(w: WrongCard): HTMLElement {
    if (w.phase === 'loading') return coachBubble(coachLoading(!engineWarm()));
    const retry: CardAction = { id: 'retry', label: 'Try again', icon: 'restart', kind: 'primary', onClick: () => this.retry() };
    if (w.phase === 'failed' || !w.result) return coachBubble(coachFallback(`${figurine(w.move.san)} isn't it. The coach engine is unavailable right now.`, [retry]), 'coach__bubble--error');
    const review = w.result.review;
    const cls = `coach__bubble--verdict coach__bubble--${review.verdict}`;
    if (w.refuting) return coachBubble(coachCard(review, [{ id: 'back', label: 'Back', icon: 'prev', kind: 'primary', onClick: () => this.hideRefutation() }, { ...retry, kind: 'ghost' }]), cls);
    const actions: CardAction[] = [retry];
    if (review.refutation?.length) actions.unshift({ id: 'refute', label: 'Show refutation', icon: 'play', kind: 'ghost', onClick: () => this.showRefutation() });
    return coachBubble(coachCard(review, actions), cls);
  }

  private showHint(): void {
    if (this.state === 'wrong') this.retry();
    this.hint = Math.min(2, this.hint + 1);
    const want = replay([this.t.solution[this.step]], this.fen)[0].move;
    this.ctx.board.setMarks((this.hint >= 2 ? [{ orig: want.from, dest: want.to, brush: 'blue' }] : [{ orig: want.from, brush: 'blue' }]) as never);
    this.render();
  }

  private wrongVariation(): HTMLElement | null {
    const w = this.wrong;
    if (!w || w.phase === 'loading') return null;
    const upTo = w.refuting ? w.refuting.idx + 1 : 0;
    const plies: Ply[] = [{ move: w.move, fen: w.move.after }, ...(w.refuting?.plies ?? [])];
    return h('div', { class: 'var-wrap' }, h('div', { class: 'var-wrap__label muted small' }, w.refuting ? 'Refutation · temporary line' : 'Your move'), renderVariation(plies, w.move.before, { current: upTo, upTo }));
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

    let bubble: HTMLElement | undefined;
    let wrongBlock: HTMLElement | undefined;
    if (this.state === 'wrong' && this.wrong) {
      wrongBlock = this.wrongBubble(this.wrong);
    } else if (this.state === 'solved') {
      bubble = h('div', { class: 'coach__bubble coach__bubble--success' }, h('p', null, h('b', null, 'Solved! '), this.hint >= 2 ? '(with help — try again later for credit)' : ''), bullets(this.t.explain));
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
      wrongBlock ?? h('div', { class: 'coach' }, coachAvatar(), bubble),
      this.wrongVariation() ?? '',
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
