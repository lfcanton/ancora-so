/**
 * The robots gate (architecture §4.7, contracts C2, RFC 9309): `RobotsGate` for `guardedFetch`,
 * called FIRST for every URL. The robots.txt that governs is the one of the URL's own host.
 *
 *   fresh cached rules      -> decide, no request. Fresh means `now < expiresAt` (24 h after the fetch).
 *   2xx                     -> parse the text, cache it (raw), decide.
 *   4xx other than 429      -> "unavailable" (RFC 9309 §2.3.1.3, 401 and 403 included): no rules, allow all, cached 24 h.
 *   429, 5xx, 3xx, network, timeout, host parked or breaker open
 *                           -> the refresh FAILED. With no fresh rules the answer is
 *                              `refresh_failed_expired` (C2: defer). There is no stale-while-error:
 *                              expired rules are never used. The failure is remembered in this
 *                              process for `robotsFailureBackoffMs` (5 min), so the other boards of
 *                              the host do not each ask again; then the next check retries.
 *   a Disallow that matches -> `disallowed` (C2: blocked).
 *
 * Concurrent checks for one host share ONE request (single flight). The shared request is aborted
 * only when every caller waiting for it has aborted; a caller whose own signal aborts gets
 * `{ kind: 'aborted' }` at once and never an exception.
 *
 * `Crawl-delay` is surfaced here and honoured by `guardedFetch` (J103 O2, row D7c): when the file
 * states one for us the decision carries `crawlDelaySeconds` (as stated; the same from the memo, the
 * store and a fresh refresh) and a `detail` sentence that says what will be honoured, including the
 * cap (`crawlDelayMaxSeconds`) when the stated delay is above it. The gate itself never waits.
 *
 * Nothing here reads a clock, a timer or the network: `now`, the store and `fetchRobots` are injected.
 */
import type { RobotsDecision, RobotsGate } from '../../core/adapter.ts';
import type { EtiquettePolicy } from '../policy.ts';
import { crawlGapMs, ROBOTS_PRODUCT_TOKEN } from '../policy.ts';
import type { RobotsCacheEntry, RobotsCacheStore } from './cacheStore.ts';
import type { RobotsFetcher } from './fetchRobots.ts';
import { ALLOW_ALL, dropPartialLine, evaluateRobots, parseRobots, truncateRobotsText, type ParsedRobots } from './parse.ts';

export interface RobotsGateDeps {
  readonly store: RobotsCacheStore;
  readonly fetchRobots: RobotsFetcher;
  readonly now: () => Date;
  /** `robotsTtlMs`, `robotsFailureBackoffMs` and `maxRobotsBytes` are read. */
  readonly policy: EtiquettePolicy;
}

/** Cached rules of one host, parsed once. */
interface Rules {
  readonly expiresAtMs: number;
  readonly parsed: ParsedRobots;
}

type FlightResult =
  | { readonly kind: 'rules'; readonly rules: Rules }
  | { readonly kind: 'failed'; readonly reason: string }
  | { readonly kind: 'aborted' };

interface Flight {
  readonly controller: AbortController;
  promise: Promise<FlightResult>;
  /** Callers still waiting for it. */
  waiters: number;
}

const ABORTED: RobotsDecision = { kind: 'aborted' };

