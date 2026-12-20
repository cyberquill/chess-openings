import 'chessground/assets/chessground.base.css';
import './styles/main.css';
import { h, clear, icon } from './lib/dom';
import { parseHash } from './router';
import { getOpening } from './data';
import { renderHome } from './views/home';
import { renderPlan } from './views/plan';
import { renderNotation } from './views/notation';
import { renderStudy } from './views/study';
import { setSound, soundOn } from './board/sound';
import { evalOn, setEval } from './board/eval';
import { OPENINGS, STAGES } from './data';

const app = document.getElementById('app')!;
const main = h('main', { class: 'main' });
let cleanup: () => void = () => {};

function toggle(label: string, ic: string, get: () => boolean, set: (v: boolean) => void, onChange?: () => void): HTMLElement {
  const btn = h('button', { class: 'nav__toggle', type: 'button', title: label, 'aria-label': label, 'aria-pressed': String(get()) }, icon(ic), h('span', null, label));
  btn.addEventListener('click', () => {
    set(!get());
    btn.setAttribute('aria-pressed', String(get()));
    onChange?.();
  });
  return btn;
}

function nav(): HTMLElement {
  const link = (href: string, ic: string, label: string, route: string) => h('a', { class: 'nav__link', href, 'data-route': route }, icon(ic), h('span', null, label));
  const openings = h(
    'div',
    { class: 'nav__group' },
    STAGES.map((st) => [
      h('div', { class: 'nav__label' }, `Stage ${st.stage}`),
      OPENINGS.filter((o) => o.stage === st.stage).map((o) => h('a', { class: 'nav__sub', href: `#/o/${o.id}/lines`, 'data-route': `o/${o.id}` }, h('span', { class: `side-dot side-dot--${o.side === 'white' ? 'w' : 'b'}` }), o.name)),
    ]),
  );
  return h(
    'nav',
    { class: 'nav' },
    h('a', { class: 'nav__brand', href: '#/' }, icon('knight', 'nav__logo'), h('span', null, 'Openings', h('b', null, '.guide'))),
    link('#/', 'home', 'Repertoire', ''),
    link('#/plan', 'calendar', 'Learning path', 'plan'),
    link('#/notation', 'book', 'Notation', 'notation'),
    openings,
    h('div', { class: 'nav__spacer' }),
    toggle('Sound', 'sound', soundOn, setSound),
    toggle('Eval bar', 'bar', evalOn, setEval, () => document.querySelectorAll<HTMLElement>('.evalbar').forEach((e) => (e.hidden = !evalOn()))),
  );
}

function route(): void {
  cleanup();
  clear(main);
  const { parts, query } = parseHash();
  const key = parts.slice(0, 2).join('/');
  document.querySelectorAll('[data-route]').forEach((a) => a.classList.toggle('is-active', a.getAttribute('data-route') === key));
  window.scrollTo(0, 0);
  if (parts[0] === 'o') {
    const o = getOpening(parts[1]);
    if (o) {
      document.title = `${o.name} · Openings guide`;
      cleanup = renderStudy(main, o, parts[2], query);
      return;
    }
  }
  document.title = 'Chess openings guide';
  if (parts[0] === 'plan') cleanup = renderPlan(main);
  else if (parts[0] === 'notation') cleanup = renderNotation(main);
  else cleanup = renderHome(main);
}

app.append(nav(), main);
window.addEventListener('hashchange', route);
route();
