/**
 * Content schema for the opening guide.
 *
 * Authoring conventions:
 * - Moves are SAN (`e4`, `Nf3`, `O-O`, `exd5`, `Bxf7+`). They are validated by chess.js in tests.
 * - `arrows` use `"<from><to>"` with an optional brush: `"g1f3"`, `"c4f7:red"`.
 * - `circles` use `"<square>"` with an optional brush: `"f7"`, `"e5:yellow"`.
 * - Brushes: green (good / our plan), red (threat / danger), blue (alternative), yellow (key square).
 * - Text is short bullet fragments, not prose. Explain *why*, in plain English, for an 800-1000 Elo player
 *   who cannot read notation (say "knight", "bishop", "the f7 pawn"; avoid SAN inside text where possible).
 */

export type Side = 'white' | 'black';
export type Stage = 1 | 2 | 3 | 4;
/** Pawn family: which first move the opening is built on (White) or answers (Black). */
export type Family = 'd4' | 'e4';
export type Style = 'Open' | 'Tactical' | 'Positional' | 'Strategic' | 'System' | 'Solid' | 'Counterattacking' | 'Dynamic' | 'Aggressive' | 'Flexible' | 'Attacking';

export interface Marks {
  /** e.g. ["g1f3", "c4f7:red"] */
  arrows?: string[];
  /** e.g. ["f7:red", "e5"] */
  circles?: string[];
}

export interface Step extends Marks {
  san: string;
  /** One short sentence: what the move does / why. Shown after the move is played. */
  note?: string;
}

export interface Line {
  id: string;
  /** e.g. "Two Knights Defense (3...Nf6)" */
  name: string;
  /** 1-3 bullets: what the opponent is trying, how we respond. */
  summary?: string[];
  /** Full line from the initial position. Notes only needed on moves after the branch point. */
  moves: Step[];
}

/** A static teaching position (piece placement, pawn break). Provide `moves` (SAN from start) OR `fen`. */
export interface Position extends Marks {
  title: string;
  moves?: string;
  fen?: string;
  bullets: string[];
}

export interface Tactic {
  title: string;
  /** Setup position: SAN moves from the initial position (preferred) or a FEN. */
  moves?: string;
  fen?: string;
  /** Moves the learner must find, alternating learner / opponent replies. The learner moves first. */
  solution: string[];
  hint: string;
  /** 1-3 bullets explaining the idea once solved. */
  explain: string[];
}

export interface Moment extends Marks {
  /** 1-based ply index into the game: ply 1 = White's first move, ply 2 = Black's first move. */
  ply: number;
  note: string;
}

export interface ModelGame {
  white: string;
  black: string;
  event: string;
  year: number;
  result: '1-0' | '0-1' | '1/2-1/2';
  /** Full game in SAN, space separated, no move numbers. */
  moves: string;
  /** 2-4 bullets: why this game is worth studying. */
  summary: string[];
  /** 4-8 key moments to stop at. */
  moments: Moment[];
  /** Where the game score was sourced (e.g. lichess masters database URL). */
  source?: string;
}

export interface Opening {
  id: string;
  name: string;
  side: Side;
  /** Which first move by White this defends against (Black openings only). */
  against?: '1.e4' | '1.d4';
  eco: string;
  styles: Style[];
  priority: 'primary' | 'secondary';
  /** Self-paced learning stage (see STAGES in src/data/index.ts). */
  stage: Stage;
  /** One-line hook for cards. */
  tagline: string;
  /** Moves that define the opening, SAN space separated. */
  defining: string;
  /** 3-5 bullets: why play it. */
  why: string[];
  /** 3-5 bullets: the overall plan after the opening. */
  plans: string[];
  /** 3-5 bullets: typical beginner mistakes in this opening. */
  mistakes: string[];
  /** Main line, 5-8 full moves (10-16 plies), every move annotated. */
  mainLine: Line;
  /** Exactly 3 common opponent deviations. */
  deviations: Line[];
  /** 1-2 positions showing ideal piece placement. */
  placement: Position[];
  /** 1-3 positions showing typical pawn breaks. */
  pawnBreaks: Position[];
  /** 3-5 tactical motifs, as solvable puzzles. */
  tactics: Tactic[];
  modelGame: ModelGame;
}
