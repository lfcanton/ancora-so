/**
 * Where the per-host permits live (architecture §4.4, contracts C2). The store is the shared
 * state: two shards of one run, or two runs, see the same permits. Two implementations:
 * `memoryPermitStore.ts` (tests, local) and `pgPermitStore.ts` (the existing `host_permits`
 * table, no migration).
 *
 * One table holds both kinds of row. A PERMIT is `(host, request_id, expires_at = now + ttl)`.
 * A PARK is the same table with the reserved `request_id = '__park__'` and `expires_at = park
 * end`: it is never counted among the permits, a live park makes `tryAcquire` answer `parked`,
 * and `park` only ever extends (never shortens an existing longer park).
 *
 * Time is always the injected clock, never the database clock. A row is LIVE while
 * `expires_at > now`; at exactly `expires_at` it is dead.
 *
 * THE CLOCK IS READ AFTER THE LOCK (D7c-1). `tryAcquire` takes `now` as a function and a store
 * calls it ONCE, after it holds the host's lock, so a long wait for the lock cannot leave the
 * store computing a gap, a permit expiry or a "is the gap over" test from a stale instant. The
 * gap is therefore spaced by the instants permits are GRANTED (the store's write). Stated
 * precision: the latency from a grant to the `fetch` call (milliseconds) and the agreement
 * between the clocks of two processes (every shard uses the same injected clock source; in
 * production the runner's wall clock) are accepted, not corrected.
 *
 * INSTANTS ARE VALIDATED BEFORE ANYTHING IS WRITTEN (D7c-6). `now`, the permit expiry, the gap
 * end and a park end must be real dates between year 1 and year 9999 (`assertInstant`), the
 * gap at most the caller's `maxGapMs`; otherwise a `RangeError` is thrown and nothing is written,
 * in both stores alike.
 */
import { ceilMs } from './millis.ts';

/** The reserved `request_id` of a park row. A real permit may never use it. */
export const PARK_ID = '__park__';
/** The reserved `request_id` of a gap row (the earliest start of the next request). A real permit may never use it. */
export const GAP_ID = '__gap__';

export interface TryAcquireRequest {
  readonly host: string;
  readonly requestId: string;
  /**
   * The injected clock. A `Date` is used as given (tests); a function is called once, AFTER the
   * store holds the host's lock (the limiter passes its clock).
   */
  readonly now: Date | (() => Date);
  /** The permit lives this long unless released. */
  readonly ttlMs: number;
  /** At most this many LIVE permits per host (the park row is not one). */
  readonly maxPermits: number;
  /**
   * Row D7c: when set (finite and above 0), the permit this call takes also sets the gap row to
   * `now + minGapMs`, so no request to the host STARTS before then. Anything else (absent, 0,
   * negative, not finite) sets no gap. A live gap blocks this call whether or not it sets one.
   */
  readonly minGapMs?: number;
  /** The longest gap this caller may set (the policy cap). A larger `minGapMs` is a `RangeError`. Absent: only representability is checked. */
  readonly maxGapMs?: number;
  /**
   * Take a permit even when a gap is live, and set none (D7c-2: the robots.txt request, one per
   * host per 24 h, must never starve behind feed requests). A park and the permit limit still apply.
   */
  readonly ignoreGap?: boolean;
}

export type TryAcquireResult =
  | { readonly kind: 'acquired'; readonly expiresAt: Date }
  | { readonly kind: 'full' }
  | { readonly kind: 'parked'; readonly until: Date }
  /** A live gap: no permit was taken; the next request may start at `until`. */
  | { readonly kind: 'gap'; readonly until: Date };

export interface PermitStore {
  /** Atomic: purges this host's expired rows, answers `parked`, `gap`, `full` or takes a permit (and sets the gap when `minGapMs` asks). */
  tryAcquire(request: TryAcquireRequest): Promise<TryAcquireResult>;
  /** Deletes one permit row. Unknown or already deleted: a no-op. Never touches a park or a gap row. */
  release(host: string, requestId: string): Promise<void>;
  /** Parks `host` until `until`; only extends. A window already over at `now` writes nothing. */
  park(host: string, until: Date, now: Date): Promise<void>;
  /** The end of the live park of `host`, or null. */
  parkedUntil(host: string, now: Date): Promise<Date | null>;
  /** The end of the live gap of `host`, or null. */
  gapUntil(host: string, now: Date): Promise<Date | null>;
  /** Live permits of `host` (the park and gap rows are not counted). */
  liveCount(host: string, now: Date): Promise<number>;
}

