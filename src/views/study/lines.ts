import type { Move } from 'chess.js';
import { h, clear, icon, bullets } from '../../lib/dom';
import { describeMove, explainSan, figurine } from '../../chess/describe';
import { replay, START_FEN, type Ply } from '../../chess/line';
import { progress } from '../../lib/progress';
import { playSound } from '../../board/sound';
import type { Line, Step } from '../../data/types';
import type { StudyContext, Tab } from './context';
import { renderMoveList } from './movelist';
import { sanNode } from '../../chess/sanview';

type Mode = 'watch' | 'practice';

/** "Lines" tab: step through the main line and deviations (watch), or play your side from memory (practice). */
export class LinesTab implements Tab {
  private panel!: HTMLElement;
  private lines: Line[];
  private line!: Line;
  private plies: Ply[] = [];
  private cur = -1;
  private mode: Mode = 'watch';
  private autoplay?: number;
  private mistakes = 0;
  private hintLevel = 0;

  constructor(private ctx: StudyContext) {
    this.lines = [ctx.opening.mainLine, ...ctx.opening.deviations];
  }

  mount(panel: HTMLElement): void {
    this.panel = panel;
    const q = this.ctx.query;
    this.mode = q.get('mode') === 'practice' ? 'practice' : 'watch';
    this.select(this.lines.find((l) => l.id === q.get('line')) ?? this.lines[0], Number(q.get('ply') ?? 0) - 1);
  }

  unmount(): void {
    this.stopAuto();
  }

  private get mySide(): 'w' | 'b' {
    return this.ctx.opening.side === 'white' ? 'w' : 'b';
  }

  private branchPly(line: Line): number {
    if (line === this.ctx.opening.mainLine) return 0;
    const main = this.ctx.opening.mainLine.moves;
    let i = 0;
    while (i < line.moves.length && i < main.length && line.moves[i].san === main[i].san) i++;
    return i;
  }

  private select(line: Line, ply = -1): void {
    this.stopAuto();
    this.line = line;
    this.plies = replay(line.moves.map((m) => m.san));
    this.mistakes = 0;
    this.hintLevel = 0;
    if (this.mode === 'practice') {
      this.cur = -1;
      this.ctx.setQuery({ line: line.id, mode: 'practice', ply: undefined });
      this.goto(-1);
      this.practiceAdvance();
    } else {
      this.ctx.setQuery({ line: line.id, mode: undefined });
      this.goto(Math.max(-1, Math.min(ply, this.plies.length - 1)));
    }
  }

  private step(i: number): Step | undefined {
    return this.line.moves[i];
  }

  private goto(i: number, animate = false): void {
    const prev = this.cur;
    this.cur = i;
    const p = this.plies[i];
    const marks = this.mode === 'watch' ? this.step(i) : undefined;
    if (i < 0) this.ctx.show(START_FEN);
    else if (animate && i === prev + 1) this.ctx.play(p.move, p.fen, marks);
    else this.ctx.show(p.fen, p.move, marks);
    if (this.mode === 'watch') this.ctx.setQuery({ ply: i >= 0 ? String(i + 1) : undefined });
    this.render();
  }

  // ---------- practice ----------

  private practiceAdvance(): void {
    // Auto-play opponent moves until it is the learner's turn or the line ends.
    const next = this.cur + 1;
    if (next >= this.plies.length) return this.practiceDone();
    const p = this.plies[next];
    if (p.move.color !== this.mySide) {
      window.setTimeout(() => {
        if (this.mode !== 'practice' || this.cur !== next - 1) return;
        this.goto(next, true);
        this.practiceAdvance();
      }, next === 0 ? 350 : 550);
      return;
    }
    this.hintLevel = 0;
    this.ctx.board.allowMoves(this.cur < 0 ? START_FEN : this.plies[this.cur].fen, (m) => this.onPracticeMove(m));
    this.render();
  }

  private onPracticeMove(m: Move): void {
    const want = this.plies[this.cur + 1];
    if (m.san === want.move.san) {
      this.goto(this.cur + 1);
      playSound(m);
      this.practiceAdvance();
      return;
    }
    this.mistakes++;
    playSound('error');
    const fen = this.cur < 0 ? START_FEN : this.plies[this.cur].fen;
    this.ctx.show(fen, this.plies[this.cur]?.move, [{ orig: m.to as never, brush: 'red' }]);
    this.hintLevel = Math.max(this.hintLevel, 1);
    this.render(`Not this line — ${figurine(m.san)} isn't the move here. Try again (hint shown).`);
    this.showHint();
    this.ctx.board.allowMoves(fen, (mm) => this.onPracticeMove(mm));
  }

