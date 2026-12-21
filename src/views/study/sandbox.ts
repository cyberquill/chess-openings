import { Chess, type Color, type Move } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import { h, icon } from '../../lib/dom';
import { fenKey } from '../../coach/types';
import { plainMove } from '../../coach/explain';
import { playSound } from '../../board/sound';
import type { Ply } from '../../chess/line';
import type { StudyContext } from './context';
import { coachBubble, coachCard, coachFallback, coachLoading, type CardAction } from './coachcard';
import { engineWarm, isSoftAccept, reviewPlayed, softAcceptBullets, splitMarks, type ReviewResult } from './review';
import { renderVariation } from './variation';

const REPLY_DELAY_MS = 600;

interface SbMove {
  ply: Ply;
  byLearner: boolean;
  /** Engine reply played automatically. */
  auto?: boolean;
  status?: 'loading' | 'done' | 'failed';
  result?: ReviewResult;
  note?: string;
  /** Engine score for the position after this move, from the side to move in `rootFen`. */
  score?: { cp: number; mate?: number };
  rootFen?: string;
}

export interface SandboxInit {
  /** Index in the line of the position the branch starts from (-1 = start position). */
  baseIdx: number;
  baseFen: string;
  /** The book ply that would follow the base position. */
  bookNext?: Ply;
  linePlies: Ply[];
  mySide: Color;
  /** First breadcrumb, e.g. "Main line". */
  lineName: string;
}

export interface SandboxHost {
  rerender(): void;
  /** Leave the sandbox and resume the line at this ply index (-1 = start position). */
  leave(idx: number): void;
}

/** "What if?" branch: the learner plays on from a line position, the engine answers, the coach reviews every learner move. */
export class Sandbox {
  private moves: SbMove[] = [];
  private cur = -1;
  private busy = false;
  private gen = 0;
  private timer?: number;
  private readonly bookKeys: string[];

  constructor(
    private readonly ctx: StudyContext,
    private readonly init: SandboxInit,
    private readonly host: SandboxHost,
  ) {
    this.bookKeys = init.linePlies.map((p) => fenKey(p.fen));
  }

  /** `m` is the move the user just made on the base position; `seed` is its already-computed review (Practice → Explore). */
  begin(m: Move, seed?: ReviewResult): void {
    this.commit(m, seed);
  }

  dispose(): void {
    this.gen++;
    window.clearTimeout(this.timer);
  }

  private get mySide(): Color {
    return this.init.mySide;
  }

  private fenAt(i: number): string {
    return i < 0 ? this.init.baseFen : this.moves[i].ply.fen;
  }

  private shapesAt(i: number): DrawShape[] {
    const here = this.moves[i]?.result;
    const next = this.moves[i + 1]?.result;
    return [...(here ? splitMarks(here.review).after : []), ...(next ? splitMarks(next.review).before : [])];
  }

  private showEval(i: number): void {
    const m = this.moves[i];
    if (m?.score && m.rootFen) this.ctx.evalbar.setEval(m.score, m.rootFen);
    else this.ctx.evalbar.update(this.fenAt(i));
  }

  private arm(): void {
    const fen = this.fenAt(this.cur);
    if (this.busy || new Chess(fen).isGameOver()) return;
    this.ctx.board.allowMoves(fen, (m) => this.commit(m));
  }

