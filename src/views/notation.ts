import { h, icon, clear } from '../lib/dom';
import { Board } from '../board/board';
import { explainSan } from '../chess/describe';
import { sanNode } from '../chess/sanview';
import { replay, START_FEN } from '../chess/line';
import { playSound } from '../board/sound';
import type { Key } from 'chessground/types';

const PIECES: [string, string, string][] = [
  ['K', 'Ka1', 'King'],
  ['Q', 'Qa1', 'Queen'],
  ['R', 'Ra1', 'Rook'],
  ['B', 'Ba1', 'Bishop'],
  ['N', 'Na1', 'Knight (N, because K is taken)'],
  ['—', 'Pa1', 'Pawn: no letter at all'],
];

const SYMBOLS: [string, string][] = [
  ['x', 'captures'],
  ['+', 'check'],
  ['#', 'checkmate'],
  ['O-O', 'castle kingside (short)'],
  ['O-O-O', 'castle queenside (long)'],
  ['=Q', 'pawn promotes to a queen'],
  ['1. e4 e5', 'move number 1: White plays e4, Black replies e5'],
  ['3…Nf6', '“…” after the number = Black’s move'],
  ['!  ?  !?  ?!', 'good, bad, interesting, dubious'],
];

/** Example moves played from the start; each demonstrates one notation feature. */
const EXAMPLES: { moves: string[]; caption: string }[] = [
  { moves: ['e4'], caption: 'Pawn move: just the destination square.' },
  { moves: ['e4', 'e5', 'Nf3'], caption: 'Piece move: letter + destination.' },
  { moves: ['e4', 'd5', 'exd5'], caption: 'Pawn capture: starting file + x + square.' },
  { moves: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'O-O'], caption: 'Castling kingside.' },
  { moves: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'], caption: 'Capture with checkmate (Scholar’s mate).' },
];

function figure(letter: string): HTMLElement {
  const roles: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight', P: 'pawn' };
  const fig = h('span', { class: 'cg-wrap fig' });
  const piece = document.createElement('piece');
  piece.className = `${roles[letter]} white`;
  fig.appendChild(piece);
  return fig;
}

export function renderNotation(root: HTMLElement): () => void {
  const boards: Board[] = [];

  // 1) Square-finding trainer
  const trainer = new Board({ orientation: 'white' });
  boards.push(trainer);
  trainer.show('8/8/8/8/8/8/8/8 w - - 0 1');
  const status = h('div', { class: 'sq-quiz__status' });
  let target = '';
  let score = 0;
  let tries = 0;
  const next = () => {
    target = 'abcdefgh'[Math.floor(Math.random() * 8)] + String(1 + Math.floor(Math.random() * 8));
    renderStatus();
  };
  const renderStatus = (msg = '') => {
    clear(status);
    status.append(h('div', { class: 'sq-quiz__target' }, 'Click ', h('b', null, target)), h('div', { class: 'muted small' }, `${score}/${tries} correct`, msg ? ` · ${msg}` : ''));
  };
  trainer.el.addEventListener('pointerdown', (e) => {
    const key = trainer.cg.getKeyAtDomPos([e.clientX, e.clientY]);
    if (!key) return;
    tries++;
    if (key === target) {
      score++;
      trainer.setMarks([{ orig: key as Key, brush: 'green' }]);
      playSound('success');
      next();
    } else {
      trainer.setMarks([
        { orig: key as Key, brush: 'red', label: { text: key } },
        { orig: target as Key, brush: 'green' },
      ]);
      playSound('error');
      renderStatus(`that was ${key}`);
    }
  });
  next();

  // 2) Example cards
  const examples = EXAMPLES.map((ex) => {
    const b = new Board({ mini: true });
    boards.push(b);
    const plies = replay(ex.moves);
    const last = plies[plies.length - 1];
    b.show(last.fen, last.move, { arrows: [`${last.move.from}${last.move.to}`] });
    return h(
      'div',
      { class: 'ex' },
      h('div', { class: 'ex__board' }, b.el),
      h(
        'div',
        { class: 'ex__body' },
        h('div', { class: 'ex__san' }, h('code', null, last.move.san), h('span', { class: 'muted' }, ' = ', sanNode(last.move.san, last.move.color))),
        h('p', { class: 'small' }, ex.caption),
        h('div', { class: 'decode__parts' }, explainSan(last.move).map((p) => h('span', { class: 'decode__part' }, h('code', null, p.text), h('small', null, p.meaning)))),
      ),
    );
  });

  // 3) Starting position labelled
  const start = new Board({ mini: true });
  boards.push(start);
  start.show(START_FEN, undefined, { circles: ['e1:yellow', 'd1:yellow', 'e8:yellow', 'd8:yellow'] });

  root.append(
    h(
      'div',
      { class: 'page notation' },
      h('h1', null, 'Reading chess notation'),
      h('p', { class: 'muted' }, 'You don’t need this to use the guide — every move plays on the board. But 10 minutes here will make any chess book or video readable.'),

      h('h2', null, icon('grid'), ' 1. Every square has a name'),
      h(
        'div',
        { class: 'split' },
        h('ul', { class: 'bullets' }, h('li', null, h('b', null, 'Files'), ' = columns a → h (left → right from White’s side).'), h('li', null, h('b', null, 'Ranks'), ' = rows 1 → 8 (White’s side → Black’s side).'), h('li', null, 'Square = file + rank: ', h('code', null, 'e4'), ', ', h('code', null, 'f7'), '.'), h('li', null, 'White pieces start on ranks 1–2. Black on 7–8.'), h('li', null, 'Light square on your right: “', h('i', null, 'light on right'), '”.')),
        h('div', { class: 'sq-quiz' }, status, h('div', { class: 'sq-quiz__board' }, trainer.el)),
      ),

      h('h2', null, icon('pieces'), ' 2. Piece letters'),
      h('div', { class: 'piece-table' }, PIECES.map(([l, f, n]) => h('div', { class: 'piece-row' }, h('span', { class: 'piece-row__fig' }, figure(f[0])), h('code', null, l), h('span', null, n)))),
      h('p', { class: 'muted small' }, 'This guide draws the piece instead of its letter: ', sanNode('Nf3', 'w'), ' = ', h('code', null, 'Nf3'), '. Same thing.'),

      h('h2', null, icon('lines'), ' 3. A move = piece + square'),
      h('div', { class: 'examples' }, examples),

      h('h2', null, icon('book'), ' 4. Symbols'),
      h('div', { class: 'sym-table' }, SYMBOLS.map(([s, m]) => h('div', { class: 'sym-row' }, h('code', null, s), h('span', null, m)))),

      h('h2', null, icon('flag'), ' 5. Ambiguity'),
      h('ul', { class: 'bullets' }, h('li', null, 'If two knights can reach the same square, add the starting file or rank: ', h('code', null, 'Nbd2'), ' = the knight from the b-file.'), h('li', null, 'Kingside = the side the kings start on (e–h files). Queenside = a–d.')),
      h('div', { class: 'start-board' }, start.el, h('p', { class: 'muted small' }, 'Queens start on their own colour (d1 light, d8 dark). Kings next to them on e1/e8.')),
    ),
  );
  return () => boards.forEach((b) => b.destroy());
}