export function createRobotsGate(deps: RobotsGateDeps): RobotsGate {
  const { store, fetchRobots, now, policy } = deps;
  /** Parsed rules by host, so a request does not read the store or parse again. Same freshness rule as the store. */
  const memo = new Map<string, Rules>();
  /** Hosts whose refresh failed: asked again only after `untilMs`. */
  const failures = new Map<string, { readonly untilMs: number; readonly reason: string }>();
  const flights = new Map<string, Flight>();

  const rulesFromEntry = (entry: RobotsCacheEntry): Rules => ({
    expiresAtMs: entry.expiresAt.getTime(),
    parsed: entry.body === null ? ALLOW_ALL : parseRobots(entry.body, { token: ROBOTS_PRODUCT_TOKEN, maxBytes: policy.maxRobotsBytes }),
  });

  const freshMemo = (host: string): Rules | null => {
    const found = memo.get(host);
    return found !== undefined && now().getTime() < found.expiresAtMs ? found : null;
  };

  /** Fresh rules for `host` from this process or the store, or null. Everything after its last await is synchronous. */
  async function loadFresh(host: string): Promise<Rules | null> {
    const hit = freshMemo(host);
    if (hit) return hit;
    const entry = await store.get(host);
    const refreshedMeanwhile = freshMemo(host);
    if (refreshedMeanwhile) return refreshedMeanwhile;
    if (entry === null || now().getTime() >= entry.expiresAt.getTime()) return null;
    const rules = rulesFromEntry(entry);
    memo.set(host, rules);
    return rules;
  }

  function fail(host: string, reason: string): FlightResult {
    failures.set(host, { untilMs: now().getTime() + policy.robotsFailureBackoffMs, reason });
    return { kind: 'failed', reason };
  }

  /** One real refresh: fetch, classify the answer, store it. */
  async function refresh(host: string, signal: AbortSignal): Promise<FlightResult> {
    const fetched = await fetchRobots(host, signal);
    if (fetched.kind === 'aborted') return { kind: 'aborted' };
    if (fetched.kind === 'failed') return fail(host, fetched.reason);
    const { status } = fetched;
    let body: string | null;
    if (status >= 200 && status < 300) {
      // Postgres text cannot hold a NUL, and a robots.txt with one is not a text file worth keeping whole.
      // A body the stream cap cut (`truncated`) ends in a partial line: drop it, exactly as for an over-cap string.
      const text = fetched.body.replaceAll('\u0000', '');
      body = truncateRobotsText(fetched.truncated ? dropPartialLine(text) : text, policy.maxRobotsBytes);
    } else if (status >= 400 && status < 500 && status !== 429) {
      body = null;
    } else {
      return fail(host, `HTTP ${status}`);
    }
    const fetchedAt = now();
    const entry: RobotsCacheEntry = { host, fetchedAt, expiresAt: new Date(fetchedAt.getTime() + policy.robotsTtlMs), httpStatus: status, body };
    await store.put(host, entry);
    failures.delete(host);
    const rules = rulesFromEntry(entry);
    memo.set(host, rules);
    return { kind: 'rules', rules };
  }

  /** Waits for the one shared refresh of `host` (starting it if none runs); gives up when `signal` aborts. */
  function join(host: string, signal: AbortSignal): Promise<FlightResult> {
    let flight = flights.get(host);
    if (flight === undefined) {
      const created: Flight = { controller: new AbortController(), promise: Promise.resolve({ kind: 'aborted' }), waiters: 0 };
      created.promise = refresh(host, created.controller.signal);
      flights.set(host, created);
      const forget = () => {
        if (flights.get(host) === created) flights.delete(host);
      };
      created.promise.then(forget, forget);
      flight = created;
    }
    const joined = flight;
    joined.waiters += 1;
    return new Promise<FlightResult>((resolve, reject) => {
      let waiting = true;
      const leave = () => {
        waiting = false;
        signal.removeEventListener('abort', onAbort);
        joined.waiters -= 1;
      };
      function onAbort() {
        if (!waiting) return;
        leave();
        // The last caller to leave stops the shared request: nobody is waiting for it any more.
        if (joined.waiters === 0) joined.controller.abort();
        resolve({ kind: 'aborted' });
      }
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
      joined.promise.then(
        (result) => {
          if (!waiting) return;
          leave();
          resolve(result);
        },
        (error: unknown) => {
          if (!waiting) return;
          leave();
          reject(error);
        },
      );
    });
  }

  function decide(host: string, path: string, rules: Rules): RobotsDecision {
    const { allowed, rule } = evaluateRobots(rules.parsed, path);
    const delay = rules.parsed.crawlDelaySeconds;
    const stated = delay === null ? {} : { crawlDelaySeconds: delay };
    const honoured = delay === null ? undefined : crawlGapMs(delay, policy);
    const delayText =
      delay === null
        ? ''
        : honoured === undefined
          ? `${host} states Crawl-delay: ${delay} s (no gap: not a positive delay, or the cap is 0)`
          : delay > policy.crawlDelayMaxSeconds
            ? `${host} states Crawl-delay: ${delay} s (honoured as ${honoured / 1000} s: capped at crawlDelayMaxSeconds ${policy.crawlDelayMaxSeconds})`
            : `${host} states Crawl-delay: ${delay} s (honoured as ${honoured / 1000} s)`;
    const delayNote = delay === null ? '' : `; ${delayText}`;
    if (allowed) return delay === null ? { kind: 'allowed' } : { kind: 'allowed', ...stated, detail: delayText };
    return { kind: 'disallowed', ...stated, detail: `robots.txt of ${host} disallows ${path} (Disallow: ${rule?.pattern ?? ''})${delayNote}` };
  }

  const refreshFailed = (host: string, reason: string): RobotsDecision => ({
    kind: 'refresh_failed_expired',
    detail: `robots.txt of ${host} could not be refreshed (${reason}) and the cached rules are expired`,
  });

  return {
    async check(url, signal) {
      const target = new URL(url);
      const host = target.hostname;
      const path = `${target.pathname}${target.search}`;
      for (;;) {
        if (signal.aborted) return ABORTED;
        const rules = await loadFresh(host);
        if (rules) return decide(host, path, rules);
        const remembered = failures.get(host);
        if (remembered !== undefined && now().getTime() < remembered.untilMs) return refreshFailed(host, remembered.reason);
        const outcome = await join(host, signal);
        if (outcome.kind === 'rules') return decide(host, path, outcome.rules);
        if (outcome.kind === 'failed') return refreshFailed(host, outcome.reason);
        // Aborted: ours, or the shared request's after every other waiter left. Ours ends here; otherwise ask again.
        if (signal.aborted) return ABORTED;
      }
    },
  };
}
