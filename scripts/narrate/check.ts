/** Deterministic fact-checker for LLM narration: every claim must be traceable to the evidence pack. */
import { Chess, type Square } from 'chess.js';
import type { Verdict } from '../../src/coach/types';
import type { Evidence, Ply } from './evidence';
import type { Narration } from './prompt';

export const MAX_BULLETS = 4;
export const MAX_BULLET_WORDS = 22;
export const MAX_HEADLINE_WORDS = 14;

const PIECES = 'pawn|knight|bishop|rook|queen|king';
const PIECE_TYPE: Record<string, string> = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };

/** Standard algebraic notation tokens: castling, piece moves (Nf3, Bxe5+, Nbd2), pawn captures (exd5), promotions. */
const SAN_RE = /\b(?:O-O(?:-O)?|0-0(?:-0)?)(?![\w-])|\b[KQRBN][a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?[+#]?(?![a-z0-9])|\b[a-h]x[a-h][1-8]|\b[a-h][1-8]=[QRBN]|\b[a-h][1-8][+#]/g;
const SQUARE_RE = /\b[a-h][1-8]\b/g;

const POSITIVE_VERDICTS: ReadonlySet<Verdict> = new Set(['book', 'best', 'excellent', 'good']);
const POSITIVE_WORDS = /\b(great|excellent|brilliant|perfect|well played|nice|good move|strong|best move|fine move|smart|clever|superb|accurate|spot on|top choice|ideal)\b/i;
const NEGATIVE_HEADLINE = /\b(mistake|blunder|inaccura\w*|error|wrong|terrible|awful|bad|oops|loses|losing|careless|disaster|dangerous|problem)\b/i;
const NEGATIVE_BULLET = /\b(mistake|blunder|inaccura\w*|terrible|awful|disaster)\b/i;
const OVERSTATED_FOR_INACCURACY = /\b(blunder|disaster|terrible|awful|catastroph\w*|crushing|losing)\b/i;
const UNDERSTATED_FOR_BLUNDER = /\b(slight\w*|minor|small|tiny|fine|ok|okay)\b/i;

const colourOf = (prefix: string | undefined, mover: 'w' | 'b'): 'w' | 'b' | undefined => {
  if (!prefix) return undefined;
  const p = prefix.toLowerCase();
  if (/^(your|you)\b/.test(p) && !/opponent/.test(p)) return mover;
  if (/opponent|their|they/.test(p)) return mover === 'w' ? 'b' : 'w';
  if (/^white/.test(p)) return 'w';
  if (/^black/.test(p)) return 'b';
  return undefined;
};

function pieceOnSquare(ev: Evidence, piece: string, sq: string, colour?: 'w' | 'b'): boolean {
  return ev.boards.some((fen) => {
    const p = new Chess(fen).get(sq as Square);
    return !!p && p.type === PIECE_TYPE[piece] && (!colour || p.color === colour);
  });
}

const SEQUENCE_MARKER = /\b(then|after that|afterwards|followed by|later|if (?:they|your opponent|black|white|you)\b|next(?! time)|in reply)\b/;
const MOVE_MENTION = new RegExp(
  `\\b(${PIECES})\\s+from\\s+([a-h][1-8])\\s+(?:to\\s+([a-h][1-8])|takes\\s+the\\s+(${PIECES})\\s+on\\s+([a-h][1-8]))` +
    `|\\btak(?:es|ing|e)\\s+(?:the\\s+|your\\s+|their\\s+|a\\s+)?(${PIECES})\\s+on\\s+([a-h][1-8])` +
    `|\\btak(?:es|ing|e)\\s+on\\s+([a-h][1-8])`,
  'g',
);

interface Mention {
  piece?: string;
  from?: string;
  to: string;
  captures: boolean;
  captured?: string;
}

function mentionedMoves(text: string): Mention[] {
  return [...text.matchAll(MOVE_MENTION)].map((m): Mention => {
    if (m[1]) return m[3] ? { piece: m[1], from: m[2], to: m[3], captures: false } : { piece: m[1], from: m[2], to: m[5], captures: true, captured: m[4] };
    if (m[6]) return { to: m[7], captures: true, captured: m[6] };
    return { to: m[8], captures: true };
  });
}

const plyMatches = (p: Ply, m: Mention) =>
  p.to === m.to && (!m.piece || p.piece === m.piece) && (!m.from || p.from === m.from) && (!m.captures || (!!p.captured && (!m.captured || p.captured === m.captured)));

/** Greedy in-order match: every mentioned move must occur, in the same order, in one verified line. */
const followsLine = (mentions: Mention[], line: readonly Ply[]): boolean => {
  let i = 0;
  for (const m of mentions) {
    while (i < line.length && !plyMatches(line[i], m)) i++;
    if (i === line.length) return false;
    i++;
  }
  return true;
};

const words = (s: string) => s.trim().split(/\s+/).filter(Boolean).length;

/** Returns the list of problems (empty = the narration is safe to ship). */
export function checkNarration(ev: Evidence, out: Narration): string[] {
  const problems: string[] = [];
  const headline = (out.headline ?? '').trim();
  const bullets = Array.isArray(out.bullets) ? out.bullets.map((b) => String(b).trim()) : [];
  if (!headline) problems.push('The headline is empty.');
  if (!bullets.length || bullets.some((b) => !b)) problems.push('There must be at least one bullet and none may be empty.');
  if (bullets.length > MAX_BULLETS) problems.push(`Use at most ${MAX_BULLETS} bullets (you wrote ${bullets.length}).`);
  if (words(headline) > MAX_HEADLINE_WORDS) problems.push(`The headline is too long (max 12 words).`);
  bullets.forEach((b, i) => {
    if (words(b) > MAX_BULLET_WORDS) problems.push(`Bullet ${i + 1} is too long (max 22 words).`);
  });

  const all = [headline, ...bullets].join('\n');

  const san = new Set(all.match(SAN_RE) ?? []);
  if (san.size) problems.push(`Chess notation is not allowed: ${[...san].join(', ')}. Say the piece and squares in words instead.`);

  if (/\.\.\.|…/.test(all)) problems.push('Do not write moves with dots such as "...e5"; describe the move in words.');

  const noSquares = all.replace(SAN_RE, ' ').replace(SQUARE_RE, ' ');
  if (/\d/.test(noSquares) || /%|\bpercent|centipawn|\bcp\b|\bevaluation\b|\bscore\b|[+-]\s?\d/i.test(all)) problems.push('Numbers, scores and percentages are not allowed; describe positions in words.');

  const unknown = new Set((all.match(SQUARE_RE) ?? []).filter((s) => !ev.squares.has(s)));
  if (unknown.size) problems.push(`These squares are not in the evidence: ${[...unknown].join(', ')}. Mention only squares from the evidence.`);

  const lower = all.toLowerCase();

  // "<colour> <piece> on <square>" and "<square> <piece>" claims must be true on a board from the evidence.
  const onRe = new RegExp(`(?:\\b(your opponent's|your|the opponent's|opponent's|their|white's|black's|white|black)\\s+)?\\b(${PIECES})s?\\s+(?:is |are |sitting |standing )?(?:on|at)\\s+(?:the\\s+)?([a-h][1-8])\\b`, 'g');
  for (const m of lower.matchAll(onRe)) {
    if (!pieceOnSquare(ev, m[2], m[3], colourOf(m[1], ev.mover))) problems.push(`False claim: "${m[0].trim()}" is not true in the position.`);
  }
  const sqFirstRe = new RegExp(`(?:\\b(your opponent's|your|the opponent's|opponent's|their)\\s+)?\\b([a-h][1-8])[ -](${PIECES})\\b`, 'g');
  for (const m of lower.matchAll(sqFirstRe)) {
    if (!pieceOnSquare(ev, m[3], m[2], colourOf(m[1], ev.mover))) problems.push(`False claim: "${m[0].trim()}" is not true in the position.`);
  }

  // Described moves ("knight from g1 to f3") must be moves that appear in the evidence.
  const moveRe = new RegExp(`\\b(${PIECES})\\s+from\\s+([a-h][1-8])\\s+(to|takes the (?:${PIECES}) on)\\s+([a-h][1-8])\\b`, 'g');
  for (const m of lower.matchAll(moveRe)) {
    if (!ev.text.includes(m[0])) problems.push(`The move "${m[0]}" is not in the evidence.`);
  }

  // Move sequences ("then", "if they take ...") may only follow a line the engine actually found.
  bullets.forEach((b, i) => {
    const l = b.toLowerCase();
    if (!SEQUENCE_MARKER.test(l)) return;
    const mentions = mentionedMoves(l);
    if (mentions.length && !ev.lines.some((line) => followsLine(mentions, line))) problems.push(`Bullet ${i + 1} describes a sequence of moves that is not one of the lines in the evidence; mention only moves from a single line, in order.`);
  });

  // Captures: "takes the knight" is only allowed when that kind of capture is in the evidence.
  const capRe = new RegExp(`\\b(?:takes?|taking|took|captures?|capturing|captured|wins?|winning)\\s+(?:(?:the|a|an|your|their|opponent's|your opponent's|his|her|free|extra)\\s+)*(${PIECES})s?\\b`, 'g');
  for (const m of lower.matchAll(capRe)) {
    if (!ev.captures.has(m[1])) problems.push(`"${m[0]}": no capture of a ${m[1]} is in the evidence.`);
  }

  const claim = (re: RegExp, evidenceRe: RegExp, label: string) => {
    const m = lower.match(re);
    if (m && !evidenceRe.test(ev.text)) problems.push(`The evidence does not mention ${label} ("${m[0]}").`);
  };
  claim(/\bfork(s|ed|ing)?\b/, /\bfork|at the same time/, 'a fork');
  claim(/\bskewer/, /\bskewer/, 'a skewer');
  claim(/\bpin(s|ned|ning)?\b/, /\bpin/, 'a pin');
  claim(/\bcheckmate\b|\bmates?\b|\bmating\b/, /checkmate|\bmate\b/, 'checkmate');
  claim(/\bgives? check\b|\bin check\b|\bchecks? (the|their|your)\b|\bwith check\b/, /\bcheck\b/, 'a check');
  claim(/\bhang(s|ing)?\b|\bundefended\b|\bunprotected\b|\bunguarded\b|\bfor free\b|\bfree (pawn|knight|bishop|rook|queen)\b/, /for free|hang|undefended|unprotected|threatens to (take|win)/, 'a hanging piece');
  claim(/\bcastl(e|es|ed|ing)\b/, /castl/, 'castling');

  // Tone must match the verdict.
  const v = ev.review.verdict;
  if (POSITIVE_VERDICTS.has(v)) {
    if (NEGATIVE_HEADLINE.test(headline)) problems.push(`The headline sounds negative but the verdict is "${v}".`);
    if (bullets.some((b) => NEGATIVE_BULLET.test(b))) problems.push(`A bullet calls the move a mistake but the verdict is "${v}".`);
  } else {
    if (POSITIVE_WORDS.test(headline)) problems.push(`The headline sounds positive but the verdict is "${v}".`);
    if (v === 'inaccuracy' && OVERSTATED_FOR_INACCURACY.test(all)) problems.push('This is only an inaccuracy; do not overstate it.');
    if (v === 'blunder' && UNDERSTATED_FOR_BLUNDER.test(headline)) problems.push('This is a blunder; the headline must not play it down.');
  }
  return problems;
}
