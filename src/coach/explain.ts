/**
 * Template explanations: engine verdict + verified facts → MoveReview (source 'template', works offline).
 * Every sentence is either a fact from facts.ts or a plain-words restatement of an engine result (no centipawns).
 *
 * Board marks: GREEN arrows (best / book move) are for the position BEFORE the played move;
 * RED arrows (opponent's refutation) and RED circles (hanging pieces) are for the position AFTER it.
 */
import { Chess } from 'chess.js';
import { classify } from './classify';
import type { CoachEngine, MoveEvaluation } from './engine';
import { EngineSupersededError } from './engine';
import { moveFacts } from './facts';
import { coachKey, type CoachBook, type CoachEntry, type Fact, type MoveReview, type Verdict } from './types';

export interface ReviewInput {
  fen: string;
  /** Move played (SAN). */
  played: string;
  /** The course's book move (SAN), if the learner deviated from one. */
  expected?: string;
  engine: CoachEngine;
}

const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const BAD: ReadonlySet<Verdict> = new Set(['inaccuracy', 'mistake', 'blunder']);
const NEGATIVE_KINDS: ReadonlySet<Fact['kind']> = new Set([
  'hangs', 'mate-threat', 'allows-mate', 'misses-mate', 'pin', 'blocks-piece', 'moved-twice', 'early-queen', 'king-safety', 'centre', 'pawn-structure',
]);
const POSITIVE_KINDS: ReadonlySet<Fact['kind']> = new Set(['fork', 'wins-material', 'pin']);

/** Notation-free description of a move, e.g. "knight from g1 to f3". */
export function plainMove(fen: string, san: string): string {
  const m = new Chess(fen).move(san);
  if (m.isKingsideCastle()) return 'castle kingside';
  if (m.isQueensideCastle()) return 'castle queenside';
  const who = NAME[m.piece];
  return m.captured ? `${who} from ${m.from} takes the ${NAME[m.captured]} on ${m.to}` : `${who} from ${m.from} to ${m.to}`;
}

/** Centipawns (mover's view) → words. */
export function describeEval(cp: number, mate?: number): string {
  if (mate !== undefined) return mate > 0 ? 'you have a forced checkmate' : 'your opponent has a forced checkmate';
  const a = Math.abs(cp);
  const dir = cp >= 0 ? 'better' : 'worse';
  if (a < 30) return 'about equal';
  if (a < 80) return `slightly ${dir}`;
  if (a < 160) return `about a pawn ${dir}`;
  if (a < 260) return `about two pawns ${dir}`;
  if (a < 450) return cp >= 0 ? 'about a piece up' : 'about a piece down';
  if (a < 800) return cp >= 0 ? 'winning (about a rook up)' : 'losing (about a rook down)';
  return cp >= 0 ? 'winning' : 'losing';
}

function arrowOf(fen: string, san: string, brush: string): string | undefined {
  try {
    const m = new Chess(fen).move(san);
    return `${m.from}${m.to}:${brush}`;
  } catch {
    return undefined;
  }
}

function fenAfter(fen: string, san: string): string | undefined {
  try {
    const c = new Chess(fen);
    c.move(san);
    return c.fen();
  } catch {
    return undefined;
  }
}

/** Engine-derived facts (forced mates), merged with the static ones. */
function engineFacts(ev: MoveEvaluation, staticFacts: Fact[], side: 'w' | 'b', played: string): Fact[] {
  const out: Fact[] = [];
  const mateInOne = staticFacts.some((f) => f.kind === 'mate-threat');
  if (ev.played.mate !== undefined && ev.played.mate < 0 && !mateInOne) {
    out.push({ kind: 'allows-mate', side, text: 'after this move your opponent has a forced checkmate' });
  }
  if (ev.best.mate !== undefined && ev.best.mate > 0 && ev.best.san !== played && !(ev.played.mate !== undefined && ev.played.mate > 0)) {
    out.push({ kind: 'misses-mate', side, text: 'you had a forced checkmate here and this move lets it slip' });
  }
  return out;
}

function sortFacts(facts: Fact[]): Fact[] {
  const rank: Fact['kind'][] = ['mate-threat', 'allows-mate', 'misses-mate', 'hangs', 'wins-material', 'fork', 'pin', 'blocks-piece', 'moved-twice', 'early-queen', 'king-safety', 'centre', 'pawn-structure', 'check'];
  const r = (k: Fact['kind']) => (rank.includes(k) ? rank.indexOf(k) : rank.length);
  return [...facts].sort((a, b) => r(a.kind) - r(b.kind));
}

