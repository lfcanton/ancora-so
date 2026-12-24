/**
 * No request after the lease (row D15a, fix round D15a-2), and the records of the host parks. Pure: the clock, the timer and the abort arrive as parameters.
 *
 * `deadlineFetch` wraps the `fetch` the adapter's `guardedFetch` calls. It runs IMMEDIATELY BEFORE each dispatch, AFTER the permit is held (a permit or gap wait can be
 * long), for every request behind it: an index, a detail, a retry, a redirect hop. It compares the injected clock plus the request's own time budget with the lease
 * deadline (`lease.until - commitMargin`): when it does not fit, it does NOT send. It aborts the board's signal and throws an `AbortError`, which `guardedFetch` reads as
 * `aborted` (the contract of every adapter: the poll ends, nothing is half-committed). The request that does go out gets a signal computed from the time left AT DISPATCH,
 * never from an earlier reading, so a long permit wait or a slow DB call before the adapter cannot leave a stale remainder behind.
 */
import type { FetchLike, HostPermits, RobotsGate } from '../core/adapter.ts';
import { SliceEndedError } from '../etiquette/errors.ts';
import type { ParkRecord } from './types.ts';

export interface DeadlineFetch extends FetchLike {
  /** How many dispatches were refused because they no longer fit before the deadline. */
  readonly refused: () => number;
}

export interface DeadlineInput {
  readonly clock: () => Date;
  /** The instant after which nothing may be sent: `lease.until - commitMarginMs`. */
  readonly limit: Date;
  readonly requestBudgetMs: number;
  readonly timeoutSignal: (ms: number) => AbortSignal;
  /** Aborts the board's own signal (the one the adapter and the guard read). */
  readonly abort: () => void;
  /**
   * D15c-1: the END OF A SLICE. A request that would START at or after `at` is not sent, and it does NOT abort the board: it throws a `SliceEndedError` that `guardedFetch` reads as `aborted` for THIS
   * request while the board's signal stays live, so the adapter stops politely and returns what it fetched (`details_deferred`). A request that starts before it gets a hard timeout of the time left
   * to `at` plus `graceMs` (the adapters' own margin), so a slow answer cannot run on for minutes. `clock` is the injected clock the slice end is measured on.
   */
  readonly stop?: { readonly at: Date; readonly clock: () => Date; readonly graceMs: number };
}

export function deadlineFetch(inner: FetchLike, input: DeadlineInput): DeadlineFetch {
  let refused = 0;
  const impl: FetchLike = async (url, init) => {
    const now = input.clock().getTime();
    const left = input.limit.getTime() - now;
    if (left < input.requestBudgetMs) {
      refused += 1;
      input.abort();
      throw new DOMException('the lease deadline leaves no time for this request', 'AbortError');
    }
    let allowed = left;
    if (input.stop !== undefined) {
      const sliceLeft = input.stop.at.getTime() - input.stop.clock().getTime();
      if (sliceLeft <= 0) {
        refused += 1;
        throw new SliceEndedError();
      }
      allowed = Math.min(left, sliceLeft + input.stop.graceMs);
    }
    const signal = init?.signal === undefined || init.signal === null ? input.timeoutSignal(allowed) : AbortSignal.any([init.signal, input.timeoutSignal(allowed)]);
    return inner(url, { ...init, signal });
  };
  return Object.assign(impl, { refused: () => refused });
}

/** A `HostPermits` that tells `sink` about every park the guard makes (the window it asks for), and forwards everything else unchanged. */
export function recordingPermits(inner: HostPermits, sink: ParkRecord[], source: ParkRecord['source']): HostPermits {
  return {
    acquire: (host, signal, options) => inner.acquire(host, signal, options),
    async park(host, until) {
      sink.push({ host, until, source });
      await inner.park(host, until);
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// The robots.txt request (D15a re-check, D15a-2): ONE request is shared by every board waiting for the same host (the gate's single flight), so it cannot take one board's
// deadline. Two layers close the gap. Each BOARD wraps its robots gate (`deadlineRobots`): immediately before it asks, it checks its own deadline and, when it does not fit,
// ends the poll as `aborted`. The shared request itself goes through `guardedRobotsFetch`: immediately before ITS dispatch (after its permit wait, retries and all) it checks the
// time left of EVERY board waiting for it; when one of them cannot take the request, it is not sent, that board is told (`blocked`) and ends its poll as `aborted`, and the
// other boards simply see a refresh that failed (a `defer`, retried in minutes).
// ---------------------------------------------------------------------------------------------------------------------------------------

export interface DispatchWaiter {
  /** Milliseconds this board still has before ITS deadline, on the clock that decides its lease. */
  readonly left: () => number;
  /** Set by the shared fetch when it refused to send because of this board. */
  blocked: boolean;
}

export interface DispatchGuard {
  readonly waiters: Set<DispatchWaiter>;
}

export const newDispatchGuard = (): DispatchGuard => ({ waiters: new Set() });

export function guardedRobotsFetch(inner: FetchLike, guard: DispatchGuard, input: { readonly requestBudgetMs: number; readonly timeoutSignal: (ms: number) => AbortSignal }): FetchLike {
  return async (url, init) => {
    let left = Number.POSITIVE_INFINITY;
    let refuse = false;
    for (const waiter of guard.waiters) {
      const remaining = waiter.left();
      left = Math.min(left, remaining);
      if (remaining < input.requestBudgetMs) {
        waiter.blocked = true;
        refuse = true;
      }
    }
    if (refuse) throw new DOMException('a board waiting for robots.txt has no time left for this request', 'AbortError');
    if (!Number.isFinite(left)) return inner(url, init);
    const signal = init?.signal === undefined || init.signal === null ? input.timeoutSignal(left) : AbortSignal.any([init.signal, input.timeoutSignal(left)]);
    return inner(url, { ...init, signal });
  };
}

export interface DeadlineRobots extends RobotsGate {
  readonly refused: () => number;
}

export function deadlineRobots(
  inner: RobotsGate,
  input: { readonly guard: DispatchGuard | undefined; readonly left: () => number; readonly requestBudgetMs: number; readonly abort: () => void; readonly stopped?: () => boolean },
): DeadlineRobots {
  let refused = 0;
  return {
    refused: () => refused,
    async check(url, signal) {
      // D15c-1: the end of a slice: no robots request after it either. It ends THIS request as `aborted` and leaves the board's signal alone (the adapter stops politely).
      if (input.stopped?.() === true) {
        refused += 1;
        return { kind: 'aborted' };
      }
      if (input.left() < input.requestBudgetMs) {
        refused += 1;
        input.abort();
        return { kind: 'aborted' };
      }
      const waiter: DispatchWaiter = { left: input.left, blocked: false };
      input.guard?.waiters.add(waiter);
      let decision;
      try {
        decision = await inner.check(url, signal);
      } finally {
        input.guard?.waiters.delete(waiter);
      }
      if (waiter.blocked && decision.kind === 'refresh_failed_expired') {
        refused += 1;
        input.abort();
        return { kind: 'aborted' };
      }
      return decision;
    },
  };
}
