import type { Color } from 'chess.js';

const ROLE: Record<string, string> = { K: 'king', Q: 'queen', R: 'rook', B: 'bishop', N: 'knight' };

/** SAN with the piece letter drawn as the board's own piece image (chess.com-style figurines). */
export function sanNode(san: string, color: Color): HTMLElement {
  const wrap = document.createElement('span');
  wrap.className = 'san';
  const m = /^([KQRBN])(.*)$/.exec(san);
  const rest = m ? m[2] : san;
  if (m) {
    const fig = document.createElement('span');
    fig.className = 'cg-wrap fig';
    const piece = document.createElement('piece');
    piece.className = `${ROLE[m[1]]} ${color === 'w' ? 'white' : 'black'}`;
    fig.appendChild(piece);
    fig.title = ROLE[m[1]];
    wrap.appendChild(fig);
  }
  wrap.appendChild(document.createTextNode(rest));
  return wrap;
}