  private commit(m: Move, seed?: ReviewResult): void {
    window.clearTimeout(this.timer);
    const gen = ++this.gen;
    this.moves.length = this.cur + 1;
    const rootFen = this.fenAt(this.cur);
    const byLearner = m.color === this.mySide;
    const entry: SbMove = { ply: { move: m, fen: m.after }, byLearner, ...(byLearner ? { status: seed ? ('done' as const) : ('loading' as const) } : {}) };
    this.moves.push(entry);
    this.cur = this.moves.length - 1;
    const idx = this.cur;

    this.ctx.board.show(m.after, m);
    if (!seed) playSound(m);
    const after = new Chess(m.after);
    if (after.isCheckmate()) this.ctx.evalbar.setEval({ cp: -100000 }, m.after);
    else this.ctx.evalbar.update(m.after);

    if (!byLearner) {
      this.busy = false;
      this.arm();
      return this.host.rerender();
    }
    this.busy = true;
    if (seed) {
      entry.result = seed;
      this.afterReview(entry, idx, rootFen, gen);
    } else {
      // Only the first deviation is compared with the course's move.
      const expected = idx === 0 && this.init.bookNext?.move.color === this.mySide ? this.init.bookNext.move.san : undefined;
      reviewPlayed(rootFen, m.san, expected)
        .then((res) => {
          if (gen !== this.gen) return;
          if (!res) return this.failed(entry);
          entry.result = res;
          entry.status = 'done';
          this.afterReview(entry, idx, rootFen, gen);
        })
        .catch(() => gen === this.gen && this.failed(entry));
    }
    this.host.rerender();
  }

  private failed(entry: SbMove): void {
    entry.status = 'failed';
    this.busy = false;
    this.arm();
    this.host.rerender();
  }

  private afterReview(entry: SbMove, idx: number, rootFen: string, gen: number): void {
    const res = entry.result!;
    if (res.score) {
      entry.score = res.score;
      entry.rootFen = rootFen;
      if (this.cur === idx) this.ctx.evalbar.setEval(res.score, rootFen);
    }
    if (this.cur === idx) this.ctx.board.setMarks(this.shapesAt(idx));
    const afterFen = entry.ply.fen;
    if (!res.reply || new Chess(afterFen).isGameOver()) {
      this.busy = false;
      this.arm();
      return this.host.rerender();
    }
    this.host.rerender();
    this.timer = window.setTimeout(() => {
      if (gen !== this.gen) return;
      let reply: Move;
      try {
        reply = new Chess(afterFen).move(res.reply!);
      } catch {
        this.busy = false;
        this.arm();
        return this.host.rerender();
      }
      const side = reply.color === 'w' ? 'White' : 'Black';
      this.moves.push({
        ply: { move: reply, fen: reply.after },
        byLearner: false,
        auto: true,
        note: `${side} replies: ${plainMove(afterFen, reply.san)}.`,
        ...(entry.score && entry.rootFen ? { score: entry.score, rootFen: entry.rootFen } : {}),
      });
      this.cur = this.moves.length - 1;
      this.ctx.board.play(reply, reply.after, this.shapesAt(this.cur));
      this.busy = false;
      this.arm();
      this.host.rerender();
    }, REPLY_DELAY_MS);
  }

  private navigate(to: number): void {
    if (this.busy) return;
    this.cur = Math.max(-1, Math.min(to, this.moves.length - 1));
    const m = this.moves[this.cur];
    this.ctx.board.show(this.fenAt(this.cur), m?.ply.move, this.shapesAt(this.cur));
    this.ctx.board.reveal();
    this.showEval(this.cur);
    this.arm();
    this.host.rerender();
  }

  /** Takes back the last learner move and everything after it (the engine's reply). */
  private undo(): void {
    this.dispose();
    this.busy = false;
    while (this.moves.length && !this.moves.at(-1)!.byLearner) this.moves.pop();
    this.moves.pop();
    if (!this.moves.length) return this.host.leave(this.init.baseIdx);
    this.cur = this.moves.length - 1;
    this.busy = false;
    const m = this.moves[this.cur];
    this.ctx.board.show(m.ply.fen, m.ply.move, this.shapesAt(this.cur));
    this.ctx.board.reveal();
    this.showEval(this.cur);
    this.arm();
    this.host.rerender();
  }

  onKey(e: KeyboardEvent): boolean {
    switch (e.key) {
      case 'ArrowLeft':
        this.navigate(this.cur - 1);
        return true;
      case 'ArrowRight':
        this.navigate(this.cur + 1);
        return true;
      case 'Home':
        this.navigate(-1);
        return true;
      case 'End':
        this.navigate(this.moves.length - 1);
        return true;
    }
    return false;
  }

  // ---------- view ----------

