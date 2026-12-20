/** Engine evaluation: precomputed book for guide positions, lichess cloud eval for anything else. No live local engine. */
export interface Eval {
  /** Centipawns from White's view, or undefined when `mate` is set. */
  cp?: number;
  mate?: number;
  depth: number;
}

const cache = new Map<string, Promise<Eval | null>>();
/** Checkmate already on the board (see scripts/build-evals.ts). */
const MATED = 100000;

type Entry = [number] | [null, number];
let book: Promise<Record<string, Entry>> | undefined;
/** Precomputed evals for every position in the guide; loaded once, lazily. */
function loadBook(): Promise<Record<string, Entry>> {
  book ??= fetch(`${import.meta.env.BASE_URL}evals.json`)
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return book;
}
const KEY = 'co.eval';
export const evalOn = (): boolean => localStorage.getItem(KEY) !== 'off';
export const setEval = (on: boolean): void => localStorage.setItem(KEY, on ? 'on' : 'off');

export function cloudEval(fen: string): Promise<Eval | null> {
  const key = fen.split(' ').slice(0, 4).join(' ');
  let p = cache.get(key);
  if (!p) {
    p = loadBook().then((b) => {
      const e = b[key];
      if (e) return e[0] === null ? { mate: e[1], depth: 0 } : { cp: e[0], depth: 0 };
      return remote(fen);
    });
    // Do not cache misses forever: lichess may rate-limit (429) or not know the position yet.
    p.then((v) => v === null && setTimeout(() => cache.delete(key), 30_000));
    cache.set(key, p);
  }
  return p;
}

/** Positions outside the guide (learner's own moves): lichess cloud eval, which costs no local CPU. */
async function remote(fen: string): Promise<Eval | null> {
  try {
    const r = await fetch(`https://lichess.org/api/cloud-eval?fen=${encodeURIComponent(fen)}`);
    if (!r.ok) return null;
    const j = (await r.json()) as { depth: number; pvs: { cp?: number; mate?: number }[] };
    const pv = j.pvs?.[0];
    return pv ? { cp: pv.cp, mate: pv.mate, depth: j.depth } : null;
  } catch {
    return null;
  }
}

/** White's share of the bar, 0..1 (chess.com-style sigmoid). */
export function whiteShare(e: Eval): number {
  if (e.mate !== undefined) return e.mate > 0 ? 1 : 0;
  if (Math.abs(e.cp ?? 0) >= MATED) return (e.cp ?? 0) > 0 ? 1 : 0;
  const cp = Math.max(-1000, Math.min(1000, e.cp ?? 0));
  return 1 / (1 + Math.exp(-0.004 * cp));
}

export function evalLabel(e: Eval): string {
  if (e.mate !== undefined) return `M${Math.abs(e.mate)}`;
  if (Math.abs(e.cp ?? 0) >= MATED) return '#';
  const v = Math.abs((e.cp ?? 0) / 100);
  return v.toFixed(1);
}
