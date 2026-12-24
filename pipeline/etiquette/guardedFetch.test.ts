/**
 * State-table tests for `guardedFetch` (architecture §4.7, contracts C2 amendments e and f).
 * No real timer, no real network: the clock, the sleeps, the timeout signal and the host's
 * answers are all injected, and every case asserts that the permits it took came back.
 */
import { describe, expect, test } from 'vitest';
import { observe, type FetchContext, type FetchLike, type RobotsDecision, type RobotsGate } from '../core/adapter.ts';
import { classifyFetch } from '../core/classifyFetch.ts';
import { fakeBoard, fakeClock, fakeContext, fakeFetch, fakeRobots, timeoutError, type FakeRoute } from '../core/fakes.ts';
import { createHostBreaker, type HostBreaker } from './breaker.ts';
import { HostMismatchError, HostParkedError } from './errors.ts';
import { guardedFetch, type GuardedResult, type GuardOptions } from './guardedFetch.ts';
import { createHostPermits } from './limiter.ts';
import { createMemoryPermitStore } from './memoryPermitStore.ts';
import { createMemoryRobotsCacheStore } from './robots/cacheStore.ts';
import { createRobotsGate } from './robots/gate.ts';
import { makeEtiquettePolicy, USER_AGENT, type EtiquettePolicy } from './policy.ts';
import { autoSleeper, countingPermits, flush, manualSleeper, sequentialIds, timeoutControl, type CountingPermits, type ManualSleeper } from './testing/helpers.ts';
import { DEFAULT_POLICY } from '../core/policy.ts';

const HOST = 'boards.example.com';
const URL_OF = `https://${HOST}/v1/boards/acme/jobs`;
const board = fakeBoard({ host: HOST });

interface SetupOptions {
  routes?: Record<string, FakeRoute | readonly FakeRoute[]>;
  fetch?: FetchLike;
  policy?: Partial<EtiquettePolicy>;
  jitter?: number;
  autoTimeout?: number[];
  manual?: boolean;
  signal?: AbortSignal;
  init?: RequestInit;
  robots?: RobotsGate;
  guard?: GuardOptions;
  permitsWrap?: (permits: CountingPermits) => FetchContext['permits'];
  breakerWrap?: (breaker: HostBreaker) => HostBreaker;
}

function setup(options: SetupOptions = {}) {
  const clock = fakeClock();
  const policy = makeEtiquettePolicy(options.policy);
  const store = createMemoryPermitStore();
  const sleeper = options.manual ? manualSleeper(clock) : autoSleeper(clock);
  const permits = countingPermits(
    createHostPermits({ store, now: clock.now, sleep: sleeper, newRequestId: sequentialIds('p'), policy }),
  );
  const realBreaker = createHostBreaker({ now: clock.now, policy });
  const breaker = options.breakerWrap ? options.breakerWrap(realBreaker) : realBreaker;
  const fetcher = fakeFetch(options.routes ?? { [URL_OF]: { status: 200, body: '{"jobs":[]}' } });
  const timeouts = timeoutControl(options.autoTimeout);
  const ctx: FetchContext = fakeContext({
    clock,
    fetch: options.fetch ?? fetcher,
    permits: options.permitsWrap ? options.permitsWrap(permits) : permits,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.robots ? { robots: options.robots } : {}),
  });
  const deps = { breaker, policy, sleep: sleeper, timeoutSignal: timeouts.timeoutSignal, jitter: () => options.jitter ?? 0 };
  return {
    clock,
    policy,
    store,
    sleeper,
    permits,
    breaker,
    fetcher,
    timeouts,
    ctx,
    deps,
    run: (init: RequestInit | undefined = options.init, url: string = URL_OF): Promise<GuardedResult> => guardedFetch(ctx, board, url, init, deps, options.guard),
    live: () => store.liveCount(HOST, clock.now()),
  };
}
type Setup = ReturnType<typeof setup>;

/** Every case ends here: whatever happened, every permit that was taken has come back. */
async function expectBalanced(s: Setup): Promise<void> {
  expect(s.permits.released).toHaveLength(s.permits.acquired.length);
  expect(s.permits.outstanding()).toBe(0);
  expect(await s.live()).toBe(0);
}

/** What a result says without its Response: the status and retries of a response are one level down. */
function shape(result: GuardedResult) {
  return result.kind === 'response' ? { kind: result.kind, status: result.response.status, retries: result.retries, finalUrl: result.finalUrl } : result;
}

const status = (code: number, headers?: Record<string, string>): FakeRoute => ({ status: code, headers });
const boom = (message = 'ECONNRESET'): FakeRoute => ({ error: new Error(message) });

describe('guardedFetch: the happy path', () => {
  test('a 200 comes back as a readable response, with no retries, one permit taken and released', async () => {
    const s = setup({ routes: { [URL_OF]: { body: '{"jobs":[1,2]}', headers: { 'content-type': 'application/json' } } } });
    const result = await s.run();
    expect(result.kind).toBe('response');
    if (result.kind !== 'response') return;
    expect(result.retries).toBe(0);
    expect(result.response.status).toBe(200);
    expect(result.response.headers.get('content-type')).toBe('application/json');
    expect(await result.response.text()).toBe('{"jobs":[1,2]}');
    expect(result.finalUrl).toBe(URL_OF);
    expect(s.fetcher.calls).toEqual([URL_OF]);
    expect(s.permits.acquired).toHaveLength(1);
    await expectBalanced(s);
  });

  test('the request carries the User-Agent, never lets fetch follow a redirect itself, keeps the adapter\'s method, body and other headers, and has a live signal', async () => {
    const s = setup({ init: { method: 'POST', body: '{"q":1}', headers: { accept: 'application/json', 'User-Agent': 'something-else/9' } } });
    await s.run();
    const init = s.fetcher.inits[0]!;
    expect(new Headers(init.headers).get('user-agent')).toBe(USER_AGENT);
    expect(new Headers(init.headers).get('accept')).toBe('application/json');
    expect(init.redirect).toBe('manual');
    expect(init.method).toBe('POST');
    expect(init.body).toBe('{"q":1}');
    expect(init.signal?.aborted).toBe(false);
    await expectBalanced(s);
  });

  test('the request timeout comes from the policy (20 s)', async () => {
    const s = setup();
    await s.run();
    expect(s.timeouts.requested).toEqual([20_000]);
    const custom = setup({ policy: { requestTimeoutMs: 5_000 } });
    await custom.run();
    expect(custom.timeouts.requested).toEqual([5_000]);
  });

  test('the final URL after redirects is reported', async () => {
    const real = new Response('x');
    Object.defineProperty(real, 'url', { value: 'https://boards.example.com/moved' });
    const s = setup({ fetch: async () => real });
    const result = await s.run();
    expect(result).toMatchObject({ kind: 'response', finalUrl: 'https://boards.example.com/moved' });
  });

  test('a null-body status (304) is handed back without a body and without crashing; a 204 is an http_error (D8a-3)', async () => {
    const s = setup({ routes: { [URL_OF]: status(304) } });
    const result = await s.run();
    expect(result.kind === 'response' && result.response.status).toBe(304);
    await expectBalanced(s);
    const empty = setup({ routes: { [URL_OF]: status(204) } });
    expect(await empty.run()).toEqual({ kind: 'http_error', status: 204, retryAfterRaw: null, definitiveNotFound: false });
    await expectBalanced(empty);
  });

  test('the body is read INSIDE the permit: a slow body keeps the slot until it is done', async () => {
    let finish: () => void = () => undefined;
    const slow: FetchLike = async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"jobs":'));
            finish = () => {
              controller.enqueue(new TextEncoder().encode('[]}'));
              controller.close();
            };
          },
        }),
        { status: 200 },
      );
    const s = setup({ fetch: slow });
    const pending = s.run();
    await flush();
    expect(await s.live()).toBe(1);
    finish();
    const result = await pending;
    expect(result.kind === 'response' && (await result.response.text())).toBe('{"jobs":[]}');
    await expectBalanced(s);
  });
});

