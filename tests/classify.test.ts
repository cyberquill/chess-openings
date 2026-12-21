import { describe, expect, it } from 'vitest';
import { classify, lossToVerdict, winPercent } from '../src/coach/classify';

describe('classify', () => {
  it('maps centipawns to Lichess winning chances, clamped at ±1000', () => {
    expect(winPercent(0)).toBeCloseTo(50, 5);
    expect(winPercent(100)).toBeCloseTo(59.1, 1);
    expect(winPercent(5000)).toBe(winPercent(1000));
    expect(winPercent(-300) + winPercent(300)).toBeCloseTo(100, 5);
  });

  it('grades loss with the verdict thresholds', () => {
    expect(lossToVerdict(0)).toBe('best');
    expect(lossToVerdict(0.5)).toBe('excellent');
    expect(lossToVerdict(2.9)).toBe('good');
    expect(lossToVerdict(5)).toBe('inaccuracy');
    expect(lossToVerdict(12)).toBe('mistake');
    expect(lossToVerdict(15)).toBe('blunder');
  });

  it('classifies from the mover perspective and never reports negative loss', () => {
    expect(classify(0, -300).verdict).toBe('blunder');
    expect(classify(50, 50).verdict).toBe('best');
    expect(classify(0, 20).loss).toBe(0);
  });
});
