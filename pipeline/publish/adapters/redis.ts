/**
 * Upstash Redis REST adapter of the publisher (`PointerPort`, row D14b-5, AC-PUB-15, AC-PUB-26).
 *
 * Every command is a plain `fetch` `POST` of the JSON command array Upstash documents (`["EVAL", script, "1", key, args…]`, etc.). The credentials come only from the caller
 * (`KV_REST_API_URL`, `KV_REST_API_TOKEN` read by the CLI from the environment); no SDK, no `.env` read, no retry inside the adapter (the publisher retries), a request timeout,
 * and every failure is a fixed message that never contains the token, the URL or the response body.
 *
 * `evalCas` runs the exact `CAS_SCRIPT` of `casScript.ts`. `EVAL` on Upstash Free is UNVERIFIED: if the service answers that scripting is unavailable, it falls back to the
 * documented read-then-conditional-write path: `HMGET snapshot:current cut_us g`, then (only when the proposal wins) `HSET snapshot:current cut_us … g … json …`. That is safe only
 * because the publisher is the single writer under the Postgres fence; its answer says `path: 'fallback'` so the CLI can report which path ran.
 */
import { CAS_SCRIPT } from '../casScript.ts';
import { KEYS, type CasAnswer, type CasPath, type PointerPort, type PointerState } from '../ports.ts';

export const REDIS_URL_ENV = 'KV_REST_API_URL';
export const REDIS_TOKEN_ENV = 'KV_REST_API_TOKEN';
export const DEFAULT_REDIS_TIMEOUT_MS = 10_000;

export type RedisAdapterErrorKind = 'config' | 'network' | 'timeout' | 'http' | 'protocol';

export class RedisAdapterError extends Error {
  readonly kind: RedisAdapterErrorKind;
  constructor(kind: RedisAdapterErrorKind, message: string) {
    super(message);
    this.name = 'RedisAdapterError';
    this.kind = kind;
  }
}

export interface RedisAdapterOptions {
  readonly url: string;
  readonly token: string;
  /** Request timeout in milliseconds (default 10 s). */
  readonly timeoutMs?: number;
  /** Test seam: the global `fetch` in production. */
  readonly fetch?: typeof fetch;
}

type Source = Readonly<Record<string, string | undefined>>;

/** Reads exactly `KV_REST_API_URL` and `KV_REST_API_TOKEN` from an environment-shaped object. */
export function redisConfigFromEnv(env: Source): { readonly url: string; readonly token: string } {
  const url = env[REDIS_URL_ENV];
  if (url === undefined || url.trim() === '') throw new RangeError(`${REDIS_URL_ENV} is required`);
  const token = env[REDIS_TOKEN_ENV];
  if (token === undefined || token.trim() === '') throw new RangeError(`${REDIS_TOKEN_ENV} is required`);
  return { url: url.trim(), token: token.trim() };
}

function validUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new RedisAdapterError('config', 'KV_REST_API_URL is not a valid URL');
  }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new RedisAdapterError('config', 'KV_REST_API_URL must be an https URL (loopback http only for tests)');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new RedisAdapterError('config', 'KV_REST_API_URL must not contain credentials');
  }
  return value.replace(/\/+$/, '');
}

/** True when an Upstash/Redis error says scripting is unavailable on this plan or database (the documented fallback trigger). */
export function isScriptingUnavailable(message: string): boolean {
  const text = message.toLowerCase();
  if (text.includes('unknown command') && text.includes('eval')) return true;
  if (text.includes('noperm') && text.includes('eval')) return true;
  if (/\beval\b/.test(text) && /(not allowed|not supported|unsupported|not available|unavailable|disabled|no permission)/.test(text)) return true;
  if (/script(?:ing|s)?\b/.test(text) && /(not allowed|not supported|unsupported|not available|unavailable|disabled|no permission)/.test(text)) return true;
  return false;
}

type UpstashReply = { readonly kind: 'result'; readonly value: unknown } | { readonly kind: 'scripting_unavailable' };

export interface RedisPointerPort extends PointerPort {
  /** Which path answered the last `evalCas` (`null` before one did). */
  readonly lastCasPath: CasPath | null;
}

