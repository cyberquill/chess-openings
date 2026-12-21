/**
 * Verified EVIDENCE pack for one (position, played move): everything the narrator may talk about, in plain words
 * (no notation, no numbers), plus the machine-readable sets the fact-checker uses to verify the narration.
 */
import { createHash } from 'node:crypto';
import { Chess } from 'chess.js';
import { describeEval, plainMove, reviewMove } from '../../src/coach/explain';
import type { CoachEngine } from '../../src/coach/engine';
import { moveFacts, positionFacts } from '../../src/coach/facts';
import type { MoveReview, Verdict } from '../../src/coach/types';
import { spotFor } from './course';

export interface EvidencePack {
  you: 'White' | 'Black';
  opening?: string;
  courseLine?: string;
  yourMove: string;
  verdict: Verdict;
  verdictMeaning: string;
  engineView: { positionBeforeYourMove: string; afterYourMove: string; bestMove?: string };
  bookMove?: {
    move: string;
    /** Only for inaccuracies, mistakes and blunders: best play after the book move, one plain sentence per ply. */
    lineAfterBookMove?: string[];
    afterBookMove?: string;
    facts: string[];
    "Course note (author's words, not verified)"?: string;
  };
  factsAboutYourMove?: string[];
  opponentThreatsAfterYourMove?: string[];
  /** Only for inaccuracies, mistakes and blunders: the reply that punishes the move. */
  opponentBestReply?: string[];
}

/** One ply of a verified line (engine PV replayed on a board). */
export interface Ply {
  piece: string;
  from: string;
  to: string;
  captured?: string;
}

export interface Evidence {
  fen: string;
  played: string;
  expected?: string;
  /** The learner's colour. */
  mover: 'w' | 'b';
  review: MoveReview;
  pack: EvidencePack;
  /** Every square that appears in the pack: the narration may mention no others. */
  squares: ReadonlySet<string>;
  /** Positions on which "<piece> on <square>" claims are checked (before, after each move shown, along the reply line). */
  boards: readonly string[];
  /** Piece kinds ("pawn", "knight", ...) that are captured or threatened somewhere in the evidence. */
  captures: ReadonlySet<string>;
  /** Lower-cased pack text, for keyword checks (fork, pin, mate, ...). */
  text: string;
  /** Engine lines from `fen` (played move, best move, book move), replayed; any move sequence in the narration must follow one. */
  lines: readonly (readonly Ply[])[];
  /** Hash of what the narration depends on besides the move itself: book move, course note, engine's best move. */
  ctx: string;
}

export const contextHash = (expected: string | undefined, note: string | undefined, best: string | undefined): string =>
  createHash('sha1').update(JSON.stringify([expected ?? '', note ?? '', best ?? ''])).digest('hex').slice(0, 10);

function replay(fen: string, sans: readonly string[]): Ply[] {
  const c = new Chess(fen);
  const out: Ply[] = [];
  for (const san of sans) {
    try {
      const m = c.move(san);
      out.push({ piece: NAME[m.piece], from: m.from, to: m.to, ...(m.captured ? { captured: NAME[m.captured] } : {}) });
    } catch {
      break;
    }
  }
  return out;
}

/** "White: knight from b1 to c3" for each ply, starting from `fen`. */
function labelled(fen: string, sans: readonly string[], boards: Set<string>): string[] {
  const out: string[] = [];
  let cur = fen;
  for (const san of sans) {
    try {
      out.push(`${SIDE[new Chess(cur).turn()]}: ${plainMove(cur, san)}`);
      const next = advance(cur, san);
      if (!next) break;
      boards.add(next);
      cur = next;
    } catch {
      break;
    }
  }
  return out;
}

const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const PIECE_WORDS = Object.values(NAME);
const BAD: ReadonlySet<Verdict> = new Set(['inaccuracy', 'mistake', 'blunder']);
const SIDE = { w: 'White', b: 'Black' } as const;

export const VERDICT_MEANING: Record<Verdict, string> = {
  book: 'exactly the course move',
  best: 'one of the engine’s top choices',
  excellent: 'practically as good as the engine’s best move',
  good: 'a fine move, close to the best',
  inaccuracy: 'playable, but another move was clearly better',
  mistake: 'gives the opponent a real advantage',
  blunder: 'a serious error that loses a lot',
};

const squaresIn = (s: string) => s.match(/\b[a-h][1-8]\b/g) ?? [];

function advance(fen: string, san: string): string | undefined {
  try {
    const c = new Chess(fen);
    c.move(san);
    return c.fen();
  } catch {
    return undefined;
  }
}

export interface BuildOptions {
  fen: string;
  played: string;
  expected?: string;
  engine: CoachEngine;
}

