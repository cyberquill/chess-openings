import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequire } from 'node:module';
import { EngineSupersededError, UciEngine, parseInfo, toEngineLine, type UciTransport } from '../src/coach/engine';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** In-memory UCI peer. `manual` holds searches until `finish()`; a `stop` always ends the pending search. */
function fakeTransport(opts: { manual?: boolean; infos?: (cmd: string) => string[] } = {}) {
  const sent: string[] = [];
  let emit: (l: string) => void = () => {};
  let pending = false;
  let terminated = false;
  const infos = opts.infos ?? (() => ['info depth 12 multipv 1 score cp 25 pv e2e4 e7e5', 'info depth 12 multipv 2 score cp 20 pv d2d4 d7d5']);
  const finish = (cmd = 'go') => {
    for (const l of infos(cmd)) emit(l);
    emit('bestmove e2e4');
    pending = false;
  };
  const transport: UciTransport = {
    send(cmd) {
      sent.push(cmd);
      if (cmd === 'uci') queueMicrotask(() => emit('uciok'));
      else if (cmd === 'isready') queueMicrotask(() => emit('readyok'));
      else if (cmd.startsWith('go')) {
        pending = true;
        if (!opts.manual) queueMicrotask(() => finish(cmd));
      } else if (cmd === 'stop' && pending) queueMicrotask(() => finish(cmd));
    },
    onLine: (cb) => (emit = cb),
    terminate: () => (terminated = true),
  };
  return { transport, sent, finish, isTerminated: () => terminated };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe('uci parsing', () => {
  it('ignores bound scores and lines without a pv', () => {
    expect(parseInfo('info depth 10 multipv 1 score cp 30 lowerbound pv e2e4')).toBeNull();
    expect(parseInfo('info depth 10 currmove e2e4 currmovenumber 1')).toBeNull();
    expect(parseInfo('info depth 9 multipv 2 score mate -3 pv e2e4 e7e5')).toMatchObject({ multipv: 2, depth: 9, mate: -3 });
  });

  it('converts to SAN, clamps cp and marks mates as ±1000', () => {
    expect(toEngineLine(START, parseInfo('info depth 9 multipv 1 score cp 4000 pv g1f3 g8f6 e2e4')!)).toEqual({ san: 'Nf3', pv: ['Nf3', 'Nf6', 'e4'], cp: 1000 });
    expect(toEngineLine(START, parseInfo('info depth 9 multipv 1 score mate -2 pv f2f3 e7e5')!)).toMatchObject({ san: 'f3', cp: -1000, mate: -2 });
  });
});

describe('UciEngine', () => {
  afterEach(() => vi.useRealTimers());

  it('is lazy, returns SAN lines and memoises', async () => {
    const t = fakeTransport();
    const create = vi.fn(() => t.transport);
    const engine = new UciEngine(create);
    expect(create).not.toHaveBeenCalled();
    const a = await engine.analyse(START, { depth: 12, multipv: 2 });
    expect(a.lines.map((l) => l.san)).toEqual(['e4', 'd4']);
    expect(a.depth).toBe(12);
    await engine.analyse(START, { depth: 12, multipv: 2 });
    expect(t.sent.filter((c) => c.startsWith('go'))).toHaveLength(1);
    expect(t.sent).toContain('setoption name MultiPV value 2');
    expect(t.sent.find((c) => c.startsWith('go'))).toBe('go depth 12 movetime 1500');
    engine.terminate();
  });

  it('lets the newest request win and stops the older search', async () => {
    const t = fakeTransport({ manual: true });
    const engine = new UciEngine(() => t.transport);
    const first = engine.analyse(START, { multipv: 1 });
    const firstResult = first.then(
      () => 'resolved',
      (e) => e,
    );
    await tick();
    const second = engine.analyse('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1', { multipv: 1 });
    await tick();
    expect(await firstResult).toBeInstanceOf(EngineSupersededError);
    expect(t.sent).toContain('stop');
    await tick();
    t.finish();
    expect((await second).lines.length).toBeGreaterThan(0);
    expect(t.sent.filter((c) => c.startsWith('go'))).toHaveLength(2);
    engine.terminate();
  });

  it('scores a move outside the MultiPV list with searchmoves', async () => {
    const t = fakeTransport({
      infos: (cmd) => (cmd.includes('searchmoves') ? ['info depth 12 multipv 1 score cp -80 pv h2h4 e7e5 g2g4'] : ['info depth 12 multipv 1 score cp 25 pv e2e4 e7e5', 'info depth 12 multipv 2 score cp 20 pv d2d4 d7d5']),
    });
    const engine = new UciEngine(() => t.transport);
    const inList = await engine.evaluateMove(START, 'd4');
    expect(inList.played.cp).toBe(20);
    expect(inList.refutation).toEqual(['d5']);
    expect(t.sent.some((c) => c.includes('searchmoves'))).toBe(false);
    const outside = await engine.evaluateMove(START, 'h4');
    expect(t.sent.some((c) => c.endsWith('searchmoves h2h4'))).toBe(true);
    expect(outside.best.san).toBe('e4');
    expect(outside.played).toMatchObject({ san: 'h4', cp: -80, pv: ['h4', 'e5', 'g4'] });
    expect(outside.refutation).toEqual(['e5', 'g4']);
    engine.terminate();
  });

  it('terminates the worker after 30 s idle and restarts on demand', async () => {
    vi.useFakeTimers();
    const t = fakeTransport();
    const create = vi.fn(() => t.transport);
    const engine = new UciEngine(create);
    const p = engine.analyse(START, { multipv: 2, depth: 12 });
    await vi.advanceTimersByTimeAsync(10);
    await p;
    expect(t.isTerminated()).toBe(false);
    await vi.advanceTimersByTimeAsync(30_001);
    expect(t.isTerminated()).toBe(true);
    const p2 = engine.analyse(START, { multipv: 2, depth: 13 });
    await vi.advanceTimersByTimeAsync(10);
    await p2;
    expect(create).toHaveBeenCalledTimes(2);
    engine.terminate();
  });
});

// Real engine smoke test (stockfish.js in-process, bounded): COACH_ENGINE_TEST=1 nice -n 15 npx vitest run tests/engine.test.ts
describe.skipIf(!process.env.COACH_ENGINE_TEST)('real stockfish.js lite', () => {
  it('finds mate in one and scores a blunder', async () => {
    const sf = createRequire(import.meta.url)('stockfish')('lite-single') as { listener: (l: string) => void; processCommand(c: string): void; terminate(): void };
    const transport: UciTransport = {
      // The in-process engine mangles output if a command is issued from inside its own output callback.
      send: (c) => void setTimeout(() => sf.processCommand(c), 0),
      onLine: (cb) => (sf.listener = cb),
      terminate: () => sf.terminate(),
    };
    const engine = new UciEngine(() => transport);
    const fen = 'rnbqkb1r/pppp1ppp/5n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
    const r = await engine.analyse(fen, { depth: 8, movetime: 800, multipv: 2 });
    expect(r.lines[0].san).toBe('Qxf7#');
    expect(r.lines[0].mate).toBe(1);
    const ev = await engine.evaluateMove(fen, 'Qh4', { depth: 8, movetime: 800, multipv: 2 });
    expect(ev.best.san).toBe('Qxf7#');
    expect(ev.played.cp).toBeLessThan(ev.best.cp);
    engine.terminate();
  }, 20_000);
});
