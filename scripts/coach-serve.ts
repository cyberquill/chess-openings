/**
 * Local live-narration proxy for moves that are not in public/coach.json.   npm run coach:serve
 * Binds to 127.0.0.1 only. The server computes all evidence itself with the local engine (the client's evidence is never
 * trusted); Circuit credentials stay in this process.
 *   POST /narrate {fen, played, expected?} → CoachEntry     GET /health → {ok:true}
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { Chess } from 'chess.js';
import { coachKey } from '../src/coach/types';
import { Engine } from './engine';
import { nodeEngineAdapter } from './narrate/candidates';
import { buildEvidence } from './narrate/evidence';
import { narrate } from './narrate';
import { PROMPT_VERSION } from './narrate/prompt';

const HOST = '127.0.0.1';
const PORT = Number(process.env.COACH_PORT ?? 8791);
const ORIGINS = new Set(['https://cyberquill.github.io', 'http://localhost:5173', 'http://localhost:5179', 'http://localhost:4179']);
const LOOPBACK_ORIGIN = /^http:\/\/127\.0\.0\.1(:\d+)?$/;
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const MAX_BODY = 4096;
const MIN_GAP_MS = 1000;
const CACHE_MAX = 500;
/** Release the engine lock when idle so audits and precompute runs are not blocked by a running proxy. */
const ENGINE_IDLE_MS = 15_000;

const originAllowed = (o: string) => ORIGINS.has(o) || LOOPBACK_ORIGIN.test(o);

const cache = new Map<string, unknown>();
const remember = (k: string, v: unknown) => {
  cache.delete(k);
  cache.set(k, v);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value as string);
};

const eng = new Engine();
const adapter = nodeEngineAdapter(eng);
let idle: ReturnType<typeof setTimeout> | undefined;
let queue: Promise<unknown> = Promise.resolve();
/** One request at a time: the engine is a single shared process. */
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn);
  queue = run.catch(() => undefined);
  return run;
}

let lastRequest = 0;

function send(res: ServerResponse, status: number, body: unknown, cors: Record<string, string>): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors });
  res.end(JSON.stringify(body));
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = req.headers.origin;
  const cors: Record<string, string> = {};
  if (origin) {
    if (!originAllowed(origin)) return send(res, 403, { error: 'origin not allowed' }, cors);
    Object.assign(cors, {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Private-Network': 'true',
      'Access-Control-Max-Age': '600',
    });
  }
  // Blocks DNS rebinding: only requests addressed to this loopback server are served.
  if (!req.headers.host || !HOSTS.has(req.headers.host)) return send(res, 403, { error: 'bad host' }, cors);

  const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, cors);
    return void res.end();
  }
  if (req.method === 'GET' && url.pathname === '/health') return send(res, 200, { ok: true }, cors);
  if (req.method !== 'POST' || url.pathname !== '/narrate') return send(res, 404, { error: 'not found' }, cors);

  const now = Date.now();
  if (now - lastRequest < MIN_GAP_MS) {
    res.setHeader('Retry-After', '1');
    return send(res, 429, { error: 'rate limited: 1 request per second' }, cors);
  }
  lastRequest = now;

  let fen: string;
  let played: string;
  let expected: string | undefined;
  try {
    const b = JSON.parse(await readBody(req)) as Record<string, unknown>;
    if (typeof b.fen !== 'string' || typeof b.played !== 'string' || (b.expected !== undefined && typeof b.expected !== 'string')) throw new Error('bad shape');
    fen = b.fen;
    played = new Chess(fen).move(b.played).san;
    expected = b.expected ? new Chess(fen).move(b.expected).san : undefined;
  } catch {
    return send(res, 400, { error: 'expected {fen, played, expected?} with legal moves' }, cors);
  }

  const key = `${coachKey(fen, played)}|${expected ?? ''}`;
  const hit = cache.get(key);
  if (hit) {
    remember(key, hit);
    return send(res, 200, hit, cors);
  }

  try {
    const out = await serial(async () => {
      clearTimeout(idle);
      try {
        const ev = await buildEvidence({ fen, played, expected, engine: adapter });
        return await narrate(ev);
      } finally {
        idle = setTimeout(() => void eng.quit(), ENGINE_IDLE_MS);
      }
    });
    if (!out.entry) return send(res, 502, { error: 'narration failed the fact-check' }, cors);
    remember(key, out.entry);
    return send(res, 200, out.entry, cors);
  } catch {
    return send(res, 500, { error: 'internal error' }, cors);
  }
}

const server = createServer((req, res) => {
  handle(req, res).catch(() => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
});

server.on('error', (e: NodeJS.ErrnoException) => {
  console.error(e.code === 'EADDRINUSE' ? `coach-serve: port ${PORT} is already in use (set COACH_PORT to use another)` : `coach-serve: ${e.message}`);
  process.exit(1);
});
server.listen(PORT, HOST, () => console.log(`coach-serve: http://${HOST}:${PORT} (prompt v${PROMPT_VERSION}); POST /narrate, GET /health`));

const shutdown = async () => {
  server.close();
  await eng.quit();
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
