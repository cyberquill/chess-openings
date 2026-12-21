import { h } from '../../lib/dom';
import { sanNode } from '../../chess/sanview';
import { moveNumberLabel, type Ply } from '../../chess/line';

export interface VariationOptions {
  /** Index in `plies` of the highlighted move (-1 = none). */
  current: number;
  onSelect?: (index: number) => void;
  /** Plies after this index are not shown (refutation playback). */
  upTo?: number;
}

/** chess.com-style variation: italic, indented, numbered inline moves starting from `startFen`. */
export function renderVariation(plies: Ply[], startFen: string, opts: VariationOptions): HTMLElement {
  const nodes: (HTMLElement | string)[] = [];
  const last = opts.upTo ?? plies.length - 1;
  plies.forEach((p, i) => {
    if (i > last) return;
    const white = p.move.color === 'w';
    if (white || i === 0) nodes.push(h('span', { class: 'var__no' }, moveNumberLabel(i, startFen)));
    nodes.push(
      h(
        'button',
        { class: `var__move ${i === opts.current ? 'is-current' : ''}`, type: 'button', 'data-vply': i, disabled: !opts.onSelect, onclick: () => opts.onSelect?.(i) },
        sanNode(p.move.san, p.move.color),
      ),
    );
  });
  return h('div', { class: 'var', 'data-testid': 'variation' }, nodes);
}

/** Plays `plies` one by one on a timer; `stop()` cancels. */
export class LinePlayer {
  private timer?: number;

  constructor(private readonly intervalMs = 700) {}

  start(plies: Ply[], onStep: (index: number) => void, onDone: () => void): void {
    this.stop();
    let i = 0;
    const tick = () => {
      if (i >= plies.length) {
        this.timer = undefined;
        return onDone();
      }
      onStep(i++);
      this.timer = window.setTimeout(tick, this.intervalMs);
    };
    this.timer = window.setTimeout(tick, this.intervalMs / 2);
  }

  get running(): boolean {
    return this.timer !== undefined;
  }

  stop(): void {
    window.clearTimeout(this.timer);
    this.timer = undefined;
  }
}
