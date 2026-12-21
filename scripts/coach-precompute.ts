/**
 * Precompute LLM narration for every learner-to-move position in the course (lines + tactics).
 *   npm run coach -- [--opening london] [--limit N] [--dry-run] [--prune-only]
 * Entries (and failed-check records) of the processed positions that are no longer candidates are pruned after a complete pass.
 * --prune-only skips evidence and LLM calls: it only computes candidates (engine results come from scripts/.cache) and prunes.
 * Engine and code decide the truth; Circuit only narrates the verified evidence; the checker drops anything unverifiable.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { Chess } from 'chess.js';
import { coachKey } from '../src/coach/types';
import { Engine } from './engine';
import { candidateMoves, ENGINE_DEPTH, ENGINE_MULTIPV, nodeEngineAdapter } from './narrate/candidates';
import { stats } from './narrate/circuit';
import { courseSpots } from './narrate/course';
import { buildEvidence, contextHash } from './narrate/evidence';
import { narrate, type StoredEntry } from './narrate';
import { PROMPT_VERSION } from './narrate/prompt';

const OUT = 'public/coach.json';
const FAILED = 'scripts/.cache/coach-failed.json';
const MAX_IN_FLIGHT = 8;
const SAVE_EVERY = 20;

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);

function writeJson(path: string, data: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data));
  renameSync(tmp, path);
}

const sorted = (b: Record<string, StoredEntry>) => Object.fromEntries(Object.keys(b).sort().map((k) => [k, b[k]]));

async function main(): Promise<void> {
  const opening = arg('opening');
  const limit = arg('limit') ? Number(arg('limit')) : Infinity;
  const dry = flag('dry-run');
  const pruneOnly = flag('prune-only');

  const book: Record<string, StoredEntry> = existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
  const failed: Record<string, { fen: string; played: string; problems: string[] }> = existsSync(FAILED) ? JSON.parse(readFileSync(FAILED, 'utf8')) : {};
  const spots = courseSpots(opening);
  if (!spots.size) throw new Error(opening ? `No learner positions for opening "${opening}"` : 'No learner positions found');

  const eng = new Engine();
  const adapter = nodeEngineAdapter(eng);
  const candidates = new Set<string>();
  let complete = true;
  const counts = { generated: 0, retried: 0, failedCheck: 0, skipped: 0, started: 0, pruned: 0, prunedFailed: 0 };
  let dirty = 0;
  let stopping = false;
  const save = () => {
    if (dry) return;
    writeJson(OUT, sorted(book));
    writeJson(FAILED, failed);
    dirty = 0;
  };
  const stop = async () => {
    stopping = true;
    save();
    await eng.quit();
    process.exit(130);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  const pending = new Set<Promise<void>>();
  const t0 = Date.now();
  console.log(`coach: ${spots.size} learner positions${opening ? ` (${opening})` : ''}, prompt v${PROMPT_VERSION}, engine depth ${ENGINE_DEPTH} x ${ENGINE_MULTIPV}${dry ? ', DRY RUN' : ''}`);

  try {
    outer: for (const [, list] of spots) {
      const fen = list[0].fen;
      if (new Chess(fen).isGameOver()) continue;
      const bookMoves = [...new Set(list.map((s) => s.expected))];
      const root = await eng.analyse(fen, { depth: ENGINE_DEPTH, multipv: ENGINE_MULTIPV });
      // Same book move, course note and engine favourite as when the entry was written, or it is re-narrated.
      const ctx = contextHash(list[0].expected, list[0].note, root.lines[0]?.san);
      for (const played of candidateMoves({ fen, engine: root, book: bookMoves })) {
        if (stopping || (!pruneOnly && counts.started >= limit)) {
          complete = false;
          break outer;
        }
        const key = coachKey(fen, played);
        candidates.add(key);
        if (pruneOnly) continue;
        if (book[key]?.v === PROMPT_VERSION && book[key]?.h === ctx) {
          counts.skipped++;
          continue;
        }
        counts.started++;
        const ev = await buildEvidence({ fen, played, expected: list[0].expected, engine: adapter });
        if (dry) {
          console.log(`\n# ${list[0].openingName} / ${list[0].lineName}: ${played}  [${ev.review.verdict}]\n${JSON.stringify(ev.pack, null, 1)}`);
          continue;
        }
        const job: Promise<void> = narrate(ev)
          .then((out) => {
            const tag = `${list[0].openingId} ${played}`;
            if (out.entry) {
              book[key] = { ...out.entry, h: ctx };
              delete failed[key];
              counts.generated++;
              if (out.attempts > 1) counts.retried++;
              console.log(`  ok   ${tag} → ${out.entry.verdict}${out.attempts > 1 ? ` (after retry: ${out.problems[0]})` : ''}`);
            } else {
              failed[key] = { fen, played, problems: out.problems };
              counts.failedCheck++;
              console.log(`  DROP ${tag}: ${out.problems[0]}`);
            }
            if (++dirty >= SAVE_EVERY) save();
          })
          .finally(() => pending.delete(job));
        pending.add(job);
        if (pending.size >= MAX_IN_FLIGHT) await Promise.race(pending);
      }
    }
    await Promise.all(pending);
    if (complete && !stopping) {
      const processed = new Set(spots.keys());
      const stale = (k: string) => processed.has(k.slice(0, k.lastIndexOf('|'))) && !candidates.has(k);
      for (const k of Object.keys(book).filter(stale)) {
        delete book[k];
        counts.pruned++;
      }
      for (const k of Object.keys(failed).filter(stale)) {
        delete failed[k];
        counts.prunedFailed++;
      }
      dirty++;
    }
  } finally {
    save();
    await eng.quit();
  }

  if (!complete) console.log('coach: pass incomplete (limit or interrupt), nothing pruned');
  else console.log(`coach: pruned ${counts.pruned} stale entries (${counts.prunedFailed} failed-check records)${dry ? ' (dry run, not written)' : ''}`);
  const secs = Math.round((Date.now() - t0) / 1000);
  const avg = stats.calls ? Math.round(stats.totalMs / stats.calls) : 0;
  console.log(
    `\ncoach done in ${secs}s: generated ${counts.generated} (${counts.retried} needed the retry), failed-check ${counts.failedCheck}, skipped ${counts.skipped}; ` +
      `LLM calls ${stats.calls} (avg ${avg} ms, ${stats.retries} HTTP retries, ${stats.failures} failures); engine searches ${eng.searched}; entries in file ${Object.keys(book).length}`,
  );
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
