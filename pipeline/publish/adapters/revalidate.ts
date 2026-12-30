/**
 * Revalidate adapter of the publisher (row D14b-5, design 4.7 step 8): one authenticated `POST` to the web's `/api/revalidate` route (W10b).
 *
 * The URL is `SNAPSHOT_REVALIDATE_URL` and the shared secret is `REVALIDATE_SECRET`, both supplied by the CLI from the environment. On a protected preview deployment,
 * the optional `bypassSecret` adds `x-vercel-protection-bypass`; when absent or blank the request carries only the Bearer header. A non-2xx answer, a network failure or a
 * timeout throws a fixed error with no secret and no URL in its text; the publisher logs the failure class and never treats it as fatal.
 */
export const REVALIDATE_URL_ENV = 'SNAPSHOT_REVALIDATE_URL';
export const REVALIDATE_SECRET_ENV = 'REVALIDATE_SECRET';
export const VERCEL_BYPASS_HEADER = 'x-vercel-protection-bypass';
export const DEFAULT_REVALIDATE_TIMEOUT_MS = 10_000;

export interface RevalidateAdapterOptions {
  readonly url: string;
  readonly secret: string;
  /** Optional Vercel automation bypass secret for a protected preview deployment (production sends none). */
  readonly bypassSecret?: string;
  readonly timeoutMs?: number;
  /** Test seam: the global `fetch` in production. */
  readonly fetch?: typeof fetch;
}

export class RevalidateAdapterError extends Error {
  constructor(message = 'revalidate request failed') {
    super(message);
    this.name = 'RevalidateAdapterError';
  }
}

function validUrl(value: string): string {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new RevalidateAdapterError('SNAPSHOT_REVALIDATE_URL is not a valid URL');
  }
  const loopback = parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost' || parsed.hostname === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
    throw new RevalidateAdapterError('SNAPSHOT_REVALIDATE_URL must be an https URL (loopback http only for tests)');
  }
  if (parsed.username !== '' || parsed.password !== '') {
    throw new RevalidateAdapterError('SNAPSHOT_REVALIDATE_URL must not contain credentials');
  }
  return value;
}

export function createRevalidateAdapter(options: RevalidateAdapterOptions): { post(): Promise<void> } {
  const url = validUrl(options.url);
  const secret = options.secret;
  if (secret.trim() === '') throw new RevalidateAdapterError('REVALIDATE_SECRET is required');
  const bypassSecret = options.bypassSecret?.trim();
  const headers: Record<string, string> = { authorization: `Bearer ${secret}` };
  if (bypassSecret !== undefined && bypassSecret !== '') headers[VERCEL_BYPASS_HEADER] = bypassSecret;
  const timeoutMs = options.timeoutMs ?? DEFAULT_REVALIDATE_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new RevalidateAdapterError('revalidate timeout must be a positive number of milliseconds');
  const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
  return {
    async post(): Promise<void> {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: 'POST',
          headers,
          redirect: 'manual',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        throw new RevalidateAdapterError('revalidate request failed');
      }
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) throw new RevalidateAdapterError('revalidate request refused');
    },
  };
}
