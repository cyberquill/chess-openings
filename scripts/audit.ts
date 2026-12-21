/**
 * Stockfish audit of the course content (Phase A).
 * Usage: npm run audit   (AUDIT_DEPTH overrides depth 18; incremental thanks to scripts/.cache/engine.json)
 * Writes docs/audit.md (human) and docs/audit.json (machine-readable).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { Chess } from 'chess.js';
import { OPENINGS } from '../src/data';
import type { Line, Opening } from '../src/data/types';
import { classify, winPercent } from '../src/coach/classify';
import { fenKey, type EngineLine, type EngineResult, type Verdict } from '../src/coach/types';
import { Engine } from './engine';

const DEPTH = Number(process.env.AUDIT_DEPTH ?? 18);
const MULTIPV = 3;
const LEARNER_WARN_LOSS = 3;
const LEARNER_FAIL_VERDICTS: Verdict[] = ['inaccuracy', 'mistake', 'blunder'];
const OPPONENT_BLUNDER_LOSS = 10;
const PUZZLE_UNIQUE_WIN_GAP = 15;
const PUZZLE_STILL_WINNING = 85;
const FINAL_CLEARLY_BETTER_CP = 150;
const PLACEMENT_WORSE_CP = -100;

type Severity = 'FAIL' | 'WARN' | 'NOTE' | 'INFO' | 'OK';
type Kind = 'line' | 'puzzle' | 'position';

interface Item {
  severity: Severity;
  opening: string;
  kind: Kind;
  /** Line name, puzzle title or position title. */
  where: string;
  /** e.g. "4.Bf4" or "4...Nf6". */
  label: string;
  san: string;
  side?: 'learner' | 'opponent';
  fen: string;
  verdict?: Verdict;
  loss?: number;
  bestCp?: number;
  playedCp?: number;
  best: EngineLine[];
  flags: string[];
  message: string;
  alsoIn: string[];
}

const split = (s: string) => s.trim().split(/\s+/).filter(Boolean);

function label(fen: string, san: string): string {
  const [, turn, , , , num] = fen.split(' ');
  return turn === 'w' ? `${num}.${san}` : `${num}...${san}`;
}

function terminalCp(fen: string): number | null {
  const c = new Chess(fen);
  if (!c.isGameOver()) return null;
  return c.isCheckmate() ? -1000 : 0;
}

interface Ply {
  fenBefore: string;
  fenAfter: string;
  san: string;
  mover: 'w' | 'b';
}

function walk(sans: string[], start?: string): { plies: Ply[]; error?: string } {
  const c = start ? new Chess(start) : new Chess();
  const plies: Ply[] = [];
  for (const s of sans) {
    const fenBefore = c.fen();
    const mover = c.turn();
    let m;
    try {
      m = c.move(s);
    } catch {
      return { plies, error: `illegal move "${s}" at ${label(fenBefore, s)}` };
    }
    plies.push({ fenBefore, fenAfter: c.fen(), san: m.san, mover });
  }
  return { plies };
}

function setupFen(t: { moves?: string; fen?: string }): string {
  if (t.fen) return t.fen;
  const c = new Chess();
  for (const s of split(t.moves ?? '')) c.move(s);
  return c.fen();
}

// ---------- Phase 1: gather every position that needs a search ----------

function collect(): Map<string, string> {
  const need = new Map<string, string>();
  const add = (fen: string) => {
    if (terminalCp(fen) === null) need.set(fenKey(fen), fen);
  };
  for (const o of OPENINGS) {
    for (const l of [o.mainLine, ...o.deviations]) {
      const { plies } = walk(l.moves.map((m) => m.san));
      for (const p of plies) add(p.fenBefore);
      if (plies.length) add(plies[plies.length - 1].fenAfter);
    }
    for (const t of o.tactics) {
      const start = setupFen(t);
      const { plies } = walk(t.solution, start);
      plies.forEach((p, i) => i % 2 === 0 && add(p.fenBefore));
      add(plies.length ? plies[plies.length - 1].fenAfter : start);
    }
    for (const p of [...o.placement, ...o.pawnBreaks]) add(p.fen ?? setupFen(p));
  }
  return need;
}

// ---------- Phase 2: judge ----------

/** True when the moves played so far in this line are exactly a prefix of `opening.defining`. */
function isDefining(o: Opening, plies: Ply[], p: Ply): boolean {
  const defining = split(o.defining);
  const upTo = plies.slice(0, plies.indexOf(p) + 1).map((x) => x.san);
  return upTo.length <= defining.length && upTo.every((s, i) => s === defining[i]);
}

