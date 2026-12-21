import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess, SQUARES, type Move, type Square } from 'chess.js';
import type { Marks } from '../data/types';
import { playSound } from './sound';

export type Orientation = 'white' | 'black';

/** Converts content marks ("g1f3:red", "f7") to chessground shapes. */
export function marksToShapes(m: Marks | undefined): DrawShape[] {
  if (!m) return [];
  const shapes: DrawShape[] = [];
  for (const a of m.arrows ?? []) {
    const [sq, brush = 'green'] = a.split(':');
    shapes.push({ orig: sq.slice(0, 2) as Key, dest: sq.slice(2, 4) as Key, brush });
  }
  for (const c of m.circles ?? []) {
    const [sq, brush = 'green'] = c.split(':');
    shapes.push({ orig: sq as Key, brush });
  }
  return shapes;
}

export function legalDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const s of SQUARES) {
    const ms = chess.moves({ square: s, verbose: true });
    if (ms.length) dests.set(s, ms.map((m) => m.to));
  }
  return dests;
}

/** Check detection that tolerates teaching FENs chess.js rejects (e.g. an empty board). */
function inCheck(fen: string): boolean {
  try {
    return new Chess(fen).inCheck();
  } catch {
    return false;
  }
}

const colorOf = (fen: string): Orientation => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

export interface BoardOptions {
  orientation?: Orientation;
  coordinates?: boolean;
  /** Small, non-interactive thumbnail. */
  mini?: boolean;
}

/**
 * Host element that redraws its chessground the moment it is attached. Boards are built detached
 * (views assemble DOM trees first), and chessground otherwise sizes itself only on the next
 * ResizeObserver tick, leaving a 0px board for a frame.
 */
class BoardHost extends HTMLElement {
  board?: Board;
  connectedCallback(): void {
    this.board?.cg.redrawAll();
  }
}
if (!customElements.get('co-board')) customElements.define('co-board', BoardHost);

/** Thin wrapper over chessground with chess.js legality. */
export class Board {
  readonly el: HTMLElement;
  readonly cg: Api;
  private onUserMove?: (m: Move) => void;
  private chess?: Chess;

  constructor(opts: BoardOptions = {}) {
    const host = document.createElement('co-board') as BoardHost;
    this.el = host;
    this.el.className = `board ${opts.mini ? 'board--mini' : ''}`;
    const inner = document.createElement('div');
    inner.className = 'board__cg';
    this.el.appendChild(inner);
    this.cg = Chessground(inner, {
      orientation: opts.orientation ?? 'white',
      coordinates: opts.coordinates ?? !opts.mini,
      viewOnly: !!opts.mini,
      animation: { enabled: !opts.mini, duration: 220 },
      highlight: { lastMove: true, check: true },
      movable: { free: false, color: undefined, showDests: true },
      premovable: { enabled: false },
      draggable: { enabled: !opts.mini, showGhost: true },
      drawable: { enabled: !opts.mini, visible: true, defaultSnapToValidMove: true },
      disableContextMenu: true,
    });
    host.board = this;
  }

  /** Show a position. Disables user input until `allowMoves` is called. */
  show(fen: string, lastMove?: Move, marks?: Marks | DrawShape[]): void {
    const check = inCheck(fen);
    this.cg.set({
      fen,
      turnColor: colorOf(fen),
      lastMove: lastMove ? [lastMove.from as Key, lastMove.to as Key] : undefined,
      check: check ? colorOf(fen) : false,
      movable: { color: undefined, dests: new Map() },
    });
    this.setMarks(marks);
    this.chess = undefined;
    delete this.el.dataset.awaiting;
  }

  setMarks(marks?: Marks | DrawShape[]): void {
    // Boards are built detached; bounds memoised before layout are 0x0 and yield NaN arrow coords.
    this.cg.state.dom.bounds.clear();
    this.cg.setShapes([]);
    this.cg.setAutoShapes(Array.isArray(marks) ? marks : marksToShapes(marks));
  }

  /** Let the user move pieces for the side to move in `fen`. `onMove` receives the legal move. */
  allowMoves(fen: string, onMove: (m: Move) => void): void {
    this.chess = new Chess(fen);
    this.onUserMove = onMove;
    this.el.dataset.awaiting = fen;
    const color = colorOf(fen);
    this.cg.set({
      turnColor: color,
      movable: {
        color,
        dests: legalDests(this.chess),
        events: { after: (from, to) => this.handleMove(from, to) },
      },
    });
  }

  private handleMove(from: Key, to: Key): void {
    if (!this.chess || !this.onUserMove) return;
    const piece = this.chess.get(from as Square);
    const promo = piece?.type === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined;
    let move: Move;
    try {
      move = this.chess.move({ from, to, promotion: promo });
    } catch {
      return;
    }
    this.cg.set({ movable: { color: undefined, dests: new Map() } });
    delete this.el.dataset.awaiting;
    this.onUserMove(move);
  }

  /** Animate a move from the current position (caller guarantees legality). */
  play(move: Move, fenAfter: string, marks?: Marks | DrawShape[], sound = true): void {
    this.cg.move(move.from as Key, move.to as Key);
    // Sync castling / en passant / promotion and check state with the authoritative FEN.
    this.show(fenAfter, move, marks);
    if (sound) playSound(move);
  }

  /** Scrolls the board into view if a button below it (stacked mobile layout) pushed it off-screen. */
  reveal(): void {
    this.el.scrollIntoView({ block: 'nearest' });
  }

  flip(): void {
    this.cg.toggleOrientation();
  }

  get orientation(): Orientation {
    return this.cg.state.orientation;
  }

  set orientation(o: Orientation) {
    this.cg.set({ orientation: o });
  }

  /** Brief red flash on a square (wrong move). */
  flash(sq: string): void {
    this.cg.setAutoShapes([{ orig: sq as Key, brush: 'red' }]);
  }

  destroy(): void {
    this.cg.destroy();
  }
}
