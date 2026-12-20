import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { OPENINGS, ORDER, STAGES, cell, familyOf } from '../src/data';
import type { Line, Marks, Opening } from '../src/data/types';

const SQ = /^[a-h][1-8]$/;
const BRUSHES = new Set(['green', 'red', 'blue', 'yellow']);

function play(moves: string[], start?: string): Chess {
  const c = start ? new Chess(start) : new Chess();
  for (const san of moves) {
    try {
      c.move(san);
    } catch {
      throw new Error(`Illegal move "${san}" after: ${c.history().join(' ') || '(start)'} [${c.fen()}]`);
    }
  }
  return c;
}

const split = (s: string) => s.trim().split(/\s+/).filter(Boolean);

function checkMarks(m: Marks, where: string) {
  for (const a of m.arrows ?? []) {
    const [sq, brush] = a.split(':');
    expect(sq, `${where} arrow ${a}`).toMatch(/^[a-h][1-8][a-h][1-8]$/);
    if (brush) expect(BRUSHES.has(brush), `${where} arrow brush ${a}`).toBe(true);
  }
  for (const c of m.circles ?? []) {
    const [sq, brush] = c.split(':');
    expect(sq, `${where} circle ${c}`).toMatch(SQ);
    if (brush) expect(BRUSHES.has(brush), `${where} circle brush ${c}`).toBe(true);
  }
}

function checkLine(o: Opening, line: Line, where: string) {
  const sans = line.moves.map((s) => s.san);
  play(sans);
  line.moves.forEach((s, i) => checkMarks(s, `${where} ply ${i + 1}`));
  const defining = split(o.defining);
  // Every line must start with the opening's defining moves (Black openings may deviate at White's choice).
  const prefix = Math.min(defining.length, sans.length);
  if (where.endsWith('mainLine')) expect(sans.slice(0, prefix), `${where} starts with defining`).toEqual(defining.slice(0, prefix));
}

describe('opening content', () => {
  it('has all eight openings', () => {
    expect(OPENINGS.map((o) => o.id)).toEqual([...ORDER]);
  });

  it('has exactly one primary and one secondary per side × pawn family', () => {
    for (const side of ['white', 'black'] as const)
      for (const fam of ['d4', 'e4'] as const) {
        const os = cell(side, fam);
        expect(os.map((o) => o.priority), `${side} ${fam}`).toEqual(['primary', 'secondary']);
      }
  });

  it('pairs one White opening with one Black defence of the same family per stage', () => {
    for (const st of STAGES) {
      const os = OPENINGS.filter((o) => o.stage === st.stage);
      expect(os.map((o) => o.side).sort(), `stage ${st.stage}`).toEqual(['black', 'white']);
      expect(new Set(os.map(familyOf)).size, `stage ${st.stage} family`).toBe(1);
    }
  });

  for (const o of OPENINGS) {
    describe(o.name, () => {
      it('defining moves are legal', () => {
        play(split(o.defining));
      });

      it('main line is legal, annotated, 10-16 plies', () => {
        checkLine(o, o.mainLine, `${o.id} mainLine`);
        expect(o.mainLine.moves.length).toBeGreaterThanOrEqual(10);
        expect(o.mainLine.moves.length).toBeLessThanOrEqual(16);
        for (const [i, s] of o.mainLine.moves.entries()) expect(s.note, `${o.id} mainLine ply ${i + 1} note`).toBeTruthy();
      });

      it('has exactly three legal deviations', () => {
        expect(o.deviations).toHaveLength(3);
        for (const d of o.deviations) checkLine(o, d, `${o.id} deviation ${d.id}`);
        const ids = new Set([o.mainLine.id, ...o.deviations.map((d) => d.id)]);
        expect(ids.size).toBe(4);
      });

      it('teaching positions are legal', () => {
        for (const p of [...o.placement, ...o.pawnBreaks]) {
          expect(Boolean(p.moves) !== Boolean(p.fen), `${o.id} ${p.title}: moves xor fen`).toBe(true);
          if (p.moves) play(split(p.moves));
          else new Chess(p.fen!);
          checkMarks(p, `${o.id} ${p.title}`);
        }
        expect(o.placement.length).toBeGreaterThanOrEqual(1);
        expect(o.pawnBreaks.length).toBeGreaterThanOrEqual(1);
      });

      it('tactics are legal and end in the claimed position', () => {
        expect(o.tactics.length).toBeGreaterThanOrEqual(3);
        for (const t of o.tactics) {
          expect(Boolean(t.moves) !== Boolean(t.fen), `${o.id} ${t.title}: moves xor fen`).toBe(true);
          const setup = t.moves ? play(split(t.moves)) : new Chess(t.fen!);
          expect(t.solution.length, `${o.id} ${t.title} solution`).toBeGreaterThan(0);
          expect(t.solution.length % 2, `${o.id} ${t.title}: solution must end on the learner's move`).toBe(1);
          play(t.solution, setup.fen());
        }
      });

      it('model game is legal and moments are in range', () => {
        const g = play(split(o.modelGame.moves));
        const plies = g.history().length;
        expect(o.modelGame.moments.length).toBeGreaterThanOrEqual(4);
        for (const m of o.modelGame.moments) {
          expect(m.ply).toBeGreaterThanOrEqual(1);
          expect(m.ply).toBeLessThanOrEqual(plies);
          checkMarks(m, `${o.id} model game ply ${m.ply}`);
        }
      });

    });
  }
});