/**
 * The whole milliseconds a gap lasts, or null for "no gap": a `minGapMs` that is absent, not
 * finite or not above 0 sets none. A fraction rounds UP (a gap is never shorter than asked, and
 * at least 1 ms), with a guard for floating-point noise (`ceilMs`).
 */
export function gapMsOf(minGapMs: number | undefined): number | null {
  if (minGapMs === undefined || !Number.isFinite(minGapMs) || minGapMs <= 0) return null;
  return ceilMs(minGapMs);
}

/** The first instant a store accepts (0001-01-01): Postgres `timestamptz` and the JS `Date` agree from here to `MAX_INSTANT_MS`, as plain 4-digit-year ISO strings. */
export const MIN_INSTANT_MS = -62_135_596_800_000;
/** The last instant a store accepts (9999-12-31T23:59:59.999Z), inside both the JS `Date` and the Postgres range. */
export const MAX_INSTANT_MS = 253_402_300_799_999;

/**
 * The year 1 to year 9999 range is the Lead's APPROVED decision (D7c-6, 2026-12-22), not a limit
 * hidden by accident: it is the range where a JS `Date` and Postgres `timestamptz` agree as plain
 * 4-digit-year ISO strings, and an instant outside it is never a real permit, gap or park end.
 *
 * Throws `RangeError` unless `ms` is a finite instant in [`MIN_INSTANT_MS`, `MAX_INSTANT_MS`]. */
export function assertInstant(name: string, ms: number): void {
  if (!Number.isFinite(ms) || ms < MIN_INSTANT_MS || ms > MAX_INSTANT_MS) {
    throw new RangeError(`${name} must be a valid instant (year 1 to year 9999), got ${ms}`);
  }
}

/** A `Date` whose time is a valid instant, or a `RangeError`; also refuses a value that is not a `Date`. */
export function validDate(name: string, value: unknown): Date {
  if (!(value instanceof Date)) throw new RangeError(`${name} must be a Date`);
  assertInstant(name, value.getTime());
  return value;
}

/** The instant a request's `now` stands for: the `Date` itself, or what its clock function says right now. */
export function nowOf(now: Date | (() => Date)): Date {
  return typeof now === 'function' ? now() : now;
}

/** What `tryAcquire` writes, all validated: the clock instant, the permit expiry and the gap end (null for none). */
export interface AcquirePlan {
  readonly nowMs: number;
  readonly expiresAtMs: number;
  readonly gapUntilMs: number | null;
}

/**
 * Reads the clock (call it AFTER the lock is held), validates every instant and returns the plan.
 * Throws `RangeError` BEFORE the caller writes anything. Used by both stores, so they agree.
 */
export function planAcquire(request: TryAcquireRequest): AcquirePlan {
  const now = validDate('now', nowOf(request.now));
  const nowMs = now.getTime();
  assertInstant('permit expiry (now + ttlMs)', nowMs + request.ttlMs);
  const expiresAtMs = nowMs + request.ttlMs;
  const gapMs = request.ignoreGap === true ? null : gapMsOf(request.minGapMs);
  if (gapMs === null) return { nowMs, expiresAtMs, gapUntilMs: null };
  if (request.maxGapMs !== undefined && gapMs > request.maxGapMs) {
    throw new RangeError(`the gap of ${gapMs} ms is above the cap of ${request.maxGapMs} ms`);
  }
  assertInstant('gap end (now + minGapMs)', nowMs + gapMs);
  return { nowMs, expiresAtMs, gapUntilMs: nowMs + gapMs };
}

export function assertPermitId(requestId: string): void {
  if (requestId === PARK_ID || requestId === GAP_ID || requestId === '') {
    throw new RangeError(`"${requestId}" is not a valid permit request id`);
  }
}