async function auditLine(eng: Engine, o: Opening, line: Line, seen: Map<string, Item>, out: Item[]): Promise<void> {
  const { plies, error } = walk(line.moves.map((m) => m.san));
  const learner = o.side === 'white' ? 'w' : 'b';
  if (error) {
    out.push({ severity: 'FAIL', opening: o.id, kind: 'line', where: line.name, label: '-', san: '-', fen: '', best: [], flags: ['illegal'], message: error, alsoIn: [] });
  }
  for (const p of plies) {
    const key = `${fenKey(p.fenBefore)}|${p.san}`;
    const dup = seen.get(key);
    if (dup) {
      if (!dup.alsoIn.includes(line.name) && dup.where !== line.name) dup.alsoIn.push(line.name);
      continue;
    }
    const root = await eng.analyse(p.fenBefore, { depth: DEPTH, multipv: MULTIPV });
    const bestCp = root.lines[0].cp;
    const hit = root.lines.find((l) => l.san === p.san);
    let playedCp: number;
    if (hit) playedCp = hit.cp;
    else {
      const t = terminalCp(p.fenAfter);
      playedCp = t !== null ? -t : -(await eng.analyse(p.fenAfter, { depth: DEPTH, multipv: MULTIPV })).lines[0].cp;
    }
    const c = classify(bestCp, playedCp);
    const isLearner = p.mover === learner;
    const flags: string[] = [];
    let severity: Severity = isLearner ? 'OK' : 'INFO';
    let message = `${c.verdict}, loses ${c.loss.toFixed(1)} pts`;
    if (isLearner) {
      if (LEARNER_FAIL_VERDICTS.includes(c.verdict)) (severity = 'FAIL'), flags.push(`learner-${c.verdict}`);
      else if (c.loss >= LEARNER_WARN_LOSS) {
        // Defining moves are what the opening is *about*, so the engine's preference is expected there.
        if (isDefining(o, plies, p)) (severity = 'INFO'), flags.push('defining-move'), (message += ' — defining move of the opening (exempt: teach-the-opening)');
        else (severity = 'WARN'), flags.push('learner-loss>=3');
      }
    } else if (c.loss >= OPPONENT_BLUNDER_LOSS) {
      severity = 'NOTE';
      flags.push('opponent-blunder');
      message += ' — opponent blunder: does the note teach how to punish it?';
    }
    const item: Item = { severity, opening: o.id, kind: 'line', where: line.name, label: label(p.fenBefore, p.san), san: p.san, side: isLearner ? 'learner' : 'opponent', fen: p.fenBefore, verdict: c.verdict, loss: c.loss, bestCp, playedCp, best: root.lines, flags, message, alsoIn: [] };
    seen.set(key, item);
    out.push(item);
  }
}

function fin(cp: number, mate?: number): string {
  return mate !== undefined ? `#${mate}` : `${cp >= 0 ? '+' : ''}${(cp / 100).toFixed(2)}`;
}

