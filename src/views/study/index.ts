import { h, icon, clear } from '../../lib/dom';
import { Board } from '../../board/board';
import { EvalBar } from '../../board/evalbar';
import type { Opening } from '../../data/types';
import { progress } from '../../lib/progress';
import type { StudyContext, Tab } from './context';
import { LinesTab } from './lines';
import { IdeasTab } from './ideas';
import { TacticsTab } from './tactics';
import { GameTab } from './game';
import { navigate } from '../../router';

const TABS = [
  { id: 'lines', label: 'Lines', icon: 'lines', make: (c: StudyContext) => new LinesTab(c) },
  { id: 'ideas', label: 'Ideas', icon: 'bulb', make: (c: StudyContext) => new IdeasTab(c) },
  { id: 'tactics', label: 'Tactics', icon: 'puzzle', make: (c: StudyContext) => new TacticsTab(c) },
  { id: 'game', label: 'Model game', icon: 'trophy', make: (c: StudyContext) => new GameTab(c) },
] as const;
type TabId = (typeof TABS)[number]['id'];

/** Opening study page: board (+ eval bar) on the left, tabbed coach panel on the right. */
export function renderStudy(root: HTMLElement, o: Opening, tabId: string | undefined, query: URLSearchParams): () => void {
  const board = new Board({ orientation: o.side });
  const evalbar = new EvalBar();
  evalbar.setOrientation(o.side);
  const panel = h('div', { class: 'panel__body' });
  let tab: Tab | undefined;
  let current: TabId = (TABS.find((t) => t.id === tabId)?.id ?? 'lines') as TabId;

  const ctx: StudyContext = {
    opening: o,
    board,
    evalbar,
    query,
    show(fen, last, marks) {
      board.show(fen, last, marks);
      evalbar.update(fen);
    },
    play(move, fen, marks) {
      board.play(move, fen, marks);
      evalbar.update(fen);
    },
    setQuery(q) {
      for (const [k, v] of Object.entries(q)) v === undefined ? query.delete(k) : query.set(k, v);
      const qs = query.toString();
      history.replaceState(null, '', `#/o/${o.id}/${current}${qs ? `?${qs}` : ''}`);
    },
  };

  const tabBar = h('nav', { class: 'tabs', role: 'tablist' });
  const renderTabBar = () => {
    clear(tabBar);
    for (const t of TABS)
      tabBar.append(
        h('button', { class: `tabs__btn ${t.id === current ? 'is-active' : ''}`, role: 'tab', 'aria-selected': String(t.id === current), type: 'button', 'data-tab': t.id, onclick: () => switchTab(t.id) }, icon(t.icon), h('span', null, t.label)),
      );
  };

  const switchTab = (id: TabId, keepQuery = false) => {
    tab?.unmount();
    current = id;
    if (!keepQuery) for (const k of [...query.keys()]) query.delete(k);
    board.orientation = o.side;
    evalbar.setOrientation(o.side);
    renderTabBar();
    clear(panel);
    tab = TABS.find((t) => t.id === id)!.make(ctx);
    tab.mount(panel);
    ctx.setQuery({});
  };

  const flip = () => {
    board.flip();
    evalbar.setOrientation(board.orientation);
  };

  const lineIds = [o.mainLine.id, ...o.deviations.map((d) => d.id)];
  const pct = () => Math.round(progress.openingScore(o.id, lineIds, o.tactics.length) * 100);
  const progressEl = h('div', { class: 'progress', title: 'Lines practised cleanly + puzzles solved' }, h('div', { class: 'progress__bar', style: `width:${pct()}%` }));
  const unsub = progress.subscribe(() => ((progressEl.firstElementChild as HTMLElement).style.width = `${pct()}%`));

  const sideLabel = o.side === 'white' ? 'You play White' : `You play Black · vs ${o.against}`;

  root.append(
    h(
      'div',
      { class: 'study' },
      h(
        'div',
        { class: 'study__board' },
        h('div', { class: 'board-wrap' }, evalbar.el, board.el),
        h(
          'div',
          { class: 'board-tools' },
          h('button', { class: 'ctrl', type: 'button', title: 'Flip board (f)', 'aria-label': 'Flip board', onclick: flip }, icon('flip')),
          h('span', { class: 'muted small board-tools__hint' }, 'Drag or click pieces to move · right-click to draw arrows'),
        ),
      ),
      h(
        'aside',
        { class: 'panel' },
        h(
          'header',
          { class: 'panel__opening' },
          h('button', { class: 'ctrl ctrl--sm', type: 'button', 'aria-label': 'Back to repertoire', onclick: () => navigate('#/') }, icon('back')),
          h('div', null, h('h1', null, o.name), h('div', { class: 'muted small' }, `${o.eco} · ${sideLabel} · `, o.styles.join(', '))),
          o.priority === 'primary' ? h('span', { class: 'badge badge--primary' }, `Stage ${o.stage} · Primary`) : h('span', { class: 'badge' }, `Stage ${o.stage} · Secondary`),
        ),
        progressEl,
        tabBar,
        panel,
      ),
    ),
  );

  switchTab(current, true);

  const onKey = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'f') return flip();
    if (tab?.onKey?.(e)) e.preventDefault();
  };
  window.addEventListener('keydown', onKey);

  return () => {
    window.removeEventListener('keydown', onKey);
    unsub();
    tab?.unmount();
    board.destroy();
  };
}
