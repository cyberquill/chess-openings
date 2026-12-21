import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { OPENINGS } from '../src/data';
import type { Fact } from '../src/coach/types';
import { moveFacts, positionFacts } from '../src/coach/facts';

const fenAfter = (...moves: string[]) => {
  const c = new Chess();
  for (const m of moves) c.move(m);
  return c.fen();
};
const kinds = (facts: Fact[]) => facts.map((f) => f.kind);
const find = (facts: Fact[], kind: Fact['kind']) => facts.find((f) => f.kind === kind);

describe('moveFacts', () => {
  it('flags e3 locking in the c1 bishop before it is developed (London)', () => {
    const facts = moveFacts(fenAfter('d4', 'd5'), 'e3');
    const f = find(facts, 'blocks-piece');
    expect(f?.side).toBe('w');
    expect(f?.squares).toEqual(['e3', 'c1']);
    expect(find(moveFacts(fenAfter('d4', 'd5', 'Bf4', 'Nf6'), 'e3'), 'blocks-piece')).toBeUndefined();
  });

  it('flags a queen that can simply be taken', () => {
    // After 3.Bc4 the black queen steps to g5 where the f3 knight captures it for free.
    const facts = moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4'), 'Qg5');
    const f = find(facts, 'hangs');
    expect(f?.squares).toEqual(['g5', 'f3']);
    expect(f?.text).toBe('your queen on g5 can be taken for free');
  });

  it('does not flag a defended piece or an even recapture', () => {
    expect(kinds(moveFacts(fenAfter('e4', 'd5'), 'exd5'))).not.toContain('hangs');
    expect(kinds(moveFacts(fenAfter('e4', 'd5', 'exd5'), 'Qxd5'))).not.toContain('hangs');
    expect(kinds(moveFacts(fenAfter('e4', 'e5'), 'Nf3'))).not.toContain('hangs');
  });

  it('flags a knight that a pawn can take', () => {
    // 1.Nf3 e5?: the pawn is fine; but 1.Nf3 e5 2.Nxe5 Nc6 ... use a direct position: white knight lands on d5 next to a black e6 pawn.
    const fen = 'rnbqkbnr/pppp1ppp/4p3/8/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 0 2';
    const f = find(moveFacts(fen, 'Nd5'), 'hangs');
    expect(f?.squares).toEqual(['d5', 'e6']);
    expect(f?.text).toContain('can be taken by a pawn');
  });

  it('flags a move that allows mate in one (Scholar\'s mate)', () => {
    const facts = moveFacts(fenAfter('e4', 'e5', 'Bc4', 'Nc6', 'Qh5'), 'Nf6');
    const f = find(facts, 'mate-threat');
    expect(f?.side).toBe('b');
    expect(f?.squares).toEqual(['h5', 'f7']);
    expect(kinds(moveFacts(fenAfter('e4', 'e5', 'Bc4', 'Nc6', 'Qh5'), 'g6'))).not.toContain('mate-threat');
  });

  it('flags a knight fork of king and rook', () => {
    const facts = moveFacts('r3k3/8/8/3N4/8/8/8/4K3 w - - 0 20', 'Nc7+');
    const f = find(facts, 'fork');
    expect(f?.squares).toEqual(['c7', 'a8', 'e8']);
    expect(kinds(facts)).toContain('check');
    expect(f?.text).toBe('your knight on c7 attacks the rook and the king at the same time');
  });

  it('does not call it a fork when the forking piece can be captured', () => {
    // The black queen covers c7, so Nc7+ just loses the knight.
    const facts = moveFacts('r2qk3/8/8/3N4/8/8/8/4K3 w - - 0 20', 'Nc7+');
    expect(kinds(facts)).not.toContain('fork');
  });

  it('reports pins created and suffered', () => {
    const fen = fenAfter('d4', 'd5', 'c4', 'e6', 'Nc3');
    expect(find(moveFacts(fen, 'Bb4'), 'pin')).toMatchObject({ side: 'w', squares: ['b4', 'c3', 'e1'] });
    // The d7 pawn blocks the line, so Bb5 does not pin the c6 knight.
    expect(find(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Bb5'), 'pin')).toBeUndefined();
    // Moving the e2 pawn away leaves the e2... a rook on e8 pins our bishop on e2 only once the e-file is open.
    const suffered = moveFacts('4r1k1/8/8/8/8/8/3PB3/4K3 w - - 0 30', 'd4');
    expect(find(suffered, 'pin')).toBeUndefined();
    const own = moveFacts('4r1k1/8/8/8/8/2N5/4P3/4K3 w - - 0 30', 'Ne4');
    expect(find(own, 'pin')).toBeUndefined();
    const exposes = moveFacts('4r1k1/8/8/8/8/8/4B3/3K4 w - - 0 30', 'Ke1');
    expect(find(exposes, 'pin')).toMatchObject({ side: 'w', squares: ['e8', 'e2', 'e1'] });
  });

  it('says a pinned knight cannot move but a pinned rook that can slide or capture is only tied down', () => {
    const knight = find(moveFacts(fenAfter('d4', 'd5', 'c4', 'e6', 'Nc3'), 'Bb4'), 'pin');
    expect(knight?.text).toContain('pins their knight on c3 to their king, so it cannot move');
    const created = find(moveFacts('4k3/8/8/4r3/8/8/8/R5K1 w - - 0 30', 'Re1'), 'pin');
    expect(created?.text).toContain('pins their rook on e5 to their king, so it is tied down: moving it would expose the king');
    const suffered = find(moveFacts('4r1k1/8/8/8/8/8/4R3/3K4 w - - 0 30', 'Ke1'), 'pin');
    expect(suffered?.text).toContain('is pinned to your king by their rook, so it is tied down: moving it would expose the king');
  });

  it('treats the capturing piece standing en prise as an exchange, not a free piece (QGD Bxf6)', () => {
    const fen = fenAfter('d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7');
    expect(kinds(moveFacts(fen, 'Bxf6'))).not.toContain('hangs');
    // The recapture wins more than the capture took: still reported.
    expect(find(moveFacts('4k3/8/2p5/3p4/8/8/3Q4/4K3 w - - 0 1', 'Qxd5'), 'hangs')?.text).toContain('can be taken by a pawn');
  });

  it('reports opening heuristics', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6');
    expect(kinds(moveFacts(fen, 'Qe2'))).not.toContain('early-queen');
    expect(kinds(moveFacts(fenAfter('e4', 'e5'), 'Qf3'))).toContain('early-queen');
    expect(find(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Ng5'), 'moved-twice')).toBeDefined();
    expect(kinds(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Bc4'))).not.toContain('moved-twice');
    expect(kinds(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Ke2'))).toContain('king-safety');
    expect(kinds(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'), 'O-O'))).not.toContain('king-safety');
    expect(find(moveFacts(fenAfter('d4', 'd5', 'c4'), 'dxc4'), 'centre')).toBeDefined();
    expect(find(moveFacts(fenAfter('e4', 'd5'), 'exd5'), 'centre')).toBeUndefined();
  });

  it('reports doubled pawns', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'd3', 'Nf6', 'Nbd2', 'Bd6', 'Nc4');
    expect(find(moveFacts(fen, 'Bc7'), 'pawn-structure')).toBeUndefined();
    const doubled = moveFacts('4k3/8/8/8/1p6/2P5/1P6/4K3 w - - 0 20', 'cxb4');
    expect(find(doubled, 'pawn-structure')?.text).toContain('doubles');
  });

  it('gives no facts for an illegal move', () => {
    expect(moveFacts(fenAfter('e4'), 'Qh5')).toEqual([]);
  });
});

describe('positionFacts', () => {
  it('reports the threat of mate in one', () => {
    const fen = fenAfter('e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6');
    expect(kinds(positionFacts(fen))).toContain('mate-threat');
    expect(positionFacts(fen)[0].side).toBe('b');
  });

  it('reports what the opponent threatens when it is our turn', () => {
    // White to move; the threats of the other side (Black) are computed by passing the turn.
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nd4');
    const threats = positionFacts(fen, 'b');
    expect(threats.every((f) => f.side === 'w')).toBe(true);
  });

  it('skips a pending recapture of the piece that just captured, but not a real loss', () => {
    const before = fenAfter('d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7');
    const c = new Chess(before);
    const m = c.move('Bxf6');
    expect(kinds(positionFacts(c.fen(), 'b'))).toContain('hangs');
    expect(kinds(positionFacts(c.fen(), 'b', m))).not.toContain('hangs');
    const c2 = new Chess('4k3/8/2p5/3p4/8/8/3Q4/4K3 w - - 0 1');
    const m2 = c2.move('Qxd5');
    expect(kinds(positionFacts(c2.fen(), 'b', m2))).toContain('hangs');
  });

  it('flags a free capture available to the side to move', () => {
    const fen = fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Qg5');
    const f = positionFacts(fen).find((x) => x.kind === 'hangs');
    expect(f?.squares).toEqual(['g5', 'f3']);
    expect(f?.side).toBe('b');
  });
});

describe('no false alarms on book lines', () => {
  // Opening gambits (c4 in the Queen's Gambit) legitimately offer a pawn, so only London is strict about pawns.
  it('learner moves of every main line never hang a piece or allow mate', () => {
    let checked = 0;
    for (const o of OPENINGS) {
      const c = new Chess();
      o.mainLine.moves.forEach((step, i) => {
        const learner = (o.side === 'white') === (i % 2 === 0);
        if (learner) {
          const bad = moveFacts(c.fen(), step.san).filter((f) => (f.kind === 'hangs' && (o.id === 'london' || !f.text.includes(' pawn '))) || f.kind === 'mate-threat');
          expect(bad, `${o.id} ply ${i + 1} ${step.san}`).toEqual([]);
          checked++;
        }
        c.move(step.san);
      });
    }
    expect(checked).toBeGreaterThan(40);
  });
});

const NEGATIVE: Fact['kind'][] = ['hangs', 'mate-threat', 'moved-twice', 'early-queen', 'king-safety', 'blocks-piece', 'centre', 'pawn-structure'];

/** Every learner move of every book line (main lines and deviations), with the position it is played from. */
function learnerMoves() {
  const out: { id: string; ply: number; san: string; fen: string; color: 'w' | 'b' }[] = [];
  for (const o of OPENINGS) {
    for (const line of [o.mainLine, ...(o.deviations ?? [])]) {
      const c = new Chess();
      line.moves.forEach((step, i) => {
        if ((o.side === 'white') === (i % 2 === 0)) out.push({ id: o.id, ply: i + 1, san: step.san, fen: c.fen(), color: o.side === 'white' ? 'w' : 'b' });
        c.move(step.san);
      });
    }
  }
  return out;
}
const bookMoves = (id: string, ply: number, san: string) => learnerMoves().filter((m) => m.id === id && m.ply === ply && m.san === san);

describe('precision on book moves', () => {
  it('stays almost silent about the learner across every book line', () => {
    const moves = learnerMoves();
    const noisy = moves.flatMap((m) => moveFacts(m.fen, m.san).filter((f) => NEGATIVE.includes(f.kind) && f.side === m.color).map((f) => `${m.id} ply${m.ply} ${m.san}: ${f.kind}`));
    expect(moves.length).toBeGreaterThan(200);
    expect(noisy.length, noisy.join('\n')).toBeLessThanOrEqual(3);
  });

  it('never calls an offered or poisoned pawn "free"', () => {
    for (const [id, ply, san] of [['queens-gambit', 3, 'c4'], ['queens-gambit', 5, 'Nc3'], ['london', 9, 'Nc3'], ['scotch', 13, 'Nb5'], ['scotch', 15, 'bxc3']] as const) {
      const found = bookMoves(id, ply, san);
      expect(found.length, `${id} ply${ply} ${san} should exist`).toBeGreaterThan(0);
      for (const m of found) expect(kinds(moveFacts(m.fen, san)), `${id} ply${ply} ${san}`).not.toContain('hangs');
    }
    expect(kinds(moveFacts(fenAfter('d4', 'd5'), 'c4'))).not.toContain('hangs');
    expect(kinds(moveFacts(fenAfter('d4', 'd5', 'Nc3'), 'e5'))).not.toContain('hangs');
  });

  it('does not say a developed-side pawn locks the bishop in book structures', () => {
    expect(kinds(moveFacts(fenAfter('d4', 'd5', 'c4'), 'e6'))).not.toContain('blocks-piece');
    expect(kinds(moveFacts(fenAfter('d4', 'd5', 'Nf3', 'Nf6'), 'e3'))).not.toContain('blocks-piece');
    expect(kinds(moveFacts(fenAfter('d4', 'd5', 'Bf4', 'Nf6', 'e3'), 'e6'))).not.toContain('blocks-piece');
    expect(kinds(moveFacts(fenAfter('d4', 'd5'), 'e3'))).toContain('blocks-piece');
  });

  it('only flags a repeated piece move when three or more minors are still at home', () => {
    expect(kinds(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6'), 'Ng5'))).not.toContain('moved-twice');
    expect(kinds(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6'), 'Ng5'))).toContain('moved-twice');
    // A knight attacked by a pawn retreating is not "moving twice".
    expect(kinds(moveFacts(fenAfter('Nf3', 'd5', 'Ne5', 'f6'), 'Nf3'))).not.toContain('moved-twice');
    expect(kinds(moveFacts(fenAfter('Nf3', 'd5', 'Ne5', 'e6'), 'Nf3'))).toContain('moved-twice');
  });

  it('only flags an early queen before move 6 and not when it grabs something or checks', () => {
    expect(kinds(moveFacts(fenAfter('e4', 'e5'), 'Qh5'))).not.toContain('early-queen'); // attacks the loose e5 pawn
    expect(kinds(moveFacts(fenAfter('e4', 'e5'), 'Qf3'))).toContain('early-queen');
    expect(kinds(moveFacts(fenAfter('e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6', 'd3', 'Be7'), 'Qe2'))).not.toContain('early-queen');
    expect(kinds(moveFacts(fenAfter('e4', 'f5'), 'Qh5'))).not.toContain('early-queen'); // gives check
  });

  it('does not report doubled or isolated pawns for normal captures', () => {
    // cxd4 / dxe5 towards the centre, and bxc3 taking a piece
    expect(kinds(moveFacts('rnbqkbnr/pppp1ppp/8/4p3/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 2', 'exd4'))).not.toContain('pawn-structure');
    expect(kinds(moveFacts('rnbqkbnr/ppp2ppp/8/3pp3/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3', 'dxe5'))).not.toContain('pawn-structure');
    // taking a piece with the b-pawn leaves the a-pawn alone but that is just a recapture
    expect(kinds(moveFacts('4k3/8/8/8/8/2n5/PP6/4K3 w - - 0 20', 'bxc3'))).not.toContain('pawn-structure');
  });
});
