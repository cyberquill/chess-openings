/** Optional live narration from the local `npm run coach:serve` proxy. Browser-safe, holds no secrets, never throws. */
import type { CoachEntry, Verdict } from './types';

const SERVER = 'http://127.0.0.1:8791';
const PROBE_TIMEOUT_MS = 500;
const NARRATE_TIMEOUT_MS = 15_000;
const VERDICTS: ReadonlySet<string> = new Set<Verdict>(['book', 'best', 'excellent', 'good', 'inaccuracy', 'mistake', 'blunder']);

let available: Promise<boolean> | undefined;
const cache = new Map<string, CoachEntry | null>();

async function timedFetch(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctl.signal });
  } finally {
    clearTimeout(t);
  }
}

/** Probed once per page session; a failed probe is remembered. */
function serverUp(): Promise<boolean> {
  available ??= timedFetch(`${SERVER}/health`, {}, PROBE_TIMEOUT_MS)
    .then(async (r) => r.ok && ((await r.json()) as { ok?: boolean }).ok === true)
    .catch(() => false);
  return available;
}

function isEntry(x: unknown): x is CoachEntry {
  const e = x as Partial<CoachEntry> | null;
  return (
    !!e &&
    typeof e.verdict === 'string' &&
    VERDICTS.has(e.verdict) &&
    typeof e.headline === 'string' &&
    Array.isArray(e.bullets) &&
    e.bullets.length > 0 &&
    e.bullets.every((b) => typeof b === 'string') &&
    typeof e.v === 'number'
  );
}

/** Narration for a move that is not in coach.json, or null when the local proxy is not running or fails. */
export async function liveNarrate(fen: string, played: string, expected?: string): Promise<CoachEntry | null> {
  try {
    if (!(await serverUp())) return null;
    const key = `${fen}|${played}|${expected ?? ''}`;
    if (cache.has(key)) return cache.get(key) ?? null;
    const res = await timedFetch(
      `${SERVER}/narrate`,
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ fen, played, ...(expected ? { expected } : {}) }) },
      NARRATE_TIMEOUT_MS,
    );
    if (!res.ok) return null;
    const body: unknown = await res.json();
    const entry = isEntry(body) ? body : null;
    cache.set(key, entry);
    return entry;
  } catch {
    return null;
  }
}