export async function buildEvidence({ fen, played, expected, engine }: BuildOptions): Promise<Evidence> {
  const board = new Chess(fen);
  const mover = board.turn();
  const playedSan = new Chess(fen).move(played).san;
  const spot = spotFor(fen, expected);
  let expectedSan: string | undefined;
  try {
    const e = expected ?? spot?.expected;
    expectedSan = e ? new Chess(fen).move(e).san : undefined;
  } catch {
    expectedSan = undefined;
  }
  const note = spot && spot.expected === expectedSan ? spot.note : undefined;

  const review = await reviewMove({ fen, played: playedSan, expected: expectedSan, engine });
  const ev = await engine.evaluateMove(fen, playedSan);
  const afterPlayed = advance(fen, playedSan)!;

  const boards = new Set<string>([fen, afterPlayed]);
  const captured = new Set<string>();
  const noteCapture = (f: string, san: string) => {
    try {
      const m = new Chess(f).move(san);
      if (m.captured) captured.add(NAME[m.captured]);
    } catch {
      /* ignore */
    }
  };
  noteCapture(fen, playedSan);

  // Opponent's best reply, one plain sentence per ply, labelled with the side.
  const refutation = (review.refutation ?? []).slice(0, 4);
  const reply = labelled(afterPlayed, refutation, boards);
  const bad = BAD.has(review.verdict);
  if (bad) {
    let cur = afterPlayed;
    for (const san of refutation) {
      noteCapture(cur, san);
      cur = advance(cur, san) ?? cur;
    }
  }
  const bestPlain = ev.best.san !== playedSan ? plainMove(fen, ev.best.san) : undefined;
  if (ev.best.san !== playedSan) {
    noteCapture(fen, ev.best.san);
    const b = advance(fen, ev.best.san);
    if (b) boards.add(b);
  }

  let bookMove: EvidencePack['bookMove'];
  let bookPv: string[] = [];
  if (expectedSan && expectedSan !== playedSan) {
    noteCapture(fen, expectedSan);
    const b = advance(fen, expectedSan);
    if (b) boards.add(b);
    let afterBook: string | undefined;
    try {
      const e = await engine.evaluateMove(fen, expectedSan);
      afterBook = describeEval(e.played.cp, e.played.mate);
      bookPv = e.played.pv.slice(0, 7);
    } catch {
      afterBook = undefined;
    }
    let bookReply: string[] = [];
    if (bad && b && bookPv.length > 1) {
      bookReply = labelled(b, bookPv.slice(1, 5), boards);
      let cur = b;
      for (const san of bookPv.slice(1, 5)) {
        noteCapture(cur, san);
        cur = advance(cur, san) ?? cur;
      }
    }
    bookMove = {
      move: plainMove(fen, expectedSan),
      ...(bookReply.length ? { lineAfterBookMove: bookReply } : {}),
      ...(afterBook ? { afterBookMove: afterBook } : {}),
      facts: moveFacts(fen, expectedSan).map((f) => f.text),
      ...(note ? { "Course note (author's words, not verified)": note } : {}),
    };
  }

  const playedMove = new Chess(fen).move(playedSan);
  const threats = positionFacts(afterPlayed, mover === 'w' ? 'b' : 'w', playedMove).map((f) => f.text);
  const pack: EvidencePack = {
    you: SIDE[mover],
    ...(spot ? { opening: spot.openingName, courseLine: spot.lineName } : {}),
    yourMove: plainMove(fen, playedSan),
    verdict: review.verdict,
    verdictMeaning: VERDICT_MEANING[review.verdict],
    engineView: {
      positionBeforeYourMove: describeEval(ev.best.cp, ev.best.mate),
      afterYourMove: describeEval(ev.played.cp, ev.played.mate),
      ...(bestPlain ? { bestMove: bestPlain } : {}),
    },
    ...(bookMove ? { bookMove } : {}),
    ...(review.facts.length ? { factsAboutYourMove: review.facts.map((f) => f.text) } : {}),
    ...(threats.length ? { opponentThreatsAfterYourMove: threats } : {}),
    ...(BAD.has(review.verdict) && reply.length ? { opponentBestReply: reply } : {}),
  };

  const text = JSON.stringify(pack);
  const lower = text.toLowerCase();
  // Pieces named in a take/win/capture fact count as capturable ("threatens to take your knight").
  for (const t of [...(pack.factsAboutYourMove ?? []), ...threats, ...(bookMove?.facts ?? [])]) {
    if (/\b(take|takes|taking|capture|captures|win|wins)\b/i.test(t)) for (const w of PIECE_WORDS) if (new RegExp(`\\b${w}s?\\b`, 'i').test(t)) captured.add(w);
  }
  return {
    fen,
    played: playedSan,
    ...(expectedSan ? { expected: expectedSan } : {}),
    mover,
    review,
    pack,
    squares: new Set(squaresIn(text)),
    boards: [...boards],
    captures: captured,
    text: lower,
    lines: [ev.played.pv.slice(0, 7), ev.best.pv.slice(0, 7), bookPv].filter((l) => l.length).map((l) => replay(fen, l)),
    ctx: contextHash(expectedSan, note, ev.best.san),
  };
}
