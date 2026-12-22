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
 */
import type { EtiquettePolicy } from './policy.ts';

export type BreakerCheck =
  | { readonly kind: 'allow' }
  /** The cooldown is over: this caller is THE probe and must `record` its result. */
  | { readonly kind: 'probe' }
  | { readonly kind: 'open'; readonly until: Date };

export type BreakerRecord = 'success' | 'failure' | 'neutral';

export interface HostBreaker {
  check(host: string): BreakerCheck;
  record(host: string, outcome: BreakerRecord): void;
}

interface HostState {
  failures: number;
  /** ms since epoch; null while closed. */
  openUntil: number | null;
  probing: boolean;
  probeStartedAt: number;
}

export function createHostBreaker(deps: { readonly now: () => Date; readonly policy: EtiquettePolicy }): HostBreaker {
  const { now, policy } = deps;
  const states = new Map<string, HostState>();
  const stateOf = (host: string): HostState => {
    let state = states.get(host);
    if (!state) states.set(host, (state = { failures: 0, openUntil: null, probing: false, probeStartedAt: 0 }));
    return state;
  };

  return {
    check(host) {
      const state = stateOf(host);
      if (state.openUntil === null) return { kind: 'allow' };
      const nowMs = now().getTime();
      if (nowMs < state.openUntil) return { kind: 'open', until: new Date(state.openUntil) };
      if (state.probing) {
        // Another caller holds the probe: an estimate of when this host is next worth asking.
        return { kind: 'open', until: new Date(Math.max(nowMs, state.probeStartedAt + policy.breakerCooldownMs)) };
      }
      state.probing = true;
      state.probeStartedAt = nowMs;
      return { kind: 'probe' };
    },

    record(host, outcome) {
      const state = stateOf(host);
      const nowMs = now().getTime();
      if (state.openUntil !== null && nowMs < state.openUntil) return;
      if (outcome === 'neutral') {
        state.probing = false;
        return;
      }
      if (outcome === 'success') {
        state.failures = 0;
        state.openUntil = null;
        state.probing = false;
        return;
      }
      state.failures += 1;
      state.probing = false;
      if (state.failures >= policy.breakerFailureThreshold) state.openUntil = nowMs + policy.breakerCooldownMs;
    },
  };
}
