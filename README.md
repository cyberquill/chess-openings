# Chess openings guide

Interactive opening repertoire for 800–1000 Elo players who can't read chess notation yet. Styled like chess.com.

**Live:** https://cyberquill.github.io/chess-openings/

## Repertoire

| First move | As White | As Black |
| --- | --- | --- |
| **1.d4** | London System (primary) · Queen's Gambit | King's Indian (primary) · Queen's Gambit Declined |
| **1.e4** | Italian Game (primary) · Scotch Game | Caro-Kann (primary) · Scandinavian |

Learning path, self-paced. An opening counts as learned at 80%: lines practised without mistakes plus puzzles solved.

1. **Your 1.d4 game**: London + King's Indian
2. **Your 1.e4 game**: Italian + Caro-Kann (completes the primary repertoire)
3. **Open alternatives**: Scotch + Scandinavian
4. **Queen's Gambit structures**: Queen's Gambit + QGD

## Each opening has four tabs

- **Lines**: main line + 3 common deviations
  - *Learn*: step through the moves with arrows, a plain-English description of each move, and a "how to read this move" decoder.
  - *Practice*: play your side from memory, with hints. A clean run marks the line as learned.
- **Ideas**: ideal piece placement, pawn breaks, plans, common mistakes.
- **Tactics**: puzzles on the traps typical of the opening, each checked with Stockfish.
- **Model game**: a master game from the lichess masters database, paused at key moments.

## Coach: "why not my move?"

Play any move you like. The coach explains why it works or doesn't:

- **Practice:** a different move gets a chess.com-style verdict card (Best, Good, Inaccuracy, Mistake, Blunder). It explains why, says what the book move does, and has buttons: *Show refutation*, *Try again* and *Explore from here*. Good alternatives are soft-accepted (Chessable-style) and don't count as mistakes.
- **Learn:** move a piece off the line to open a **What if?** sandbox. The engine replies, every one of your moves gets a card, and *Back to the line* returns you to the course.
- **Tactics:** a wrong move gets an explanation of why it fails.

How it stays truthful (approach borrowed from [Lucidfish](https://github.com/s4mstruthers/Lucidfish)):

- The engine and deterministic board checks decide what is true: hanging pieces, forks, pins, mate threats, development habits. Verdicts come from lost winning chances (Lichess's method).
- **AI narration** (`public/coach.json`, about 1,700 likely deviations) is written ahead of time by an LLM that sees only verified evidence. A checker rejects any notation, numbers, wrong piece positions, invented captures or move sequences not in the engine line, and allows one retry; otherwise the template text is used.
- **Anything else** is explained instantly in the browser by Stockfish lite (WASM, 1.7 MB, single thread). It loads only on your first off-book move and stops when idle.
- **Optional live narration:** run `npm run coach:serve` locally (127.0.0.1:8791). The site then uses it for moves not covered by `coach.json`. It needs your own Circuit credentials, read from a local env file only; they never go into the repo or the site.

## Content is engine-verified

`npm run audit` checks every course move, puzzle and teaching position with Stockfish. It runs at depth 18, niced, on 1 thread, with results cached. The report is in [docs/audit.md](docs/audit.md).

- **Learner moves** must not lose 5 or more points of winning chances.
- **Puzzles** must have a unique winning first move.
- **Opponent blunders** must be explained in the notes.
- **Current status:** 0 FAIL, 0 WARN.

Also included: a notation primer (square-finding trainer, piece letters, symbols), an eval bar, move sounds, and progress saved in localStorage.

**Eval bar, no live engine.** Every position in the guide is analysed once at build time (`npm run evals` runs Stockfish at depth 14 on 1 thread, and is incremental). The results ship as `public/evals.json` (about 9 KB gzipped). Positions you reach by leaving the book fall back to lichess cloud eval. The browser never runs an engine.

## Develop

```bash
npm install
npm run dev        # http://localhost:5173
npm test           # content validation: every move, puzzle and game is legal (chess.js)
npm run e2e        # Playwright, desktop + mobile
npm run build
npm run evals      # after editing content: re-analyse new positions (needs `stockfish` on PATH)
npm run audit      # Stockfish audit of all content -> docs/audit.md
npm run coach      # regenerate AI narration for changed positions (needs Circuit creds locally)
```

Content lives in `src/data/openings/<id>.ts`. The schema and authoring rules are in `src/data/types.ts`.

Deployment: pushing to `main` builds and publishes to GitHub Pages (`.github/workflows/pages.yml`).

## Credits

- Board: [chessground](https://github.com/lichess-org/chessground) (lichess), GPL-3.0. This project is GPL-3.0-or-later for that reason.
- Rules: [chess.js](https://github.com/jhlywa/chess.js), BSD-2-Clause.
- Pieces: cburnett set (via chessground).
- Games and engine eval: [lichess.org](https://lichess.org) open APIs.
