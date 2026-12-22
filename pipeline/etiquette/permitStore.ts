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
 * Time is always the injected `now`, never the database clock. A row is LIVE while
 * `expires_at > now`; at exactly `expires_at` it is dead.
 */

/** The reserved `request_id` of a park row. A real permit may never use it. */
export const PARK_ID = '__park__';

export interface TryAcquireRequest {
  readonly host: string;
  readonly requestId: string;
  readonly now: Date;
  /** The permit lives this long unless released. */
  readonly ttlMs: number;
  /** At most this many LIVE permits per host (the park row is not one). */
  readonly maxPermits: number;
}

export type TryAcquireResult =
  | { readonly kind: 'acquired'; readonly expiresAt: Date }
  | { readonly kind: 'full' }
  | { readonly kind: 'parked'; readonly until: Date };

export interface PermitStore {
  /** Atomic: purges this host's expired rows, answers `parked`, `full` or takes a permit. */
  tryAcquire(request: TryAcquireRequest): Promise<TryAcquireResult>;
  /** Deletes one permit row. Unknown or already deleted: a no-op. Never touches a park row. */
  release(host: string, requestId: string): Promise<void>;
  /** Parks `host` until `until`; only extends. A window already over at `now` writes nothing. */
  park(host: string, until: Date, now: Date): Promise<void>;
  /** The end of the live park of `host`, or null. */
  parkedUntil(host: string, now: Date): Promise<Date | null>;
  /** Live permits of `host` (the park row is not counted). */
  liveCount(host: string, now: Date): Promise<number>;
}

export function assertPermitId(requestId: string): void {
  if (requestId === PARK_ID || requestId === '') {
    throw new RangeError(`"${requestId}" is not a valid permit request id`);
  }
}