async function auditPuzzle(eng: Engine, o: Opening, t: Opening['tactics'][number], out: Item[]): Promise<void> {
  const start = setupFen(t);
  const learner = new Chess(start).turn();
  const { plies, error } = walk(t.solution, start);
  const base = { opening: o.id, kind: 'puzzle' as const, where: t.title, alsoIn: [] };
  if (error) {
    out.push({ ...base, severity: 'FAIL', label: '-', san: '-', fen: start, best: [], flags: ['illegal'], message: error });
    return;
  }
  for (let i = 0; i < plies.length; i += 2) {
    const p = plies[i];
    const root: EngineResult = await eng.analyse(p.fenBefore, { depth: DEPTH, multipv: MULTIPV });
    const [top, second] = root.lines;
    const sol = root.lines.find((l) => l.san === p.san);
    const flags: string[] = [];
    let severity: Severity = 'OK';
    let message = '';
    const topMates = top.mate !== undefined && top.mate > 0;
    if (top.san !== p.san) {
      const bothMate = topMates && sol?.mate !== undefined && sol.mate > 0;
      if (bothMate) (severity = 'WARN'), flags.push('slower-mate'), (message = `solution mates in ${sol!.mate} but engine mates in ${top.mate} with ${top.san}`);
      else (severity = 'FAIL'), flags.push('not-best'), (message = `solution is not engine best (best ${top.san} ${fin(top.cp, top.mate)}${sol ? `, solution ${fin(sol.cp, sol.mate)}` : ', solution outside top 3'})`);
    } else {
      const winTop = winPercent(top.cp);
      const winSecond = second ? winPercent(second.cp) : 0;
      const gap = winTop - winSecond;
      const onlyWinning = winTop >= PUZZLE_STILL_WINNING && winSecond < PUZZLE_STILL_WINNING;
      if (!(topMates || gap >= PUZZLE_UNIQUE_WIN_GAP || onlyWinning)) {
        severity = 'FAIL';
        flags.push('not-unique');
        message = `solution is best but not clearly: ${second.san} (${fin(second.cp, second.mate)}) keeps ${winSecond.toFixed(1)}% vs ${winTop.toFixed(1)}% winning chances`;
      } else message = topMates ? `forced mate in ${top.mate}` : `unique: 2nd best keeps ${winSecond.toFixed(1)}% vs ${winTop.toFixed(1)}% winning chances`;
    }
    out.push({ ...base, severity, label: label(p.fenBefore, p.san), san: p.san, side: 'learner', fen: p.fenBefore, bestCp: top.cp, best: root.lines, flags, message, alsoIn: [] });
  }
  const last = plies.length ? plies[plies.length - 1].fenAfter : start;
  const term = terminalCp(last);
  let cp: number;
  let best: EngineLine[] = [];
  if (term !== null) cp = new Chess(last).turn() === learner ? term : -term;
  else {
    const r = await eng.analyse(last, { depth: DEPTH, multipv: MULTIPV });
    best = r.lines;
    cp = new Chess(last).turn() === learner ? r.lines[0].cp : -r.lines[0].cp;
  }
  const ok = cp >= FINAL_CLEARLY_BETTER_CP;
  out.push({ ...base, severity: ok ? 'OK' : 'WARN', label: 'final', san: plies.length ? plies[plies.length - 1].san : '-', fen: last, bestCp: cp, best, flags: ok ? [] : ['final-not-clearly-better'], message: `final position ${fin(cp)} for the learner${ok ? '' : ' — not clearly better'}`, alsoIn: [] });
}

async function auditPosition(eng: Engine, o: Opening, p: Opening['placement'][number], group: string, out: Item[]): Promise<void> {
  const fen = p.fen ?? setupFen(p);
  const r = await eng.analyse(fen, { depth: DEPTH, multipv: MULTIPV });
  const white = new Chess(fen).turn() === 'w';
  const side = r.lines[0].cp * (white ? 1 : -1);
  const mine = o.side === 'white' ? side : -side;
  const bad = mine < PLACEMENT_WORSE_CP;
  out.push({ severity: bad ? 'WARN' : 'INFO', opening: o.id, kind: 'position', where: `${group}: ${p.title}`, label: '-', san: '-', fen, bestCp: mine, best: r.lines, flags: bad ? ['side-worse'] : [], message: `${fin(mine)} for ${o.side}${bad ? ` — ${o.side} is worse than ${PLACEMENT_WORSE_CP / 100}` : ''}`, alsoIn: [] });
}

// ---------- Report ----------

function lineText(l: EngineLine): string {
  return `**${l.san}** (${fin(l.cp, l.mate)})`;
}

function bullet(i: Item): string {
  const head = `- **${i.severity}** ${i.where} · ${i.label === '-' ? '' : `\`${i.label}\` `}${i.side ? `(${i.side}) ` : ''}— ${i.message}`;
  const extra: string[] = [];
  if (i.loss !== undefined && i.bestCp !== undefined && i.playedCp !== undefined) extra.push(`best ${fin(i.bestCp)} → played ${fin(i.playedCp)} (mover's view)`);
  if (i.best.length) {
    extra.push(`engine: ${i.best.slice(0, 2).map(lineText).join(', ')}`);
    extra.push(`line: ${i.best[0].pv.slice(0, 4).join(' ')}`);
  }
  if (i.alsoIn.length) extra.push(`also in: ${i.alsoIn.join('; ')}`);
  return [head, ...extra.map((e) => `  - ${e}`)].join('\n');
}