  private showHint(): void {
    const want = this.plies[this.cur + 1]?.move;
    if (!want) return;
    const shapes = this.hintLevel >= 2 ? [{ orig: want.from, dest: want.to, brush: 'blue' }] : [{ orig: want.from, brush: 'blue' }];
    this.ctx.board.setMarks(shapes as never);
  }

  private practiceDone(): void {
    if (this.mistakes === 0) progress.markLine(this.ctx.opening.id, this.line.id);
    playSound('success');
    this.render();
  }

  // ---------- render ----------

  private render(error?: string): void {
    clear(this.panel);
    const o = this.ctx.opening;
    const lineIdx = this.lines.indexOf(this.line);

    const picker = h(
      'div',
      { class: 'line-picker', role: 'tablist' },
      this.lines.map((l, i) =>
        h(
          'button',
          { class: `chip ${l === this.line ? 'is-active' : ''}`, type: 'button', onclick: () => this.select(l) },
          progress.lineDone(o.id, l.id) ? icon('check', 'chip__done') : null,
          i === 0 ? 'Main line' : l.name,
        ),
      ),
    );

    const modeSwitch = h(
      'div',
      { class: 'seg' },
      h('button', { class: `seg__btn ${this.mode === 'watch' ? 'is-active' : ''}`, type: 'button', onclick: () => this.setMode('watch') }, icon('eye'), 'Learn'),
      h('button', { class: `seg__btn ${this.mode === 'practice' ? 'is-active' : ''}`, type: 'button', onclick: () => this.setMode('practice') }, icon('target'), 'Practice'),
    );

    const header = h('div', { class: 'panel__head' }, h('h2', { class: 'panel__title' }, lineIdx === 0 ? `${o.name}: main line` : this.line.name), modeSwitch);

    const summary = this.line.summary?.length && this.cur < this.branchPly(this.line) + 1 ? h('div', { class: 'callout callout--info' }, bullets(this.line.summary)) : null;

    const body = this.mode === 'watch' ? this.renderWatch() : this.renderPractice(error);

    const list = renderMoveList(this.plies, this.cur, {
      marked: this.mode === 'watch' ? new Set(this.line.moves.flatMap((s, i) => (s.arrows?.length || s.circles?.length ? [i] : []))) : undefined,
      revealedUpTo: this.mode === 'practice' ? this.cur : undefined,
      onSelect: this.mode === 'watch' ? (i) => this.goto(i) : undefined,
    });

    const controls = this.mode === 'watch' ? this.renderControls() : this.renderPracticeControls();

    this.panel.append(picker, header, summary ?? '', body, list, controls);
  }

  private renderWatch(): HTMLElement {
    const i = this.cur;
    if (i < 0) {
      return h(
        'div',
        { class: 'coach' },
        coachAvatar(),
        h('div', { class: 'coach__bubble' }, h('p', null, 'Starting position. Press ', h('kbd', null, '→'), ' or ', h('b', null, 'Next'), ' to play the first move.'), h('p', { class: 'muted' }, 'Arrows show plans and threats. Green = good idea, red = danger, blue = alternative.')),
      );
    }
    const p = this.plies[i];
    const s = this.step(i);
    const branch = this.branchPly(this.line);
    const isMine = p.move.color === this.mySide;
    return h(
      'div',
      { class: 'coach' },
      coachAvatar(),
      h(
        'div',
        { class: 'coach__bubble' },
        h('div', { class: 'coach__move' }, h('span', { class: `side-dot side-dot--${p.move.color}` }), h('span', { class: 'coach__san' }, sanNode(p.move.san, p.move.color)), h('span', { class: `tag ${isMine ? 'tag--you' : 'tag--opp'}` }, isMine ? 'Your move' : 'Opponent'), i === branch && branch > 0 ? h('span', { class: 'tag tag--branch' }, 'Deviation') : null),
        h('p', { class: 'coach__plain' }, describeMove(p.move)),
        s?.note ? h('p', { class: 'coach__note' }, s.note) : null,
        h(
          'details',
          { class: 'decode' },
          h('summary', null, 'How to read ', h('code', null, p.move.san)),
          h(
            'div',
            { class: 'decode__parts' },
            explainSan(p.move).map((part) => h('span', { class: 'decode__part' }, h('code', null, part.text), h('small', null, part.meaning))),
          ),
        ),
      ),
    );
  }

