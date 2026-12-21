/**
 * Deterministic, engine-free facts about a move or position (static exchange evaluation, forks, pins,
 * mate-in-one, opening heuristics). Precision over recall: when unsure, a fact is omitted.
 *
 * `Fact.side` is the side the fact is ABOUT, i.e. the owner of the pieces at risk or targeted:
 *  - hangs / mate-threat / pin suffered / opening-heuristic facts → the mover (moveFacts) or the victim (positionFacts)
 *  - fork / wins-material / check / pin created → the opponent of the mover
 */
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import type { Fact } from './types';

interface Piece {
  t: PieceSymbol;
  c: Color;
}
type Board = (Piece | null)[];

const VAL: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const opp = (c: Color): Color => (c === 'w' ? 'b' : 'w');
const sqName = (i: number) => 'abcdefgh'[i % 8] + (Math.floor(i / 8) + 1);
const sqIdx = (s: string) => s.charCodeAt(0) - 97 + 8 * (Number(s[1]) - 1);
const fileOf = (i: number) => i % 8;
const rankOf = (i: number) => Math.floor(i / 8);

function toBoard(chess: Chess): Board {
  const b: Board = Array<Piece | null>(64).fill(null);
  chess.board().forEach((row, i) =>
    row.forEach((p, f) => {
      if (p) b[f + 8 * (7 - i)] = { t: p.type, c: p.color };
    }),
  );
  return b;
}

/** True if the piece on `from` attacks square `to` (geometry + blockers; pins ignored). */
function attacks(b: Board, from: number, to: number): boolean {
  const p = b[from];
  if (!p || from === to) return false;
  const df = fileOf(to) - fileOf(from);
  const dr = rankOf(to) - rankOf(from);
  switch (p.t) {
    case 'p':
      return Math.abs(df) === 1 && dr === (p.c === 'w' ? 1 : -1);
    case 'n':
      return (Math.abs(df) === 1 && Math.abs(dr) === 2) || (Math.abs(df) === 2 && Math.abs(dr) === 1);
    case 'k':
      return Math.max(Math.abs(df), Math.abs(dr)) === 1;
    default: {
      const diag = Math.abs(df) === Math.abs(dr);
      const ortho = df === 0 || dr === 0;
      if (p.t === 'b' && !diag) return false;
      if (p.t === 'r' && !ortho) return false;
      if (!diag && !ortho) return false;
      const sf = Math.sign(df);
      const sr = Math.sign(dr);
      let f = fileOf(from) + sf;
      let r = rankOf(from) + sr;
      while (f !== fileOf(to) || r !== rankOf(to)) {
        if (b[f + 8 * r]) return false;
        f += sf;
        r += sr;
      }
      return true;
    }
  }
}

function attackersOf(b: Board, sq: number, color: Color): number[] {
  const out: number[] = [];
  for (let i = 0; i < 64; i++) if (b[i]?.c === color && attacks(b, i, sq)) out.push(i);
  return out;
}

const kingSq = (b: Board, c: Color) => b.findIndex((p) => p?.t === 'k' && p.c === c);

/** Absolute pin: the piece on `sq` is the only thing between its king and an enemy slider. */
function pinnerOf(b: Board, sq: number): number | null {
  const p = b[sq];
  if (!p || p.t === 'k') return null;
  const k = kingSq(b, p.c);
  if (k < 0) return null;
  const df = fileOf(sq) - fileOf(k);
  const dr = rankOf(sq) - rankOf(k);
  if (!(df === 0 || dr === 0 || Math.abs(df) === Math.abs(dr))) return null;
  const sf = Math.sign(df);
  const sr = Math.sign(dr);
  let f = fileOf(k) + sf;
  let r = rankOf(k) + sr;
  while (f + 8 * r !== sq) {
    if (b[f + 8 * r]) return null;
    f += sf;
    r += sr;
  }
  f += sf;
  r += sr;
  const diag = sf !== 0 && sr !== 0;
  while (f >= 0 && f < 8 && r >= 0 && r < 8) {
    const q = b[f + 8 * r];
    if (q) {
      if (q.c === p.c) return null;
      const ok = q.t === 'q' || (diag ? q.t === 'b' : q.t === 'r');
      return ok ? f + 8 * r : null;
    }
    f += sf;
    r += sr;
  }
  return null;
}

