/** Evidence → LLM → fact-check → (one retry) → CoachEntry, or null when the narration cannot be verified. */
import type { CoachEntry } from '../../src/coach/types';
import { checkNarration, MAX_BULLETS } from './check';
import { chatJson } from './circuit';
import type { Evidence } from './evidence';
import { OUTPUT_SCHEMA, PROMPT_VERSION, SYSTEM_PROMPT, userPrompt, type Narration } from './prompt';

export interface NarrateOutcome {
  entry: StoredEntry | null;
  /** LLM calls made (1 = passed first time, 2 = needed the retry or failed it). */
  attempts: number;
  /** Fact-check problems of the last rejected attempt (empty when the first attempt passed). */
  problems: string[];
}

export type Narrator = (ev: Evidence, retry?: { previous: Narration; problems: string[] }) => Promise<Narration>;

export const circuitNarrator: Narrator = (ev, retry) =>
  chatJson<Narration>({ system: SYSTEM_PROMPT, user: userPrompt(ev, retry), schemaName: 'coach_narration', schema: OUTPUT_SCHEMA });

/** Stored entries carry the evidence context hash so changed course content triggers re-narration (extra field, not in the contract type). */
export type StoredEntry = CoachEntry & { h?: string };

/** Over-long answers lose their last bullet that is not about the course move, instead of failing. */
export function trimBullets(n: Narration, max = MAX_BULLETS): Narration {
  const bullets = [...(Array.isArray(n.bullets) ? n.bullets : [])];
  while (bullets.length > max) {
    let drop = bullets.length - 1;
    while (drop > 0 && /\bcourse\b/i.test(bullets[drop])) drop--;
    bullets.splice(drop, 1);
  }
  return { ...n, bullets };
}

export function toEntry(ev: Evidence, n: Narration): StoredEntry {
  const r = ev.review;
  return {
    verdict: r.verdict,
    headline: n.headline.trim(),
    bullets: n.bullets.map((b) => b.trim()),
    ...(r.arrows?.length ? { arrows: r.arrows } : {}),
    ...(r.circles?.length ? { circles: r.circles } : {}),
    ...(r.refutation?.length ? { refutation: r.refutation } : {}),
    ...(r.best ? { best: r.best } : {}),
    v: PROMPT_VERSION,
    h: ev.ctx,
  };
}

const msg = (e: unknown) => (e instanceof Error ? e.message : 'error');

export async function narrate(ev: Evidence, narrator: Narrator = circuitNarrator): Promise<NarrateOutcome> {
  let first: Narration;
  try {
    first = trimBullets(await narrator(ev));
  } catch (e) {
    return { entry: null, attempts: 1, problems: [`LLM call failed: ${msg(e)}`] };
  }
  const p1 = checkNarration(ev, first);
  if (!p1.length) return { entry: toEntry(ev, first), attempts: 1, problems: [] };
  try {
    const second = trimBullets(await narrator(ev, { previous: first, problems: p1 }));
    const p2 = checkNarration(ev, second);
    return p2.length ? { entry: null, attempts: 2, problems: p2 } : { entry: toEntry(ev, second), attempts: 2, problems: p1 };
  } catch (e) {
    return { entry: null, attempts: 2, problems: [...p1, `LLM retry failed: ${msg(e)}`] };
  }
}
