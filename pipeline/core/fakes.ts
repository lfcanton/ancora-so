/**
 * Test doubles for `FetchContext` (D2: "interfaces only, plus fakes for tests"). D3a added the
 * real limiter (`pipeline/etiquette`); D7 and later adapters use these in their fixture tests.
 * Deterministic: the clock only moves when a test moves it, and `fakeFetch` honours `signal`
 * the way a real `fetch` does (it rejects with the signal's reason).
 */
import type { AcquireOptions, BoardRef, FetchContext, FetchLike, HostPermits, PermitHandle, RobotsDecision, RobotsGate } from './adapter.ts';

export interface FakeClock {
  now(): Date;
  advance(ms: number): void;
  set(at: Date): void;
}

export function fakeClock(start: Date | string = '2026-12-22T10:00:00.000Z'): FakeClock {
  let current = new Date(start).getTime();
  return {
    now: () => new Date(current),
    advance: (ms) => {
      current += ms;
    },
    set: (at) => {
      current = at.getTime();
    },
  };
}

export interface FakeRoute {
  readonly status?: number;
  readonly headers?: Record<string, string>;
  readonly body?: string;
  /** Reject with this error instead of answering (a network failure; `timeoutError()` is a timeout). */
  readonly error?: Error;
  /** Never answer: the request stays open until `signal` aborts, then rejects with the signal's reason. */
  readonly hang?: boolean;
}

/** An `AbortError` like the one a real `fetch` rejects with when its signal aborts without a reason. */
export function abortError(): Error {
  return new DOMException('This operation was aborted', 'AbortError');
}

/** A `TimeoutError` like the one a real `fetch` rejects with when `AbortSignal.timeout` fires (also what some runtimes throw for their own timers). */
export function timeoutError(): Error {
  return new DOMException('The operation timed out', 'TimeoutError');
}

/**
 * `fetch` that answers from a table keyed by URL, records every call (and the `init` it got) and
 * never touches the network. A route may be a list: each call takes the next entry and the last
 * one repeats. An already-aborted `signal` rejects before anything is recorded as answered.
 */
export function fakeFetch(
  routes: Readonly<Record<string, FakeRoute | readonly FakeRoute[]>>,
): FetchLike & { readonly calls: string[]; readonly inits: (RequestInit | undefined)[] } {
  const calls: string[] = [];
  const inits: (RequestInit | undefined)[] = [];
  const used = new Map<string, number>();
  const impl = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    inits.push(init);
    const signal = init?.signal ?? undefined;
    if (signal?.aborted) throw signal.reason ?? abortError();
    const entry = routes[url];
    const route = Array.isArray(entry) ? entry[Math.min(used.get(url) ?? 0, entry.length - 1)] : (entry as FakeRoute | undefined);
    used.set(url, (used.get(url) ?? 0) + 1);
    if (!route) return new Response('not found', { status: 404 });
    if (route.hang) {
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason ?? abortError()), { once: true });
      });
    }
    if (route.error) throw route.error;
    const status = route.status ?? 200;
    const noBody = status === 101 || status === 204 || status === 205 || status === 304;
    return new Response(noBody ? null : (route.body ?? ''), { status, headers: route.headers });
  };
  return Object.assign(impl, { calls, inits });
}

export interface FakePermits extends HostPermits {
  readonly acquired: string[];
  readonly released: string[];
  readonly parked: { host: string; until: Date }[];
  /** The options each `acquire` got, in order (`undefined` when it was called with none). */
  readonly options: (AcquireOptions | undefined)[];
}

export function fakePermits(): FakePermits {
  const options: (AcquireOptions | undefined)[] = [];
  const acquired: string[] = [];
  const released: string[] = [];
  const parked: { host: string; until: Date }[] = [];
  return {
    acquired,
    released,
    parked,
    options,
    async acquire(host, signal, asked): Promise<PermitHandle> {
      if (signal.aborted) throw signal.reason ?? abortError();
      acquired.push(host);
      options.push(asked);
      let done = false;
      return {
        async release() {
          if (done) return;
          done = true;
          released.push(host);
        },
      };
    },
    async park(host, until) {
      parked.push({ host, until });
    },
  };
}

export function fakeRobots(decision: RobotsDecision = { kind: 'allowed' }): RobotsGate & { readonly checked: string[] } {
  const checked: string[] = [];
  return {
    checked,
    async check(url) {
      checked.push(url);
      return decision;
    },
  };
}

export function fakeBoard(overrides: Partial<BoardRef> = {}): BoardRef {
  return {
    id: 1,
    ats: 'toy',
    host: 'boards.example.com',
    slug: 'acme',
    lastJobCount: null,
    consecutiveFailures: 0,
    ...overrides,
  };
}

/** A `FetchContext.known` map from plain entries: external id to the stored revision stamp (D7a). */
export function fakeKnown(entries: Readonly<Record<string, string>> = {}): ReadonlyMap<string, string> {
  return new Map(Object.entries(entries));
}

export function fakeContext(overrides: Partial<FetchContext> & { clock?: FakeClock } = {}): FetchContext {
  const clock = overrides.clock ?? fakeClock();
  return {
    pollId: '00000000-0000-4000-8000-000000000001',
    fetch: fakeFetch({}),
    now: clock.now,
    signal: new AbortController().signal,
    permits: fakePermits(),
    robots: fakeRobots(),
    ...overrides,
  };
}
