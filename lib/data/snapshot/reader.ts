/**
 * Snapshot reader (row W10a, design 4.10, AC-RD-1 to AC-RD-9).
 *
 * One `PinnedSnapshot` per request: the pointer is read once (memoised 30 s
 * per reader instance), its core is fetched by the pointer's URL (memoised per
 * instance by the core SHA-256, with in-flight dedupe), gunzipped with size
 * caps before and after, checked against the SHA-256 of the DECOMPRESSED
 * canonical bytes, parsed once by `CoreBlob`, and checked to have the pointer's
 * generation and `cut_at`. Details are lazy: `ensureDetails(ids)` loads only
 * the packs named by `core.details.index` for those ids (memoised by hash) and
 * merges them into the request's `details` record. Anything wrong fails closed
 * with a typed `SnapshotError`.
 *
 * No clock read here: `now` is injected. Expiry is never evaluated here; the
 * data layer applies it per member against each request's `now`.
 */
import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { TAXONOMY, type Taxonomy } from '../../taxonomy';
import {
  CORE_MAX_GZ,
  PACK_PATH_PREFIX,
  createCoreBlobSchema,
  createPackBlobSchema,
  pointerSchema,
  type CoreBlob,
  type CoreRef,
  type DetailBlob,
  type Manifest,
  type PackBlob,
  type PackRef,
  type Pointer,
} from '../schema';
import type { SnapshotSource } from '../source';
import {
  BlobFetchError,
  SnapshotError,
  type BlobPort,
  type PointerPort,
} from './ports';

export { SnapshotError, BlobFetchError } from './ports';
export type { SnapshotErrorKind, BlobFetchErrorKind } from './ports';

/** How long one reader instance keeps the last pointer read (design 4.10). */
export const POINTER_MEMO_MS = 30_000;

/** The gzip byte cap before decompression (same 4,000,000-byte core cap the publisher enforces). */
export const MAX_GZIP_BYTES = CORE_MAX_GZ;

/** The decompressed byte cap after decompression (64 MiB; protects against gzip bombs). */
export const MAX_RAW_BYTES = 64 * 1024 * 1024;

/**
 * Backlog 267 b: a core or pack load that failed is not tried again for this
 * long, keyed by the generation that asked AND the member's path
 * (`s/v1/{core,pack}/{sha256}.json.gz`; the packer shares a pack's path across
 * generations, so the path alone would let generation 1's failure answer for
 * generation 2). A success is never
 * cached negatively and a failure inside a request still reaches that request.
 */
export const NEGATIVE_CACHE_MS = 5_000;

/** Backlog 267 a: the most recently served generations whose cores and packs stay memoised. */
export const KEEP_SERVED_GENERATIONS = 2;

/**
 * Backlog 267 a: a snapshot has no end-of-request hook, so a generation that
 * was pinned by an `open()` within this lease counts as in flight and is kept
 * even when it is not among the last served ones. Longer than any request.
 */
export const PINNED_REQUEST_LEASE_MS = 60_000;

/**
 * J156 b (the Lead's reversible reading): when Redis fails to answer, a live
 * instance keeps using the last good pointer it holds; member expiry is still
 * applied per request by `lib/data`, never stale-while-revalidate. Set this to
 * `false` for the other reading (fail closed): a Redis failure then renders
 * the unavailable state even with a last good pointer. Tests cover both.
 */
export const KEEP_LAST_GOOD_POINTER_ON_REDIS_FAILURE = true;

export interface SnapshotReaderOptions {
  readonly pointer: PointerPort;
  readonly blobs: BlobPort;
  readonly now: () => Date;
  /** Exact canonical origin allowed for every Blob URL (from SNAPSHOT_BLOB_ORIGIN). */
  readonly allowedOrigin: string | null;
  readonly taxonomy?: Taxonomy;
  readonly pointerMemoMs?: number;
  readonly keepLastGoodOnRedisFailure?: boolean;
}

export interface PinnedSnapshot {
  readonly generation: number;
  readonly cutAt: string;
  readonly source: SnapshotSource;
  /** Loads only the packs of `ids`; false when any needed pack is missing or fails its checks. */
  ensureDetails(ids: readonly string[]): Promise<boolean>;
  /** The last typed detail-load failure of this request, or null. */
  readonly detailError: SnapshotError | null;
}

