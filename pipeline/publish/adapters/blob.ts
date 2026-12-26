/**
 * Vercel Blob adapter of the publisher (row D14b-5, AC-PUB-24, AC-PUB-26, backlog 265 e).
 *
 * `put` is exactly the design's immutable public upload: `access: 'public'`, no random suffix, no overwrite, `application/gzip`, a year of cache, never multipart. The token comes
 * from the caller (`BLOB_READ_WRITE_TOKEN` read by the CLI), is passed explicitly on every SDK call (so the SDK never falls back to OIDC or another environment token), and is
 * never put in a thrown message. Every SDK error is reduced to the port's small vocabulary: `quota` (store suspended), `transient` (service unavailable, rate limited, aborted,
 * network `TypeError`), else `refused` (the port's "other"). Anything unrecognised is `refused`, never `exists`.
 *
 * The SDK documents no error class or message for a refused `put` on an existing path, so after ANY refused `put` of a content-addressed path (`s/v1/{core|pack}/{sha}.json.gz`)
 * the adapter calls `head()` and answers `exists` ONLY when that metadata confirms the path with the expected byte size (backlog 265 e). The head is a simple operation and is
 * recorded in `blob_ops` through the optional tracker the CLI wires to the ledger. Real SDK behaviour is unproven until the staging run.
 */
import {
  BlobRequestAbortedError,
  BlobServiceNotAvailable,
  BlobServiceRateLimited,
  BlobStoreSuspendedError,
  del,
  head,
  list,
  put,
} from '@vercel/blob';
import { BlobPortError, type BlobFailureKind, type BlobPort, type ListPage, type PutOptions, type PutResult } from '../ports.ts';

/** The token shape the SDK reads: `vercel_blob_rw_<storeId>_<secret>`; its public URL origin is that store id under `.public.blob.vercel-storage.com`. */
export function blobStoreIdFromToken(token: string): string {
  const parts = token.split('_');
  const storeId = parts[3] ?? '';
  if (!token.startsWith('vercel_blob_rw_') || parts[0] !== 'vercel' || parts[1] !== 'blob' || parts[2] !== 'rw' || storeId === '') {
    throw new Error('BLOB_READ_WRITE_TOKEN is malformed');
  }
  return storeId;
}

/** The canonical (lowercase) public origin of the store: host names are case-insensitive and the C1 URL rule requires the canonical lowercase form. */
export function blobPublicOriginFromToken(token: string): string {
  return `https://${blobStoreIdFromToken(token).toLowerCase()}.public.blob.vercel-storage.com`;
}

/** The absolute URL of a published path: the canonical lowercase public-store origin plus the path (C1 requires `url.href === value`). */
export function blobUrlOf(token: string): (path: string) => string {
  const origin = blobPublicOriginFromToken(token);
  return (path: string): string => `${origin}/${path}`;
}

/** One `head` call's row in `blob_ops`: recorded before the call and finished after it. */
export interface BlobHeadRecorder {
  begin(path: string): Promise<number>;
  end(id: number, outcome: 'ok' | 'failed'): Promise<void>;
}

export interface BlobAdapterOptions {
  /** `BLOB_READ_WRITE_TOKEN` from the environment. Never logged, printed or thrown. */
  readonly token: string;
  /** Optional `blob_ops` recorder for the confirmation `head()` calls. */
  readonly recordHead?: BlobHeadRecorder;
}

/** True for exactly the content-addressed layout the publisher writes (the only paths a refused put may confirm with head). */
export function isContentAddressedPath(path: string): boolean {
  return /^s\/v1\/(?:core|pack)\/[0-9a-f]{64}\.json\.gz$/.test(path);
}

function isNamed(error: unknown, name: string): boolean {
  return error instanceof Error && (error.name === name || error.constructor.name === name);
}

/**
 * Maps an SDK/network error to the port's failure kinds. `refused` is the catch-all ("other"); only the exceptions below are retryable or stop Blob for the run.
 * The classification uses classes and constructor names, never message text (an error text can contain a token).
 */
export function classifyBlobError(error: unknown): Exclude<BlobFailureKind, 'exists'> {
  if (error instanceof BlobStoreSuspendedError || isNamed(error, 'BlobStoreSuspendedError')) return 'quota';
  if (
    error instanceof BlobServiceNotAvailable ||
    error instanceof BlobServiceRateLimited ||
    error instanceof BlobRequestAbortedError ||
    isNamed(error, 'BlobServiceNotAvailable') ||
    isNamed(error, 'BlobServiceRateLimited') ||
    isNamed(error, 'BlobRequestAbortedError')
  ) {
    return 'transient';
  }
  // A network failure from fetch/undici reaches the SDK as a TypeError ("fetch failed", "Failed to fetch").
  if (error instanceof TypeError) return 'transient';
  return 'refused';
}

function fail(op: string, kind: BlobFailureKind): never {
  throw new BlobPortError(kind, `blob ${op} ${kind}`);
}

