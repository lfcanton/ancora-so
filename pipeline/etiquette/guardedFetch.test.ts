/**
 * State-table tests for `guardedFetch` (architecture §4.7, contracts C2 amendments e and f).
 * No real timer, no real network: the clock, the sleeps, the timeout signal and the host's
 * answers are all injected, and every case asserts that the permits it took came back.
 */
import { describe, expect, test } from 'vitest';
import type { FetchContext, FetchLike } from '../core/adapter.ts';
import { fakeBoard, fakeClock, fakeContext, fakeFetch, type FakeRoute } from '../core/fakes.ts';
import { createHostBreaker } from './breaker.ts';
import { guardedFetch, type GuardedResult } from './guardedFetch.ts';
import { createHostPermits } from './limiter.ts';
import { createMemoryPermitStore } from './memoryPermitStore.ts';
import { makeEtiquettePolicy, USER_AGENT, type EtiquettePolicy } from './policy.ts';
import { autoSleeper, countingPermits, flush, manualSleeper, sequentialIds, timeoutControl } from './testing/helpers.ts';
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
}

function setup(options: SetupOptions = {}) {
  const clock = fakeClock();
  const policy = makeEtiquettePolicy(options.policy);
  const store = createMemoryPermitStore();
  const sleeper = options.manual ? manualSleeper(clock) : autoSleeper(clock);
  const permits = countingPermits(
    createHostPermits({ store, now: clock.now, sleep: sleeper, newRequestId: sequentialIds('p'), policy }),
  );
  const breaker = createHostBreaker({ now: clock.now, policy });
  const fetcher = fakeFetch(options.routes ?? { [URL_OF]: { status: 200, body: '{"jobs":[]}' } });
  const timeouts = timeoutControl(options.autoTimeout);
  const ctx: FetchContext = fakeContext({ clock, fetch: options.fetch ?? fetcher, permits, ...(options.signal ? { signal: options.signal } : {}) });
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
    run: (init: RequestInit | undefined = options.init): Promise<GuardedResult> => guardedFetch(ctx, board, URL_OF, init, deps),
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

  test('the request carries the User-Agent, follows redirects, keeps the adapter\'s method, body and other headers, and has a live signal', async () => {
    const s = setup({ init: { method: 'POST', body: '{"q":1}', headers: { accept: 'application/json', 'User-Agent': 'something-else/9' } } });
    await s.run();
    const init = s.fetcher.inits[0]!;
    expect(new Headers(init.headers).get('user-agent')).toBe(USER_AGENT);
    expect(new Headers(init.headers).get('accept')).toBe('application/json');
    expect(init.redirect).toBe('follow');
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

  test('a null-body status (204, 304) is handed back without a body and without crashing', async () => {
    for (const code of [204, 304]) {
      const s = setup({ routes: { [URL_OF]: status(code) } });
      const result = await s.run();
      expect(result.kind === 'response' && result.response.status).toBe(code);
      await expectBalanced(s);
    }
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