export type OpenSnapshotResult =
  | { readonly ok: true; readonly snapshot: PinnedSnapshot }
  | { readonly ok: false; readonly error: SnapshotError; readonly pointer: Pointer | null };

type LoadResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: SnapshotError };

type PointerReadResult =
  | { readonly ok: true; readonly pointer: Pointer }
  | { readonly ok: false; readonly error: SnapshotError };

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function isAllowedBlobUrl(value: string, allowedOrigin: string | null): boolean {
  if (allowedOrigin === null) return false;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.hostname === '') return false;
  if (url.username !== '' || url.password !== '') return false;
  if (url.origin !== allowedOrigin) return false;
  if (url.href !== value) return false;
  return true;
}

function utcDayOf(now: unknown): string | null {
  if (!(now instanceof Date)) return null;
  const ms = now.getTime();
  if (!Number.isFinite(ms)) return null;
  return now.toISOString().slice(0, 10);
}

/** SnapshotSource over a verified core: manifest carries the core's known ids and identity. */
function manifestFrom(pointer: Pointer, core: CoreBlob): Manifest {
  const part = { path: pointer.core.path, sha256: pointer.core.sha256 };
  return {
    generation: core.generation,
    cut_at: core.cut_at,
    taxonomy_revision: core.taxonomy_revision,
    pointer: {
      results: { ...part },
      receipts: { ...part },
      companies: { ...part },
      tombstones: { ...part },
      health: { ...part },
      details_prefix: PACK_PATH_PREFIX,
    },
    known_ids: core.known_ids,
  };
}

const decoder = new TextDecoder('utf-8', { fatal: true });

export class SnapshotReader {
  private readonly pointer: PointerPort;
  private readonly blobs: BlobPort;
  private readonly now: () => Date;
  private readonly allowedOrigin: string | null;
  private readonly taxonomy: Taxonomy;
  private readonly pointerMemoMs: number;
  private readonly keepLastGood: boolean;

  private pointerMemo: { checkedAtMs: number; result: PointerReadResult } | null = null;
  private pointerInFlight: Promise<PointerReadResult> | null = null;
  private pointerMemoEpoch = 0;
  private lastGood: Pointer | null = null;

  /** Loaded cores (and in-flight loads) keyed by the core SHA-256; `generation` is known once loaded. */
  private readonly cores = new Map<
    string,
    { promise: Promise<LoadResult<CoreBlob>>; generation: number | null }
  >();
  /** Loaded packs (and in-flight loads) keyed by the pack SHA-256; the generations whose cores name the pack. */
  private readonly packs = new Map<
    string,
    { promise: Promise<LoadResult<PackBlob>>; generations: Set<number>; settled: boolean }
  >();
  /** Failed loads by `generation:path`: the failure and when it happened (backlog 267 b). */
  private readonly negatives = new Map<string, { atMs: number; error: SnapshotError }>();
  /** Served generations, least recently served first, and when each was last pinned (backlog 267 a). */
  private readonly served: number[] = [];
  private readonly pinnedAtMs = new Map<number, number>();

  constructor(options: SnapshotReaderOptions) {
    this.pointer = options.pointer;
    this.blobs = options.blobs;
    this.now = options.now;
    this.allowedOrigin = options.allowedOrigin;
    this.taxonomy = options.taxonomy ?? TAXONOMY;
    this.pointerMemoMs = options.pointerMemoMs ?? POINTER_MEMO_MS;
    this.keepLastGood =
      options.keepLastGoodOnRedisFailure ??
      KEEP_LAST_GOOD_POINTER_ON_REDIS_FAILURE;
  }

  /**
   * AC-RD-10: the authenticated revalidate route drops the in-process pointer
   * memo so the next `open()` reads `snapshot:current` immediately instead of
   * waiting for the 30 s memo. Loaded immutable cores and packs stay cached;
   * an in-flight pointer read started before this call cannot refill the memo.
   */
  invalidatePointerMemo(): void {
    this.pointerMemoEpoch += 1;
    this.pointerMemo = null;
    this.pointerInFlight = null;
  }

