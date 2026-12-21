import { afterEach, describe, expect, it, vi } from 'vitest';
import { Chess } from 'chess.js';
import type { CoachEngine, MoveEvaluation } from '../src/coach/engine';
import { EngineSupersededError } from '../src/coach/engine';
import { describeEval, lookupCoachBook, plainMove, reviewMove } from '../src/coach/explain';
import { coachKey, type EngineLine } from '../src/coach/types';

const fenAfter = (...moves: string[]) => {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
};

const line = (san: string, cp: number, extra: Partial<EngineLine> = {}): EngineLine => ({ san, pv: [san], cp, ...extra });

/** Scripted engine: answers evaluateMove from a table keyed by SAN. */
function fakeEngine(best: EngineLine, scores: Record<string, { cp: number; mate?: number; pv?: string[] }>): CoachEngine {
  return {
    analyse: async (fen) => ({ fen, depth: 14, lines: [best] }),
    evaluateMove: async (_fen, san): Promise<MoveEvaluation> => {
      const s = scores[san] ?? { cp: best.cp };
      const pv = s.pv ?? [san];
      return { best, played: { san, pv, cp: s.cp, ...(s.mate !== undefined ? { mate: s.mate } : {}) }, refutation: pv.slice(1, 7), depth: 14 };
    },
  };
}

describe('reviewMove', () => {
  const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4');

  it('calls a hanging queen a blunder, with refutation, best move and circle', async () => {
    const engine = fakeEngine(line('Nf6', -10, { pv: ['Nf6', 'Ng5'] }), { Qg5: { cp: -900, pv: ['Qg5', 'Nxg5', 'Nxg5'] } });
    const r = await reviewMove({ fen, played: 'Qg5', engine });
    expect(r.verdict).toBe('blunder');
    expect(r.source).toBe('template');
    expect(r.headline).toBe('Blunder: your queen on g5 can be taken for free.');
    expect(r.best).toBe('Nf6');
    expect(r.refutation).toEqual(['Nxg5', 'Nxg5']);
    expect(r.arrows).toEqual(['f3g5:red', 'g8f6:green']);
    expect(r.circles).toEqual(['g5:red']);
    expect(r.bullets.length).toBeGreaterThanOrEqual(1);
    expect(r.bullets.length).toBeLessThanOrEqual(4);
    expect(r.bullets.join(' ')).toMatch(/losing/);
    expect(r.bullets.join(' ')).not.toMatch(/-?\d{3}|centipawn|cp/);
    expect(r.facts.map((f) => f.kind)).toContain('hangs');
  });

  it('accepts an equally good alternative and describes the book move', async () => {
    const f = fenAfter('e4', 'e5', 'Nf3', 'Nc6');
    const engine = fakeEngine(line('Bb5', 30), { Bb5: { cp: 30 }, Bc4: { cp: 30 } });
    const r = await reviewMove({ fen: f, played: 'Bc4', expected: 'Bb5', engine });
    expect(r.verdict).toBe('best');
    expect(r.headline).toBe('Good alternative — also fine here');
    expect(r.expected).toBe('Bb5');
    expect(r.arrows).toEqual(['f1b5:green']);
    expect(r.circles).toBeUndefined();
    expect(r.bullets.some((b) => b.includes('book move') && b.includes('bishop from f1 to b5'))).toBe(true);
  });

  it('marks the course move as book', async () => {
    const f = fenAfter('e4', 'e5');
    const r = await reviewMove({ fen: f, played: 'Nf3', expected: 'Nf3', engine: fakeEngine(line('Nf3', 30), {}) });
    expect(r.verdict).toBe('book');
  });

  it('says when a forced mate was missed, and never mentions numbers', async () => {
    const f = fenAfter('e4', 'e5', 'Bc4', 'Nc6');
    const engine = fakeEngine(line('Qh5', 1000, { mate: 3, pv: ['Qh5', 'Nf6', 'Qxf7#'] }), { d3: { cp: 20 } });
    const r = await reviewMove({ fen: f, played: 'd3', expected: 'Qh5', engine });
    expect(r.verdict).toBe('blunder');
    expect(r.headline).toBe('Blunder: you had a forced checkmate here and this move lets it slip.');
    expect(r.facts.map((x) => x.kind)).toContain('misses-mate');
  });

  it('reports an allowed forced mate and caps bullets at four', async () => {
    const f = fenAfter('e4', 'e5', 'Bc4', 'Nc6', 'Qh5');
    const engine = fakeEngine(line('g6', -50), { Nf6: { cp: -1000, mate: -1, pv: ['Nf6', 'Qxf7#'] } });
    const r = await reviewMove({ fen: f, played: 'Nf6', expected: 'g6', engine });
    expect(r.headline).toBe('Blunder: this lets your opponent checkmate you on the very next move.');
    expect(r.bullets.length).toBeLessThanOrEqual(4);
    expect(r.bullets.some((b) => b.includes('checkmate'))).toBe(true);
    expect(r.arrows?.[0]).toBe('h5f7:red');
  });

  it('propagates a superseded search and rejects illegal moves', async () => {
    const stale: CoachEngine = { analyse: async () => Promise.reject(new EngineSupersededError()), evaluateMove: () => Promise.reject(new EngineSupersededError()) };
    await expect(reviewMove({ fen, played: 'Nf6', engine: stale })).rejects.toBeInstanceOf(EngineSupersededError);
    await expect(reviewMove({ fen, played: 'Qa8', engine: stale })).rejects.toThrow();
  });
});

describe('wording helpers', () => {
  it('describes moves without notation', () => {
    expect(plainMove(fenAfter(), 'Nf3')).toBe('knight from g1 to f3');
    expect(plainMove(fenAfter('e4', 'd5'), 'exd5')).toBe('pawn from e4 takes the pawn on d5');
    expect(plainMove(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'), 'O-O')).toBe('castle kingside');
  });

  it('turns scores into words', () => {
    expect(describeEval(10)).toBe('about equal');
    expect(describeEval(-120)).toBe('about a pawn worse');
    expect(describeEval(-300)).toBe('about a piece down');
    expect(describeEval(1000, 3)).toBe('you have a forced checkmate');
  });
});

describe('lookupCoachBook', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('merges a precomputed entry into a review and fills arrows locally', async () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4');
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        [coachKey(fen, 'Qg5')]: { verdict: 'blunder', headline: 'Blunder: the queen is lost.', bullets: ['Nxg5 wins it.'], best: 'Nf6', refutation: ['Nxg5'], v: 1 },
      }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    const r = await lookupCoachBook(fen, 'Qg5', { expected: 'Nf6' });
    expect(r?.source).toBe('llm');
    expect(r?.headline).toBe('Blunder: the queen is lost.');
    expect(r?.arrows).toEqual(['f3g5:red', 'g8f6:green']);
    expect(r?.circles).toEqual(['g5:red']);
    expect(r?.facts.map((f) => f.kind)).toContain('hangs');
    expect(await lookupCoachBook(fen, 'Nf6')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/coach.json');
  });
});