function headline(verdict: Verdict, facts: Fact[], mover: 'w' | 'b', hasExpected: boolean, playedIsExpected: boolean): string {
  if (verdict === 'book' || playedIsExpected) return 'Book move: exactly what the course recommends';
  if (!BAD.has(verdict)) {
    if (hasExpected) return 'Good alternative — also fine here';
    return verdict === 'best' ? 'Best move' : verdict === 'excellent' ? 'Excellent move' : 'Good move';
  }
  const label = cap(verdict);
  const reason = facts.find((f) => f.side === mover && NEGATIVE_KINDS.has(f.kind) && ['mate-threat', 'allows-mate', 'misses-mate', 'hangs'].includes(f.kind));
  if (reason) return `${label}: ${reason.text}.`;
  const generic: Record<string, string> = {
    inaccuracy: 'there was a clearly better move.',
    mistake: 'this gives your opponent a real edge.',
    blunder: 'this gives away a large part of your position.',
  };
  return `${label}: ${generic[verdict]}`;
}

interface Bullet {
  text: string;
  /** Lower number = dropped first when there are more than four. */
  weight: number;
}

function trim(bullets: Bullet[]): string[] {
  const kept = [...bullets];
  while (kept.length > 4) {
    const lowest = kept.reduce((lo, b) => (b.weight < lo.weight ? b : lo), kept[0]);
    kept.splice(kept.lastIndexOf(lowest), 1);
  }
  return kept.map((b) => b.text);
}

interface Marks {
  arrows?: string[];
  circles?: string[];
}

function marks(fen: string, played: string, verdict: Verdict, facts: Fact[], best: string | undefined, expected: string | undefined, refutation: string[] | undefined): Marks {
  const arrows: string[] = [];
  const circles: string[] = [];
  const bad = BAD.has(verdict);
  if (bad && refutation?.length) {
    const after = fenAfter(fen, played);
    const a = after && arrowOf(after, refutation[0], 'red');
    if (a) arrows.push(a);
  }
  for (const san of new Set([bad ? best : undefined, expected !== played ? expected : undefined])) {
    const a = san && san !== played ? arrowOf(fen, san, 'green') : undefined;
    if (a && !arrows.includes(a)) arrows.push(a);
  }
  if (bad) for (const f of facts) if (f.kind === 'hangs' && f.squares?.[0]) circles.push(`${f.squares[0]}:red`);
  return { ...(arrows.length ? { arrows } : {}), ...(circles.length ? { circles } : {}) };
}

export async function reviewMove({ fen, played, expected, engine }: ReviewInput): Promise<MoveReview> {
  const mover = new Chess(fen).turn();
  const playedSan = new Chess(fen).move(played).san;
  const expectedSan = expected ? new Chess(fen).move(expected).san : undefined;
  const isBook = expectedSan === playedSan;

  const ev = await engine.evaluateMove(fen, playedSan);
  const c = classify(ev.best.cp, ev.played.cp);
  const verdict: Verdict = isBook ? 'book' : c.verdict;
  const staticFacts = moveFacts(fen, playedSan);
  const facts = sortFacts([...staticFacts, ...engineFacts(ev, staticFacts, mover, playedSan)]);
  const bad = BAD.has(verdict);
  const bullets: Bullet[] = [];

  // Negative facts only matter when the engine agrees the move is worse; good gambits are not scolded.
  const negatives = facts.filter((f) => f.side === mover && NEGATIVE_KINDS.has(f.kind));
  const positives = facts.filter((f) => f.side !== mover && POSITIVE_KINDS.has(f.kind));
  if (bad) negatives.slice(0, 2).forEach((f, i) => bullets.push({ text: `${cap(f.text)}.`, weight: 10 - i }));
  else if (positives[0]) bullets.push({ text: `${cap(positives[0].text)}.`, weight: 6 });

  if (bad) {
    const after = describeEval(ev.played.cp, ev.played.mate);
    const bestNow = describeEval(ev.best.cp, ev.best.mate);
    bullets.push({
      text:
        ev.best.san === playedSan
          ? `The engine thinks you are ${after}.`
          : `After this move the engine thinks you are ${after}; with the best move you would be ${bestNow}.`,
      weight: 8,
    });
    const reply = ev.refutation[0];
    if (reply) {
      const afterFen = fenAfter(fen, playedSan);
      if (afterFen) {
        const mate = ev.played.mate !== undefined && ev.played.mate < 0;
        bullets.push({ text: `Your opponent's best reply is ${plainMove(afterFen, reply)}${mate ? ', which leads to checkmate' : ''}.`, weight: 7 });
      }
    }
    if (ev.best.san !== playedSan) bullets.push({ text: `A better move was ${plainMove(fen, ev.best.san)}.`, weight: 5 });
  } else {
    bullets.push({
      text: ev.best.san === playedSan ? 'The engine ranks this as its top choice.' : `The engine rates this about as well as its favourite move (${plainMove(fen, ev.best.san)}).`,
      weight: 8,
    });
  }

  if (expectedSan && !isBook) {
    const expectedBullet = await expectedBulletFor(engine, fen, expectedSan, ev.played.cp);
    if (expectedBullet) bullets.push({ text: expectedBullet, weight: 9 });
  }
  if (!bullets.length) bullets.push({ text: `The engine thinks you are ${describeEval(ev.played.cp, ev.played.mate)}.`, weight: 1 });

  return {
    fen,
    played: playedSan,
    ...(expectedSan ? { expected: expectedSan } : {}),
    verdict,
    winBefore: c.winBefore,
    winAfter: c.winAfter,
    best: ev.best.san,
    refutation: ev.refutation,
    facts,
    headline: headline(verdict, facts, mover, expectedSan !== undefined, isBook),
    bullets: trim(bullets),
    ...marks(fen, playedSan, verdict, facts, ev.best.san, expectedSan, ev.refutation),
    source: 'template',
  };
}