  /**
   * One request's pinned snapshot. Reads the pointer once through the 30 s
   * memo and loads the core once per instance per hash. A failed core load
   * returns the pointer's cut time so state UI can age honestly.
   */
  async open(): Promise<OpenSnapshotResult> {
    const nowDate = this.now();
    const nowMs = nowDate instanceof Date ? nowDate.getTime() : Number.NaN;
    if (!Number.isFinite(nowMs)) {
      return {
        ok: false,
        error: new SnapshotError('invalid_clock', 'invalid reader clock'),
        pointer: null,
      };
    }
    const pointerResult = await this.readPointer(nowMs);
    if (!pointerResult.ok) {
      return { ok: false, error: pointerResult.error, pointer: null };
    }
    const pointer = pointerResult.pointer;

    const coreResult = await this.loadCore(pointer.core, pointer.generation);
    if (!coreResult.ok) {
      return { ok: false, error: coreResult.error, pointer };
    }
    const core = coreResult.value;
    // Backlog 263 a: the core's identity must be the pointer's own; mixed
    // generations or cut times fail closed.
    if (core.generation !== pointer.generation || core.cut_at !== pointer.cut_at) {
      return {
        ok: false,
        error: new SnapshotError('generation_mismatch', 'core generation or cut_at differs from the pointer'),
        pointer,
      };
    }
    if (core.taxonomy_revision !== pointer.taxonomy_revision) {
      return {
        ok: false,
        error: new SnapshotError('taxonomy_mismatch', 'core taxonomy revision differs from the pointer'),
        pointer,
      };
    }
    this.markServed(core.generation, nowMs);
    return { ok: true, snapshot: this.createPinnedSnapshot(pointer, core) };
  }

  /** Records a pinned request on `generation` and drops memo entries of generations nobody can still need. */
  private markServed(generation: number, nowMs: number): void {
    const at = this.served.indexOf(generation);
    if (at !== -1) this.served.splice(at, 1);
    this.served.push(generation);
    this.pinnedAtMs.set(generation, nowMs);
    this.evictGenerations(nowMs);
  }

  /**
   * Keeps the pinned generations (opened within the lease) and the last
   * `KEEP_SERVED_GENERATIONS` served; every other generation's core and every
   * pack that only those generations name leave the memo. An entry whose load
   * is still in flight is never dropped (and is judged again when it settles),
   * so a second lookup on a pinned snapshot shares the fetch instead of
   * repeating it.
   */
  private evictGenerations(nowMs: number): void {
    const keep = new Set(this.served.slice(-KEEP_SERVED_GENERATIONS));
    for (const [generation, at] of this.pinnedAtMs) {
      if (nowMs >= at && nowMs - at < PINNED_REQUEST_LEASE_MS) keep.add(generation);
    }
    for (const generation of [...this.served]) {
      if (!keep.has(generation)) {
        this.served.splice(this.served.indexOf(generation), 1);
        this.pinnedAtMs.delete(generation);
      }
    }
    for (const [key, entry] of this.cores) {
      if (entry.generation !== null && !keep.has(entry.generation)) this.cores.delete(key);
    }
    for (const [key, entry] of this.packs) {
      if (!entry.settled) continue; // a load in flight is never dropped: a second lookup must share it
      for (const generation of entry.generations) {
        if (!keep.has(generation)) entry.generations.delete(generation);
      }
      if (entry.generations.size === 0) this.packs.delete(key);
    }
  }

  private createPinnedSnapshot(pointer: Pointer, core: CoreBlob): PinnedSnapshot {
    const details: Record<string, DetailBlob> = { ...core.details.rolling };
    const source: SnapshotSource = {
      manifest: manifestFrom(pointer, core),
      results: core.results,
      receipts: core.receipts,
      details,
      companies: core.companies,
      tombstones: core.tombstones,
      health: core.health,
    };

    let detailError: SnapshotError | null = null;

    return {
      generation: core.generation,
      cutAt: core.cut_at,
      source,
      get detailError(): SnapshotError | null {
        return detailError;
      },
      ensureDetails: async (ids: readonly string[]): Promise<boolean> => {
        try {
          const positions = new Set<number>();
          for (const id of ids) {
            const position = core.details.index[id];
            if (position === undefined || position === -1) continue;
            positions.add(position);
          }
          const sorted = [...positions].sort((a, b) => a - b);
          for (const position of sorted) {
            const ref = core.details.packs[position];
            if (ref === undefined) {
              detailError = new SnapshotError('schema_invalid', 'detail pack position is outside the core');
              return false;
            }
            const pack = await this.loadPack(ref, core.generation);
            if (!pack.ok) {
              detailError = pack.error;
              return false;
            }
            for (const id of ids) {
              if (core.details.index[id] === position && pack.value.details[id] === undefined) {
                detailError = new SnapshotError('schema_invalid', 'a detail pack is missing a member it indexes');
                return false;
              }
            }
            for (const [id, detail] of Object.entries(pack.value.details)) {
              details[id] = detail;
            }
          }
          return true;
        } catch {
          detailError = new SnapshotError('schema_invalid', 'detail loading failed');
          return false;
        }
      },
    };
  }

