/**
 * Production Redis pointer read adapter for the web snapshot reader (row D14b-5, W10a).
 *
 * Plain `fetch` against the Upstash REST API, using the web-side read token `KV_REST_API_READ_ONLY_TOKEN` and `KV_REST_API_URL`. The reader calls `HGET snapshot:current json`
 * (through the 30 s pointer memo) and one `INCR blobget:{day}` per Blob fetch. No SDK, no Node-only imports, no retry, a request timeout, and every thrown error is a fixed
 * `SnapshotError('pointer_unreadable')` whose text never contains the token or the URL.
 */
import { SnapshotError, type PointerPort } from './ports';

export const KV_REST_API_URL_ENV = 'KV_REST_API_URL';
export const KV_REST_API_READ_ONLY_TOKEN_ENV = 'KV_REST_API_READ_ONLY_TOKEN';
export const DEFAULT_POINTER_TIMEOUT_MS = 5_000;

export interface RedisPointerOptions {
  readonly url: string;
  readonly token: string;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

interface Config {
  readonly url: string;
  readonly token: string;
  readonly timeoutMs: number;
  readonly fetchImpl: typeof fetch;
}

function readConfig(options: RedisPointerOptions): Config {
  let parsed: URL;
  try {
    parsed = new URL(options.url);
  } catch {
    throw new SnapshotError('not_configured', 'snapshot not_configured: KV_REST_API_URL is not a valid URL');
  }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
  if ((parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) || parsed.username !== '' || parsed.password !== '') {
    throw new SnapshotError('not_configured', 'snapshot not_configured: KV_REST_API_URL must be an https URL without credentials');
  }
  const token = options.token.trim();
  if (token === '') throw new SnapshotError('not_configured', 'snapshot not_configured: KV_REST_API_READ_ONLY_TOKEN is required');
  const timeoutMs = options.timeoutMs ?? DEFAULT_POINTER_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new SnapshotError('not_configured', 'snapshot not_configured: pointer timeout must be positive');
  const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return { url: options.url.trim().replace(/\/+$/, ''), token, timeoutMs, fetchImpl };
}

export function createRedisPointerPort(options: RedisPointerOptions): PointerPort {
  const config = readConfig(options);

  async function command(body: readonly unknown[]): Promise<{ readonly result: unknown }> {
    let response: Response;
    let text: string;
    try {
      response = await config.fetchImpl(config.url, {
        method: 'POST',
        headers: { authorization: `Bearer ${config.token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
      text = await response.text();
    } catch {
      throw new SnapshotError('pointer_unreadable', 'pointer request failed');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new SnapshotError('pointer_unreadable', 'pointer request failed');
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new SnapshotError('pointer_unreadable', 'pointer request failed');
    }
    const record = parsed as Record<string, unknown>;
    if (!response.ok || typeof record.error === 'string' || !('result' in record)) {
      throw new SnapshotError('pointer_unreadable', 'pointer request failed');
    }
    return { result: record.result };
  }

  return {
    async read(): Promise<string | null> {
      const { result } = await command(['HGET', 'snapshot:current', 'json']);
      if (result === null) return null;
      if (typeof result !== 'string') throw new SnapshotError('pointer_unreadable', 'pointer request failed');
      return result;
    },
    async countFetch(day: string): Promise<void> {
      const { result } = await command(['INCR', `blobget:${day}`]);
      if (typeof result !== 'number' && typeof result !== 'string') {
        throw new SnapshotError('pointer_unreadable', 'pointer counter failed');
      }
    },
  };
}