/** One bullet on what the book move does, from its own verified facts and the engine's score for it. */
async function expectedBulletFor(engine: CoachEngine, fen: string, expected: string, playedCp: number): Promise<string | undefined> {
  let cp: number | undefined;
  let mate: number | undefined;
  try {
    const ev = await engine.evaluateMove(fen, expected);
    cp = ev.played.cp;
    mate = ev.played.mate;
  } catch (e) {
    if (e instanceof EngineSupersededError) throw e;
  }
  const what = plainMove(fen, expected);
  const mover = new Chess(fen).turn();
  const gain = moveFacts(fen, expected).find((f) => f.side !== mover && POSITIVE_KINDS.has(f.kind));
  const extra = gain ? ` ${cap(gain.text)}.` : '';
  if (cp === undefined) return `The book move is ${what}.${extra}`;
  const diff = cp - playedCp;
  if (diff > 40) return `The book move (${what}) does better: it keeps you ${describeEval(cp, mate)}.${extra}`;
  if (diff < -40) return `The engine actually likes your move more than the book move (${what}), but the course teaches that one for its simple plan.${extra}`;
  return `The book move (${what}) is about as good for you.${extra}`;
}

let book: Promise<CoachBook> | undefined;
/** Precomputed, fact-checked narration (public/coach.json); loaded once, lazily. */
export function loadCoachBook(): Promise<CoachBook> {
  book ??= fetch(`${import.meta.env.BASE_URL}coach.json`)
    .then((r) => (r.ok ? (r.json() as Promise<CoachBook>) : {}))
    .catch(() => ({}));
  return book;
}

/**
 * Returns the precomputed narration for (fen, san) as a MoveReview (source 'llm'), or null.
 * Facts and any missing arrows/circles are computed locally (no engine). `winBefore`/`winAfter` are only known when an
 * engine is supplied; otherwise they are 50/50 placeholders and callers should rely on `verdict`.
 */
export async function lookupCoachBook(fen: string, san: string, opts: { expected?: string; engine?: CoachEngine } = {}): Promise<MoveReview | null> {
  const entry: CoachEntry | undefined = (await loadCoachBook())[coachKey(fen, san)];
  if (!entry) return null;
  let played: string;
  try {
    played = new Chess(fen).move(san).san;
  } catch {
    return null;
  }
  const facts = sortFacts(moveFacts(fen, played));
  let winBefore = 50;
  let winAfter = 50;
  if (opts.engine) {
    try {
      const ev = await opts.engine.evaluateMove(fen, played);
      const c = classify(ev.best.cp, ev.played.cp);
      winBefore = c.winBefore;
      winAfter = c.winAfter;
    } catch (e) {
      if (e instanceof EngineSupersededError) throw e;
    }
  }
  const m = marks(fen, played, entry.verdict, facts, entry.best, opts.expected, entry.refutation);
  const arrows = entry.arrows ?? m.arrows;
  const circles = entry.circles ?? m.circles;
  return {
    fen,
    played,
    ...(opts.expected ? { expected: opts.expected } : {}),
    verdict: entry.verdict,
    winBefore,
    winAfter,
    ...(entry.best ? { best: entry.best } : {}),
    ...(entry.refutation ? { refutation: entry.refutation } : {}),
    facts,
    headline: entry.headline,
    bullets: entry.bullets,
    ...(arrows ? { arrows } : {}),
    ...(circles ? { circles } : {}),
    source: 'llm',
  };
}