/** A pinned piece may only move along the pin line (including capturing the pinner). */
function canMoveTo(b: Board, from: number, to: number): boolean {
  const pinner = pinnerOf(b, from);
  if (pinner === null) return true;
  const k = kingSq(b, b[from]!.c);
  const dfT = fileOf(to) - fileOf(k);
  const drT = rankOf(to) - rankOf(k);
  const dfP = fileOf(pinner) - fileOf(k);
  const drP = rankOf(pinner) - rankOf(k);
  if (!(dfT === 0 || drT === 0 || Math.abs(dfT) === Math.abs(drT))) return false;
  if (Math.sign(dfT) !== Math.sign(dfP) || Math.sign(drT) !== Math.sign(drP)) return false;
  return Math.max(Math.abs(dfT), Math.abs(drT)) <= Math.max(Math.abs(dfP), Math.abs(drP));
}

function legalAttackers(b: Board, sq: number, color: Color): number[] {
  return attackersOf(b, sq, color)
    .filter((i) => canMoveTo(b, i, sq))
    .sort((x, y) => VAL[b[x]!.t] - VAL[b[y]!.t]);
}

/** Net material `side` can win by capturing on `sq` and the exchange that follows (≥ 0: it may stand pat). */
function seeRec(b: Board, sq: number, side: Color, depth = 0): number {
  const target = b[sq];
  if (!target || target.t === 'k' || depth > 30) return 0;
  const from = legalAttackers(b, sq, side)[0];
  if (from === undefined) return 0;
  const mover = b[from]!;
  b[sq] = mover;
  b[from] = null;
  let gain = 0;
  // A king may not capture into a still-defended square.
  if (mover.t !== 'k' || attackersOf(b, sq, opp(side)).length === 0) gain = VAL[target.t] - seeRec(b, sq, opp(side), depth + 1);
  b[from] = mover;
  b[sq] = target;
  return Math.max(0, gain);
}

/** Gain for `side` from its best capture of the piece on `sq`, limited to `firstFroms` (legal first captures). */
function bestCapture(b: Board, sq: number, side: Color, firstFroms: number[]): { gain: number; from: number } | null {
  const target = b[sq];
  if (!target) return null;
  let best: { gain: number; from: number } | null = null;
  for (const from of firstFroms) {
    const mover = b[from]!;
    b[sq] = mover;
    b[from] = null;
    const gain = VAL[target.t] - seeRec(b, sq, opp(side), 1);
    b[from] = mover;
    b[sq] = target;
    if (gain > 0 && (!best || gain > best.gain)) best = { gain, from };
  }
  return best;
}

interface Hang {
  sq: number;
  attacker: number;
  gain: number;
}

/** Pieces of `victim` that `chess` (with the attacker to move) can win material from. */
function hangingPieces(chess: Chess, b: Board, victim: Color): Hang[] {
  const byTarget = new Map<number, number[]>();
  for (const m of chess.moves({ verbose: true })) {
    if (!m.captured || m.isEnPassant()) continue;
    const t = sqIdx(m.to);
    if (b[t]?.c !== victim || b[t]?.t === 'k') continue;
    // Pawns are skipped on purpose: pawn grabs are routinely poisoned or compensated (gambits, Qxb2, ...Nxe4 tricks)
    // and static exchange cannot judge that; the engine verdict covers them.
    if (b[t]?.t === 'p') continue;
    (byTarget.get(t) ?? byTarget.set(t, []).get(t)!).push(sqIdx(m.from));
  }
  const out: Hang[] = [];
  for (const [sq, froms] of byTarget) {
    const best = bestCapture(b, sq, opp(victim), froms);
    if (best) out.push({ sq, attacker: best.from, gain: best.gain });
  }
  return out.sort((x, y) => y.gain - x.gain);
}

