/**
 * Coach contract: shared by the browser coach, the build-time audit, and the LLM precompute.
 *
 * Principle (borrowed from Lucidfish): the engine and deterministic code decide what is TRUE;
 * templates or an LLM only put verified facts into words; LLM text is fact-checked before it ships.
 *
 * Evaluations are ALWAYS from the perspective of the side to move at the root of the search,
 * in centipawns, clamped to ±1000; mate scores map to ±1000.
 */

/** chess.com-style move verdicts, graded by lost winning chances (Lichess method). */
export type Verdict = 'book' | 'best' | 'excellent' | 'good' | 'inaccuracy' | 'mistake' | 'blunder';

/**
 * Upper bounds (exclusive) of winning-chance points lost by the mover, per verdict.
 * Lichess uses 5 / 10 / 15 for inaccuracy / mistake / blunder; we add finer grades below 5.
 * loss < 1 → excellent, < 3 → good, < 5 → (still good, soft-accept boundary), < 10 → inaccuracy, < 15 → mistake, else blunder.
 */
export const VERDICT_THRESHOLDS = { excellent: 1, good: 5, inaccuracy: 10, mistake: 15 } as const;

/** A learner move that loses less than this many winning-chance points is soft-accepted (Chessable-style). */
export const SOFT_ACCEPT_LOSS = 3;

export interface EngineLine {
  /** First move of the line, SAN in the root position. */
  san: string;
  /** Principal variation, SAN, starting with `san`. At most 8 plies. */
  pv: string[];
  /** Score for the side to move at the root (centipawns, clamped ±1000; mate = ±1000). */
  cp: number;
  /** Signed mate distance for the side to move at the root, if a forced mate was found. */
  mate?: number;
}

export interface EngineResult {
  fen: string;
  depth: number;
  /** MultiPV lines, best first. */
  lines: EngineLine[];
}

/** One verified fact about a move or position. `text` is a short plain-English fragment. */
export interface Fact {
  kind:
    | 'hangs' // a piece of the mover can be captured with material gain for the opponent (SEE < 0)
    | 'wins-material' // the move wins material by force (SEE > 0)
    | 'fork'
    | 'pin'
    | 'skewer'
    | 'mate-threat' // move allows the opponent a mate in one
    | 'allows-mate' // engine finds a forced mate for the opponent after this move
    | 'misses-mate' // mover had a forced mate and did not play it
    | 'check'
    | 'undeveloped' // in the opening: moves a pawn/piece instead of developing
    | 'moved-twice' // in the opening: same piece moved again before development is complete
    | 'early-queen'
    | 'king-safety' // loses castling rights, weakens pawn cover in front of castled king
    | 'centre' // gives up / claims central control
    | 'blocks-piece' // e.g. pawn move that locks in own bishop
    | 'pawn-structure' // creates doubled / isolated pawn
    | 'other';
  /** Which side the fact is about. */
  side: 'w' | 'b';
  /** Squares the fact refers to (for arrows/circles). */
  squares?: string[];
  text: string;
}

/** Everything the coach knows about a learner move (usually one that differs from the expected one). */
export interface MoveReview {
  /** Position before the move (FEN). */
  fen: string;
  /** Move the learner played (SAN). */
  played: string;
  /** Move the course expects here (book move), if any. */
  expected?: string;
  verdict: Verdict;
  /** Winning chances (0-100) for the mover before (best play) and after the played move. */
  winBefore: number;
  winAfter: number;
  /** Engine's best move for the mover in `fen` (SAN). */
  best?: string;
  /** Best play after `played`, SAN starting from the position after `played` (opponent moves first). */
  refutation?: string[];
  facts: Fact[];
  /** Short headline, e.g. "Mistake: this leaves your knight undefended." */
  headline: string;
  /** 1-4 plain-English bullets explaining why. */
  bullets: string[];
  /** Arrows/circles to draw, same string format as content marks ("g1f3:red", "f7:yellow"). */
  arrows?: string[];
  circles?: string[];
  /** Where the explanation text came from. */
  source: 'template' | 'llm';
}

/** Entry in public/coach.json, keyed by coachKey(fen, playedSan). */
export interface CoachEntry {
  verdict: Verdict;
  headline: string;
  bullets: string[];
  arrows?: string[];
  circles?: string[];
  refutation?: string[];
  best?: string;
  /** Prompt version stamp so stale entries can be regenerated. */
  v: number;
}

export type CoachBook = Record<string, CoachEntry>;

/** First 4 FEN fields: placement, side to move, castling, en passant (move counters ignored). */
export const fenKey = (fen: string): string => fen.split(' ').slice(0, 4).join(' ');
export const coachKey = (fen: string, san: string): string => `${fenKey(fen)}|${san}`;
