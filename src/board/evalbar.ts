import { cloudEval, evalLabel, evalOn, whiteShare, type Eval } from './eval';
import type { Orientation } from './board';

/** Vertical chess.com-style evaluation bar. */
export class EvalBar {
  readonly el = document.createElement('div');
  private fill = document.createElement('div');
  private label = document.createElement('span');
  private seq = 0;
  private timer?: number;

  constructor() {
    this.el.className = 'evalbar evalbar--unknown';
    this.el.title = 'Engine evaluation (Stockfish, precomputed). Taller white = better for White.';
    this.fill.className = 'evalbar__white';
    this.label.className = 'evalbar__label';
    this.el.append(this.fill, this.label);
    this.setShare(0.5);
    this.el.hidden = !evalOn();
  }

  setOrientation(o: Orientation): void {
    this.el.classList.toggle('evalbar--flipped', o === 'black');
  }

  update(fen: string): void {
    this.el.hidden = !evalOn();
    if (this.el.hidden) return;
    const id = ++this.seq;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(async () => {
      const e = await cloudEval(fen);
      if (id !== this.seq) return;
      this.apply(e);
    }, 180);
  }

  /**
   * Shows a live engine score. `score` is from the point of view of the side to move in `rootFen`
   * (the position the engine searched, UCI convention); it is converted to White's view here.
   */
  setEval(score: { cp?: number; mate?: number }, rootFen: string): void {
    this.el.hidden = !evalOn();
    ++this.seq;
    window.clearTimeout(this.timer);
    if (this.el.hidden) return;
    const sign = rootFen.split(' ')[1] === 'b' ? -1 : 1;
    this.apply(score.mate !== undefined ? { mate: sign * score.mate, depth: 0 } : { cp: sign * (score.cp ?? 0), depth: 0 });
  }

  private apply(e: Eval | null): void {
    if (!e) {
      this.el.classList.add('evalbar--unknown');
      this.label.textContent = '';
      this.setShare(0.5);
      return;
    }
    this.el.classList.remove('evalbar--unknown');
    const share = whiteShare(e);
    this.setShare(share);
    this.label.textContent = evalLabel(e);
    this.label.classList.toggle('evalbar__label--black', share < 0.5);
  }

  private setShare(s: number): void {
    this.fill.style.height = `${(s * 100).toFixed(1)}%`;
  }
}
