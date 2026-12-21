import type { Color } from 'chess.js';
import { h, icon, bullets } from '../../lib/dom';
import { sanNode } from '../../chess/sanview';
import type { MoveReview, Verdict } from '../../coach/types';

export interface CardAction {
  label: string;
  onClick: () => void;
  /** Stable hook for tests and styling, e.g. "retry", "refute", "explore". */
  id: string;
  kind?: 'primary' | 'ghost';
  icon?: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Material-style 24px glyph paths. */
const GLYPH: Partial<Record<Verdict, string>> = {
  best: 'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z',
  excellent: 'M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z',
  good: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
  book: 'M18 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zM6 4h5v8l-2.5-1.5L6 12V4z',
};
const TEXT_GLYPH: Partial<Record<Verdict, string>> = { inaccuracy: '?!', mistake: '?', blunder: '??' };
export const VERDICT_LABEL: Record<Verdict, string> = {
  best: 'Best',
  excellent: 'Excellent',
  good: 'Good',
  inaccuracy: 'Inaccuracy',
  mistake: 'Mistake',
  blunder: 'Blunder',
  book: 'Book',
};

/** chess.com-style round verdict badge: colour + icon (SVG) or "?!" / "?" / "??". */
export function verdictBadge(verdict: Verdict): HTMLElement {
  const badge = h('span', { class: `vbadge vbadge--${verdict}`, title: VERDICT_LABEL[verdict], 'data-verdict': verdict });
  const path = GLYPH[verdict];
  if (path) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('class', 'vbadge__icon');
    svg.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', path);
    svg.appendChild(p);
    badge.appendChild(svg);
  } else badge.appendChild(h('span', { class: 'vbadge__text' }, TEXT_GLYPH[verdict] ?? ''));
  return badge;
}

export function coachAvatar(): HTMLElement {
  return h('div', { class: 'coach__avatar', 'aria-hidden': 'true' }, icon('knight'));
}

/** Coach avatar + white speech bubble around any card content. */
export function coachBubble(content: Node | Node[], cls = ''): HTMLElement {
  return h('div', { class: 'coach' }, coachAvatar(), h('div', { class: `coach__bubble ${cls}`.trim() }, content));
}

function actionButtons(actions: CardAction[]): HTMLElement | null {
  if (!actions.length) return null;
  return h(
    'div',
    { class: 'coachcard__actions' },
    actions.map((a) => h('button', { class: `btn btn--sm ${a.kind === 'primary' ? 'btn--primary' : 'btn--ghost'}`, type: 'button', 'data-action': a.id, onclick: a.onClick }, a.icon ? icon(a.icon) : null, a.label)),
  );
}

export interface CardOptions {
  /** Replaces review.headline / review.bullets (e.g. the soft-accept wording). */
  headline?: string;
  bullets?: string[];
  /** Extra muted line under the bullets (e.g. "Black replies: …"). */
  footnote?: string;
  /** Colour of the mover, for the figurine SAN. */
  color?: Color;
}

/** Verdict card: badge + move + headline, 1-4 bullets, source tag, then the caller's action buttons. */
export function coachCard(review: MoveReview, actions: CardAction[] = [], opts: CardOptions = {}): HTMLElement {
  const color: Color = opts.color ?? (review.fen.split(' ')[1] === 'b' ? 'b' : 'w');
  return h(
    'div',
    { class: `coachcard coachcard--${review.verdict}`, 'data-verdict': review.verdict, 'data-testid': 'coach-card' },
    h(
      'div',
      { class: 'coachcard__head' },
      verdictBadge(review.verdict),
      h('div', { class: 'coachcard__title' }, h('div', { class: 'coachcard__move' }, h('span', { class: 'coachcard__san' }, sanNode(review.played, color)), h('span', { class: `coachcard__label coachcard__label--${review.verdict}` }, VERDICT_LABEL[review.verdict])), h('p', { class: 'coachcard__headline' }, opts.headline ?? review.headline)),
    ),
    bullets(opts.bullets ?? review.bullets, 'bullets bullets--tight coachcard__bullets'),
    opts.footnote ? h('p', { class: 'muted small coachcard__foot' }, opts.footnote) : null,
    h('div', { class: 'coachcard__meta' }, h('span', { class: `coachcard__source ${review.source === 'llm' ? 'is-llm' : ''}`, title: review.source === 'llm' ? 'Written by the AI coach and fact-checked against the engine' : 'Built from engine analysis and board facts' }, review.source === 'llm' ? 'AI coach' : 'Engine')),
    actionButtons(actions),
  );
}

/** Compact loading state; the first search also has to fetch the ~1.7 MB engine. */
export function coachLoading(firstLoad: boolean): HTMLElement {
  return h('div', { class: 'coachcard coachcard--loading', 'data-testid': 'coach-loading', role: 'status' }, h('span', { class: 'spinner', 'aria-hidden': 'true' }), h('span', null, firstLoad ? 'Loading engine…' : 'Coach is thinking…'));
}

/** Plain card for when the engine could not run (offline, blocked worker). */
export function coachFallback(message: string, actions: CardAction[] = []): HTMLElement {
  return h('div', { class: 'coachcard coachcard--fallback', 'data-testid': 'coach-card' }, h('p', { class: 'coachcard__headline' }, message), actionButtons(actions));
}
