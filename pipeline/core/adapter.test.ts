/**
 * A toy adapter, written here in the test only (D2 builds no real adapter), to prove the
 * interface is enough: fake fetch, fake clock, fake permits, fake robots, a per-adapter
 * not-found predicate, and the observation flowing into the classifier. Since D3a it makes its
 * request through `guardedFetch` (permit, breaker, User-Agent, timeout, retries, abort), which
 * is how every real adapter will.
 */
import { describe, expect, test } from 'vitest';
import {
  observe,
  type Adapter,
  type BoardRef,
  type FetchContext,
  type FetchResult,
  type NotFoundProbe,
} from './adapter.ts';
import { classifyFetch } from './classifyFetch.ts';
import { fakeBoard, fakeClock, fakeContext, fakeFetch, fakePermits, fakeRobots } from './fakes.ts';
import { buildRawPosting } from './normalize.ts';
import { postingInput } from './fixtures/postings.ts';
import { createHostBreaker } from '../etiquette/breaker.ts';
import { guardedFetch, type GuardDeps } from '../etiquette/guardedFetch.ts';
import { DEFAULT_ETIQUETTE } from '../etiquette/policy.ts';
import { autoSleeper } from '../etiquette/testing/helpers.ts';

/** A test flips this to make every request's own timer fire at once. */
let timeoutFires = false;

/** The toy's etiquette: a fresh breaker per fetch context, instant sleeps, and a timeout that fires only when told to. */
function toyDeps(ctx: FetchContext): GuardDeps {
  return {
    breaker: createHostBreaker({ now: ctx.now, policy: DEFAULT_ETIQUETTE }),
    policy: DEFAULT_ETIQUETTE,
    sleep: autoSleeper(fakeClock()),
    timeoutSignal: () => {
      const timer = new AbortController();
      if (timeoutFires) timer.abort(new DOMException('The operation timed out', 'TimeoutError'));
      return timer.signal;
    },
  };
}

const toyAdapter: Adapter = {
  source: 'toy',
  isDefinitiveNotFound(probe: NotFoundProbe) {
    return (probe.status === 404 || probe.status === 410) && (probe.bodyText ?? '').includes('"error":"board_not_found"');
  },
  async fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    const url = `https://${board.host}/v1/boards/${board.slug}/jobs`;
    const robots = await ctx.robots.check(url, ctx.signal);
    if (robots.kind === 'disallowed') return { kind: 'robots_blocked' };
    if (robots.kind === 'refresh_failed_expired') return { kind: 'robots_refresh_failed' };
    // The permit, the breaker, the User-Agent, the timeout, the retries and the park of a
    // 429 are all in guardedFetch; an abort comes back as `aborted`, never as a throw.
    const guarded = await guardedFetch(ctx, board, url, undefined, toyDeps(ctx));
    if (guarded.kind !== 'response') return guarded;
    const response = guarded.response;
    const text = await response.text();
    if (!response.ok) {
      const definitiveNotFound = toyAdapter.isDefinitiveNotFound({
        status: response.status,
        contentType: response.headers.get('content-type'),
        bodyText: text,
      });
      return { kind: 'http_error', status: response.status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound };
    }
    let json: { jobs?: { id: string; title: string; location: string }[] };
    try {
      json = JSON.parse(text);
    } catch (error) {
      return { kind: 'ok', status: response.status, body: { kind: 'malformed', message: String(error) } };
    }
    if (!Array.isArray(json.jobs)) return { kind: 'ok', status: response.status, body: { kind: 'schema_changed', message: 'no jobs array' } };
    const postings = json.jobs.map((job, index) =>
      buildRawPosting(postingInput(index + 1, { externalId: job.id, titleRaw: job.title, locationRaw: job.location })),
    );
    return {
      kind: 'ok',
      status: response.status,
      body: {
        kind: 'parsed',
        postings,
        pagination: { pagesFetched: 1, totalReported: postings.length, complete: true, skippedByAdapter: 0 },
        details: { required: 0, succeeded: 0 },
      },
    };
  },
};

const URL_OF = 'https://boards.example.com/v1/boards/acme/jobs';
const run = async (routes: Parameters<typeof fakeFetch>[0], extra: Partial<FetchContext> = {}, board = fakeBoard()) => {
  const clock = fakeClock();
  const permits = fakePermits();
  const ctx = fakeContext({ clock, fetch: fakeFetch(routes), permits, ...extra });
  const result = await toyAdapter.fetchBoard(board, ctx);
  return { ctx, permits, result, classification: classifyFetch(observe(ctx, result), board) };
};

