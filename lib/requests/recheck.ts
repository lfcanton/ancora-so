/**
 * Recheck-request port (W7, AC-D4, architecture §3/§6). No `next/*` here.
 *
 * "Report as closed" creates a recheck request for a posting. Duplicates for
 * the same posting within one hour are merged (answer `merged`, count once);
 * the daily limit is 10 per salted IP hash per UTC day. The port never sees a
 * raw IP: only the 16-hex salted hash.
 *
 * Redis does not exist yet (S1). The dev/test default is a bounded in-memory
 * sink; the production default stores nothing and the route answers
 * `{ status: 'unavailable' }`, never `sent`.
 */
import {
  getOrRegisterSeamRecheckSink,
  isE2eEnabled,
  type SeamEnv,
} from '../e2e/seam';
import { isValidDay } from './http';
import {
  InMemoryDailyRateLimiter,
  RECHECK_DAILY_LIMIT,
  type RateLimiter,
  type RateLimitInput,
} from './rateLimit';

export interface RecheckInput {
  /** UTC calendar day, `YYYY-MM-DD`, from the server clock. */
  day: string;
  /** Posting id from the current snapshot. */
  posting: string;
  /** 16 lowercase hex HMAC-SHA-256 hash of the client IP; never the raw IP. */
  ipHash: string;
}

export type RecheckResult = 'created' | 'merged' | 'limited';

export interface RecheckSink {
  recordRecheck(input: RecheckInput): RecheckResult | Promise<RecheckResult>;
}

export const RECHECK_MERGE_WINDOW_MS = 60 * 60 * 1000;
export const REQUEST_IP_HASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_RECHECK_ENTRIES = 1000;

const IP_HASH_PATTERN = /^[0-9a-f]{16}$/;

function isValidRecheckInput(
  input: RecheckInput | null | undefined,
): input is RecheckInput {
  if (!input || typeof input !== 'object') return false;
  const { day, posting, ipHash } = input;
  return (
    isValidDay(day) &&
    typeof posting === 'string' &&
    posting.length > 0 &&
    posting.length <= 128 &&
    typeof ipHash === 'string' &&
    IP_HASH_PATTERN.test(ipHash)
  );
}

export interface RecheckEntry {
  day: string;
  posting: string;
  /** Dropped to null once the request is 7 days old. */
  ipHash: string | null;
  recordedAtMs: number;
}

export interface InMemoryRecheckSinkOptions {
  /** Defaults to a bounded in-memory daily limiter with limit 10. */
  limiter?: RateLimiter;
  /** Clock for the one-hour merge window and 7-day hash retention. */
  now?: () => number;
  limit?: number;
}

/**
 * Bounded in-memory sink for dev and tests (never the production sink before
 * S1). Extra identifier fields are ignored and never stored. Entries older
 * than 7 days keep the request but lose their IP hash.
 */
export class InMemoryRecheckSink implements RecheckSink {
  private items: RecheckEntry[] = [];
  private readonly limiter: RateLimiter;
  private readonly now: () => number;

  constructor(options: InMemoryRecheckSinkOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.limiter =
      options.limiter ??
      new InMemoryDailyRateLimiter(options.limit ?? RECHECK_DAILY_LIMIT);
  }

  recordRecheck(input: RecheckInput): RecheckResult {
    if (!isValidRecheckInput(input)) return 'limited';
    const nowMs = this.now();
    if (!Number.isFinite(nowMs)) return 'limited';
    this.dropOldHashes(nowMs);

    const duplicate = this.items.find(
      (entry) =>
        entry.posting === input.posting &&
        nowMs - entry.recordedAtMs < RECHECK_MERGE_WINDOW_MS,
    );
    if (duplicate !== undefined) return 'merged';

    const limiterInput: RateLimitInput = { ipHash: input.ipHash, nowMs };
    const allowed = this.limiter.allow(limiterInput);
    if (!allowed) return 'limited';

    if (this.items.length >= MAX_RECHECK_ENTRIES) {
      this.items.shift();
    }
    this.items.push({
      day: input.day,
      posting: input.posting,
      ipHash: input.ipHash,
      recordedAtMs: nowMs,
    });
    return 'created';
  }

  private dropOldHashes(nowMs: number): void {
    for (const entry of this.items) {
      if (
        entry.ipHash !== null &&
        nowMs - entry.recordedAtMs >= REQUEST_IP_HASH_RETENTION_MS
      ) {
        entry.ipHash = null;
      }
    }
  }

  /** Read-only view for tests and dev introspection; never contains a raw IP. */
  entries(): RecheckEntry[] {
    return this.items.map((entry) => ({ ...entry }));
  }

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
    (this.limiter as { clear?: () => void }).clear?.();
  }
}

/**
 * Production default until S1: stores nothing. The route checks
 * `recheckSinkIsAvailable` and answers `{ status: 'unavailable' }`; if called
 * directly this safe fallback refuses the write (`limited`).
 */
export class UnavailableRecheckSink implements RecheckSink {
  recordRecheck(): RecheckResult {
    return 'limited';
  }
}

/** True when the sink actually keeps requests (false for the production default). */
export function recheckSinkIsAvailable(sink: RecheckSink): boolean {
  return !(sink instanceof UnavailableRecheckSink);
}

/** Single swap point for the active sink. S1 replaces the production branch. */
export function createDefaultRecheckSink(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  env: SeamEnv = process.env,
): RecheckSink {
  if (isE2eEnabled(env)) {
    return getOrRegisterSeamRecheckSink(
      () =>
        new InMemoryRecheckSink({
          limiter: new InMemoryDailyRateLimiter(RECHECK_DAILY_LIMIT),
        }),
    );
  }
  if (nodeEnv === 'production') return new UnavailableRecheckSink();
  return new InMemoryRecheckSink({
    limiter: new InMemoryDailyRateLimiter(RECHECK_DAILY_LIMIT),
  });
}

let activeRecheckSink: RecheckSink = createDefaultRecheckSink();

export function getRecheckSink(): RecheckSink {
  return activeRecheckSink;
}

/** Test/S1 seam: replace the active sink. */
export function setRecheckSink(sink: RecheckSink): void {
  activeRecheckSink = sink;
}

/** Restore the environment default (tests). */
export function resetRecheckSink(): void {
  activeRecheckSink = createDefaultRecheckSink();
}