/** The piece on `sq` has at least one legal move for its own side (so a pinned piece may still slide along the pin line). */
function hasLegalMove(fen: string, sq: string): boolean {
  const parts = fen.split(' ');
  const color = new Chess(fen).get(sq as Square)?.color;
  if (!color) return false;
  if (parts[1] !== color) {
    parts[1] = color;
    parts[3] = '-';
  }
  try {
    return new Chess(parts.join(' ')).moves({ square: sq as Square }).length > 0;
  } catch {
    return true;
  }
}

const pinConsequence = (fen: string, sq: string) =>
  hasLegalMove(fen, sq) ? 'so it is tied down: moving it would expose the king' : 'so it cannot move';

const piece = (b: Board, sq: number) => NAME[b[sq]!.t];
const article = (word: string) => (/^[aeiou]/.test(word) ? 'an' : 'a');

function matingMove(chess: Chess): Move | undefined {
  return chess.moves({ verbose: true }).find((m) => m.san.endsWith('#'));
}

interface PinInfo {
  pinned: number;
  pinner: number;
}
function allPins(b: Board): PinInfo[] {
  const out: PinInfo[] = [];
  for (let i = 0; i < 64; i++) {
    const pinner = pinnerOf(b, i);
    if (pinner !== null) out.push({ pinned: i, pinner });
  }
  return out;
}

/** Squares a bishop on `sq` can move to (pseudo-legal, own pieces block). */
function bishopMobility(b: Board, sq: number): number {
  let n = 0;
  for (const [sf, sr] of DIAG) {
    let f = fileOf(sq) + sf;
    let r = rankOf(sq) + sr;
    while (f >= 0 && f < 8 && r >= 0 && r < 8) {
      const q = b[f + 8 * r];
      if (q) {
        if (q.c !== b[sq]!.c) n++;
        break;
      }
      n++;
      f += sf;
      r += sr;
    }
  }
  return n;
}

const HOME: Record<Color, Record<'n' | 'b', string[]>> = {
  w: { n: ['b1', 'g1'], b: ['c1', 'f1'] },
  b: { n: ['b8', 'g8'], b: ['c8', 'f8'] },
};
const isHome = (c: Color, t: PieceSymbol, sq: string) => (t === 'n' || t === 'b') && HOME[c][t].includes(sq);

function undevelopedCount(b: Board, c: Color): number {
  let n = 0;
  for (const t of ['n', 'b'] as const) for (const s of HOME[c][t]) if (b[sqIdx(s)]?.t === t && b[sqIdx(s)]?.c === c) n++;
  return n;
}

const material = (b: Board, c: Color) => b.reduce((n, p) => (p && p.c === c && p.t !== 'k' ? n + VAL[p.t] : n), 0);

function pawnFiles(b: Board, c: Color): number[] {
  const files = Array<number>(8).fill(0);
  b.forEach((p, i) => {
    if (p?.t === 'p' && p.c === c) files[fileOf(i)]++;
  });
  return files;
}
const isolatedFiles = (files: number[]) => files.flatMap((n, f) => (n > 0 && !files[f - 1] && !files[f + 1] ? [f] : []));

// With both c-pawns still at home the position is a d-pawn "bishops first" system (London, Colle). Once a c-pawn has
// moved (QGD, Slav, Queen's Gambit) bishops are routinely locked in by e3/...e6 as theory, so we stay silent.
const noCPawnMoved = (b: Board) => b[sqIdx('c2')]?.t === 'p' && b[sqIdx('c2')]?.c === 'w' && b[sqIdx('c7')]?.t === 'p' && b[sqIdx('c7')]?.c === 'b';

const FILE_LETTER = 'abcdefgh';

