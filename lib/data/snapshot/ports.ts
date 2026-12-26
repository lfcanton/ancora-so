/**
 * Ports of the snapshot reader (row W10a).
 *
 * The reader never talks to Redis or Blob directly: it reads the pointer and
 * counts one Blob fetch through `PointerPort`, and receives immutable file
 * bytes through `BlobPort`. The production adapters (Upstash REST and fetch to
 * the allow-listed Blob origin) are `redisPointer.ts` and `blobFetch.ts`,
 * wired by `adapters.ts`. No network client library lives in `lib/`.
 */

export interface PointerPort {
  /** The raw JSON of the Redis hash `snapshot:current`, or null when it does not exist. */
  read(): Promise<string | null>;
  /** One `INCR blobget:{day}` per Blob fetch (AC-RD-5). A failure never fails a request. */
  countFetch(day: string): Promise<void>;
}

export interface BlobPort {
  /**
   * Fetch one immutable file by its absolute https URL and return its bytes.
   * An adapter must not follow redirects and must reject any URL outside the
   * allow-listed origin before sending a request; a failure throws
   * `BlobFetchError` with a typed kind and no secret in its text.
   */
  fetch(url: string): Promise<Uint8Array>;
}

export type BlobFetchErrorKind =
  | 'not_found'
  | 'http_error'
  | 'network'
  | 'redirect'
  | 'too_large'
  | 'refused';

export class BlobFetchError extends Error {
  readonly kind: BlobFetchErrorKind;

  constructor(kind: BlobFetchErrorKind, message?: string) {
    super(message ?? `blob ${kind}`);
    this.name = 'BlobFetchError';
    this.kind = kind;
  }
}

export type SnapshotErrorKind =
  | 'not_configured'
  | 'invalid_clock'
  | 'pointer_missing'
  | 'pointer_unreadable'
  | 'pointer_invalid'
  | 'origin_not_allowed'
  | 'blob_missing'
  | 'blob_fetch_failed'
  | 'redirect_not_allowed'
  | 'too_large'
  | 'gzip_invalid'
  | 'hash_mismatch'
  | 'schema_invalid'
  | 'generation_mismatch'
  | 'taxonomy_mismatch';

/** Typed fail-closed error of the reader. Messages name the kind only, never a URL or a token. */
export class SnapshotError extends Error {
  readonly kind: SnapshotErrorKind;

  constructor(kind: SnapshotErrorKind, message?: string) {
    super(message ?? `snapshot ${kind}`);
    this.name = 'SnapshotError';
    this.kind = kind;
  }
}

export function asSnapshotError(error: unknown): SnapshotError {
  if (error instanceof SnapshotError) return error;
  return new SnapshotError('blob_fetch_failed');
}