describe('guardedFetch: the retry rules', () => {
  const cases: {
    name: string;
    seq: FakeRoute[];
    expected: { kind: string; status?: number; error?: string; retries?: number };
    calls: number;
    sleeps: number[];
  }[] = [
    { name: '502 then 200: one retry after 1 s', seq: [status(502), status(200)], expected: { kind: 'response', status: 200, retries: 1 }, calls: 2, sleeps: [1_000] },
    { name: '504 then 200', seq: [status(504), status(200)], expected: { kind: 'response', status: 200, retries: 1 }, calls: 2, sleeps: [1_000] },
    { name: '502, 504 then 200: two retries after 1 s then 3 s', seq: [status(502), status(504), status(200)], expected: { kind: 'response', status: 200, retries: 2 }, calls: 3, sleeps: [1_000, 3_000] },
    { name: '502 three times: the third is final and handed back as the response', seq: [status(502)], expected: { kind: 'response', status: 502, retries: 2 }, calls: 3, sleeps: [1_000, 3_000] },
    { name: '503 without Retry-After is retried', seq: [status(503), status(200)], expected: { kind: 'response', status: 200, retries: 1 }, calls: 2, sleeps: [1_000] },
    { name: '503 with an unusable Retry-After is retried', seq: [status(503, { 'retry-after': 'soon' }), status(200)], expected: { kind: 'response', status: 200, retries: 1 }, calls: 2, sleeps: [1_000] },
    { name: '503 three times: final 503', seq: [status(503)], expected: { kind: 'response', status: 503, retries: 2 }, calls: 3, sleeps: [1_000, 3_000] },
    { name: 'a network error then 200', seq: [boom(), status(200)], expected: { kind: 'response', status: 200, retries: 1 }, calls: 2, sleeps: [1_000] },
    { name: 'a network error three times: transport_error network', seq: [boom('ECONNRESET')], expected: { kind: 'transport_error', error: 'network' }, calls: 3, sleeps: [1_000, 3_000] },
    { name: 'a 502 then a network error then 200', seq: [status(502), boom(), status(200)], expected: { kind: 'response', status: 200, retries: 2 }, calls: 3, sleeps: [1_000, 3_000] },
    // Never retried:
    // D26d (W-AC3): a response that carries `cf-mitigated` is a bot challenge and is never sent again, whatever its status.
    { name: '503 carrying cf-mitigated is never retried (a challenge is not an outage)', seq: [status(503, { 'cf-mitigated': 'challenge' }), status(200)], expected: { kind: 'response', status: 503, retries: 0 }, calls: 1, sleeps: [] },
    { name: '502 carrying cf-mitigated is never retried', seq: [status(502, { 'cf-mitigated': 'challenge' }), status(200)], expected: { kind: 'response', status: 502, retries: 0 }, calls: 1, sleeps: [] },
    { name: '504 carrying an EMPTY cf-mitigated is never retried (present, any value)', seq: [status(504, { 'cf-mitigated': '' }), status(200)], expected: { kind: 'response', status: 504, retries: 0 }, calls: 1, sleeps: [] },
    { name: '429 is never retried', seq: [status(429, { 'retry-after': '120' }), status(200)], expected: { kind: 'response', status: 429, retries: 0 }, calls: 1, sleeps: [] },
    { name: '429 without a header is never retried', seq: [status(429), status(200)], expected: { kind: 'response', status: 429, retries: 0 }, calls: 1, sleeps: [] },
    { name: '503 with a valid Retry-After is never retried', seq: [status(503, { 'retry-after': '30' }), status(200)], expected: { kind: 'response', status: 503, retries: 0 }, calls: 1, sleeps: [] },
    { name: '500 is never retried', seq: [status(500), status(200)], expected: { kind: 'response', status: 500, retries: 0 }, calls: 1, sleeps: [] },
    { name: '501 is never retried', seq: [status(501), status(200)], expected: { kind: 'response', status: 501, retries: 0 }, calls: 1, sleeps: [] },
    { name: '400 is never retried', seq: [status(400), status(200)], expected: { kind: 'response', status: 400, retries: 0 }, calls: 1, sleeps: [] },
    { name: '401 is never retried', seq: [status(401), status(200)], expected: { kind: 'response', status: 401, retries: 0 }, calls: 1, sleeps: [] },
    { name: '403 is never retried', seq: [status(403), status(200)], expected: { kind: 'response', status: 403, retries: 0 }, calls: 1, sleeps: [] },
    { name: '404 is never retried', seq: [status(404), status(200)], expected: { kind: 'response', status: 404, retries: 0 }, calls: 1, sleeps: [] },
    { name: '410 is never retried', seq: [status(410), status(200)], expected: { kind: 'response', status: 410, retries: 0 }, calls: 1, sleeps: [] },
    { name: '408 is never retried', seq: [status(408), status(200)], expected: { kind: 'response', status: 408, retries: 0 }, calls: 1, sleeps: [] },
    { name: '200 is final', seq: [status(200)], expected: { kind: 'response', status: 200, retries: 0 }, calls: 1, sleeps: [] },
  ];

  test.each(cases)('$name', async ({ seq, expected, calls, sleeps }) => {
    const s = setup({ routes: { [URL_OF]: seq } });
    const result = await s.run();
    expect(shape(result)).toMatchObject(expected);
    expect(s.fetcher.calls).toHaveLength(calls);
    expect(s.sleeper.calls).toEqual(sleeps);
    // Each attempt took, and gave back, its own permit.
    expect(s.permits.acquired).toHaveLength(calls);
    await expectBalanced(s);
  });

  test('the delays are 1 s then 3 s PLUS injected jitter, which only lengthens', async () => {
    const s = setup({ routes: { [URL_OF]: [status(502)] }, jitter: 1 });
    await s.run();
    expect(s.sleeper.calls).toEqual([1_200, 3_600]);
    const none = setup({ routes: { [URL_OF]: [status(502)] }, jitter: 0 });
    await none.run();
    expect(none.sleeper.calls).toEqual([1_000, 3_000]);
  });

  test('the number of retries and the delays come from the policy', async () => {
    const s = setup({ routes: { [URL_OF]: [status(502)] }, policy: { maxRetries: 1, retryDelaysMs: [500] } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 502, retries: 1 });
    expect(s.sleeper.calls).toEqual([500]);
    const none = setup({ routes: { [URL_OF]: [status(502)] }, policy: { maxRetries: 0, retryDelaysMs: [] } });
    expect(shape(await none.run())).toMatchObject({ kind: 'response', status: 502, retries: 0 });
    expect(none.fetcher.calls).toHaveLength(1);
  });

  test('a retry holds NO permit while it sleeps', async () => {
    const s = setup({ routes: { [URL_OF]: [status(502), status(200)] }, manual: true });
    const pending = s.run();
    await flush();
    expect((s.sleeper as ReturnType<typeof manualSleeper>).pending()).toBe(1);
    expect(await s.live()).toBe(0);
    expect(s.permits.outstanding()).toBe(0);
    await (s.sleeper as ReturnType<typeof manualSleeper>).tick();
    expect(shape(await pending)).toMatchObject({ kind: 'response', status: 200, retries: 1 });
    await expectBalanced(s);
  });

  test('the User-Agent goes out on every attempt, retries included', async () => {
    const s = setup({ routes: { [URL_OF]: [boom(), status(502), status(200)] }, init: { headers: { 'user-agent': 'x' } } });
    await s.run();
    expect(s.fetcher.inits).toHaveLength(3);
    for (const init of s.fetcher.inits) expect(new Headers(init?.headers).get('user-agent')).toBe(USER_AGENT);
  });

  test('a fetch that throws (not a rejection) still gives the permit back', async () => {
    const s = setup({
      fetch: () => {
        throw new Error('synchronous failure');
      },
    });
    expect(await s.run()).toMatchObject({ kind: 'transport_error', error: 'network', message: 'synchronous failure' });
    await expectBalanced(s);
  });
});

describe('guardedFetch: abort (C2 amendment e)', () => {
  test('before the request: aborted, no permit, no call', async () => {
    const controller = new AbortController();
    controller.abort();
    const s = setup({ signal: controller.signal });
    expect(await s.run()).toEqual({ kind: 'aborted' });
    expect(s.fetcher.calls).toEqual([]);
    expect(s.permits.acquired).toEqual([]);
    expect(s.timeouts.requested).toEqual([]);
    await expectBalanced(s);
  });

  test('during the permit wait: aborted, the full host stays as it was, nothing is sent', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal, manual: true });
    for (let n = 1; n <= 4; n += 1) await s.store.tryAcquire({ host: HOST, requestId: `other${n}`, now: s.clock.now(), ttlMs: 60_000, maxPermits: 4 });
    const pending = s.run();
    await flush();
    expect((s.sleeper as ReturnType<typeof manualSleeper>).pending()).toBe(1);
    controller.abort();
    expect(await pending).toEqual({ kind: 'aborted' });
    expect(s.fetcher.calls).toEqual([]);
    expect(s.permits.acquired).toEqual([]);
    expect(await s.store.liveCount(HOST, s.clock.now())).toBe(4);
  });

  test('during the request: aborted (not a transport error), the permit is released, no retry follows', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal, routes: { [URL_OF]: { hang: true } } });
    const pending = s.run();
    await flush();
    expect(s.fetcher.calls).toHaveLength(1);
    expect(await s.live()).toBe(1);
    controller.abort();
    expect(await pending).toEqual({ kind: 'aborted' });
    expect(s.fetcher.calls).toHaveLength(1);
    expect(s.sleeper.calls).toEqual([]);
    await expectBalanced(s);
  });

  test('during the body read: aborted, the permit is released', async () => {
    const controller = new AbortController();
    const stuck: FetchLike = async (_input, init) =>
      new Response(
        new ReadableStream({
          start(stream) {
            init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason), { once: true });
          },
        }),
        { status: 200 },
      );
    const s = setup({ signal: controller.signal, fetch: stuck });
    const pending = s.run();
    await flush();
    expect(await s.live()).toBe(1);
    controller.abort();
    expect(await pending).toEqual({ kind: 'aborted' });
    await expectBalanced(s);
  });

  test('during a retry sleep: aborted, no further call, and the sleep held no permit', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal, routes: { [URL_OF]: [status(502), status(200)] }, manual: true });
    const pending = s.run();
    await flush();
    expect(s.fetcher.calls).toHaveLength(1);
    expect((s.sleeper as ReturnType<typeof manualSleeper>).pending()).toBe(1);
    expect(await s.live()).toBe(0);
    controller.abort();
    expect(await pending).toEqual({ kind: 'aborted' });
    expect(s.fetcher.calls).toHaveLength(1);
    expect(s.permits.acquired).toHaveLength(1);
    await expectBalanced(s);
  });

  test('an abort never trips the breaker, however many there are', async () => {
    const s = setup({ routes: { [URL_OF]: { hang: true } } });
    for (let n = 0; n < 8; n += 1) {
      const controller = new AbortController();
      const local = setup({ signal: controller.signal, routes: { [URL_OF]: { hang: true } } });
      const pending = guardedFetch(local.ctx, board, URL_OF, undefined, { ...local.deps, breaker: s.breaker });
      await flush();
      controller.abort();
      expect(await pending).toEqual({ kind: 'aborted' });
    }
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
  });
});

describe('guardedFetch: timeout', () => {
  test('a request that times out on its own timer is a timeout, not aborted', async () => {
    const s = setup({ routes: { [URL_OF]: { hang: true } }, autoTimeout: [1, 2, 3] });
    const result = await s.run();
    expect(result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    expect(s.fetcher.calls).toHaveLength(3);
    expect(s.sleeper.calls).toEqual([1_000, 3_000]);
    expect(s.timeouts.requested).toEqual([20_000, 20_000, 20_000]);
    await expectBalanced(s);
  });

  test('a timeout fired while the request hangs is a timeout', async () => {
    const s = setup({ routes: { [URL_OF]: [{ hang: true }, status(200)] } });
    const pending = s.run();
    await flush();
    s.timeouts.fire(1);
    expect(shape(await pending)).toMatchObject({ kind: 'response', status: 200, retries: 1 });
    await expectBalanced(s);
  });

  test('a timeout during the body read counts too (the 20 s covers the whole answer)', async () => {
    const stuck: FetchLike = async (_input, init) =>
      new Response(
        new ReadableStream({
          start(stream) {
            init?.signal?.addEventListener('abort', () => stream.error(init.signal?.reason), { once: true });
          },
        }),
        { status: 200 },
      );
    const s = setup({ fetch: stuck, policy: { maxRetries: 0, retryDelaysMs: [] } });
    const pending = s.run();
    await flush();
    s.timeouts.fire(1);
    expect(await pending).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    await expectBalanced(s);
  });

  test('when both fire, the caller\'s abort wins: aborted', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal, routes: { [URL_OF]: { hang: true } } });
    const pending = s.run();
    await flush();
    controller.abort();
    s.timeouts.fire(1);
    expect(await pending).toEqual({ kind: 'aborted' });
  });
});

