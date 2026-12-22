/**
 * Test doubles for `FetchContext` (D2: "interfaces only, plus fakes for tests"). D3 replaces
 * the permit and robots fakes with the real ones; D7 and later adapters use these in their
 * fixture tests. Deterministic: the clock only moves when a test moves it.
 */
import type { BoardRef, FetchContext, FetchLike, HostPermits, PermitHandle, RobotsDecision, RobotsGate } from './adapter.ts';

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
  /** Reject with this error instead of answering (a network failure; name "TimeoutError" is a timeout). */
  readonly error?: Error;
}

/** `fetch` that answers from a table keyed by URL, records every call and never touches the network. */
export function fakeFetch(routes: Readonly<Record<string, FakeRoute>>): FetchLike & { readonly calls: string[] } {
  const calls: string[] = [];
  const impl = async (input: string | URL): Promise<Response> => {
    const url = String(input);
    calls.push(url);
    const route = routes[url];
    if (!route) return new Response('not found', { status: 404 });
    if (route.error) throw route.error;
    return new Response(route.body ?? '', { status: route.status ?? 200, headers: route.headers });
  };
  return Object.assign(impl, { calls });
}

export interface FakePermits extends HostPermits {
  readonly acquired: string[];
  readonly released: string[];
  readonly parked: { host: string; until: Date }[];
}

export function fakePermits(): FakePermits {
  const acquired: string[] = [];
  const released: string[] = [];
  const parked: { host: string; until: Date }[] = [];
  return {
    acquired,
    released,
    parked,
    async acquire(host): Promise<PermitHandle> {
      acquired.push(host);
      return { release: () => void released.push(host) };
    },
    park(host, until) {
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
