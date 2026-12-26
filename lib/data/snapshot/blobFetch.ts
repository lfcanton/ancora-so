/**
 * Production Blob read adapter of the web snapshot reader (row D14b-5, W10a).
 *
 * `fetch` with `redirect: 'manual'` against the one allow-listed https origin (`SNAPSHOT_BLOB_ORIGIN` through `adapters.ts`), a timeout and a byte cap. Any URL outside that exact
 * origin is refused before a request is sent, redirects are never followed, and every failure is a typed `BlobFetchError` with a fixed message (no URL, no token).
 */
import { CORE_MAX_GZ } from '../schema';
import { BlobFetchError, type BlobPort } from './ports';

export const DEFAULT_BLOB_FETCH_TIMEOUT_MS = 15_000;

export interface HttpBlobPortOptions {
  /** Exact origin allowed, for example `https://store.public.blob.vercel-storage.com`. */
  readonly allowedOrigin: string;
  readonly maxBytes?: number;
  readonly timeoutMs?: number;
  readonly fetch?: typeof fetch;
}

function allowedUrl(url: string, allowedOrigin: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  if (parsed.origin !== allowedOrigin) return false;
  return parsed.href === url;
}

export function createHttpBlobPort(options: HttpBlobPortOptions): BlobPort {
  const allowedOrigin = options.allowedOrigin;
  let originValid = false;
  try {
    const parsed = new URL(allowedOrigin);
    originValid = parsed.origin === allowedOrigin && parsed.username === '' && parsed.password === '';
  } catch {
    originValid = false;
  }
  if (!originValid) throw new BlobFetchError('refused', 'blob origin refused');
  const maxBytes = options.maxBytes ?? CORE_MAX_GZ;
  const timeoutMs = options.timeoutMs ?? DEFAULT_BLOB_FETCH_TIMEOUT_MS;
  if (!Number.isFinite(maxBytes) || maxBytes <= 0) throw new BlobFetchError('refused', 'blob size cap refused');
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new BlobFetchError('refused', 'blob timeout refused');
  const fetchImpl = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  return {
    async fetch(url: string): Promise<Uint8Array> {
      if (!allowedUrl(url, allowedOrigin)) throw new BlobFetchError('refused', 'blob origin refused');
      let response: Response;
      try {
        response = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      } catch {
        throw new BlobFetchError('network', 'blob network failed');
      }
      if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) {
        await response.body?.cancel().catch(() => undefined);
        throw new BlobFetchError('redirect', 'blob redirect refused');
      }
      if (response.status === 404) {
        await response.body?.cancel().catch(() => undefined);
        throw new BlobFetchError('not_found', 'blob not found');
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new BlobFetchError('http_error', 'blob http error');
      }
      const declared = response.headers.get('content-length');
      if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared.trim()) > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        throw new BlobFetchError('too_large', 'blob too large');
      }
      if (response.body === null) return new Uint8Array(0);
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value === undefined) continue;
          total += value.byteLength;
          if (total > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new BlobFetchError('too_large', 'blob too large');
          }
          chunks.push(value);
        }
      } catch (error) {
        if (error instanceof BlobFetchError) throw error;
        throw new BlobFetchError('network', 'blob network failed');
      }
      const bytes = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      return bytes;
    },
  };
}