describe('guardedFetch: the circuit breaker', () => {
  test('an open breaker: host_unavailable with no request and no permit taken', async () => {
    const s = setup();
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    const until = new Date(s.clock.now().getTime() + 15 * 60_000);
    expect(await s.run()).toEqual({ kind: 'host_unavailable', reason: 'breaker_open', until });
    expect(s.fetcher.calls).toEqual([]);
    expect(s.permits.acquired).toEqual([]);
    expect(s.timeouts.requested).toEqual([]);
    await expectBalanced(s);
  });

  test('a retry consults the breaker again: it opens mid-request and the third attempt never leaves', async () => {
    const s = setup({ routes: { [URL_OF]: [boom()] } });
    expect(await s.run()).toMatchObject({ kind: 'transport_error', error: 'network' }); // failures 1 to 3
    expect(s.fetcher.calls).toHaveLength(3);
    const second = await s.run(); // failures 4 and 5: the breaker opens, the third attempt is refused
    expect(second).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(s.fetcher.calls).toHaveLength(5);
    expect(s.permits.acquired).toHaveLength(5);
    await expectBalanced(s);
  });

  test('5xx responses count as failures; 4xx and 2xx count as the host being up', async () => {
    const down = setup({ routes: { [URL_OF]: [status(500)] } });
    for (let n = 0; n < 5; n += 1) await down.run();
    expect(await down.run()).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(down.fetcher.calls).toHaveLength(5);

    const up = setup({ routes: { [URL_OF]: [status(404)] } });
    for (let n = 0; n < 12; n += 1) expect(shape(await up.run())).toMatchObject({ kind: 'response', status: 404 });
    expect(up.breaker.check(HOST)).toEqual({ kind: 'allow' });
  });

  test('a success in the middle resets the count', async () => {
    const s = setup({ routes: { [URL_OF]: [status(500), status(500), status(500), status(500), status(200), status(500), status(500), status(500), status(500), status(200)] } });
    for (let n = 0; n < 10; n += 1) await s.run();
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
  });

  test('a 429 and a 503 with Retry-After park the host and are NOT breaker failures', async () => {
    const s = setup({ routes: { [URL_OF]: [status(429, { 'retry-after': '30' }), status(503, { 'retry-after': '30' })] } });
    for (let n = 0; n < 12; n += 1) {
      expect(await s.run()).toMatchObject({ kind: 'response' });
      s.clock.advance(61_000); // the park (floored to 60 s) is over
    }
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
    expect(s.fetcher.calls).toHaveLength(12);
  });

  test('after the cooldown ONE probe goes out; success closes the breaker', async () => {
    const s = setup();
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    s.clock.advance(15 * 60_000);
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(s.fetcher.calls).toHaveLength(1);
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
  });

  test('a failed probe opens it again for a full cooldown, and a second caller during the probe is refused', async () => {
    const s = setup({ routes: { [URL_OF]: [{ hang: true }, boom()] } });
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    s.clock.advance(15 * 60_000);
    const probe = s.run();
    await flush();
    const refused = await s.run();
    expect(refused).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(s.fetcher.calls).toHaveLength(1);
    s.timeouts.fire(1);
    // The probe timed out (a failure): the breaker is open again, so the retry is refused too.
    expect(await probe).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(s.fetcher.calls).toHaveLength(1);
    expect(s.breaker.check(HOST).kind).toBe('open');
    await expectBalanced(s);
  });

  test('a probe that is aborted gives the probe back', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal, routes: { [URL_OF]: { hang: true } } });
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    s.clock.advance(15 * 60_000);
    const probe = s.run();
    await flush();
    controller.abort();
    expect(await probe).toEqual({ kind: 'aborted' });
    expect(s.breaker.check(HOST)).toEqual({ kind: 'probe' });
  });

  test('an infrastructure error from the permit store propagates and gives a probe back', async () => {
    const s = setup();
    const broken = { ...s.ctx, permits: { acquire: async () => Promise.reject(new Error('db down')), park: async () => undefined } };
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    s.clock.advance(15 * 60_000);
    await expect(guardedFetch(broken, board, URL_OF, undefined, s.deps)).rejects.toThrow('db down');
    expect(s.breaker.check(HOST)).toEqual({ kind: 'probe' });
  });
});

describe('guardedFetch: 429 and 503 park the host (C2 amendment f)', () => {
  const parkCases: { name: string; route: FakeRoute; windowMs: number }[] = [
    { name: '429 with Retry-After 120 s', route: status(429, { 'retry-after': '120' }), windowMs: 120_000 },
    { name: '503 with Retry-After 120 s', route: status(503, { 'retry-after': '120' }), windowMs: 120_000 },
    { name: '429 with an HTTP date four hours ahead', route: status(429, { 'retry-after': 'Tue, 22 Dec 2026 14:00:00 GMT' }), windowMs: 4 * 3_600_000 },
    { name: '429 with Retry-After 0: the floor, never an instant retry', route: status(429, { 'retry-after': '0' }), windowMs: 60_000 },
    { name: '503 with Retry-After 5: the floor', route: status(503, { 'retry-after': '5' }), windowMs: 60_000 },
    { name: '429 with an HTTP date already past: the floor', route: status(429, { 'retry-after': 'Mon, 21 Dec 2026 09:00:00 GMT' }), windowMs: 60_000 },
    { name: '429 above 24 h: parked for the FULL window as well', route: status(429, { 'retry-after': '90000' }), windowMs: 90_000_000 },
    { name: '429 with an absurd header: clamped to what a Date can hold', route: status(429, { 'retry-after': '9'.repeat(400) }), windowMs: DEFAULT_POLICY.maxDelayMs },
    { name: '429 without a header: the floor now (the classifier extends it by the ladder)', route: status(429), windowMs: 60_000 },
    { name: '429 with an unusable header: the floor now', route: status(429, { 'retry-after': 'soon' }), windowMs: 60_000 },
  ];

  test.each(parkCases)('$name', async ({ route, windowMs }) => {
    const s = setup({ routes: { [URL_OF]: [route, status(200)] } });
    const start = s.clock.now().getTime();
    const until = new Date(start + windowMs);
    const result = await s.run();
    // The response is still handed back, so the adapter can return http_error with retryAfterRaw.
    expect(result).toMatchObject({ kind: 'response', retries: 0 });
    expect(s.permits.parked).toEqual([{ host: HOST, until }]);
    expect(await s.store.parkedUntil(HOST, s.clock.now())).toEqual(until);
    if (result.kind === 'response') expect(result.response.status).toBe(route.status);
    await expectBalanced(s);

    // Nobody else sends a request to the host during the window...
    expect(await s.run()).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    s.clock.advance(windowMs - 1);
    expect(await s.run()).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    expect(s.fetcher.calls).toHaveLength(1);
    expect(s.permits.acquired).toHaveLength(1);
    // ...and the host is back at exactly the end of it.
    s.clock.advance(1);
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(s.fetcher.calls).toHaveLength(2);
    await expectBalanced(s);
  });

  test('the Retry-After header of the final response is still readable by the adapter', async () => {
    const s = setup({ routes: { [URL_OF]: status(429, { 'retry-after': '120' }) } });
    const result = await s.run();
    expect(result.kind === 'response' && result.response.headers.get('retry-after')).toBe('120');
  });

  test('a parked 503 after a retry: the final 503 parks the host and counts one retry', async () => {
    const s = setup({ routes: { [URL_OF]: [status(502), status(503, { 'retry-after': '30' })] } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 503, retries: 1 });
    expect(s.permits.parked).toHaveLength(1);
    await expectBalanced(s);
  });

  test('no other status parks the host', async () => {
    for (const code of [200, 404, 410, 500, 502, 504, 403]) {
      const s = setup({ routes: { [URL_OF]: [status(code, { 'retry-after': '600' })] }, policy: { maxRetries: 0, retryDelaysMs: [] } });
      await s.run();
      expect(s.permits.parked, `status ${code}`).toEqual([]);
    }
  });

  test('a host already parked by another shard: host_unavailable, nothing sent, nothing held', async () => {
    const s = setup();
    const until = new Date(s.clock.now().getTime() + 90_000);
    await s.store.park(HOST, until, s.clock.now());
    expect(await s.run()).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    expect(s.fetcher.calls).toEqual([]);
    expect(s.permits.acquired).toEqual([]);
    await expectBalanced(s);
  });

  test('a park during a retry sleep ends the request as host_unavailable (the retry takes a fresh permit and finds the park)', async () => {
    const s = setup({ routes: { [URL_OF]: [status(502), status(200)] }, manual: true });
    const pending = s.run();
    await flush();
    await s.store.park(HOST, new Date(s.clock.now().getTime() + 120_000), s.clock.now());
    await (s.sleeper as ReturnType<typeof manualSleeper>).tick();
    expect(await pending).toMatchObject({ kind: 'host_unavailable', reason: 'parked' });
    expect(s.fetcher.calls).toHaveLength(1);
    await expectBalanced(s);
  });

  test('a 429 releases the in-flight permits of the same process for that host (C2), end to end', async () => {
    const s = setup({ routes: { [URL_OF]: [{ hang: true }, status(429, { 'retry-after': '120' })] } });
    const controller = new AbortController();
    const first = guardedFetch({ ...s.ctx, signal: controller.signal }, board, URL_OF, undefined, s.deps);
    await flush();
    expect(await s.live()).toBe(1);
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 429 });
    // The hanging request's permit was released by the park, though that request is still open.
    expect(await s.live()).toBe(0);
    controller.abort();
    expect(await first).toEqual({ kind: 'aborted' });
    await expectBalanced(s);
  });
});

// ---------------------------------------------------------------------------------------------
// Row D3b: the robots gate first, the host check, manual same-host redirects, the byte cap, the
// probe's ownership, TimeoutError and an abort that lands while the host is parked.
// ---------------------------------------------------------------------------------------------

const decisionRobots = (decision: RobotsDecision, log: string[] = []): RobotsGate & { readonly seen: { url: string; signal: AbortSignal }[] } => {
  const seen: { url: string; signal: AbortSignal }[] = [];
  return {
    seen,
    async check(url, signal) {
      seen.push({ url, signal });
      log.push(`robots ${url}`);
      return decision;
    },
  };
};

const spyBreaker = (log: string[]) => (breaker: HostBreaker): HostBreaker => ({
  peek: (host) => breaker.peek(host),
  check(host) {
    log.push('breaker.check');
    return breaker.check(host);
  },
  record(host, outcome, check) {
    log.push('breaker.record');
    breaker.record(host, outcome, check);
  },
});

const bytesOf = (text: string) => new TextEncoder().encode(text);

