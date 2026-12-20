import type { Move, PieceSymbol } from 'chess.js';

export const PIECE_NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const LETTER: Record<string, PieceSymbol> = { N: 'n', B: 'b', R: 'r', Q: 'q', K: 'k' };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Plain-English sentence for a move, e.g. "White's knight jumps from g1 to f3." */
export function describeMove(m: Move): string {
  const who = m.color === 'w' ? 'White' : 'Black';
  if (m.isKingsideCastle()) return `${who} castles kingside: king to ${m.to}, rook jumps over to ${m.color === 'w' ? 'f1' : 'f8'}.`;
  if (m.isQueensideCastle()) return `${who} castles queenside: king to ${m.to}, rook jumps over to ${m.color === 'w' ? 'd1' : 'd8'}.`;
  const piece = PIECE_NAME[m.piece];
  let s = `${who}'s ${piece} ${m.captured ? 'captures' : 'moves'} from ${m.from} to ${m.to}`;
  if (m.captured) s = `${who}'s ${piece} on ${m.from} captures the ${PIECE_NAME[m.captured]} on ${m.to}`;
  if (m.isEnPassant()) s += ' (en passant)';
  if (m.promotion) s += ` and becomes a ${PIECE_NAME[m.promotion]}`;
  if (m.san.endsWith('#')) s += ' — checkmate!';
  else if (m.san.endsWith('+')) s += ' — check!';
  return s + '.';
}

export interface SanPart {
  text: string;
  meaning: string;
}

/** Breaks SAN into labelled tokens so a learner can decode notation, e.g. Nxf3+ → N | x | f3 | +. */
export function explainSan(m: Move): SanPart[] {
  const san = m.san;
  if (san.startsWith('O-O-O')) return [{ text: 'O-O-O', meaning: 'castle queenside (long side)' }, ...suffix(san)];
  if (san.startsWith('O-O')) return [{ text: 'O-O', meaning: 'castle kingside (short side)' }, ...suffix(san)];
  const parts: SanPart[] = [];
  const body = san.replace(/[+#]$/, '');
  const re = /^([NBRQK])?([a-h]?[1-8]?)?(x)?([a-h][1-8])(=[NBRQ])?$/;
  const mm = re.exec(body);
  if (!mm) return [{ text: san, meaning: 'move' }];
  const [, letter, disamb, x, dest, promo] = mm;
  if (letter) parts.push({ text: letter, meaning: `${PIECE_NAME[LETTER[letter]]} (${letter} = ${PIECE_NAME[LETTER[letter]]})` });
  else parts.push({ text: '·', meaning: 'no capital letter = a pawn move' });
  if (disamb) parts.push({ text: disamb, meaning: letter ? `the one on the ${disamb.length === 1 ? (/[a-h]/.test(disamb) ? `${disamb}-file` : `rank ${disamb}`) : disamb}` : `pawn from the ${disamb}-file` });
  if (x) parts.push({ text: 'x', meaning: 'captures' });
  parts.push({ text: dest, meaning: `lands on ${dest}` });
  if (promo) parts.push({ text: promo, meaning: `promotes to a ${PIECE_NAME[LETTER[promo[1]]]}` });
  return [...parts, ...suffix(san)];
}

function suffix(san: string): SanPart[] {
  if (san.endsWith('#')) return [{ text: '#', meaning: 'checkmate' }];
  if (san.endsWith('+')) return [{ text: '+', meaning: 'check' }];
  return [];
}

const FIG: Record<string, string> = { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' };
/** SAN with piece letters replaced by figurines (♘f3) — easier for beginners to read. */
export const figurine = (san: string) => san.replace(/^[KQRBN]/, (l) => FIG[l]).replace(/=([QRBN])/, (_, l: string) => `=${FIG[l]}`);

export const pieceLabel = (p: PieceSymbol) => cap(PIECE_NAME[p]);
