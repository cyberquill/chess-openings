import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import type { CoachEngine, MoveEvaluation } from '../src/coach/engine';
import type { EngineLine } from '../src/coach/types';
import { checkNarration } from '../scripts/narrate/check';
import { buildEvidence, contextHash } from '../scripts/narrate/evidence';
import { narrate, trimBullets } from '../scripts/narrate';
import { PROMPT_VERSION } from '../scripts/narrate/prompt';

const fen = (() => {
  const c = new Chess();
  c.move('d4');
  c.move('d5');
  return c.fen();
})();

const best: EngineLine = { san: 'Bf4', pv: ['Bf4', 'Nf6', 'e3', 'e6'], cp: 30 };

function fakeEngine(playedCp: number): CoachEngine {
  return {
    analyse: async (f) => ({ fen: f, depth: 14, lines: [best] }),
    evaluateMove: async (_f, san): Promise<MoveEvaluation> => {
      if (san === 'Bf4') return { best, played: best, refutation: best.pv.slice(1), depth: 14 };
      const pv = [san, 'Bf5', 'Nf3', 'e6'];
      return { best, played: { san, pv, cp: playedCp }, refutation: pv.slice(1), depth: 14 };
    },
  };
}

describe('buildEvidence', () => {
  it('describes the move, the book move, the course note and the opponent reply in words', async () => {
    const ev = await buildEvidence({ fen, played: 'e3', expected: 'Bf4', engine: fakeEngine(-90) });
    expect(ev.mover).toBe('w');
    expect(ev.review.verdict).toBe('mistake');
    expect(ev.pack.you).toBe('White');
    expect(ev.pack.opening).toBe('London System');
    expect(ev.pack.yourMove).toBe('pawn from e2 to e3');
    expect(ev.pack.bookMove?.move).toBe('bishop from c1 to f4');
    expect(ev.pack.bookMove?.["Course note (author's words, not verified)"]).toContain('Bishop out first');
    expect(ev.pack.engineView.bestMove).toBe('bishop from c1 to f4');
    expect(ev.pack.opponentBestReply?.[0]).toBe('Black: bishop from c8 to f5');
    expect((ev.pack.factsAboutYourMove ?? []).join(' ')).toContain('shuts in your bishop on c1');
    expect(ev.squares.has('c1') && ev.squares.has('f5')).toBe(true);
    expect(ev.squares.has('a8')).toBe(false);
    expect(JSON.stringify(ev.pack)).not.toMatch(/\d{2,}|%/);
  });
});

describe('checkNarration', () => {
  const good = {
    headline: 'Mistake: this shuts in your bishop',
    bullets: [
      'Your pawn on e3 blocks the bishop on c1 before it gets out.',
      'Your opponent can happily develop the bishop from c8 to f5.',
      'The course plays the bishop from c1 to f4 first.',
    ],
  };

  it('accepts a grounded narration', async () => {
    const ev = await buildEvidence({ fen, played: 'e3', expected: 'Bf4', engine: fakeEngine(-90) });
    expect(checkNarration(ev, good)).toEqual([]);
  });

  it('rejects notation, numbers, unknown squares, false piece claims, bad tone and long bullets', async () => {
    const ev = await buildEvidence({ fen, played: 'e3', expected: 'Bf4', engine: fakeEngine(-90) });
    const bad = (bullets: string[], headline = good.headline) => checkNarration(ev, { headline, bullets });
    expect(bad(['Play Bf4 instead, it is better.'])).toEqual([expect.stringContaining('notation')]);
    expect(bad(['You lose about 12 percent of your chances.'])).toEqual([expect.stringContaining('Numbers')]);
    expect(bad(['Step back before ...e5 hits it.']).join()).toContain('dots');
    expect(bad(['Your knight on c3 is well placed.']).join()).toMatch(/not in the evidence: c3/);
    expect(bad(['Your knight on c1 is stuck.']).join()).toContain('False claim');
    expect(bad(['Your bishop on c1 is stuck.'])).toEqual([]);
    expect(bad(['Your opponent takes the knight for free.']).join()).toContain('no capture of a knight');
    expect(bad(good.bullets, 'Great move, well played').join()).toContain('sounds positive');
    expect(bad(['a', 'b', 'c', 'd', 'e']).join()).toContain('at most 4 bullets');
    expect(bad([Array(22).fill('word').join(' ')])).toEqual([]);
    expect(bad([Array(25).fill('word').join(' ')]).join()).toContain('too long');
  });

  it('lets a move sequence follow a verified line only', async () => {
    const ev = await buildEvidence({ fen, played: 'e3', expected: 'Bf4', engine: fakeEngine(-90) });
    const bad = (b: string) => checkNarration(ev, { headline: good.headline, bullets: [b] });
    expect(bad('Your opponent plays the bishop from c8 to f5, then your knight from g1 to f3.')).toEqual([]);
    expect(bad('Then your opponent plays the bishop from c8 to f5.')).toEqual([]);
    expect(bad('Your knight from g1 to f3, then the bishop from c8 to f5 is the wrong order.').join()).toContain('sequence');
    expect(bad('If they take the pawn on d4 your bishop on c1 is stuck.').join()).toContain('sequence');
  });

  it('rejects a negative headline for a good verdict', async () => {
    const ev = await buildEvidence({ fen, played: 'e3', expected: 'Bf4', engine: fakeEngine(25) });
    expect(ev.review.verdict).not.toMatch(/inaccuracy|mistake|blunder/);
    expect(checkNarration(ev, { headline: 'A terrible mistake', bullets: ['Your pawn on e3 is fine.'] }).join()).toContain('sounds negative');
  });
});

