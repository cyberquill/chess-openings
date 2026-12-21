/**
 * Circuit (Cisco LLM gateway) client for the Node-only narration scripts.
 * Credentials are read in-process from the cloud-advisory .env (CIRCUIT_ENV_FILE overrides); they are never logged,
 * written anywhere, or sent anywhere except the OAuth token URL and the gateway.
 */
import { readFileSync } from 'node:fs';

const DEFAULT_ENV_FILE = '/Users/brbharad/Desktop/Repository/CiscoIT/cloud-advisory/.env';
const DEPLOYMENT = 'claude-sonnet-5-5';
const API_VERSION = '2024-12-01-preview';
const TIMEOUT_MS = 30_000;
const MAX_RETRIES = 2;
const CONCURRENCY = 4;
const TOKEN_MARGIN_MS = 5 * 60_000;

interface Creds {
  clientId: string;
  clientSecret: string;
  appKey: string;
  tokenUrl: string;
  endpoint: string;
}

function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (!m || m[1].startsWith('#')) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

let creds: Creds | undefined;
function loadCreds(): Creds {
  if (creds) return creds;
  const file = process.env.CIRCUIT_ENV_FILE ?? DEFAULT_ENV_FILE;
  const env = parseEnv(readFileSync(file, 'utf8'));
  const need = ['CIRCUIT_CLIENT_ID', 'CIRCUIT_CLIENT_SECRET', 'CIRCUIT_APP_KEY', 'LLM_OAUTH_TOKEN_URL', 'AGENT_AZURE_ENDPOINT'];
  const missing = need.filter((k) => !env[k]);
  if (missing.length) throw new Error(`Missing ${missing.join(', ')} in the Circuit env file`);
  creds = {
    clientId: env.CIRCUIT_CLIENT_ID,
    clientSecret: env.CIRCUIT_CLIENT_SECRET,
    appKey: env.CIRCUIT_APP_KEY,
    tokenUrl: env.LLM_OAUTH_TOKEN_URL,
    endpoint: env.AGENT_AZURE_ENDPOINT.replace(/\/+$/, ''),
  };
  return creds;
}

let token: { value: string; expiresAt: number } | undefined;
let pendingToken: Promise<string> | undefined;

async function fetchToken(): Promise<string> {
  const c = loadCreds();
  const res = await fetch(c.tokenUrl, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'grant_type=client_credentials',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Circuit token request failed: HTTP ${res.status}`);
  const j = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!j.access_token) throw new Error('Circuit token response had no access_token');
  token = { value: j.access_token, expiresAt: Date.now() + (j.expires_in ?? 3600) * 1000 - TOKEN_MARGIN_MS };
  return token.value;
}

function getToken(force = false): Promise<string> {
  if (!force && token && Date.now() < token.expiresAt) return Promise.resolve(token.value);
  pendingToken ??= fetchToken().finally(() => (pendingToken = undefined));
  return pendingToken;
}

let active = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  if (active >= CONCURRENCY) await new Promise<void>((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

export const stats = { calls: 0, retries: 0, failures: 0, totalMs: 0 };

export interface ChatRequest {
  system: string;
  user: string;
  schemaName: string;
  schema: object;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One structured-output chat call; returns the parsed JSON the model produced. */
export function chatJson<T>(req: ChatRequest): Promise<T> {
  return slot(async () => {
    const c = loadCreds();
    const url = `${c.endpoint}/openai/deployments/${DEPLOYMENT}/chat/completions?api-version=${API_VERSION}`;
    const body = JSON.stringify({
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: req.user },
      ],
      user: JSON.stringify({ appkey: c.appKey }),
      response_format: { type: 'json_schema', json_schema: { name: req.schemaName, strict: true, schema: req.schema } },
    });
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const t0 = Date.now();
      let retryAfter = 0;
      let failure: string;
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'api-key': await getToken() },
          body,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (res.ok) {
          const j = (await res.json()) as { choices?: { message?: { content?: string } }[] };
          const content = j.choices?.[0]?.message?.content;
          if (!content) throw new Error('Circuit returned no content');
          stats.calls++;
          stats.totalMs += Date.now() - t0;
          return JSON.parse(content) as T;
        }
        if (res.status === 401 && !refreshed) {
          refreshed = true;
          await getToken(true);
          attempt--;
          continue;
        }
        if (res.status !== 429 && res.status < 500) {
          stats.failures++;
          throw new Error(`Circuit request failed: HTTP ${res.status}`);
        }
        retryAfter = Number(res.headers.get('retry-after')) * 1000 || 0;
        failure = `HTTP ${res.status}`;
      } catch (e) {
        if (e instanceof Error && e.message.startsWith('Circuit request failed')) throw e;
        failure = e instanceof Error ? e.name : 'error';
      }
      if (attempt >= MAX_RETRIES) {
        stats.failures++;
        throw new Error(`Circuit request failed after ${attempt + 1} attempts (${failure})`);
      }
      stats.retries++;
      await sleep(Math.max(retryAfter, 1000 * 3 ** attempt));
    }
  });
}