export function createRedisAdapter(options: RedisAdapterOptions): RedisPointerPort {
  const url = validUrl(options.url);
  const token = options.token.trim();
  if (token === '') throw new RedisAdapterError('config', 'KV_REST_API_TOKEN is required');
  const timeoutMs = options.timeoutMs ?? DEFAULT_REDIS_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RedisAdapterError('config', 'redis timeout must be a positive number of milliseconds');
  const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  let lastCasPath: CasPath | null = null;

  async function send(command: readonly string[], detectScripting = false): Promise<UpstashReply> {
    let response: Response;
    let text: string;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(command),
        signal: AbortSignal.timeout(timeoutMs),
      });
      text = await response.text();
    } catch (error) {
      const name = error instanceof Error ? error.name : '';
      throw new RedisAdapterError(name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network', 'redis request failed');
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new RedisAdapterError('protocol', 'redis returned a non-JSON response');
    }
    const record = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
    if (record === null) throw new RedisAdapterError('protocol', 'redis returned an unexpected response');
    if (typeof record.error === 'string') {
      if (detectScripting && isScriptingUnavailable(record.error)) return { kind: 'scripting_unavailable' };
      throw new RedisAdapterError('http', 'redis returned an error');
    }
    if (response.status !== 200) throw new RedisAdapterError('http', 'redis returned an error');
    if (!('result' in record)) throw new RedisAdapterError('protocol', 'redis response has no result');
    return { kind: 'result', value: record.result };
  }

  function resultOf(reply: UpstashReply): unknown {
    if (reply.kind !== 'result') throw new RedisAdapterError('protocol', 'redis returned an unexpected scripting answer');
    return reply.value;
  }

  async function hget(): Promise<PointerState | null> {
    const value = resultOf(await send(['HMGET', KEYS.current, 'g', 'cut_us', 'json']));
    if (!Array.isArray(value) || value.length !== 3) throw new RedisAdapterError('protocol', 'redis returned an unexpected hash answer');
    const [rawG, rawCut, rawJson] = value as unknown[];
    if (rawJson === null || rawJson === undefined) return null;
    if (typeof rawJson !== 'string') throw new RedisAdapterError('protocol', 'redis pointer json is not text');
    const g = Number(rawG);
    if (!Number.isSafeInteger(g) || g < 1) throw new RedisAdapterError('protocol', 'redis pointer g is not an integer');
    if (typeof rawCut !== 'string' && typeof rawCut !== 'number') throw new RedisAdapterError('protocol', 'redis pointer cut_us is missing');
    return { g, cut_us: String(rawCut), json: rawJson };
  }

  async function set(key: string, value: string): Promise<void> {
    const result = resultOf(await send(['SET', key, value]));
    if (result !== 'OK') throw new RedisAdapterError('protocol', 'redis SET did not answer OK');
  }

  async function get(key: string): Promise<string | null> {
    const result = resultOf(await send(['GET', key]));
    if (result === null) return null;
    if (typeof result !== 'string') throw new RedisAdapterError('protocol', 'redis GET returned a non-string value');
    return result;
  }

  async function fallbackCas(pointerJson: string, cutUs: string, g: number): Promise<CasAnswer> {
    // The publisher is the single writer under the Postgres fence, so read-then-conditional-set is safe here (design S2b correction 6).
    const current = resultOf(await send(['HMGET', KEYS.current, 'cut_us', 'g']));
    if (!Array.isArray(current) || current.length !== 2) throw new RedisAdapterError('protocol', 'redis returned an unexpected hash answer');
    const [rawCut, rawG] = current as unknown[];
    if (rawCut !== null && rawCut !== undefined) {
      const c = Number(rawCut);
      const cg = Number(rawG);
      if (!Number.isFinite(c) || !Number.isFinite(cg)) throw new RedisAdapterError('protocol', 'redis current pointer is malformed');
      const nc = Number(cutUs);
      const ng = Number(g);
      if (c > nc || (c === nc && cg >= ng)) {
        lastCasPath = 'fallback';
        return { value: 0, path: 'fallback' };
      }
    }
    const written = resultOf(await send(['HSET', KEYS.current, 'cut_us', cutUs, 'g', String(g), 'json', pointerJson]));
    if (typeof written !== 'number' && typeof written !== 'string') throw new RedisAdapterError('protocol', 'redis HSET returned an unexpected value');
    lastCasPath = 'fallback';
    return { value: 1, path: 'fallback' };
  }

  async function evalCas(pointerJson: string, cutUs: string, g: number): Promise<CasAnswer> {
    const reply = await send(['EVAL', CAS_SCRIPT, '1', KEYS.current, pointerJson, cutUs, String(g)], true);
    if (reply.kind === 'scripting_unavailable') return fallbackCas(pointerJson, cutUs, g);
    const result = reply.value;
    if (result === 1 || result === '1') {
      lastCasPath = 'eval';
      return { value: 1, path: 'eval' };
    }
    if (result === 0 || result === '0') {
      lastCasPath = 'eval';
      return { value: 0, path: 'eval' };
    }
    throw new RedisAdapterError('protocol', 'redis CAS returned an unexpected value');
  }

  return {
    get lastCasPath() {
      return lastCasPath;
    },
    hget,
    set,
    get,
    evalCas,
  };
}