describe('guardedFetch: the robots gate comes first (AC-P2)', () => {
  test('an allowed URL is checked once with the caller\'s signal, then fetched', async () => {
    const robots = decisionRobots({ kind: 'allowed' });
    const controller = new AbortController();
    const s = setup({ robots, signal: controller.signal });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(robots.seen).toHaveLength(1);
    expect(robots.seen[0].url).toBe(URL_OF);
    expect(robots.seen[0].signal).toBe(controller.signal);
    await expectBalanced(s);
  });

  test('the order of effects: robots, then permit, then the breaker at dispatch, then request (D7c-3)', async () => {
    const log: string[] = [];
    const s = setup({
      robots: decisionRobots({ kind: 'allowed' }, log),
      breakerWrap: spyBreaker(log),
      permitsWrap: (permits) => ({
        acquire: async (host, signal) => {
          log.push('permit.acquire');
          return permits.acquire(host, signal);
        },
        park: (host, until) => permits.park(host, until),
      }),
      fetch: async () => {
        log.push('fetch');
        return new Response('{}');
      },
    });
    await s.run();
    expect(log).toEqual([`robots ${URL_OF}`, 'permit.acquire', 'breaker.check', 'fetch', 'breaker.record']);
  });

  test('disallowed: robots_blocked, and no breaker call, no permit, no timeout, no request', async () => {
    const log: string[] = [];
    const s = setup({ robots: decisionRobots({ kind: 'disallowed' }, log), breakerWrap: spyBreaker(log) });
    expect(await s.run()).toEqual({ kind: 'robots_blocked' });
    expect(log).toEqual([`robots ${URL_OF}`]);
    expect(s.permits.acquired).toEqual([]);
    expect(s.fetcher.calls).toEqual([]);
    expect(s.timeouts.requested).toEqual([]);
    await expectBalanced(s);
  });

  test('refresh failed and expired: robots_refresh_failed, nothing else happens', async () => {
    const log: string[] = [];
    const s = setup({ robots: decisionRobots({ kind: 'refresh_failed_expired' }, log), breakerWrap: spyBreaker(log) });
    expect(await s.run()).toEqual({ kind: 'robots_refresh_failed' });
    expect(log).toEqual([`robots ${URL_OF}`]);
    expect(s.fetcher.calls).toEqual([]);
    expect(s.permits.acquired).toEqual([]);
  });

  test('the gate answered aborted: aborted', async () => {
    const s = setup({ robots: decisionRobots({ kind: 'aborted' }) });
    expect(await s.run()).toEqual({ kind: 'aborted' });
    expect(s.fetcher.calls).toEqual([]);
  });

  test('an already-aborted signal never reaches the gate', async () => {
    const controller = new AbortController();
    controller.abort();
    const robots = decisionRobots({ kind: 'disallowed' });
    const s = setup({ robots, signal: controller.signal });
    expect(await s.run()).toEqual({ kind: 'aborted' });
    expect(robots.seen).toEqual([]);
  });

  test('a disallowed URL is blocked even when the host breaker is open (the gate is first)', async () => {
    const s = setup({ robots: decisionRobots({ kind: 'disallowed' }) });
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    expect(await s.run()).toEqual({ kind: 'robots_blocked' });
  });

  test('the gate is asked once per URL, not once per retry', async () => {
    const robots = decisionRobots({ kind: 'allowed' });
    const s = setup({ robots, routes: { [URL_OF]: [status(502), status(502), status(200)] } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, retries: 2 });
    expect(robots.seen).toHaveLength(1);
  });

  test('skipRobots (the robots.txt request itself) never asks the gate', async () => {
    const robots = decisionRobots({ kind: 'disallowed' });
    const s = setup({ robots, guard: { skipRobots: true } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(robots.seen).toEqual([]);
  });

  test('the classifier reads the two robots results as C2 says: blocked and defer, no failure', () => {
    const board2 = fakeBoard({ host: HOST });
    const ctx = fakeContext();
    const blocked = classifyFetch(observe(ctx, { kind: 'robots_blocked' }), board2);
    expect(blocked).toMatchObject({ outcome: 'blocked', reason: 'robots_disallowed', suppressPostings: true });
    const deferred = classifyFetch(observe(ctx, { kind: 'robots_refresh_failed' }), board2);
    expect(deferred).toMatchObject({ outcome: 'defer', reason: 'robots_refresh_failed', receiptAdvance: false });
  });
});

describe('guardedFetch: the URL must be on the board host (backlog 170)', () => {
  test.each([
    ['another host', 'https://other.example.com/v1/boards/acme/jobs'],
    ['a sub-domain', 'https://sub.boards.example.com/x'],
    ['a parent domain', 'https://example.com/x'],
    ['a host that only starts like it', 'https://boards.example.com.evil.test/x'],
    ['credentials that name the host', 'https://boards.example.com@evil.test/x'],
  ])('%s throws HostMismatchError before anything happens', async (_name, url) => {
    const robots = decisionRobots({ kind: 'allowed' });
    const log: string[] = [];
    const s = setup({ robots, breakerWrap: spyBreaker(log) });
    await expect(s.run(undefined, url)).rejects.toBeInstanceOf(HostMismatchError);
    expect(robots.seen).toEqual([]);
    expect(log).toEqual([]);
    expect(s.fetcher.calls).toEqual([]);
    expect(s.permits.acquired).toEqual([]);
  });

  test('the error says both hosts', async () => {
    const s = setup();
    await expect(s.run(undefined, 'https://other.example.com/x')).rejects.toMatchObject({
      name: 'HostMismatchError',
      boardHost: HOST,
      urlHost: 'other.example.com',
    });
  });

  test('the same host passes: upper case, a port, a query', async () => {
    const s = setup({ routes: { [`https://BOARDS.EXAMPLE.COM:8443/x?q=1`]: status(200) } });
    expect(shape(await s.run(undefined, `https://BOARDS.EXAMPLE.COM:8443/x?q=1`))).toMatchObject({ kind: 'response', status: 200 });
  });

  test('a string that is not a URL is a TypeError, not a request', async () => {
    const s = setup();
    await expect(s.run(undefined, 'not a url')).rejects.toBeInstanceOf(TypeError);
    expect(s.fetcher.calls).toEqual([]);
  });
});

describe('guardedFetch: redirects are followed by hand, same host and https only (backlog 170)', () => {
  const at = (path: string) => `https://${HOST}${path}`;
  const redirect = (location: string, code = 302): FakeRoute => ({ status: code, headers: { location } });

  test('a same-host redirect is a whole new request: robots, breaker, permit, fetch', async () => {
    const log: string[] = [];
    const s = setup({
      robots: decisionRobots({ kind: 'allowed' }, log),
      breakerWrap: spyBreaker(log),
      routes: { [URL_OF]: redirect('/moved', 301), [at('/moved')]: { status: 200, body: 'there' } },
    });
    const result = await s.run();
    expect(result).toMatchObject({ kind: 'response', finalUrl: at('/moved') });
    expect(result.kind === 'response' && (await result.response.text())).toBe('there');
    expect(s.fetcher.calls).toEqual([URL_OF, at('/moved')]);
    expect(s.fetcher.inits.map((init) => init?.redirect)).toEqual(['manual', 'manual']);
    expect(s.permits.acquired).toHaveLength(2);
    expect(log).toEqual([`robots ${URL_OF}`, 'breaker.check', 'breaker.record', `robots ${at('/moved')}`, 'breaker.check', 'breaker.record']);
    await expectBalanced(s);
  });

  test('an absolute same-host Location works, and the User-Agent goes out on every hop', async () => {
    const s = setup({ routes: { [URL_OF]: redirect(at('/a?x=1#frag'), 307), [at('/a?x=1')]: status(200) } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, finalUrl: at('/a?x=1') });
    for (const init of s.fetcher.inits) expect(new Headers(init?.headers).get('user-agent')).toBe(USER_AGENT);
  });

  test('three hops are followed; the response of the third hop is the answer', async () => {
    const s = setup({ routes: { [URL_OF]: redirect('/r1'), [at('/r1')]: redirect('/r2'), [at('/r2')]: redirect('/r3'), [at('/r3')]: status(200) } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, finalUrl: at('/r3') });
    expect(s.fetcher.calls).toHaveLength(4);
    await expectBalanced(s);
  });

  test('a fourth redirect is NOT followed: the 3xx is the final response, with its Location readable', async () => {
    const s = setup({
      routes: { [URL_OF]: redirect('/r1'), [at('/r1')]: redirect('/r2'), [at('/r2')]: redirect('/r3'), [at('/r3')]: redirect('/r4'), [at('/r4')]: status(200) },
    });
    const result = await s.run();
    expect(shape(result)).toMatchObject({ kind: 'response', status: 302, finalUrl: at('/r3') });
    expect(result.kind === 'response' && result.response.headers.get('location')).toBe('/r4');
    expect(s.fetcher.calls).toHaveLength(4);
    await expectBalanced(s);
  });

  test('the hop limit is policy: 0 follows nothing, 1 follows one', async () => {
    const routes = { [URL_OF]: redirect('/r1'), [at('/r1')]: redirect('/r2'), [at('/r2')]: status(200) };
    const none = setup({ routes, policy: { maxRedirects: 0 } });
    expect(shape(await none.run())).toMatchObject({ status: 302, finalUrl: URL_OF });
    expect(none.fetcher.calls).toHaveLength(1);
    const one = setup({ routes, policy: { maxRedirects: 1 } });
    expect(shape(await one.run())).toMatchObject({ status: 302, finalUrl: at('/r1') });
    expect(one.fetcher.calls).toHaveLength(2);
  });

  test.each([
    ['another host', 'https://evil.example.org/x'],
    ['a sub-domain', 'https://sub.boards.example.com/x'],
    ['plain http on the same host', `http://${HOST}/x`],
    ['another port', `https://${HOST}:8443/x`],
    ['credentials', `https://user:pw@${HOST}/x`],
    ['a protocol-relative URL to another host', '//evil.example.org/x'],
    ['a non-http scheme', 'ftp://boards.example.com/x'],
  ])('a redirect to %s is returned as the final response, never requested', async (_name, location) => {
    const robots = decisionRobots({ kind: 'allowed' });
    const s = setup({ robots, routes: { [URL_OF]: redirect(location, 301) } });
    const result = await s.run();
    expect(shape(result)).toMatchObject({ kind: 'response', status: 301, finalUrl: URL_OF });
    expect(s.fetcher.calls).toEqual([URL_OF]);
    expect(robots.seen.map((seen) => seen.url)).toEqual([URL_OF]);
    expect(s.permits.acquired).toHaveLength(1);
    await expectBalanced(s);
  });

  test('a redirect with no Location, an empty one and a 300 or 304 are final responses', async () => {
    for (const route of [status(302), redirect(' '), redirect('/x', 300), status(304, { location: '/x' })]) {
      const s = setup({ routes: { [URL_OF]: route } });
      expect(shape(await s.run())).toMatchObject({ kind: 'response', finalUrl: URL_OF });
      expect(s.fetcher.calls).toHaveLength(1);
    }
  });

  test('every hop asks the gate: a hop that robots disallows is robots_blocked, the first request already made', async () => {
    const decisions = new Map<string, RobotsDecision>([[at('/private'), { kind: 'disallowed' }]]);
    const robots: RobotsGate = { check: async (url) => decisions.get(url) ?? { kind: 'allowed' } };
    const s = setup({ robots, routes: { [URL_OF]: redirect('/private') } });
    expect(await s.run()).toEqual({ kind: 'robots_blocked' });
    expect(s.fetcher.calls).toEqual([URL_OF]);
    await expectBalanced(s);
  });

  test('every hop takes the breaker: a host that opens mid-chain ends it as host_unavailable', async () => {
    const s = setup({ routes: { [URL_OF]: redirect('/r1'), [at('/r1')]: status(200) } });
    const real = s.breaker;
    let checks = 0;
    const deps = { ...s.deps, breaker: { peek: real.peek, check: (host: string) => (++checks === 1 ? real.check(host) : { kind: 'open' as const, until: new Date(0) }), record: real.record } };
    expect(await guardedFetch(s.ctx, board, URL_OF, undefined, deps)).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(s.fetcher.calls).toEqual([URL_OF]);
    await expectBalanced(s);
  });

  test('every hop takes a permit: on a full host the second hop waits, never overrunning the 4', async () => {
    const s = setup({ routes: { [URL_OF]: redirect('/r1'), [at('/r1')]: status(200) } });
    let held = 0;
    let most = 0;
    const permitsSpy = {
      acquire: async (host: string, signal: AbortSignal) => {
        const handle = await s.ctx.permits.acquire(host, signal);
        held += 1;
        most = Math.max(most, held);
        return { release: async () => { held -= 1; await handle.release(); } };
      },
      park: s.ctx.permits.park,
    };
    await guardedFetch({ ...s.ctx, permits: permitsSpy }, board, URL_OF, undefined, s.deps);
    expect(most).toBe(1);
    expect(held).toBe(0);
  });

  test('POST: 307 and 308 repeat method and body; 301, 302 and 303 become a GET with no body', async () => {
    for (const [code, kept] of [[307, true], [308, true], [301, false], [302, false], [303, false]] as const) {
      const s = setup({ routes: { [URL_OF]: redirect('/next', code), [at('/next')]: status(200) }, init: { method: 'POST', body: '{"q":1}', headers: { accept: 'application/json' } } });
      await s.run();
      const second = s.fetcher.inits[1]!;
      expect(second.method, `${code}`).toBe(kept ? 'POST' : 'GET');
      expect(second.body, `${code}`).toBe(kept ? '{"q":1}' : undefined);
      expect(new Headers(second.headers).get('accept')).toBe('application/json');
    }
    const get = setup({ routes: { [URL_OF]: redirect('/next', 303), [at('/next')]: status(200) } });
    await get.run();
    expect(get.fetcher.inits[1]?.method ?? 'GET').toBe('GET');
  });

  test('retries on one hop are counted with the next: a 502 then a redirect then a 200 is one retry', async () => {
    const s = setup({ routes: { [URL_OF]: [status(502), redirect('/r1')], [at('/r1')]: status(200) } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, retries: 1 });
    await expectBalanced(s);
  });

  test('a failure on a later hop is reported as itself', async () => {
    const s = setup({ routes: { [URL_OF]: redirect('/r1'), [at('/r1')]: boom() } });
    expect(await s.run()).toMatchObject({ kind: 'transport_error', error: 'network' });
    await expectBalanced(s);
  });
});

describe('guardedFetch: the body is capped (backlog 169)', () => {
  const stream = (chunks: string[]) => {
    const state = { pulled: 0, cancelled: false };
    let next = 0;
    const body = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (next < chunks.length) {
          state.pulled += 1;
          controller.enqueue(bytesOf(chunks[next]));
          next += 1;
        } else controller.close();
      },
      cancel() {
        state.cancelled = true;
      },
    });
    return { body, state };
  };

  test('a body exactly at the cap is fine, one byte more is body_too_large', async () => {
    const at = setup({ fetch: async () => new Response('x'.repeat(100)), policy: { maxResponseBytes: 100 } });
    const ok = await at.run();
    expect(ok.kind === 'response' && (await ok.response.text())).toHaveLength(100);
    await expectBalanced(at);
    const over = setup({ fetch: async () => new Response('x'.repeat(101)), policy: { maxResponseBytes: 100 } });
    expect(await over.run()).toEqual({ kind: 'body_too_large', limitBytes: 100 });
    await expectBalanced(over);
  });

  test('the default cap is the policy default, 5 MiB', async () => {
    const s = setup({ fetch: async () => new Response(new Uint8Array(5 * 1024 * 1024 + 1)) });
    expect(await s.run()).toEqual({ kind: 'body_too_large', limitBytes: 5 * 1024 * 1024 });
    const fits = setup({ fetch: async () => new Response(new Uint8Array(5 * 1024 * 1024)) });
    expect(await fits.run()).toMatchObject({ kind: 'response' });
  });

  test('a per-call cap beats the policy', async () => {
    const s = setup({ fetch: async () => new Response('x'.repeat(50)), guard: { maxResponseBytes: 10 } });
    expect(await s.run()).toEqual({ kind: 'body_too_large', limitBytes: 10 });
  });

  test('the stream is cancelled as soon as the cap is crossed: the rest of a huge body is never pulled', async () => {
    const { body, state } = stream(Array.from({ length: 50 }, () => 'x'.repeat(10)));
    const s = setup({ fetch: async () => new Response(body), policy: { maxResponseBytes: 25 } });
    expect(await s.run()).toEqual({ kind: 'body_too_large', limitBytes: 25 });
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThan(10);
    await expectBalanced(s);
  });

  test('a Content-Length above the cap fails at once, without reading a byte', async () => {
    const { body, state } = stream(['x'.repeat(10)]);
    const s = setup({ fetch: async () => new Response(body, { headers: { 'content-length': '999' } }), policy: { maxResponseBytes: 100 } });
    expect(await s.run()).toEqual({ kind: 'body_too_large', limitBytes: 100 });
    expect(state.cancelled).toBe(true);
    expect(state.pulled).toBeLessThanOrEqual(1);
  });

  test('it is not retried, the permit comes back, and the breaker hears a success (the host answered)', async () => {
    const s = setup({ routes: { [URL_OF]: [{ body: 'x'.repeat(50) }, status(200)] }, policy: { maxResponseBytes: 10 } });
    expect(await s.run()).toEqual({ kind: 'body_too_large', limitBytes: 10 });
    expect(s.fetcher.calls).toHaveLength(1);
    expect(s.sleeper.calls).toEqual([]);
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
    await expectBalanced(s);
    // Five of them in a row never open the breaker.
    for (let n = 0; n < 8; n += 1) await s.run();
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
  });

  test('a 429 with a body that is too big still parks the host', async () => {
    const s = setup({ routes: { [URL_OF]: { status: 429, headers: { 'retry-after': '120' }, body: 'x'.repeat(50) } }, policy: { maxResponseBytes: 10 } });
    expect(await s.run()).toEqual({ kind: 'body_too_large', limitBytes: 10 });
    expect(s.permits.parked).toEqual([{ host: HOST, until: new Date(s.clock.now().getTime() + 120_000) }]);
  });

  test('truncate: the first bytes come back, flagged, and the connection is cancelled', async () => {
    const { body, state } = stream(['0123456789', 'abcdefghij', 'KLMNOPQRST']);
    const s = setup({ fetch: async () => new Response(body, { status: 200 }), guard: { maxResponseBytes: 15, oversize: 'truncate' } });
    const result = await s.run();
    expect(result).toMatchObject({ kind: 'response', truncated: true });
    expect(result.kind === 'response' && (await result.response.text())).toBe('0123456789abcde');
    expect(state.cancelled).toBe(true);
    await expectBalanced(s);
  });

  test('truncate with a body that fits is not flagged, and a declared length is no reason to fail', async () => {
    const s = setup({ fetch: async () => new Response('hello', { headers: { 'content-length': '5000' } }), guard: { maxResponseBytes: 100, oversize: 'truncate' } });
    const result = await s.run();
    expect(result).toMatchObject({ kind: 'response', truncated: false });
    expect(result.kind === 'response' && (await result.response.text())).toBe('hello');
  });

  test('a normal response is never flagged truncated', async () => {
    const result = await setup().run();
    expect(result).toMatchObject({ kind: 'response', truncated: false });
  });

  test('a null-body status and an empty body read as empty, not as an error', async () => {
    for (const route of [status(304), { status: 200, body: '' }]) {
      const s = setup({ routes: { [URL_OF]: route }, policy: { maxResponseBytes: 1 } });
      expect(await s.run()).toMatchObject({ kind: 'response' });
    }
  });

  test('the classifier reads body_too_large as failed on the ladder', () => {
    const result = classifyFetch(observe(fakeContext(), { kind: 'body_too_large', limitBytes: 5_242_880 }), fakeBoard({ host: HOST }));
    expect(result).toMatchObject({ outcome: 'failed', reason: 'body_too_large', retry: { kind: 'backoff', step: 1 } });
  });
});