/** Verified facts about playing `san` in `fenBefore`, from the point of view of the side that moves. Illegal moves give []. */
export function moveFacts(fenBefore: string, san: string): Fact[] {
  const before = new Chess(fenBefore);
  let m: Move;
  try {
    m = before.move(san);
  } catch {
    return [];
  }
  const me = m.color;
  const them = opp(me);
  const fenAfter = before.fen();
  const pre = new Chess(fenBefore);
  const bPre = toBoard(pre);
  const after = new Chess(fenAfter);
  const bAfter = toBoard(after);
  const to = sqIdx(m.to);
  const from = sqIdx(m.from);
  const facts: Fact[] = [];
  const fullmove = Number(fenBefore.split(' ')[5]) || 1;
  const opening = fullmove <= 12;

  if (m.san.endsWith('#')) {
    facts.push({ kind: 'check', side: them, squares: [m.to, sqName(kingSq(bAfter, them))], text: 'this is checkmate!' });
    return facts;
  }

  const mate = matingMove(after);
  if (mate) {
    facts.push({
      kind: 'mate-threat',
      side: me,
      squares: [mate.from, mate.to],
      text: 'this lets your opponent checkmate you on the very next move',
    });
  }

  // Without move history, a pending recapture looks like a free capture. Material balance tells them apart:
  // facts only fire when the mover would end up behind after the exchange (or, for wins, ahead).
  const gained = m.captured ? VAL[m.captured] : 0;
  const balance = material(bPre, me) - material(bPre, them);
  const hung = hangingPieces(after, bAfter, me).filter((h) =>
    // The capturing piece is only "hanging" if the recapture wins more than it just took; other pieces use the material balance.
    h.sq === to && m.captured ? h.gain > gained : balance + gained - h.gain < 0,
  );
  for (const h of hung.slice(0, 2)) {
    const name = piece(bAfter, h.sq);
    const free = h.gain >= VAL[bAfter[h.sq]!.t] && !(h.sq === to && m.captured);
    facts.push({
      kind: 'hangs',
      side: me,
      squares: [sqName(h.sq), sqName(h.attacker)],
      text: free
        ? `your ${name} on ${sqName(h.sq)} can be taken for free`
        : `your ${name} on ${sqName(h.sq)} can be taken by ${article(piece(bAfter, h.attacker))} ${piece(bAfter, h.attacker)}, and you would lose material`,
    });
  }

  if (m.captured && !m.isEnPassant()) {
    const lostBack = seeRec(bAfter, to, them);
    const net = VAL[m.captured] - lostBack;
    if (balance + net > 0 && net > 0 && (lostBack === 0 || net >= 2)) {
      facts.push({
        kind: 'wins-material',
        side: them,
        squares: [m.to],
        text:
          lostBack === 0
            ? `this wins a ${NAME[m.captured]} for free`
            : `this wins a ${NAME[m.captured]} and you come out ahead in the trades that follow`,
      });
    }
  }

  // Fork: the moved piece attacks two or more targets that it can really win, and is itself safe.
  if (m.piece !== 'k' && !m.promotion && pinnerOf(bAfter, to) === null && seeRec(bAfter, to, them) === 0) {
    const targets = bAfter
      .map((p, i) => ({ p, i }))
      .filter(({ p, i }) => {
        if (!p || p.c !== them || p.t === 'p' || !attacks(bAfter, to, i)) return false;
        if (p.t === 'k') return true;
        const defended = attackersOf(bAfter, i, them).length > 0;
        return !defended || VAL[p.t] > VAL[m.piece];
      });
    if (targets.length >= 2) {
      const names = targets.map(({ p }) => `the ${NAME[p!.t]}`);
      facts.push({
        kind: 'fork',
        side: them,
        squares: [m.to, ...targets.map(({ i }) => sqName(i))],
        text: `your ${NAME[m.piece]} on ${m.to} attacks ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]} at the same time`,
      });
    }
  }

  // Pins created / suffered (absolute pins, pawns excluded).
  const prePins = new Set(allPins(bPre).map((p) => `${p.pinned}-${p.pinner}`));
  for (const p of allPins(bAfter)) {
    if (prePins.has(`${p.pinned}-${p.pinner}`) || bAfter[p.pinned]!.t === 'p') continue;
    const pinned = bAfter[p.pinned]!;
    if (pinned.c === them) {
      facts.push({
        kind: 'pin',
        side: them,
        squares: [sqName(p.pinner), sqName(p.pinned), sqName(kingSq(bAfter, them))],
        text: `your ${piece(bAfter, p.pinner)} on ${sqName(p.pinner)} pins their ${NAME[pinned.t]} on ${sqName(p.pinned)} to their king, ${pinConsequence(fenAfter, sqName(p.pinned))}`,
      });
    } else {
      facts.push({
        kind: 'pin',
        side: me,
        squares: [sqName(p.pinner), sqName(p.pinned), sqName(kingSq(bAfter, me))],
        text: `your ${NAME[pinned.t]} on ${sqName(p.pinned)} is pinned to your king by their ${piece(bAfter, p.pinner)}, ${pinConsequence(fenAfter, sqName(p.pinned))}`,
      });
    }
  }

  if (m.san.endsWith('+')) {
    facts.push({ kind: 'check', side: them, squares: [m.to, sqName(kingSq(bAfter, them))], text: 'this gives check, so your opponent must deal with their king first' });
  }

  if (opening) {
    openingFacts(facts, { m, me, bPre, bAfter, pre, fenBefore, from, to });
  }

  // Pawn structure (skipped while a capture can still be recaptured: the structure is transitional)
  if (m.piece === 'p' && !(m.captured && attackersOf(bAfter, to, them).length > 0)) {
    const f0 = pawnFiles(bPre, me);
    const f1 = pawnFiles(bAfter, me);
    // Taking a piece, or taking towards the centre (bxc3, cxd4, dxe5), is normal and gets no doubled-pawn comment.
    const towardCentre = m.captured && Math.abs(fileOf(to) - 3.5) <= Math.abs(fileOf(from) - 3.5);
    const doubled = m.captured && (m.captured !== 'p' || towardCentre) ? -1 : f1.findIndex((n, f) => n >= 2 && f0[f] < 2);
    if (doubled >= 0) {
      facts.push({
        kind: 'pawn-structure',
        side: me,
        squares: bAfter.flatMap((p, i) => (p?.t === 'p' && p.c === me && fileOf(i) === doubled ? [sqName(i)] : [])),
        text: `this doubles your pawns on the ${FILE_LETTER[doubled]}-file (two pawns on one file are weaker)`,
      });
    }
    const iso0 = new Set(isolatedFiles(f0));
    const iso = m.captured && (m.captured !== 'p' || towardCentre) ? undefined : isolatedFiles(f1).find((f) => !iso0.has(f));
    if (iso !== undefined) {
      facts.push({
        kind: 'pawn-structure',
        side: me,
        squares: bAfter.flatMap((p, i) => (p?.t === 'p' && p.c === me && fileOf(i) === iso ? [sqName(i)] : [])),
        text: `your pawn on the ${FILE_LETTER[iso]}-file would have no friendly pawn beside it (an isolated pawn is hard to defend)`,
      });
    }
  }

  return facts;
}