function report(items: Item[], elapsed: number): string {
  const rows = OPENINGS.map((o) => {
    const mine = items.filter((i) => i.opening === o.id);
    const n = (s: Severity) => mine.filter((i) => i.severity === s).length;
    return { o, fail: n('FAIL'), warn: n('WARN'), note: n('NOTE'), checked: mine.length };
  });
  const md: string[] = [
    '# Stockfish audit',
    '',
    `- Engine depth ${DEPTH}, MultiPV ${MULTIPV}, 1 thread, run took ${Math.round(elapsed)} s (cache makes re-runs near-instant)`,
    '- Learner moves: WARN at ≥3 pts winning-chance loss, FAIL at ≥5 pts (inaccuracy or worse)',
    '- Exemption: a learner move that is part of the opening’s defining moves (`opening.defining`, played from the start) is never WARNed; it is listed as INFO because teaching the opening is the point (e.g. 1...d5 in the Scandinavian)',
    '- Opponent moves: INFO only; NOTE when they lose ≥10 pts (check that the note teaches how to punish it)',
    '- Puzzles: FAIL unless the solution is engine best and unique by winning chances: mate, OR 2nd best has ≥15 pts lower winning chances, OR it is the only move keeping the learner ≥85%; WARN if the end is not ≥ +1.50',
    '- Teaching positions: INFO; WARN if the opening’s side is worse than −1.00',
    '- Model games are skipped. Evals are in pawns from the mover’s view unless stated. Full data: `docs/audit.json`',
    '',
    '| Opening | Side | Items | FAIL | WARN | NOTE |',
    '|---|---|---:|---:|---:|---:|',
    ...rows.map((r) => `| ${r.o.name} | ${r.o.side} | ${r.checked} | ${r.fail} | ${r.warn} | ${r.note} |`),
    `| **Total** | | ${items.length} | ${rows.reduce((a, r) => a + r.fail, 0)} | ${rows.reduce((a, r) => a + r.warn, 0)} | ${rows.reduce((a, r) => a + r.note, 0)} |`,
  ];
  for (const o of OPENINGS) {
    const mine = items.filter((i) => i.opening === o.id);
    md.push('', `## ${o.name} (${o.side})`);
    for (const sev of ['FAIL', 'WARN', 'NOTE'] as const) {
      const xs = mine.filter((i) => i.severity === sev);
      if (xs.length) md.push('', `### ${sev}`, ...xs.map(bullet));
    }
    const exempt = mine.filter((i) => i.flags.includes('defining-move'));
    if (exempt.length) md.push('', '### Defining moves the engine would change (INFO, exempt)', ...exempt.map(bullet));
    const info = mine.filter((i) => i.kind === 'position' && i.severity === 'INFO');
    if (info.length) md.push('', '### Teaching positions (INFO)', ...info.map((i) => `- ${i.where}: ${i.message}`));
    if (!mine.some((i) => ['FAIL', 'WARN', 'NOTE'].includes(i.severity))) md.push('', 'No findings.');
  }
  return md.join('\n') + '\n';
}

// ---------- Main ----------

async function main() {
  const t0 = Date.now();
  const eng = new Engine();
  const stop = async () => (await eng.quit(), process.exit(130));
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  try {
    const need = collect();
    const todo = [...need.values()].filter((f) => !eng.isCached(f, DEPTH, MULTIPV));
    console.log(`${need.size} positions, ${todo.length} to search at depth ${DEPTH}, MultiPV ${MULTIPV}`);
    const s0 = Date.now();
    for (const [i, fen] of todo.entries()) {
      await eng.analyse(fen, { depth: DEPTH, multipv: MULTIPV });
      if ((i + 1) % 10 === 0 || i + 1 === todo.length) {
        const per = (Date.now() - s0) / (i + 1);
        console.log(`${i + 1}/${todo.length}  ${(per / 1000).toFixed(2)} s/pos  eta ${Math.round((per * (todo.length - i - 1)) / 1000)} s`);
      }
    }
    eng.flush();

    const items: Item[] = [];
    for (const o of OPENINGS) {
      const seen = new Map<string, Item>();
      for (const l of [o.mainLine, ...o.deviations]) await auditLine(eng, o, l, seen, items);
      for (const t of o.tactics) await auditPuzzle(eng, o, t, items);
      for (const p of o.placement) await auditPosition(eng, o, p, 'Placement', items);
      for (const p of o.pawnBreaks) await auditPosition(eng, o, p, 'Pawn break', items);
    }
    const elapsed = (Date.now() - t0) / 1000;
    mkdirSync('docs', { recursive: true });
    writeFileSync('docs/audit.md', report(items, elapsed));
    const summary = Object.fromEntries(OPENINGS.map((o) => {
      const n = (s: Severity) => items.filter((i) => i.opening === o.id && i.severity === s).length;
      return [o.id, { fail: n('FAIL'), warn: n('WARN'), note: n('NOTE') }];
    }));
    writeFileSync('docs/audit.json', JSON.stringify({ generatedAt: new Date().toISOString(), depth: DEPTH, multipv: MULTIPV, summary, items }, null, 1));
    console.table(summary);
    console.log(`wrote docs/audit.md and docs/audit.json (${items.length} items)`);
  } finally {
    await eng.quit();
  }
}

await main();
