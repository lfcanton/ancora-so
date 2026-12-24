/**
 * The production robots.txt request: `guardedFetch` for `https://<host>/robots.txt`, with the
 * SAME etiquette as every other request (a permit, the breaker, the User-Agent, the 20 s timeout,
 * the retries) and two differences: the robots gate is switched off for this one call (no
 * recursion: the context carries a gate that throws if it is ever asked), and the body is cut at
 * `maxRobotsBytes` instead of failing (RFC 9309 §2.5: parse 500 KiB, ignore the rest).
 *
 * What comes back is a plain description for the gate: the final HTTP status and text, a failure
 * (anything that is not an HTTP answer), or an abort. The gate decides what each status means.
 */
import type { BoardRef, FetchContext, FetchLike, HostPermits, RobotsGate } from '../../core/adapter.ts';
import { DEFAULT_POLICY } from '../../core/policy.ts';
import { guardedFetch, type GuardDeps } from '../guardedFetch.ts';

export type RobotsFetchResult =
  /**
   * Any final HTTP status, 3xx included (a redirect off-host or past the hop limit is handed back as is).
   * `truncated` is true when the stream was cut at `maxRobotsBytes`: the body then ends in a possibly
   * partial line, which the gate must drop before parsing or storing (half a rule is never used).
   */
  | { readonly kind: 'response'; readonly status: number; readonly body: string; readonly truncated: boolean }
  /** No HTTP answer: network, timeout, the host parked or its breaker open, a body that cannot be kept. */
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'aborted' };

/** Fetches the robots.txt of `host`; never throws an `AbortError`. */
export type RobotsFetcher = (host: string, signal: AbortSignal) => Promise<RobotsFetchResult>;

export interface RobotsFetcherDeps {
  readonly fetch: FetchLike;
  readonly permits: HostPermits;
  readonly now: () => Date;
  /** The same breaker, policy, sleep and timeout the adapters' `guardedFetch` calls use. */
  readonly guard: GuardDeps;
}

const NO_RECURSION: RobotsGate = {
  async check() {
    throw new Error('the robots.txt request must never consult the robots gate');
  },
};

export function createRobotsFetcher(deps: RobotsFetcherDeps): RobotsFetcher {
  const decoder = new TextDecoder('utf-8');
  return async (host, signal) => {
    const ctx: FetchContext = {
      pollId: `robots:${host}`,
      fetch: deps.fetch,
      now: deps.now,
      signal,
      permits: deps.permits,
      robots: NO_RECURSION,
    };
    const board: BoardRef = { id: host, ats: 'robots', host, slug: 'robots.txt', lastJobCount: null, consecutiveFailures: 0 };
    const result = await guardedFetch(
      ctx,
      board,
      `https://${host}/robots.txt`,
      { method: 'GET', headers: { accept: 'text/plain, */*;q=0.1' } },
      deps.guard,
      { skipRobots: true, maxResponseBytes: deps.guard.policy.maxRobotsBytes, oversize: 'truncate' },
    );
    switch (result.kind) {
      case 'response':
        // D26d-1: a robots.txt answer carrying `cf-mitigated` (any value, any status) is a bot challenge, the exact thing seen on a tenant (research §2.1c).
        // The host is held for `challengeHoldMs` (24 h) through the same permit store every adapter parks with, and the answer is "not checked": a failure,
        // never an allow-all and never cached, so the gate's refresh fails and the board defers, with NO request to the host until the hold ends.
        // (Before this, the guard's 60 s park floor was the only brake and the file was asked again every 15 minutes.)
        if (result.response.headers.has('cf-mitigated')) {
          const holdMs = (deps.guard.fetchPolicy ?? DEFAULT_POLICY).challengeHoldMs;
          await deps.permits.park(host, new Date(deps.now().getTime() + holdMs)).catch(() => undefined);
          return { kind: 'failed', reason: `challenged (cf-mitigated, HTTP ${result.response.status}): the host is held ${holdMs} ms` };
        }
        return {
          kind: 'response',
          status: result.response.status,
          body: decoder.decode(await result.response.arrayBuffer()),
          truncated: result.truncated,
        };
      case 'aborted':
        return { kind: 'aborted' };
      case 'host_unavailable':
        return { kind: 'failed', reason: `host_unavailable (${result.reason})` };
      case 'transport_error':
        return { kind: 'failed', reason: `${result.error}: ${result.message}` };
      default:
        return { kind: 'failed', reason: result.kind };
    }
  };
}