/**
 * D14b-5-1 (backlog 269 a): the installed SDK reads `VERCEL_BLOB_RETRIES` on every request and defaults to 10 internal retries on a network error, `service_unavailable`,
 * `internal_server_error` or `unknown_error` (node_modules/@vercel/blob/dist/chunk-VIBDXTF6.js `getRetries`/`requestApi`). The SDK exposes no option to change it, so the adapter
 * sets the variable to `0` once when it is constructed (backlog 271 a). It is left set for the process: this file has no dispose/close hook to restore it, and saving/restoring
 * around each call is unsafe for overlapping calls (one ending clears the value while another is still in flight, and the SDK reads it on every request and retry). The
 * publisher's own one retry is the only retry and every attempt reaches `blob_ops`.
 */
export const SDK_RETRIES_ENV = 'VERCEL_BLOB_RETRIES';

export function createBlobAdapter(options: BlobAdapterOptions): BlobPort & { exists(path: string): Promise<boolean> } {
  const { token, recordHead } = options;
  // Validate the token shape now (without echoing it): a malformed token fails before any network call.
  blobPublicOriginFromToken(token);
  // Backlog 271 a: once for the process, so overlapping SDK calls all keep the zero internal retries (no dispose hook exists in this file).
  process.env[SDK_RETRIES_ENV] = '0';
  const sdkOptions = { token };

  /** Calls `head` with its `blob_ops` row around it; the answer is the file's size or the failure kind. */
  async function probeHead(path: string): Promise<{ readonly ok: true; readonly size: number } | { readonly ok: false; readonly kind: Exclude<BlobFailureKind, 'exists'> }> {
    const id = recordHead === undefined ? null : await recordHead.begin(path);
    let ok = false;
    try {
      const info = await head(path, sdkOptions);
      const size = typeof info?.size === 'number' && Number.isFinite(info.size) ? info.size : null;
      if (size === null) return { ok: false, kind: 'refused' };
      ok = true;
      return { ok: true, size };
    } catch (error) {
      return { ok: false, kind: classifyBlobError(error) };
    } finally {
      if (recordHead !== undefined && id !== null) await recordHead.end(id, ok ? 'ok' : 'failed');
    }
  }

  return {
    async put(path: string, bytes: Uint8Array, putOptions: PutOptions): Promise<PutResult> {
      try {
        const stored = await put(path, Buffer.from(bytes), {
          access: putOptions.access,
          addRandomSuffix: putOptions.addRandomSuffix,
          allowOverwrite: putOptions.allowOverwrite,
          contentType: putOptions.contentType,
          cacheControlMaxAge: putOptions.cacheControlMaxAge,
          ...sdkOptions,
        });
        if (typeof stored?.url !== 'string' || stored.url === '') fail('put', 'refused');
        return { status: 'created', url: stored.url };
      } catch (error) {
        if (error instanceof BlobPortError) throw error;
        const kind = classifyBlobError(error);
        if (kind === 'quota' || kind === 'transient') fail('put', kind);
        if (!isContentAddressedPath(path)) fail('put', kind);
        // A refused put on a hash path: confirm with one head; only a confirmed file of this exact byte size is `exists`.
        const checked = await probeHead(path);
        if (checked.ok && checked.size === bytes.byteLength) return fail('put', 'exists');
        if (!checked.ok && (checked.kind === 'quota' || checked.kind === 'transient')) return fail('put', checked.kind);
        return fail('put', kind);
      }
    },

    async del(paths: readonly string[]): Promise<void> {
      // The design caps one del at 100 URLs (S2b: 100 operations toward the per-minute rate limit, free in the monthly allowance).
      for (let offset = 0; offset < paths.length; offset += 100) {
        const batch = paths.slice(offset, offset + 100);
        try {
          await del(batch, sdkOptions);
        } catch (error) {
          return fail('del', classifyBlobError(error));
        }
      }
    },

    async list(prefix: string, cursor: string | null): Promise<ListPage> {
      try {
        const page = await list({ prefix, ...(cursor === null ? {} : { cursor }), ...sdkOptions });
        const blobs = Array.isArray(page?.blobs) ? page.blobs : null;
        if (blobs === null) fail('list', 'refused');
        const paths: string[] = [];
        const sizes: Record<string, number> = {};
        for (const blob of blobs as readonly { pathname?: unknown; size?: unknown }[]) {
          if (typeof blob.pathname !== 'string') fail('list', 'refused');
          const pathname = blob.pathname as string;
          paths.push(pathname);
          if (typeof blob.size === 'number' && Number.isFinite(blob.size)) sizes[pathname] = blob.size;
        }
        if (page.hasMore === true && typeof page.cursor !== 'string') fail('list', 'refused');
        return {
          paths,
          sizes,
          cursor: page.hasMore === true ? (page.cursor as string) : null,
        };
      } catch (error) {
        if (error instanceof BlobPortError) throw error;
        return fail('list', classifyBlobError(error));
      }
    },

    /** Optional seam of the port: one head, true when the path holds a file, false when Blob says it is missing. The publisher never calls it. */
    async exists(path: string): Promise<boolean> {
      const checked = await probeHead(path);
      if (checked.ok) return true;
      if (checked.kind === 'refused') return false;
      return fail('head', checked.kind);
    },
  };
}