interface OpeningCtx {
  m: Move;
  me: Color;
  bPre: Board;
  bAfter: Board;
  pre: Chess;
  fenBefore: string;
  from: number;
  to: number;
}

function openingFacts(facts: Fact[], { m, me, bPre, bAfter, pre, fenBefore, from, to }: OpeningCtx): void {
  const fullmove = Number(fenBefore.split(' ')[5]) || 1;
  const undeveloped = undevelopedCount(bPre, me);
  const quiet = !m.captured && !m.san.includes('+');

  // Same minor piece moved again while others are still at home (not a forced retreat).
  if ((m.piece === 'n' || m.piece === 'b') && quiet && !isHome(me, m.piece, m.from) && undeveloped >= 3) {
    const attacked = attackersOf(bPre, from, opp(me)).length > 0;
    if (!attacked) {
      facts.push({
        kind: 'moved-twice',
        side: me,
        squares: [m.from, m.to],
        text: `your ${NAME[m.piece]} already moved, and you still have ${undeveloped} pieces at home: finish bringing the others out first`,
      });
    }
  }

  if (m.piece === 'q' && quiet && fullmove <= 5 && undeveloped >= 3 && m.from === (me === 'w' ? 'd1' : 'd8')) {
    const r = rankOf(to);
    const grabs = bAfter.some((p, i) => p && p.c !== me && p.t !== 'k' && attacks(bAfter, to, i) && attackersOf(bAfter, i, opp(me)).length === 0);
    if ((me === 'w' ? r >= 2 : r <= 5) && !grabs) {
      facts.push({
        kind: 'early-queen',
        side: me,
        squares: [m.from, m.to],
        text: 'the queen comes out very early, while knights and bishops are still at home; it can be chased away and you lose time',
      });
    }
  }

  const rights = pre.getCastlingRights(me);
  if (m.piece === 'k' && !m.isKingsideCastle() && !m.isQueensideCastle() && (rights.k || rights.q) && !pre.inCheck()) {
    facts.push({
      kind: 'king-safety',
      side: me,
      squares: [m.from, m.to],
      text: 'moving the king means you can no longer castle, so it will stay in the middle',
    });
  }

  if (m.piece === 'p') {
    // A pawn that shuts one of your undeveloped bishops in.
    for (let i = 0; i < 64; i++) {
      const p = bAfter[i];
      if (p?.t !== 'b' || p.c !== me || !isHome(me, 'b', sqName(i))) continue;
      if (bishopMobility(bAfter, i) <= 1 && bishopMobility(bPre, i) >= 3 && fullmove <= 10 && undeveloped === 4 && noCPawnMoved(bAfter)) {
        facts.push({
          kind: 'blocks-piece',
          side: me,
          squares: [m.to, sqName(i)],
          text: `your pawn on ${m.to} shuts in your bishop on ${sqName(i)}; bring that bishop out first`,
        });
      }
    }

    // A d/e pawn leaves the centre to capture a pawn on another file.
    if (m.captured === 'p' && 'de'.includes(m.from[0]) && !'de'.includes(m.to[0]) && fullmove <= 4) {
      facts.push({
        kind: 'centre',
        side: me,
        squares: [m.from, m.to],
        text: `your ${m.from[0]}-pawn leaves the centre to take a side pawn, which gives your opponent more of the middle`,
      });
    }
  }
}