describe('guardedFetch: only a 200 is a complete body (D8a-3)', () => {
  const PARTIAL = JSON.stringify([{ id: 1 }, { id: 2 }, { id: 3 }]);
  const CASES: ReadonlyArray<readonly [string, FakeRoute, number]> = [
    ['206 Partial Content with a Content-Range and a valid body', { status: 206, headers: { 'content-range': 'items 0-2/4', 'content-type': 'application/json' }, body: PARTIAL }, 206],
    ['206 without a Content-Range', { status: 206, body: PARTIAL }, 206],
    ['201 Created', { status: 201, body: PARTIAL }, 201],
    ['202 Accepted', { status: 202, body: PARTIAL }, 202],
    ['203 Non-Authoritative Information', { status: 203, body: PARTIAL }, 203],
    ['204 No Content', { status: 204 }, 204],
    ['205 Reset Content', { status: 205 }, 205],
    ['207 Multi-Status', { status: 207, body: PARTIAL }, 207],
    ['299', { status: 299, body: PARTIAL }, 299],
  ];

  test.each(CASES)('%s: an http_error result with the status, never a response, never retried, permit back', async (_name, route, code) => {
    const s = setup({ routes: { [URL_OF]: route } });
    const result = await s.run();
    expect(result).toEqual({ kind: 'http_error', status: code, retryAfterRaw: null, definitiveNotFound: false });
    expect(s.fetcher.calls).toEqual([URL_OF]);
    await expectBalanced(s);
  });

  test.each(CASES)('%s: the classifier makes it failed / unexpected_status (no miss, no receipt), on the ladder', async (_name, route, code) => {
    const s = setup({ routes: { [URL_OF]: route } });
    const result = await s.run();
    if (result.kind === 'response') throw new Error('expected a terminal result');
    const classification = classifyFetch(observe(fakeContext(), result), fakeBoard({ host: HOST }));
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false, count: null, retry: { kind: 'backoff', step: 1 } });
    expect(classification.detail).toContain(String(code));
  });

  test('a 200 is still a response and a 200 as an error is still an inconsistent result (an adapter bug, not a partial body)', async () => {
    expect(await setup().run()).toMatchObject({ kind: 'response' });
    const inconsistent = classifyFetch(observe(fakeContext(), { kind: 'http_error', status: 200, retryAfterRaw: null, definitiveNotFound: false }), fakeBoard({ host: HOST }));
    expect(inconsistent).toMatchObject({ outcome: 'failed', reason: 'inconsistent_result' });
  });

  test('a 206 reached after a same-host redirect is an http_error too (the check is on the FINAL response)', async () => {
    const moved = `${URL_OF}?x=1`;
    const s = setup({ routes: { [URL_OF]: { status: 301, headers: { location: moved } }, [moved]: { status: 206, body: PARTIAL } } });
    expect(await s.run()).toMatchObject({ kind: 'http_error', status: 206 });
    expect(s.fetcher.calls).toEqual([URL_OF, moved]);
    await expectBalanced(s);
  });

  test('the robots.txt request (skipRobots) keeps its own rule: a 2xx is a response whatever the code (D3b: 2xx is parsed)', async () => {
    for (const code of [204, 206]) {
      const s = setup({ routes: { [URL_OF]: { status: code, body: code === 204 ? '' : 'User-agent: *' } }, guard: { skipRobots: true } });
      expect(await s.run()).toMatchObject({ kind: 'response' });
    }
  });
});

