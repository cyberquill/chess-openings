# Stockfish audit

- Engine depth 18, MultiPV 3, 1 thread, run took 0 s (cache makes re-runs near-instant)
- Learner moves: WARN at ≥3 pts winning-chance loss, FAIL at ≥5 pts (inaccuracy or worse)
- Exemption: a learner move that is part of the opening’s defining moves (`opening.defining`, played from the start) is never WARNed; it is listed as INFO because teaching the opening is the point (e.g. 1...d5 in the Scandinavian)
- Opponent moves: INFO only; NOTE when they lose ≥10 pts (check that the note teaches how to punish it)
- Puzzles: FAIL unless the solution is engine best and unique by winning chances: mate, OR 2nd best has ≥15 pts lower winning chances, OR it is the only move keeping the learner ≥85%; WARN if the end is not ≥ +1.50
- Teaching positions: INFO; WARN if the opening’s side is worse than −1.00
- Model games are skipped. Evals are in pawns from the mover’s view unless stated. Full data: `docs/audit.json`

| Opening | Side | Items | FAIL | WARN | NOTE |
|---|---|---:|---:|---:|---:|
| London System | white | 68 | 0 | 0 | 1 |
| King's Indian Defense | black | 67 | 0 | 0 | 0 |
| Italian Game | white | 61 | 0 | 0 | 1 |
| Caro-Kann Defense | black | 67 | 0 | 0 | 0 |
| Scotch Game | white | 59 | 0 | 0 | 0 |
| Scandinavian Defense | black | 54 | 0 | 0 | 1 |
| Queen's Gambit | white | 69 | 0 | 0 | 0 |
| Queen's Gambit Declined | black | 65 | 0 | 0 | 0 |
| **Total** | | 510 | 0 | 0 | 3 |

## London System (white)

### NOTE
- **NOTE** Early ...Qb6 hitting b2 · `5...Qxb2` (opponent) — mistake, loses 14.2 pts — opponent blunder: does the note teach how to punish it?
  - best -0.06 → played -1.65 (mover's view)
  - engine: **a6** (-0.06), **c4** (-0.17)
  - line: a6 dxc5 Qxc5 Be2

### Teaching positions (INFO)
- Placement: The London pyramid with knight on e5: +0.02 for white
- Placement: Setup against the King’s Indian: +0.10 for white
- Pawn break: Central break: e3-e4: +0.27 for white
- Pawn break: Kingside push: f3-f4 behind the knight: -0.30 for white

## King's Indian Defense (black)

### Teaching positions (INFO)
- Placement: The KID setup (do this every game): -0.59 for black
- Placement: Closed centre: pieces for the kingside attack: -0.78 for black
- Pawn break: The e5 strike: -0.59 for black
- Pawn break: The f5 break (closed centre): -0.66 for black
- Pawn break: The pawn storm (f4 + g5): -0.66 for black

No findings.

## Italian Game (white)

### NOTE
- **NOTE** Blackburne Shilling trap (3...Nd4) · `3...Nd4` (opponent) — mistake, loses 11.1 pts — opponent blunder: does the note teach how to punish it?
  - best -0.12 → played -1.35 (mover's view)
  - engine: **Bc5** (-0.12), **Nf6** (-0.13)
  - line: Bc5 d3 Nf6 Nc3

### Teaching positions (INFO)
- Placement: Ideal Italian setup: +0.14 for white
- Pawn break: The d-pawn break (prepared): +0.20 for white
- Pawn break: The fast d-pawn break: +0.13 for white

## Caro-Kann Defense (black)

### Teaching positions (INFO)
- Placement: Classical: ideal setup: -0.28 for black
- Placement: Advance: bishop outside the chain: -0.20 for black
- Pawn break: The c5 break (Classical): -0.28 for black
- Pawn break: The c5 break (Advance): -0.46 for black
- Pawn break: The e5 break (Two Knights): -0.31 for black

No findings.

## Scotch Game (white)

### Teaching positions (INFO)
- Placement: Ideal setup in the Mieses: +0.00 for white
- Placement: Setup against 4...Bc5: +0.13 for white
- Pawn break: The d-pawn break on move three: +0.27 for white
- Pawn break: The e-pawn push to e5: +0.03 for white
- Pawn break: The c-pawn push to c4: -0.06 for white

No findings.

## Scandinavian Defense (black)

### NOTE
- **NOTE** 2.Nc3 (protect e4) · `2.Nc3` (opponent) — mistake, loses 10.2 pts — opponent blunder: does the note teach how to punish it?
  - best +0.68 → played -0.43 (mover's view)
  - engine: **exd5** (+0.68), **e5** (-0.06)
  - line: exd5 Qxd5 Nc3 Qd6

### Defining moves the engine would change (INFO, exempt)
- **INFO** Main Line (3.Nc3 Qa5) · `1...d5` (learner) — good, loses 3.5 pts — defining move of the opening (exempt: teach-the-opening)
  - best -0.30 → played -0.68 (mover's view)
  - engine: **e6** (-0.30), **c5** (-0.37)
  - line: e6 d4 d5 Nc3
  - also in: 3.Nf3 (no early knight c3); Advance (2.e5); 2.Nc3 (protect e4)

### Teaching positions (INFO)
- Placement: Main line: ideal setup: -0.51 for black
- Pawn break: The c5 break: -0.38 for black
- Pawn break: The e5 break: -0.32 for black

## Queen's Gambit (white)

### Teaching positions (INFO)
- Placement: Ideal setup for the minority attack: +0.34 for white
- Pawn break: Minority attack: b4-b5: +0.30 for white
- Pawn break: Central break: e3-e4: +0.30 for white

No findings.

## Queen's Gambit Declined (black)

### Teaching positions (INFO)
- Placement: Ideal setup in the Tartakower: -0.10 for black
- Pawn break: The c5 break: -0.04 for black
- Pawn break: The e5 break (Capablanca's freeing idea): -0.40 for black

No findings.