describe('trimBullets and context hash', () => {
  it('drops the last non-course bullet beyond four, keeping the course bullet', () => {
    const t = trimBullets({ headline: 'h', bullets: ['a', 'b', 'c', 'The course plays X because Y', 'e'] });
    expect(t.bullets).toEqual(['a', 'b', 'c', 'The course plays X because Y']);
    expect(trimBullets({ headline: 'h', bullets: ['a', 'The course plays X', 'c', 'd', 'e'] }).bullets).toEqual(['a', 'The course plays X', 'c', 'd']);
  });

  it('changes when the book move, the course note or the engine favourite changes', () => {
    const base = contextHash('Bf4', 'note', 'Bf4');
    expect(contextHash('Bf4', 'note', 'Bf4')).toBe(base);
    expect(contextHash('Nf3', 'note', 'Bf4')).not.toBe(base);
    expect(contextHash('Bf4', 'new note', 'Bf4')).not.toBe(base);
    expect(contextHash('Bf4', 'note', 'Nf3')).not.toBe(base);
    expect(contextHash('Bf4', undefined, 'Bf4')).not.toBe(base);
  });

  it('stamps the entry with version and context hash', async () => {
    const ev = await buildEvidence({ fen, played: 'e3', expected: 'Bf4', engine: fakeEngine(-90) });
    const out = await narrate(ev, async () => ({ headline: 'Mistake: the bishop is shut in', bullets: ['Your pawn on e3 blocks the bishop on c1.'] }));
    expect(out.entry?.h).toBe(ev.ctx);
  });
});

describe('narrate', () => {
  it('retries once with the problems, then drops what still fails', async () => {
    const ev = await buildEvidence({ fen, played: 'e3', expected: 'Bf4', engine: fakeEngine(-90) });
    const calls: (string[] | undefined)[] = [];
    const fixed = await narrate(ev, async (_e, retry) => {
      calls.push(retry?.problems);
      return retry ? { headline: 'Mistake: the bishop is shut in', bullets: ['Your pawn on e3 blocks the bishop on c1.'] } : { headline: 'Mistake', bullets: ['Play Bf4.'] };
    });
    expect(fixed.entry?.headline).toBe('Mistake: the bishop is shut in');
    expect(fixed.entry?.v).toBe(PROMPT_VERSION);
    expect(fixed.attempts).toBe(2);
    expect(calls[1]?.[0]).toContain('notation');

    const dropped = await narrate(ev, async () => ({ headline: 'Mistake', bullets: ['Play Bf4.'] }));
    expect(dropped.entry).toBeNull();
  });
});