describe('guardedFetch: a half-open probe is owned by the request that took it (backlog 168)', () => {
  test('an abort of a request that started before the breaker opened does not hand the probe back', async () => {
    const shared = setup({ routes: { [URL_OF]: [{ hang: true }, { hang: true }, { hang: true }] } });
    // A starts while the breaker is closed and hangs.
    const controllerA = new AbortController();
    const a = setup({ signal: controllerA.signal, routes: { [URL_OF]: { hang: true } } });
    const pendingA = guardedFetch(a.ctx, board, URL_OF, undefined, { ...a.deps, breaker: shared.breaker });
    await flush();
    // The breaker opens (other failures), the cooldown passes, B takes the probe and hangs.
    for (let n = 0; n < 5; n += 1) shared.breaker.record(HOST, 'failure');
    shared.clock.advance(15 * 60_000);
    const pendingB = shared.run();
    await flush();
    expect(shared.fetcher.calls).toHaveLength(1);
    // A is aborted: a neutral result that must not free B's probe.
    controllerA.abort();
    expect(await pendingA).toEqual({ kind: 'aborted' });
    // C must still be refused: there is one probe in flight, not two.
    expect(await shared.run()).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(shared.fetcher.calls).toHaveLength(1);
    // B times out (a failure): the breaker opens again for a full cooldown.
    shared.timeouts.fire(1);
    await pendingB;
    expect(shared.breaker.check(HOST).kind).toBe('open');
  });
});

describe('guardedFetch: a TimeoutError out of fetch is a timeout (backlog 171)', () => {
  test('our own signal is not aborted and the caller\'s is not: timeout, retried like any timeout', async () => {
    const s = setup({ routes: { [URL_OF]: { error: timeoutError() } } });
    expect(await s.run()).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    expect(s.fetcher.calls).toHaveLength(3);
    expect(s.sleeper.calls).toEqual([1_000, 3_000]);
    await expectBalanced(s);
  });

  test('a TimeoutError then a 200 recovers', async () => {
    const s = setup({ routes: { [URL_OF]: [{ error: timeoutError() }, status(200)] } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, retries: 1 });
  });

  test('a plain error is still a network error', async () => {
    const s = setup({ routes: { [URL_OF]: { error: new Error('socket hang up') } }, policy: { maxRetries: 0, retryDelaysMs: [] } });
    expect(await s.run()).toMatchObject({ kind: 'transport_error', error: 'network', message: 'socket hang up' });
  });

  test('the caller\'s abort wins over a TimeoutError', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal, fetch: async () => { controller.abort(); throw timeoutError(); } });
    expect(await s.run()).toEqual({ kind: 'aborted' });
  });
});

describe('guardedFetch: an abort that lands while the host is parked is an abort (backlog 173)', () => {
  test('the limiter answers "parked" after the abort: aborted, not host_unavailable', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal });
    const until = new Date(s.clock.now().getTime() + 90_000);
    await s.store.park(HOST, until, s.clock.now());
    // The caller aborts at the moment the store reads the park.
    const real = s.store.tryAcquire.bind(s.store);
    s.store.tryAcquire = async (request) => {
      controller.abort();
      return real(request);
    };
    expect(await s.run()).toEqual({ kind: 'aborted' });
    expect(s.fetcher.calls).toEqual([]);
    await expectBalanced(s);
  });

  test('a HostParkedError that arrives after the abort is an abort too (any HostPermits)', async () => {
    const controller = new AbortController();
    const s = setup({
      signal: controller.signal,
      permitsWrap: () => ({
        acquire: async (host) => {
          controller.abort();
          throw new HostParkedError(host, new Date(0));
        },
        park: async () => undefined,
      }),
    });
    expect(await s.run()).toEqual({ kind: 'aborted' });
  });

  test('a park nobody aborted is still host_unavailable', async () => {
    const s = setup();
    const until = new Date(s.clock.now().getTime() + 90_000);
    await s.store.park(HOST, until, s.clock.now());
    expect(await s.run()).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
  });
});

describe('guardedFetch: defaults stay what D3a built', () => {
  test('without a robots gate in the context the fake allows everything, and the result type is unchanged for a plain 200', async () => {
    const s = setup({ robots: fakeRobots() });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, retries: 0 });
  });
});

// ---------------------------------------------------------------------------------------------
// Row D7c (J103 O2): the robots `Crawl-delay` is honoured as a gap between request STARTS.
// ---------------------------------------------------------------------------------------------

