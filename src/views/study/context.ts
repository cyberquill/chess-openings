import type { Move } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Board } from '../../board/board';
import type { EvalBar } from '../../board/evalbar';
import type { Marks, Opening } from '../../data/types';

export interface StudyContext {
  opening: Opening;
  board: Board;
  evalbar: EvalBar;
  /** Show a position on the board + update the eval bar. */
  show(fen: string, lastMove?: Move, marks?: Marks | DrawShape[]): void;
  /** Animate a move + update the eval bar. */
  play(move: Move, fenAfter: string, marks?: Marks | DrawShape[]): void;
  /** Update the URL query without re-rendering (deep links). */
  setQuery(q: Record<string, string | undefined>): void;
  query: URLSearchParams;
}

export interface Tab {
  mount(panel: HTMLElement): void;
  unmount(): void;
  /** Return true if handled. */
  onKey?(e: KeyboardEvent): boolean;
}