  private async readPointer(nowMs: number): Promise<PointerReadResult> {
    const memo = this.pointerMemo;
    if (
      memo !== null &&
      nowMs >= memo.checkedAtMs &&
      nowMs - memo.checkedAtMs < this.pointerMemoMs
    ) {
      return memo.result;
    }
    if (this.pointerInFlight !== null) return this.pointerInFlight;
    const epoch = this.pointerMemoEpoch;
    const promise = this.refreshPointer();
    this.pointerInFlight = promise;
    try {
      const result = await promise;
      if (this.pointerMemoEpoch === epoch) {
        this.pointerMemo = { checkedAtMs: nowMs, result };
      }
      return result;
    } finally {
      if (this.pointerInFlight === promise) this.pointerInFlight = null;
    }
  }

  private pointerReadFailure(kind: 'pointer_missing' | 'pointer_unreadable'): PointerReadResult {
    if (this.keepLastGood && this.lastGood !== null) {
      return { ok: true, pointer: this.lastGood };
    }
    return { ok: false, error: new SnapshotError(kind) };
  }

  private async refreshPointer(): Promise<PointerReadResult> {
    let raw: string | null;
    try {
      raw = await this.pointer.read();
    } catch {
      return this.pointerReadFailure('pointer_unreadable');
    }
    if (raw === null) return this.pointerReadFailure('pointer_missing');
    if (typeof raw !== 'string') {
      return { ok: false, error: new SnapshotError('pointer_invalid') };
    }
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return { ok: false, error: new SnapshotError('pointer_invalid') };
    }
    const parsed = pointerSchema.safeParse(json);
    if (!parsed.success) {
      return { ok: false, error: new SnapshotError('pointer_invalid') };
    }
    const pointer = parsed.data;
    if (pointer.taxonomy_revision !== this.taxonomy.revision) {
      return { ok: false, error: new SnapshotError('taxonomy_mismatch') };
    }
    if (!isAllowedBlobUrl(pointer.core.url, this.allowedOrigin)) {
      return { ok: false, error: new SnapshotError('origin_not_allowed') };
    }
    this.lastGood = pointer;
    return { ok: true, pointer };
  }

  private loadCore(ref: CoreRef, generation: number): Promise<LoadResult<CoreBlob>> {
    const existing = this.cores.get(ref.sha256);
    if (existing !== undefined) return existing.promise;
    const negativeKey = `${generation}:${ref.path}`;
    const cached = this.negativeFor(negativeKey);
    if (cached !== null) return Promise.resolve({ ok: false, error: cached });
    const promise = this.fetchVerified(ref, (value) => {
      const parsed = createCoreBlobSchema(this.taxonomy).safeParse(value);
      return parsed.success
        ? { ok: true, value: parsed.data }
        : { ok: false, error: new SnapshotError('schema_invalid', 'the core does not parse') };
    });
    const entry = { promise, generation: null as number | null };
    this.cores.set(ref.sha256, entry);
    void promise.then((result) => {
      if (result.ok) {
        entry.generation = result.value.generation;
      } else {
        this.rememberFailure(negativeKey, result.error);
        if (this.cores.get(ref.sha256) === entry) this.cores.delete(ref.sha256);
      }
    });
    return promise;
  }

  private loadPack(ref: PackRef, generation: number): Promise<LoadResult<PackBlob>> {
    const existing = this.packs.get(ref.sha256);
    if (existing !== undefined) {
      existing.generations.add(generation);
      return existing.promise;
    }
    const negativeKey = `${generation}:${ref.path}`;
    const cached = this.negativeFor(negativeKey);
    if (cached !== null) return Promise.resolve({ ok: false, error: cached });
    const promise = this.fetchVerified(ref, (value) => {
      const parsed = createPackBlobSchema(this.taxonomy).safeParse(value);
      return parsed.success
        ? { ok: true, value: parsed.data }
        : { ok: false, error: new SnapshotError('schema_invalid', 'a detail pack does not parse') };
    });
    const entry = { promise, generations: new Set([generation]), settled: false };
    this.packs.set(ref.sha256, entry);
    void promise.then((result) => {
      entry.settled = true;
      if (!result.ok) {
        this.rememberFailure(negativeKey, result.error);
        if (this.packs.get(ref.sha256) === entry) this.packs.delete(ref.sha256);
      } else {
        const nowMs = this.now().getTime();
        if (Number.isFinite(nowMs)) this.evictGenerations(nowMs);
      }
    });
    return promise;
  }

  /** The failure under `key` (`generation:path`) while it is still inside the negative window, else null (a clock that ran backwards expires it). */
  private negativeFor(key: string): SnapshotError | null {
    const failed = this.negatives.get(key);
    if (failed === undefined) return null;
    const nowMs = this.now().getTime();
    if (nowMs >= failed.atMs && nowMs - failed.atMs < NEGATIVE_CACHE_MS) return failed.error;
    this.negatives.delete(key);
    return null;
  }

  private rememberFailure(key: string, error: SnapshotError): void {
    const nowMs = this.now().getTime();
    if (!Number.isFinite(nowMs)) return;
    for (const [key, failed] of this.negatives) {
      if (!(nowMs >= failed.atMs && nowMs - failed.atMs < NEGATIVE_CACHE_MS)) this.negatives.delete(key);
    }
    this.negatives.set(key, { atMs: nowMs, error });
  }

  /**
   * Fetch one immutable file, enforce the origin and gzip/raw caps, verify the
   * SHA-256 of the DECOMPRESSED bytes, then parse its JSON. `countFetch` runs
   * once per actual Blob fetch and its failure is swallowed (AC-RD-5).
   */
  private async fetchVerified<T>(
    ref: { readonly url: string; readonly sha256: string },
    parse: (value: unknown) => LoadResult<T>,
  ): Promise<LoadResult<T>> {
    if (!isAllowedBlobUrl(ref.url, this.allowedOrigin)) {
      return { ok: false, error: new SnapshotError('origin_not_allowed') };
    }
    let bytes: Uint8Array;
    try {
      bytes = await this.blobs.fetch(ref.url);
    } catch (error) {
      if (error instanceof BlobFetchError) {
        if (error.kind === 'redirect') {
          return { ok: false, error: new SnapshotError('redirect_not_allowed') };
        }
        if (error.kind === 'not_found') {
          return { ok: false, error: new SnapshotError('blob_missing') };
        }
      }
      return { ok: false, error: new SnapshotError('blob_fetch_failed') };
    } finally {
      await this.countFetch();
    }

    if (!(bytes instanceof Uint8Array)) {
      return { ok: false, error: new SnapshotError('blob_fetch_failed') };
    }
    if (bytes.byteLength > MAX_GZIP_BYTES) {
      return { ok: false, error: new SnapshotError('too_large', 'compressed file is over the gzip cap') };
    }

    let raw: Uint8Array;
    try {
      raw = gunzipSync(bytes, { maxOutputLength: MAX_RAW_BYTES });
    } catch (error) {
      const code =
        typeof error === 'object' && error !== null && 'code' in error
          ? (error as { code?: unknown }).code
          : undefined;
      if (code === 'ERR_BUFFER_TOO_LARGE') {
        return { ok: false, error: new SnapshotError('too_large', 'decompressed file is over the raw cap') };
      }
      return { ok: false, error: new SnapshotError('gzip_invalid') };
    }
    if (raw.byteLength > MAX_RAW_BYTES) {
      return { ok: false, error: new SnapshotError('too_large', 'decompressed file is over the raw cap') };
    }
    if (sha256Hex(raw) !== ref.sha256) {
      return { ok: false, error: new SnapshotError('hash_mismatch') };
    }

    let value: unknown;
    try {
      value = JSON.parse(decoder.decode(raw));
    } catch {
      return { ok: false, error: new SnapshotError('schema_invalid', 'file is not valid JSON') };
    }
    return parse(value);
  }

  private async countFetch(): Promise<void> {
    const day = utcDayOf(this.now());
    if (day === null) return;
    try {
      await this.pointer.countFetch(day);
    } catch {
      // A metric failure must never fail a request (AC-RD-5).
    }
  }
}

export function createSnapshotReader(options: SnapshotReaderOptions): SnapshotReader {
  return new SnapshotReader(options);
}