  private renderPractice(error?: string): HTMLElement {
    const done = this.cur >= this.plies.length - 1;
    const side = this.ctx.opening.side;
    let msg: (string | Node)[];
    let cls = 'coach__bubble';
    if (done) {
      msg = this.mistakes === 0 ? [h('b', null, 'Perfect! '), 'Line completed with no mistakes. Marked as learned.'] : [h('b', null, 'Line complete. '), `${this.mistakes} mistake${this.mistakes > 1 ? 's' : ''} — try again for a clean run.`];
      cls += ' coach__bubble--success';
    } else if (error) {
      msg = [error];
      cls += ' coach__bubble--error';
    } else {
      const next = this.plies[this.cur + 1];
      msg = next.move.color === this.mySide ? [`You are ${side}. Make the next move of this line on the board.`] : ['Opponent is thinking…'];
    }
    const prevNote = this.cur >= 0 ? this.step(this.cur)?.note : undefined;
    return h('div', { class: 'coach' }, coachAvatar(), h('div', { class: cls }, h('p', null, ...msg), prevNote && !error ? h('p', { class: 'muted small' }, h('b', null, 'Last: ', sanNode(this.plies[this.cur].move.san, this.plies[this.cur].move.color), ' '), prevNote) : null));
  }

  private renderControls(): HTMLElement {
    const n = this.plies.length;
    const btn = (name: string, label: string, fn: () => void, disabled = false) => h('button', { class: 'ctrl', type: 'button', title: label, 'aria-label': label, disabled, onclick: fn }, icon(name));
    return h(
      'div',
      { class: 'controls' },
      btn('first', 'Start (Home)', () => this.goto(-1), this.cur < 0),
      btn('prev', 'Previous (←)', () => this.goto(this.cur - 1), this.cur < 0),
      this.autoplay ? btn('pause', 'Pause (space)', () => this.stopAuto()) : btn('play', 'Autoplay (space)', () => this.startAuto(), this.cur >= n - 1),
      btn('next', 'Next (→)', () => this.goto(this.cur + 1, true), this.cur >= n - 1),
      btn('last', 'End (End)', () => this.goto(n - 1), this.cur >= n - 1),
      h('span', { class: 'controls__spacer' }),
      this.cur >= n - 1 ? h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => this.setMode('practice') }, icon('target'), 'Practice it') : null,
    );
  }

  private renderPracticeControls(): HTMLElement {
    const done = this.cur >= this.plies.length - 1;
    const nextLine = this.lines[(this.lines.indexOf(this.line) + 1) % this.lines.length];
    return h(
      'div',
      { class: 'controls' },
      h('button', { class: 'btn btn--ghost btn--sm', type: 'button', onclick: () => this.select(this.line) }, icon('restart'), 'Restart'),
      !done
        ? h(
            'button',
            {
              class: 'btn btn--ghost btn--sm',
              type: 'button',
              onclick: () => {
                this.hintLevel = Math.min(2, this.hintLevel + 1);
                if (this.hintLevel === 2) this.mistakes++;
                this.showHint();
              },
            },
            icon('bulb'),
            this.hintLevel === 0 ? 'Hint' : this.hintLevel === 1 ? 'Show move' : 'Shown',
          )
        : null,
      h('span', { class: 'controls__spacer' }),
      done ? h('button', { class: 'btn btn--primary btn--sm', type: 'button', onclick: () => this.select(nextLine) }, 'Next line', icon('next')) : null,
    );
  }

  private setMode(m: Mode): void {
    this.mode = m;
    this.select(this.line, m === 'watch' ? this.plies.length - 1 : -1);
  }

  private startAuto(): void {
    if (this.cur >= this.plies.length - 1) this.goto(-1);
    this.autoplay = window.setInterval(() => {
      if (this.cur >= this.plies.length - 1) return this.stopAuto();
      this.goto(this.cur + 1, true);
    }, 1800);
    this.render();
  }

  private stopAuto(): void {
    if (!this.autoplay) return;
    window.clearInterval(this.autoplay);
    this.autoplay = undefined;
    if (this.panel?.isConnected) this.render();
  }

  onKey(e: KeyboardEvent): boolean {
    if (this.mode !== 'watch') return false;
    const n = this.plies.length;
    switch (e.key) {
      case 'ArrowRight':
        if (this.cur < n - 1) this.goto(this.cur + 1, true);
        return true;
      case 'ArrowLeft':
        if (this.cur >= 0) this.goto(this.cur - 1);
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

export function coachAvatar(): HTMLElement {
  return h('div', { class: 'coach__avatar', 'aria-hidden': 'true' }, icon('knight'));
}