  view(): (HTMLElement | string)[] {
    const bookIdx = this.cur >= 0 ? this.bookKeys.indexOf(fenKey(this.fenAt(this.cur))) : -1;
    const back = () => this.host.leave(this.init.baseIdx);

    const head = h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, 'What if?'), h('span', { class: 'tag tag--branch' }, 'Sandbox'));
    const crumbs = h(
      'nav',
      { class: 'crumbs', 'aria-label': 'Breadcrumb', 'data-testid': 'sandbox-crumbs' },
      h('button', { class: 'crumbs__link', type: 'button', onclick: back }, this.init.lineName),
      h('span', { class: 'crumbs__sep', 'aria-hidden': 'true' }, '›'),
      h('span', { class: 'crumbs__here', 'aria-current': 'page' }, 'your idea'),
    );

    const mainLineBanner =
      bookIdx >= 0
        ? h('div', { class: 'callout callout--tip crumbs__banner', 'data-testid': 'sandbox-book' }, h('span', null, 'This position is in the course.'), h('button', { class: 'btn btn--primary btn--sm', type: 'button', 'data-action': 'main-line', onclick: () => this.host.leave(bookIdx) }, 'Back on the main line ✓'))
        : null;

    const list = this.moves.length
      ? renderVariation(
          this.moves.map((m) => m.ply),
          this.init.baseFen,
          { current: this.cur, onSelect: this.busy ? undefined : (i) => this.navigate(i) },
        )
      : null;

    const prevDisabled = this.busy || this.cur < 0;
    const nextDisabled = this.busy || this.cur >= this.moves.length - 1;
    const ctrl = (name: string, label: string, fn: () => void, disabled: boolean) => h('button', { class: 'ctrl', type: 'button', title: label, 'aria-label': label, disabled, onclick: fn }, icon(name));
    const controls = h(
      'div',
      { class: 'controls' },
      ctrl('prev', 'Previous (←)', () => this.navigate(this.cur - 1), prevDisabled),
      ctrl('next', 'Next (→)', () => this.navigate(this.cur + 1), nextDisabled),
      h('span', { class: 'controls__spacer' }),
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', 'data-action': 'undo', disabled: !this.moves.length, onclick: () => this.undo() }, icon('restart'), 'Undo'),
      h('button', { class: 'btn btn--primary btn--sm', type: 'button', 'data-action': 'back', onclick: back }, 'Back to the line', icon('next')),
    );

    return [head, crumbs, this.card(), mainLineBanner ?? '', list ? h('div', { class: 'var-wrap' }, h('div', { class: 'var-wrap__label muted small' }, 'Your idea · not part of the course'), list) : '', controls];
  }

  private card(): HTMLElement {
    if (this.cur < 0) {
      return coachBubble([h('p', null, h('b', null, 'Try your own idea. '), 'Move any piece: the coach checks your moves and the opponent answers.')]);
    }
    let li = this.cur;
    while (li >= 0 && !this.moves[li].byLearner) li--;
    const here = this.moves[this.cur];
    if (li < 0) {
      const before = this.fenAt(this.cur - 1);
      return coachBubble([h('p', null, `Opponent plays ${plainMove(before, here.ply.move.san)}.`), h('p', { class: 'muted' }, 'Now play your reply.')]);
    }
    const m = this.moves[li];
    const rootFen = this.fenAt(li - 1);
    if (m.status === 'loading') return coachBubble(coachLoading(!engineWarm()));
    if (m.status === 'failed' || !m.result) return coachBubble(coachFallback('The coach could not check this move (engine unavailable). You can keep playing.'));
    const review = m.result.review;
    const color = m.ply.move.color;
    const bookMove = li === 0 ? review.expected : undefined;
    const soft = bookMove !== undefined && isSoftAccept(review);
    const actions: CardAction[] = [];
    const reply = here.auto ? here.note : this.moves[li + 1]?.auto ? this.moves[li + 1].note : undefined;
    return coachBubble(
      coachCard(review, actions, {
        color,
        footnote: reply,
        ...(soft ? { headline: 'Also good!', bullets: softAcceptBullets(review, plainMove(rootFen, bookMove!)) } : {}),
      }),
      `coach__bubble--verdict coach__bubble--${review.verdict}`,
    );
  }
}