describe('adapter interface with fakes', () => {
  test('a healthy board: robots checked, permit held and released, postings cleaned', async () => {
    const body = JSON.stringify({ jobs: [{ id: 'a1', title: 'Sales Manager (m/w/d) - Berlin', location: 'Berlin, Germany' }, { id: 'a2', title: 'Account Executive', location: 'London' }] });
    const { permits, result, classification, ctx } = await run({ [URL_OF]: { body } });
    expect(permits.acquired).toEqual(['boards.example.com']);
    expect(permits.released).toEqual(['boards.example.com']);
    expect((ctx.robots as ReturnType<typeof fakeRobots>).checked).toEqual([URL_OF]);
    expect(result.kind === 'ok' && result.body.kind === 'parsed' && result.body.postings.map((p) => p.titleClean)).toEqual(['Sales Manager', 'Account Executive']);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2, receiptAdvance: true });
  });

  test('the observation carries the injected poll id and the injected clock', async () => {
    const clock = fakeClock('2026-01-02T03:04:05.000Z');
    const ctx = fakeContext({ clock, pollId: 'poll-xyz' });
    clock.advance(1000);
    expect(observe(ctx, { kind: 'robots_blocked' })).toEqual({ pollId: 'poll-xyz', observedAt: new Date('2026-01-02T03:04:06.000Z'), result: { kind: 'robots_blocked' } });
  });

  test('429 with Retry-After: the adapter reports it raw, the classifier honours it', async () => {
    const { result, classification, permits } = await run({ [URL_OF]: { status: 429, headers: { 'retry-after': '90' } } });
    expect(result).toMatchObject({ kind: 'http_error', status: 429, retryAfterRaw: '90' });
    // C2 amendment f: the board waits the larger of the 2 h ladder step and the header; the host is parked 90 s.
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'rate_limited', retry: { kind: 'retry_after', afterMs: 2 * 3_600_000 } });
    expect(permits.released).toEqual(['boards.example.com']);
    expect(permits.parked).toEqual([{ host: 'boards.example.com', until: new Date('2026-12-22T10:01:30.000Z') }]);
    expect(classification.parkHost).toEqual({ host: 'boards.example.com', until: new Date('2026-12-22T10:01:30.000Z') });
  });

  test('503 with Retry-After parks the host too; 503 without it is an ordinary server error', async () => {
    const withHeader = await run({ [URL_OF]: { status: 503, headers: { 'retry-after': '30' } } });
    expect(withHeader.classification).toMatchObject({ outcome: 'failed', reason: 'service_unavailable_retry_after' });
    expect(withHeader.permits.parked).toHaveLength(1);
    const bare = await run({ [URL_OF]: { status: 503 } });
    expect(bare.classification).toMatchObject({ outcome: 'failed', reason: 'server_error' });
    expect(bare.permits.parked).toEqual([]);
  });

  test('a signal that aborts mid-request ends the fetch as aborted: never a throw, never a failure', async () => {
    const controller = new AbortController();
    const fetcher = fakeFetch({ [URL_OF]: { hang: true } });
    const clock = fakeClock();
    const permits = fakePermits();
    const ctx = fakeContext({ clock, fetch: fetcher, permits, signal: controller.signal });
    const pending = toyAdapter.fetchBoard(fakeBoard({ consecutiveFailures: 2 }), ctx);
    await Promise.resolve();
    controller.abort();
    const result = await pending;
    expect(result).toEqual({ kind: 'aborted' });
    expect(classifyFetch(observe(ctx, result), fakeBoard({ consecutiveFailures: 2 }))).toMatchObject({
      outcome: 'aborted',
      reason: 'aborted',
      retry: { kind: 'keep_due' },
      receiptAdvance: false,
      applyMisses: false,
    });
    expect(permits.acquired).toEqual(permits.released);
  });

  test('a signal that is already aborted never reaches the network or the permits', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetcher = fakeFetch({});
    const permits = fakePermits();
    const ctx = fakeContext({ fetch: fetcher, permits, signal: controller.signal });
    expect(await toyAdapter.fetchBoard(fakeBoard(), ctx)).toEqual({ kind: 'aborted' });
    expect(fetcher.calls).toEqual([]);
    expect(permits.acquired).toEqual([]);
  });

  test('fakeFetch itself honours an aborted signal the way a real fetch does', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(fakeFetch({})('https://x', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
  });

  test('a definitive 404 comes from the ADAPTER predicate, not from the status alone', async () => {
    const definitive = await run({ [URL_OF]: { status: 404, body: '{"error":"board_not_found"}' } });
    expect(definitive.classification).toMatchObject({ outcome: 'not_found', notFoundCountsTowardGone: true });
    const generic = await run({ [URL_OF]: { status: 404, body: '<html>Not Found</html>' } });
    expect(generic.classification).toMatchObject({ outcome: 'not_found', notFoundCountsTowardGone: false });
  });

  test('timeouts and network errors are failures that never touch the not-found count', async () => {
    timeoutFires = true;
    let a: Awaited<ReturnType<typeof run>>;
    try {
      a = await run({ [URL_OF]: { hang: true } });
    } finally {
      timeoutFires = false;
    }
    expect(a.result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    expect(a.classification).toMatchObject({ outcome: 'failed', reason: 'timeout', notFoundCountsTowardGone: false });
    const b = await run({ [URL_OF]: { error: new Error('ECONNRESET') } });
    expect(b.classification).toMatchObject({ outcome: 'failed', reason: 'network_error' });
  });

  test('malformed and changed-shape bodies are failures', async () => {
    expect((await run({ [URL_OF]: { body: '<html>' } })).classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
    expect((await run({ [URL_OF]: { body: '{"data":[]}' } })).classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  test('robots: disallowed is blocked with no fetch and no permit; a failed refresh defers', async () => {
    const fetcher = fakeFetch({});
    const blocked = await run({}, { robots: fakeRobots({ kind: 'disallowed' }), fetch: fetcher });
    expect(blocked.classification).toMatchObject({ outcome: 'blocked', suppressPostings: true });
    expect(fetcher.calls).toEqual([]);
    expect(blocked.permits.acquired).toEqual([]);
    const deferred = await run({}, { robots: fakeRobots({ kind: 'refresh_failed_expired' }), fetch: fetcher });
    expect(deferred.classification).toMatchObject({ outcome: 'defer' });
    expect(fetcher.calls).toEqual([]);
  });

  test('the fake clock moves only when told to', () => {
    const clock = fakeClock('2026-12-22T10:00:00.000Z');
    expect(clock.now()).toEqual(clock.now());
    clock.advance(60_000);
    expect(clock.now().toISOString()).toBe('2026-12-22T10:01:00.000Z');
    clock.set(new Date('2027-01-01T00:00:00.000Z'));
    expect(clock.now().toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
