/**
 * The per-host circuit breaker (plan row D3). In-process and per run: it is a skip of the host
 * for this run and never changes a board's state.
 *
 * - After `breakerFailureThreshold` consecutive failed requests on a host (a transport error, a
 *   timeout, a 5xx that is not a parked 503) it OPENS for `breakerCooldownMs`.
 * - While open, `check` answers `open` with the end of the window; `guardedFetch` then returns
 *   `host_unavailable` without taking a permit or sending a request.
 * - When the cooldown is over, the next `check` is a single half-open PROBE (`probe`); other
 *   callers keep seeing `open` while it is in flight. A success closes the breaker, a failure
 *   opens it again for a full cooldown, `neutral` (an abort, a 429, a parked host) just gives
 *   the probe back.
 * - A success resets the count. A 429 or a 503 with `Retry-After` is `neutral`: the host
 *   answered and parked itself, which is not a failure.
 * - A result that arrives while the breaker is already open (a request that started earlier)
 *   is ignored.
 * - `peek` is the read-only look (D7c-3): `open` while the host is skipped, `allow` otherwise, and
 *   it never takes the half-open probe. `guardedFetch` peeks before it waits for a permit and
 *   gap, and `check`s (takes the probe) only at dispatch, so a probe ticket never waits.
 * - PROBE OWNERSHIP (backlog 168): `record` takes the `check` result of the request that
 *   reports. While a half-open probe is in flight, only the probe's own result counts; a late
 *   result of a request that checked BEFORE the breaker opened (a `neutral` abort, a `success`)
 *   is ignored, so it can neither hand the probe back (two probes) nor close the breaker.
 */
import type { EtiquettePolicy } from './policy.ts';

export type BreakerCheck =
  | { readonly kind: 'allow' }
  /** The cooldown is over: this caller is THE probe and must `record` its result, passing this very object. */
  | { readonly kind: 'probe' }
  | { readonly kind: 'open'; readonly until: Date };

export type BreakerRecord = 'success' | 'failure' | 'neutral';

export type BreakerPeek = { readonly kind: 'allow' } | { readonly kind: 'open'; readonly until: Date };

export interface HostBreaker {
  /** Read-only: `open` (with an estimate of its end) while the host is skipped, else `allow`. Never takes the half-open probe. */
  peek(host: string): BreakerPeek;
  check(host: string): BreakerCheck;
  /**
   * `check` is what `check()` answered to the request that now reports (its identity is how the
   * probe is recognised). Leave it out only for a result that belongs to no request: it is then
   * never the probe's.
   */
  record(host: string, outcome: BreakerRecord, check?: BreakerCheck): void;
}

interface HostState {
  failures: number;
  /** ms since epoch; null while closed. */
  openUntil: number | null;
  probing: boolean;
  probeStartedAt: number;
  /** The `check` answer that made its caller the probe; null when no probe is in flight. */
  probeTicket: BreakerCheck | null;
}

export function createHostBreaker(deps: { readonly now: () => Date; readonly policy: EtiquettePolicy }): HostBreaker {
  const { now, policy } = deps;
  const states = new Map<string, HostState>();
  const stateOf = (host: string): HostState => {
    let state = states.get(host);
    if (!state) states.set(host, (state = { failures: 0, openUntil: null, probing: false, probeStartedAt: 0, probeTicket: null }));
    return state;
  };

  return {
    peek(host) {
      const state = stateOf(host);
      if (state.openUntil === null) return { kind: 'allow' };
      const nowMs = now().getTime();
      if (nowMs < state.openUntil) return { kind: 'open', until: new Date(state.openUntil) };
      if (state.probing) return { kind: 'open', until: new Date(Math.max(nowMs, state.probeStartedAt + policy.breakerCooldownMs)) };
      return { kind: 'allow' };
    },

    check(host) {
      const state = stateOf(host);
      if (state.openUntil === null) return { kind: 'allow' };
      const nowMs = now().getTime();
      if (nowMs < state.openUntil) return { kind: 'open', until: new Date(state.openUntil) };
      if (state.probing) {
        // Another caller holds the probe: an estimate of when this host is next worth asking.
        return { kind: 'open', until: new Date(Math.max(nowMs, state.probeStartedAt + policy.breakerCooldownMs)) };
      }
      const ticket: BreakerCheck = { kind: 'probe' };
      state.probing = true;
      state.probeStartedAt = nowMs;
      state.probeTicket = ticket;
      return ticket;
    },

    record(host, outcome, check) {
      const state = stateOf(host);
      const nowMs = now().getTime();
      if (state.openUntil !== null && nowMs < state.openUntil) return;
      // A probe is in flight and this is not its result: a request that started earlier. Ignored.
      if (state.probing && check !== state.probeTicket) return;
      const endProbe = () => {
        state.probing = false;
        state.probeTicket = null;
      };
      if (outcome === 'neutral') {
        endProbe();
        return;
      }
      if (outcome === 'success') {
        state.failures = 0;
        state.openUntil = null;
        endProbe();
        return;
      }
      state.failures += 1;
      endProbe();
      if (state.failures >= policy.breakerFailureThreshold) state.openUntil = nowMs + policy.breakerCooldownMs;
    },
  };
}