describe('guardedFetch: Crawl-delay is honoured (J103 O2, row D7c, AC-P2)', () => {
  const at = (path: string) => `https://${HOST}${path}`;
  const redirect = (location: string, code = 302): FakeRoute => ({ status: code, headers: { location } });
  const MS = (n: number) => n;

  /** `setup` with a gate that states `delaySeconds`, and a fetch that notes WHEN each request started (ms after the epoch). */
  function withDelay(delaySeconds: number | undefined, options: SetupOptions = {}) {
    const startsMs: number[] = [];
    const robots = decisionRobots(delaySeconds === undefined ? { kind: 'allowed' } : { kind: 'allowed', crawlDelaySeconds: delaySeconds });
    // `fetch` is replaced after `setup` builds the clock, so the wrapper reads it through `holder`.
    const holder: { s?: Setup } = {};
    const routes = options.routes ?? { [URL_OF]: { status: 200, body: '{"jobs":[]}' } };
    const inner = fakeFetch(routes);
    const s = setup({
      ...options,
      robots: options.robots ?? robots,
      fetch: async (input, init) => {
        startsMs.push(holder.s!.clock.now().getTime() - fakeClock().now().getTime());
        return inner(input, init);
      },
    });
    holder.s = s;
    return { s, startsMs, inner, robots };
  }

  test('a redirect hop is a request: Crawl-delay: 1 spaces its start 1 s after the first, the permits asked for the gap', async () => {
    const { s, startsMs } = withDelay(1, { routes: { [URL_OF]: redirect('/next'), [at('/next')]: status(200) } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(startsMs).toEqual([MS(0), MS(1_000)]);
    expect(s.permits.acquired).toHaveLength(2);
    expect(s.sleeper.calls).toEqual([1_000]);
    await expectBalanced(s);
  });

  test('a retry is a request too: with Crawl-delay: 1 the 1 s retry delay is already the gap (no extra wait); with 5 the retry waits for the rest', async () => {
    const one = withDelay(1, { routes: { [URL_OF]: [status(503), status(200)] } });
    expect(shape(await one.s.run())).toMatchObject({ kind: 'response', status: 200, retries: 1 });
    expect(one.startsMs).toEqual([0, 1_000]);
    expect(one.s.sleeper.calls).toEqual([1_000]); // the retry delay only: the gap was already over
    await expectBalanced(one.s);

    const five = withDelay(5, { routes: { [URL_OF]: [status(503), status(200)] } });
    expect(shape(await five.s.run())).toMatchObject({ kind: 'response', status: 200, retries: 1 });
    expect(five.startsMs).toEqual([0, 5_000]);
    expect(five.s.sleeper.calls).toEqual([1_000, 4_000]); // the retry delay, then what is left of the gap
    await expectBalanced(five.s);
  });

  test('a retry then a redirect then a 200 (three starts) are each spaced by the delay', async () => {
    const { s, startsMs } = withDelay(2, { routes: { [URL_OF]: [status(502), redirect('/r1')], [at('/r1')]: status(200) } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, retries: 1 });
    expect(startsMs).toEqual([0, 2_000, 4_000]);
    await expectBalanced(s);
  });

  test('a request that fails (a network error, a 500) still spent its start: the next attempt keeps the gap', async () => {
    const { s, startsMs } = withDelay(3, { routes: { [URL_OF]: [boom(), status(200)] } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, retries: 1 });
    expect(startsMs).toEqual([0, 3_000]);
    await expectBalanced(s);
  });

  test('no delay stated: nothing changes (no gap asked for, no waiting, starts together)', async () => {
    const { s, startsMs } = withDelay(undefined, { routes: { [URL_OF]: redirect('/next'), [at('/next')]: status(200) } });
    await s.run();
    expect(startsMs).toEqual([0, 0]);
    expect(s.sleeper.calls).toEqual([]);
    expect(await s.store.gapUntil(HOST, s.clock.now())).toBeNull();
  });

  test.each([
    ['0', 0],
    ['negative', -1],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['-Infinity', Number.NEGATIVE_INFINITY],
  ])('a Crawl-delay of %s is no gap', async (_name, seconds) => {
    const { s, startsMs } = withDelay(seconds, { routes: { [URL_OF]: redirect('/next'), [at('/next')]: status(200) } });
    await s.run();
    expect(startsMs).toEqual([0, 0]);
    expect(s.sleeper.calls).toEqual([]);
    expect(await s.store.gapUntil(HOST, s.clock.now())).toBeNull();
  });

  test.each([
    ['0.5 s is 500 ms, to the millisecond', 0.5, undefined, 500],
    ['1.1 s is 1100 ms', 1.1, undefined, 1_100],
    ['30 s is the cap exactly', 30, undefined, 30_000],
    ['120 s is capped at the default 30 s, never an error', 120, undefined, 30_000],
    ['a huge delay is capped too', 1e9, undefined, 30_000],
    ['a policy cap of 2 s caps 120 s at 2 s', 120, { crawlDelayMaxSeconds: 2 }, 2_000],
    ['a policy cap of 2 s leaves 1 s alone', 1, { crawlDelayMaxSeconds: 2 }, 1_000],
    ['a policy cap of 0 turns honouring off', 5, { crawlDelayMaxSeconds: 0 }, 0],
  ] as const)('%s', async (_name, seconds, policy, expectedGap) => {
    const { s, startsMs } = withDelay(seconds, { routes: { [URL_OF]: redirect('/next'), [at('/next')]: status(200) }, ...(policy ? { policy } : {}) });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(startsMs).toEqual([0, expectedGap]);
  });

  test('the delay is read at every request: a delay that changes between hops gives each next gap its own value', async () => {
    const delays = [1, 3, 0.5];
    let asked = 0;
    const robots: RobotsGate = {
      async check() {
        return { kind: 'allowed', crawlDelaySeconds: delays[Math.min(asked++, delays.length - 1)] };
      },
    };
    const { s, startsMs } = withDelay(undefined, { robots, routes: { [URL_OF]: redirect('/a'), [at('/a')]: redirect('/b'), [at('/b')]: status(200) } });
    await s.run();
    // Start 1 at 0 sets a 1 s gap; hop 2 starts at 1000 and sets 3 s; hop 3 starts at 4000.
    expect(startsMs).toEqual([0, 1_000, 4_000]);
  });

  test('the robots.txt request itself is never delayed by its own gate and asks for no gap', async () => {
    const robots = decisionRobots({ kind: 'allowed', crawlDelaySeconds: 10 });
    const s = setup({ robots, guard: { skipRobots: true }, routes: { [URL_OF]: redirect('/next'), [at('/next')]: status(200) } });
    await s.run();
    expect(robots.seen).toEqual([]);
    expect(s.sleeper.calls).toEqual([]);
    expect(await s.store.gapUntil(HOST, s.clock.now())).toBeNull();
  });

  test('an open breaker answers first and takes no gap', async () => {
    const { s } = withDelay(10);
    for (let n = 0; n < 5; n += 1) s.breaker.record(HOST, 'failure');
    expect(await s.run()).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(s.permits.acquired).toEqual([]);
    expect(await s.store.gapUntil(HOST, s.clock.now())).toBeNull();
  });

  test('a disallowed or deferred robots answer asks for no permit and so no gap', async () => {
    for (const decision of [{ kind: 'disallowed', crawlDelaySeconds: 10 }, { kind: 'refresh_failed_expired' }] as const) {
      const s = setup({ robots: decisionRobots(decision) });
      await s.run();
      expect(s.permits.acquired).toEqual([]);
      expect(await s.store.gapUntil(HOST, s.clock.now())).toBeNull();
    }
  });

  test('a parked host answers host_unavailable at once: park wins over the gap, nothing waits', async () => {
    const { s } = withDelay(5);
    await s.store.tryAcquire({ host: HOST, requestId: 'earlier', now: s.clock.now(), ttlMs: 60_000, maxPermits: 4, minGapMs: 5_000 });
    const until = new Date(s.clock.now().getTime() + 90_000);
    await s.store.park(HOST, until, s.clock.now());
    expect(await s.run()).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    expect(s.sleeper.calls).toEqual([]);
  });

  test('another shard\'s gap makes this request wait for it (the store is shared), and the request then goes', async () => {
    const { s, startsMs } = withDelay(2);
    await s.store.tryAcquire({ host: HOST, requestId: 'other-shard', now: s.clock.now(), ttlMs: 60_000, maxPermits: 4, minGapMs: 2_000 });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(startsMs).toEqual([2_000]);
  });

  test('an abort while waiting for the gap is `aborted`, and takes no permit and no request', async () => {
    const controller = new AbortController();
    const { s } = withDelay(5, { manual: true, signal: controller.signal });
    await s.store.tryAcquire({ host: HOST, requestId: 'other-shard', now: s.clock.now(), ttlMs: 60_000, maxPermits: 4, minGapMs: 5_000 });
    const running = s.run();
    await flush();
    expect((s.sleeper as ManualSleeper).pending()).toBe(1);
    controller.abort();
    expect(await running).toEqual({ kind: 'aborted' });
    expect(s.permits.acquired).toEqual([]);
    expect(s.fetcher.calls).toEqual([]);
    expect(await s.store.liveCount(HOST, s.clock.now())).toBe(1);
  });

  test('the gap rides on every acquire: { minGapMs } for a delay, no options at all for none', async () => {
    const asked: (number | undefined)[] = [];
    const wrap = (permits: CountingPermits): FetchContext['permits'] => ({
      acquire: (host, signal, options) => {
        asked.push(options?.minGapMs);
        return permits.acquire(host, signal, options);
      },
      park: (host, until) => permits.park(host, until),
    });
    await withDelay(1, { permitsWrap: wrap, routes: { [URL_OF]: [status(503), redirect('/next')], [at('/next')]: status(200) } }).s.run();
    expect(asked).toEqual([1_000, 1_000, 1_000]);
    asked.length = 0;
    await withDelay(undefined, { permitsWrap: wrap }).s.run();
    expect(asked).toEqual([undefined]);
  });

  test('end to end with the REAL robots gate: Lever\'s Crawl-delay: 1 in robots.txt spaces two requests by 1 s, and 120 is capped at 30 s', async () => {
    for (const [robotsText, expectedGap] of [['User-agent: *\nAllow: /\nCrawl-delay: 1\n', 1_000], ['User-agent: *\nCrawl-delay: 120\n', 30_000], ['User-agent: *\nAllow: /\n', 0]] as const) {
      const gateClock = fakeClock();
      const cache = createMemoryRobotsCacheStore();
      await cache.put(HOST, { host: HOST, fetchedAt: gateClock.now(), expiresAt: new Date(gateClock.now().getTime() + 86_400_000), httpStatus: 200, body: robotsText });
      const gate = createRobotsGate({
        store: cache,
        fetchRobots: async () => ({ kind: 'failed', reason: 'must not be asked: the rules are cached' }),
        now: gateClock.now,
        policy: makeEtiquettePolicy(),
      });
      const { s, startsMs } = withDelay(undefined, { robots: gate, routes: { [URL_OF]: redirect('/next'), [at('/next')]: status(200) } });
      expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
      expect(startsMs).toEqual([0, expectedGap]);
      await expectBalanced(s);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// Row D7c fix round: D7c-2 (the robots.txt request ignores a live gap) and D7c-3 (the breaker is
// decided at dispatch, never while a request waits in a gap).
// ---------------------------------------------------------------------------------------------

describe('guardedFetch: the robots.txt request ignores a live gap (D7c-2)', () => {
  const ROBOTS_URL = `https://${HOST}/robots.txt`;
  const routes = { [URL_OF]: status(200), [ROBOTS_URL]: { status: 200, body: 'User-agent: *\n' } };
  const seedGap = async (s: Setup, gapMs: number) => {
    await s.store.tryAcquire({ host: HOST, requestId: 'earlier', now: s.clock.now(), ttlMs: 60_000, maxPermits: 4, minGapMs: gapMs });
    await s.store.release(HOST, 'earlier');
  };
  const robotsRequest = (s: Setup) => guardedFetch(s.ctx, board, ROBOTS_URL, undefined, s.deps, { skipRobots: true });

  test('a live gap does not delay it, it takes a permit, and the gap is left as it was', async () => {
    const s = setup({ routes });
    await seedGap(s, 5_000);
    const gapEnd = await s.store.gapUntil(HOST, s.clock.now());
    expect(shape(await robotsRequest(s))).toMatchObject({ kind: 'response', status: 200 });
    expect(s.sleeper.calls).toEqual([]);
    expect(s.fetcher.calls).toEqual([ROBOTS_URL]);
    expect(await s.store.gapUntil(HOST, s.clock.now())).toEqual(gapEnd);
    await expectBalanced(s);
  });

  test('it asks the limiter to ignore the gap (and a feed request never does)', async () => {
    const asked: (object | undefined)[] = [];
    const wrap = (permits: CountingPermits): FetchContext['permits'] => ({
      acquire: (host, signal, options) => {
        asked.push(options);
        return permits.acquire(host, signal, options);
      },
      park: (host, until) => permits.park(host, until),
    });
    const s = setup({ routes, permitsWrap: wrap, robots: decisionRobots({ kind: 'allowed', crawlDelaySeconds: 2 }) });
    await robotsRequest(s);
    await s.run();
    expect(asked).toEqual([{ ignoreGap: true }, { minGapMs: 2_000 }]);
  });

  test('sustained feed contention cannot starve it: at each opening of a 30 s gap a feed starts, and the robots request still goes at once, 29 times', async () => {
    const s = setup({ routes });
    for (let round = 0; round < 29; round += 1) {
      await seedGap(s, 30_000); // another shard's feed request just started
      expect(shape(await robotsRequest(s))).toMatchObject({ kind: 'response', status: 200 });
      s.clock.advance(30_000);
    }
    expect(s.fetcher.calls).toHaveLength(29);
    expect(s.sleeper.calls).toEqual([]);
    await expectBalanced(s);
  });

  test('a park still stops it, and so does a full host (it waits a poll step, not the gap)', async () => {
    const parked = setup({ routes });
    await seedGap(parked, 5_000);
    const until = new Date(parked.clock.now().getTime() + 60_000);
    await parked.store.park(HOST, until, parked.clock.now());
    expect(await robotsRequest(parked)).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    expect(parked.fetcher.calls).toEqual([]);

    const controller = new AbortController();
    const full = setup({ routes, manual: true, signal: controller.signal });
    await seedGap(full, 5_000);
    for (let n = 1; n <= 4; n += 1) await full.store.tryAcquire({ host: HOST, requestId: `held${n}`, now: full.clock.now(), ttlMs: 60_000, maxPermits: 4, ignoreGap: true });
    const running = robotsRequest(full);
    await flush();
    expect((full.sleeper as ManualSleeper).calls).toEqual([250]);
    controller.abort();
    expect(await running).toEqual({ kind: 'aborted' });
  });
});

describe('guardedFetch: breaker admission is decided at dispatch (D7c-3)', () => {
  const delayed = decisionRobots({ kind: 'allowed', crawlDelaySeconds: 5 });
  const seedGap = async (s: Setup, gapMs: number) => {
    await s.store.tryAcquire({ host: HOST, requestId: 'earlier', now: s.clock.now(), ttlMs: 60_000, maxPermits: 4, minGapMs: gapMs });
    await s.store.release(HOST, 'earlier');
  };
  const openBreaker = (s: Setup) => {
    for (let n = 0; n < s.policy.breakerFailureThreshold; n += 1) s.breaker.record(HOST, 'failure');
  };

  test('a feed queued behind a gap is NOT sent when the breaker opens while it waits: the permit comes back, nothing is fetched, the gap stays bounded', async () => {
    const s = setup({ manual: true, robots: delayed });
    await seedGap(s, 5_000);
    const running = s.run();
    await flush();
    expect((s.sleeper as ManualSleeper).pending()).toBe(1);
    // A request that was already in flight reports its failures: the breaker opens while this one waits.
    openBreaker(s);
    await (s.sleeper as ManualSleeper).tick();
    expect(await running).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(s.fetcher.calls).toEqual([]);
    expect(s.permits.acquired).toHaveLength(1);
    await expectBalanced(s);
    // The gap it took stays, and is no longer than one delay from now.
    const gapEnd = await s.store.gapUntil(HOST, s.clock.now());
    expect(gapEnd).not.toBeNull();
    expect(gapEnd!.getTime() - s.clock.now().getTime()).toBeLessThanOrEqual(5_000);
  });

  test('an open breaker seen BEFORE the wait takes no permit and no gap (unchanged)', async () => {
    const s = setup({ manual: true, robots: delayed });
    openBreaker(s);
    expect(await s.run()).toMatchObject({ kind: 'host_unavailable', reason: 'breaker_open' });
    expect(s.permits.acquired).toEqual([]);
    expect(await s.store.gapUntil(HOST, s.clock.now())).toBeNull();
  });

  test('a half-open probe ticket is taken at dispatch, never while the request waits in a gap', async () => {
    const log: string[] = [];
    const s = setup({ manual: true, robots: delayed, breakerWrap: spyBreaker(log) });
    openBreaker(s);
    s.clock.advance(s.policy.breakerCooldownMs); // the cooldown is over: the host is ready for its one probe
    await seedGap(s, 5_000);
    log.length = 0;
    const running = s.run();
    await flush();
    expect((s.sleeper as ManualSleeper).pending()).toBe(1);
    // Waiting in the gap, the request holds no ticket: the host still shows as ready for its probe.
    expect(log).toEqual([]);
    expect(s.breaker.peek(HOST)).toEqual({ kind: 'allow' });
    await (s.sleeper as ManualSleeper).tick();
    expect(shape(await running)).toMatchObject({ kind: 'response', status: 200 });
    expect(log).toEqual(['breaker.check', 'breaker.record']);
    // The probe succeeded: the breaker is closed.
    expect(s.breaker.check(HOST)).toEqual({ kind: 'allow' });
    await expectBalanced(s);
  });

  test('while a feed waits in a gap a robots.txt request (which ignores the gap) can take the probe, succeed and close the breaker; the feed then goes', async () => {
    const ROBOTS_URL = `https://${HOST}/robots.txt`;
    const s = setup({ manual: true, robots: delayed, routes: { [URL_OF]: status(200), [ROBOTS_URL]: { status: 200, body: 'User-agent: *\n' } } });
    openBreaker(s);
    s.clock.advance(s.policy.breakerCooldownMs);
    await seedGap(s, 5_000);
    const feed = s.run();
    await flush();
    expect((s.sleeper as ManualSleeper).pending()).toBe(1);
    const robots = await guardedFetch(s.ctx, board, ROBOTS_URL, undefined, s.deps, { skipRobots: true });
    expect(shape(robots)).toMatchObject({ kind: 'response', status: 200 });
    expect(s.fetcher.calls).toEqual([ROBOTS_URL]);
    await (s.sleeper as ManualSleeper).tick();
    expect(shape(await feed)).toMatchObject({ kind: 'response', status: 200 });
    expect(s.fetcher.calls).toEqual([ROBOTS_URL, URL_OF]);
    await expectBalanced(s);
  });

  test('a breaker that opened while the probe was in the gap queue gives the probe nobody: the probe check is the only one that takes the ticket', async () => {
    // Two queued feeds, the breaker open and its cooldown over. Only the one that reaches dispatch first takes the probe.
    const s = setup({ manual: true, robots: delayed, routes: { [URL_OF]: status(500) } });
    openBreaker(s);
    s.clock.advance(s.policy.breakerCooldownMs);
    await seedGap(s, 5_000);
    const first = s.run();
    const second = s.run();
    await flush();
    expect((s.sleeper as ManualSleeper).pending()).toBe(2);
    await (s.sleeper as ManualSleeper).tick();
    await flush();
    // The first one dispatched as THE probe and failed (a 500): the breaker is open again, so the second is refused at dispatch.
    await (s.sleeper as ManualSleeper).tick();
    const results = await Promise.all([first, second]);
    expect(results.map((r) => r.kind)).toContain('host_unavailable');
    expect(s.fetcher.calls).toHaveLength(1);
    await expectBalanced(s);
  });

  test('an abort that lands between the permit and dispatch takes no probe ticket and gives the permit back', async () => {
    const controller = new AbortController();
    const s = setup({ signal: controller.signal, robots: delayed, permitsWrap: (permits) => ({
      acquire: async (host, signal, options) => {
        const handle = await permits.acquire(host, signal, options);
        controller.abort();
        return handle;
      },
      park: (host, until) => permits.park(host, until),
    }) });
    openBreaker(s);
    s.clock.advance(s.policy.breakerCooldownMs);
    expect(await s.run()).toEqual({ kind: 'aborted' });
    expect(s.fetcher.calls).toEqual([]);
    await expectBalanced(s);
    // No ticket was taken: the host is still ready for its probe.
    expect(s.breaker.peek(HOST)).toEqual({ kind: 'allow' });
  });
});

describe('guardedFetch: the adapter\'s own minimum gap (D26d: Workday asks for 2 s, above the D3 floor)', () => {
  const at = (path: string) => `https://${HOST}${path}`;
  const redirect = (location: string, code = 302): FakeRoute => ({ status: code, headers: { location } });

  /** `setup` with a gate that states `delaySeconds` (or none) and `guard.minGapMs`, and a fetch that notes WHEN each request started. */
  function withGap(minGapMs: number | undefined, delaySeconds: number | undefined, options: SetupOptions = {}) {
    const startsMs: number[] = [];
    const robots = decisionRobots(delaySeconds === undefined ? { kind: 'allowed' } : { kind: 'allowed', crawlDelaySeconds: delaySeconds });
    const holder: { s?: Setup } = {};
    const inner = fakeFetch(options.routes ?? { [URL_OF]: redirect('/next'), [at('/next')]: status(200) });
    const s = setup({
      ...options,
      robots,
      guard: { ...(minGapMs === undefined ? {} : { minGapMs }) },
      fetch: async (input, init) => {
        startsMs.push(holder.s!.clock.now().getTime() - fakeClock().now().getTime());
        return inner(input, init);
      },
    });
    holder.s = s;
    return { s, startsMs };
  }

  test.each([
    ['2 s with no Crawl-delay: two requests start 2 s apart', 2_000, undefined, 2_000],
    ['2 s and a Crawl-delay of 1: the larger (2 s)', 2_000, 1, 2_000],
    ['2 s and a Crawl-delay of 5: the larger (5 s)', 2_000, 5, 5_000],
    ['no gap of its own and a Crawl-delay of 3: the robots one', undefined, 3, 3_000],
    ['a gap of 0 is no gap', 0, undefined, 0],
    ['a negative gap is no gap', -5, undefined, 0],
    ['a gap that is not finite is no gap', Number.POSITIVE_INFINITY, undefined, 0],
    ['a gap that is NaN is no gap', Number.NaN, undefined, 0],
    ['1500.2 ms rounds UP to a whole millisecond (a spacing is a minimum)', 1_500.2, undefined, 1_501],
    ['a gap above the policy cap (30 s) is capped to it', 120_000, undefined, 30_000],
  ] as const)('%s', async (_name, minGapMs, delay, expectedGap) => {
    const { s, startsMs } = withGap(minGapMs, delay);
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200 });
    expect(startsMs).toEqual([0, expectedGap]);
  });

  test('a policy cap of 0 turns every gap off, this one included (the store would refuse a gap above the cap)', async () => {
    const { s, startsMs } = withGap(2_000, undefined, { policy: { crawlDelayMaxSeconds: 0 } });
    await s.run();
    expect(startsMs).toEqual([0, 0]);
  });

  test('every attempt asks the permit store for it: a retry, a redirect hop and the first request alike', async () => {
    const asked: (number | undefined)[] = [];
    const wrap = (permits: CountingPermits): FetchContext['permits'] => ({
      acquire: (host, signal, options) => {
        asked.push(options?.minGapMs);
        return permits.acquire(host, signal, options);
      },
      park: (host, until) => permits.park(host, until),
    });
    const { s } = withGap(2_000, undefined, { permitsWrap: wrap, routes: { [URL_OF]: [status(503), redirect('/next')], [at('/next')]: status(200) } });
    await s.run();
    expect(asked).toEqual([2_000, 2_000, 2_000]);
  });

  test('the robots.txt request ignores it, like every gap (it is one request per host per 24 h and must never starve)', async () => {
    const asked: ({ ignoreGap?: boolean; minGapMs?: number } | undefined)[] = [];
    const wrap = (permits: CountingPermits): FetchContext['permits'] => ({
      acquire: (host, signal, options) => {
        asked.push(options);
        return permits.acquire(host, signal, options);
      },
      park: (host, until) => permits.park(host, until),
    });
    const s = setup({ permitsWrap: wrap, guard: { skipRobots: true, minGapMs: 2_000 } });
    await s.run();
    expect(asked).toEqual([{ ignoreGap: true }]);
  });

  test('it is a minimum between STARTS across shards: another process\'s gap makes this request wait for the rest of it', async () => {
    const { s, startsMs } = withGap(2_000, undefined, { routes: { [URL_OF]: status(200) } });
    await s.store.tryAcquire({ host: HOST, requestId: 'other-shard', now: s.clock.now(), ttlMs: 60_000, maxPermits: 4, minGapMs: 2_000 });
    await s.run();
    expect(startsMs).toEqual([2_000]);
  });

  test('without the option nothing changes: no gap, no options at all on the permit request (the defaults of D3a stay)', async () => {
    const asked: unknown[] = [];
    const wrap = (permits: CountingPermits): FetchContext['permits'] => ({
      acquire: (host, signal, options) => {
        asked.push(options);
        return permits.acquire(host, signal, options);
      },
      park: (host, until) => permits.park(host, until),
    });
    const s = setup({ permitsWrap: wrap });
    await s.run();
    expect(asked).toEqual([undefined]);
  });
});

describe('guardedFetch: redirect: none follows nothing (D26d-2); the default is unchanged', () => {
  const at = (path: string) => `https://${HOST}${path}`;
  const redirect = (location: string, code = 302): FakeRoute => ({ status: code, headers: { location } });

  test.each([301, 302, 303, 307, 308])('a %i to a same-host https path is handed back as the final response: one request, nothing followed', async (code) => {
    const s = setup({ guard: { redirect: 'none' }, init: { method: 'POST', body: '{"a":1}' }, routes: { [URL_OF]: redirect('/next', code), [at('/next')]: status(200) } });
    expect(shape(await s.run())).toMatchObject({ kind: 'response', status: code, retries: 0, finalUrl: URL_OF });
    expect(s.fetcher.calls).toEqual([URL_OF]);
    await expectBalanced(s);
  });

  test('the default and an explicit follow still follow the same-host redirect (every other adapter is unchanged)', async () => {
    for (const guard of [undefined, { redirect: 'follow' as const }]) {
      const s = setup({ ...(guard ? { guard } : {}), routes: { [URL_OF]: redirect('/next'), [at('/next')]: status(200) } });
      expect(shape(await s.run())).toMatchObject({ kind: 'response', status: 200, finalUrl: at('/next') });
      expect(s.fetcher.calls).toEqual([URL_OF, at('/next')]);
    }
  });

  test('a 200 and an error status are unaffected by it, and a 503 is still retried', async () => {
    const ok = setup({ guard: { redirect: 'none' }, routes: { [URL_OF]: status(200) } });
    expect(shape(await ok.run())).toMatchObject({ kind: 'response', status: 200 });
    const retried = setup({ guard: { redirect: 'none' }, routes: { [URL_OF]: [status(503), status(200)] } });
    expect(shape(await retried.run())).toMatchObject({ kind: 'response', status: 200, retries: 1 });
  });
});