export interface LastMove {
  from: string;
  to: string;
  captured?: PieceSymbol;
}

/**
 * What `threatBy` (default: the side to move) can do to the other side right now: captures that win material
 * and mate in one. Facts are about the victim, written as threats ("your opponent threatens ...").
 */
export function positionFacts(fen: string, threatBy?: Color, lastMove?: LastMove): Fact[] {
  let chess: Chess;
  try {
    chess = new Chess(fen);
  } catch {
    return [];
  }
  const attacker = threatBy ?? chess.turn();
  const victim = opp(attacker);
  if (chess.turn() !== attacker) {
    const parts = fen.split(' ');
    parts[1] = attacker;
    parts[3] = '-';
    try {
      chess = new Chess(parts.join(' '));
    } catch {
      return [];
    }
    if (chess.isAttacked(sqName(kingSq(toBoard(chess), victim)) as Square, attacker)) return [];
  }
  const b = toBoard(chess);
  const facts: Fact[] = [];
  const mate = matingMove(chess);
  if (mate) {
    facts.push({ kind: 'mate-threat', side: victim, squares: [mate.from, mate.to], text: 'your opponent threatens checkmate on the next move' });
  }
  // A piece that just captured on `lastMove.to` and can be recaptured is a pending exchange, not a free piece, unless the recapture wins more than it took.
  const hung = hangingPieces(chess, b, victim).filter((h) => !(lastMove?.captured && sqName(h.sq) === lastMove.to && h.gain <= VAL[lastMove.captured]));
  for (const h of hung.slice(0, 2)) {
    const free = h.gain >= VAL[b[h.sq]!.t] && !(lastMove?.captured && sqName(h.sq) === lastMove.to);
    facts.push({
      kind: 'hangs',
      side: victim,
      squares: [sqName(h.sq), sqName(h.attacker)],
      text: free
        ? `your opponent threatens to take your ${piece(b, h.sq)} on ${sqName(h.sq)} for free`
        : `your opponent threatens to win material by taking your ${piece(b, h.sq)} on ${sqName(h.sq)}`,
    });
  }
  return facts;
}
