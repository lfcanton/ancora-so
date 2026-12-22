import { describe, expect, test } from 'vitest';
import type { PermitHandle } from '../core/adapter.ts';
import { fakeClock } from '../core/fakes.ts';
import { HostParkedError, isAbortError } from './errors.ts';
import { createHostPermits } from './limiter.ts';
import { createMemoryPermitStore } from './memoryPermitStore.ts';
import type { PermitStore } from './permitStore.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from './policy.ts';
import { flush, manualSleeper, sequentialIds } from './testing/helpers.ts';

const HOST = 'boards.example.com';
const OTHER = 'jobs.example.org';

function setup(over: Partial<EtiquettePolicy> = {}, draw = 0, wrap: (store: PermitStore) => PermitStore = (s) => s) {
  const clock = fakeClock();
  const memory = createMemoryPermitStore();
  const store = wrap(memory);
  const sleeper = manualSleeper(clock);
  const policy = makeEtiquettePolicy(over);
  const permits = createHostPermits({ store, now: clock.now, sleep: sleeper, newRequestId: sequentialIds('p'), policy, jitter: () => draw });
  const live = (host = HOST) => memory.liveCount(host, clock.now());
  return { clock, memory, store, sleeper, permits, live, policy };
}

const open = () => new AbortController();

/** Starts an acquire and records how it ends, without awaiting it. */
function start(permits: ReturnType<typeof setup>['permits'], host: string, signal: AbortSignal) {
  const state: { handle?: PermitHandle; error?: unknown; done: boolean } = { done: false };
  const promise = permits.acquire(host, signal).then(
    (handle) => {
      state.handle = handle;
      state.done = true;
    },
    (error) => {
      state.error = error;
      state.done = true;
    },
  );
  return { state, promise };
}

describe('the shared per-host limiter', () => {
  test('four permits are granted at once with no waiting', async () => {
    const { permits, sleeper, live } = setup();
    const { signal } = open();
    for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, signal);
    expect(await live()).toBe(4);
    expect(sleeper.calls).toEqual([]);
  });

  test('the 5th concurrent acquire waits and proceeds exactly when one of the 4 releases', async () => {
    const { permits, sleeper, live } = setup();
    const { signal } = open();
    const held: PermitHandle[] = [];
    for (let n = 0; n < 4; n += 1) held.push(await permits.acquire(HOST, signal));
    const fifth = start(permits, HOST, signal);
    await flush();
    expect(fifth.state.done).toBe(false);
    expect(sleeper.pending()).toBe(1);
    await sleeper.tick();
    expect(fifth.state.done).toBe(false);
    expect(sleeper.pending()).toBe(1);
    await held[1].release();
    expect(fifth.state.done).toBe(false);
    await sleeper.tick();
    await fifth.promise;
    expect(fifth.state.handle).toBeDefined();
    expect(await live()).toBe(4);
    expect(sleeper.calls).toEqual([250, 250]);
  });

  test('the poll step is the policy step plus injected jitter, never a busy loop', async () => {
    for (const [draw, expected] of [[0, 250], [1, 300]] as const) {
      const { permits, sleeper } = setup({}, draw);
      const { signal } = open();
      for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, signal);
      const fifth = start(permits, HOST, signal);
      await flush();
      await sleeper.tick();
      await sleeper.tick();
      expect(sleeper.calls).toEqual([expected, expected, expected]);
      expect(fifth.state.done).toBe(false);
    }
  });

  test('the poll step comes from the policy', async () => {
    const { permits, sleeper } = setup({ permitPollMs: 1_000, maxPermitsPerHost: 1 });
    const { signal } = open();
    await permits.acquire(HOST, signal);
    start(permits, HOST, signal);
    await flush();
    expect(sleeper.calls).toEqual([1_000]);
  });

  test('two hosts do not block each other', async () => {
    const { permits, live } = setup();
    const { signal } = open();
    for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, signal);
    for (let n = 0; n < 4; n += 1) await permits.acquire(OTHER, signal);
    expect(await live(HOST)).toBe(4);
    expect(await live(OTHER)).toBe(4);
  });

  test('an abort while waiting rejects with an AbortError and leaves no row', async () => {
    const { permits, sleeper, live, memory } = setup();
    const controller = open();
    for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, open().signal);
    const waiting = start(permits, HOST, controller.signal);
    await flush();
    expect(sleeper.pending()).toBe(1);
    controller.abort();
    await waiting.promise;
    expect(isAbortError(waiting.state.error)).toBe(true);
    expect(sleeper.pending()).toBe(0);
    expect(await live()).toBe(4);
    expect(memory.rowCount(HOST)).toBe(4);
  });

  test('an already aborted signal rejects without touching the store', async () => {
    const { permits, memory } = setup();
    const controller = open();
    controller.abort();
    await expect(permits.acquire(HOST, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(memory.rowCount(HOST)).toBe(0);
  });

  test('an abort that lands while the store is answering releases the row it just took', async () => {
    const controller = open();
    const { permits, live, memory } = setup({}, 0, (inner) => ({
      ...inner,
      tryAcquire: async (request) => {
        const result = await inner.tryAcquire(request);
        controller.abort();
        return result;
      },
    }));
    await expect(permits.acquire(HOST, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(await live()).toBe(0);
    expect(memory.rowCount(HOST)).toBe(0);
  });

  test('an abort that lands while the store answers "parked" is an AbortError, not HostParkedError (backlog 173)', async () => {
    const controller = open();
    const { permits, memory, clock } = setup({}, 0, (inner) => ({
      ...inner,
      tryAcquire: async (request) => {
        const result = await inner.tryAcquire(request);
        controller.abort();
        return result;
      },
    }));
    await memory.park(HOST, new Date(clock.now().getTime() + 120_000), clock.now());
    const error = await permits.acquire(HOST, controller.signal).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(HostParkedError);
    expect(isAbortError(error)).toBe(true);
  });

  test('an abort that lands while the store answers "full" is an AbortError at once, with no sleep', async () => {
    const controller = open();
    const { permits, sleeper } = setup({}, 0, (inner) => ({
      ...inner,
      tryAcquire: async (request) => {
        const result = await inner.tryAcquire(request);
        if (result.kind === 'full') controller.abort();
        return result;
      },
    }));
    for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, open().signal);
    await expect(permits.acquire(HOST, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(sleeper.calls).toEqual([]);
  });

  test('a permit TTL frees the slots of a crashed holder: the waiter proceeds exactly at the TTL', async () => {
    const { permits, sleeper, clock } = setup();
    const { signal } = open();
    for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, signal); // never released: the process "crashed"
    const startedAt = clock.now().getTime();
    const waiting = start(permits, HOST, signal);
    await flush();
    for (let guard = 0; guard < 400 && !waiting.state.done; guard += 1) await sleeper.tick();
    expect(waiting.state.handle).toBeDefined();
    expect(clock.now().getTime() - startedAt).toBe(60_000);
  });

  test('a parked host rejects at once with the end of the park, and never sleeps', async () => {
    const { permits, sleeper, clock } = setup();
    const until = new Date(clock.now().getTime() + 120_000);
    await permits.park(HOST, until);
    const error = await permits.acquire(HOST, open().signal).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HostParkedError);
    expect(error).toMatchObject({ host: HOST, until });
    expect(sleeper.calls).toEqual([]);
    await expect(permits.acquire(OTHER, open().signal)).resolves.toBeDefined();
  });

  test('the host is free again at exactly the end of the park', async () => {
    const { permits, clock } = setup();
    await permits.park(HOST, new Date(clock.now().getTime() + 120_000));
    clock.advance(119_999);
    await expect(permits.acquire(HOST, open().signal)).rejects.toBeInstanceOf(HostParkedError);
    clock.advance(1);
    await expect(permits.acquire(HOST, open().signal)).resolves.toBeDefined();
  });

  test('a waiter that finds the host parked at its next poll rejects with HostParkedError', async () => {
    const { permits, sleeper, clock } = setup();
    const { signal } = open();
    for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, signal);
    const waiting = start(permits, HOST, signal);
    await flush();
    await permits.park(HOST, new Date(clock.now().getTime() + 120_000)); // another shard parks the host
    await sleeper.tick();
    await waiting.promise;
    expect(waiting.state.error).toBeInstanceOf(HostParkedError);
  });

  test('park releases this process\'s in-flight permits for that host, and only for that host', async () => {
    const releases: [string, string][] = [];
    const { permits, live, clock } = setup({}, 0, (inner) => ({
      ...inner,
      release: async (host, id) => {
        releases.push([host, id]);
        await inner.release(host, id);
      },
    }));
    const { signal } = open();
    const handles = [await permits.acquire(HOST, signal), await permits.acquire(HOST, signal), await permits.acquire(HOST, signal)];
    await permits.acquire(OTHER, signal);
    await permits.park(HOST, new Date(clock.now().getTime() + 60_000));
    expect(await live(HOST)).toBe(0);
    expect(await live(OTHER)).toBe(1);
    expect(releases.filter(([host]) => host === HOST)).toHaveLength(3);
    // A later release of a handle that park already released is a no-op.
    for (const handle of handles) await handle.release();
    expect(releases.filter(([host]) => host === HOST)).toHaveLength(3);
  });

  test('a double release is a no-op: one row deleted, nobody else\'s permit touched', async () => {
    const releases: string[] = [];
    const { permits, live } = setup({}, 0, (inner) => ({
      ...inner,
      release: async (host, id) => {
        releases.push(id);
        await inner.release(host, id);
      },
    }));
    const { signal } = open();
    const [a, b] = [await permits.acquire(HOST, signal), await permits.acquire(HOST, signal)];
    await a.release();
    await a.release();
    expect(releases).toEqual(['p1']);
    expect(await live()).toBe(1);
    await b.release();
    expect(await live()).toBe(0);
  });

  test('park never shortens an existing park', async () => {
    const { permits, memory, clock } = setup();
    const t = (ms: number) => new Date(clock.now().getTime() + ms);
    await permits.park(HOST, t(60_000));
    await permits.park(HOST, t(30_000));
    expect(await memory.parkedUntil(HOST, clock.now())).toEqual(t(60_000));
    await permits.park(HOST, t(90_000));
    expect(await memory.parkedUntil(HOST, clock.now())).toEqual(t(90_000));
    const error = await permits.acquire(HOST, open().signal).catch((e: unknown) => e);
    expect(error).toMatchObject({ until: t(90_000) });
  });

  test('a release that fails is not fatal (the TTL frees the slot) and is reported', async () => {
    const reported: unknown[] = [];
    const clock = fakeClock();
    const memory = createMemoryPermitStore();
    const store: PermitStore = { ...memory, release: async () => Promise.reject(new Error('db down')) };
    const permits = createHostPermits({
      store,
      now: clock.now,
      sleep: manualSleeper(clock),
      newRequestId: sequentialIds(),
      policy: makeEtiquettePolicy(),
      onReleaseError: (host, error) => reported.push([host, (error as Error).message]),
    });
    const handle = await permits.acquire(HOST, open().signal);
    await expect(handle.release()).resolves.toBeUndefined();
    expect(reported).toEqual([[HOST, 'db down']]);
    clock.advance(60_000);
    expect(await memory.liveCount(HOST, clock.now())).toBe(0);
  });

  test('an error from the store while acquiring is the caller\'s error, not a hang', async () => {
    const clock = fakeClock();
    const store: PermitStore = { ...createMemoryPermitStore(), tryAcquire: async () => Promise.reject(new Error('db down')) };
    const permits = createHostPermits({ store, now: clock.now, sleep: manualSleeper(clock), newRequestId: sequentialIds(), policy: makeEtiquettePolicy() });
    await expect(permits.acquire(HOST, open().signal)).rejects.toThrow('db down');
  });

  test('park with an invalid date is a programmer error', async () => {
    const { permits } = setup();
    await expect(permits.park(HOST, new Date('nope'))).rejects.toThrow(RangeError);
  });

  test('every permit gets its own request id', async () => {
    const { permits, memory, clock } = setup();
    const { signal } = open();
    await permits.acquire(HOST, signal);
    await permits.acquire(HOST, signal);
    expect(memory.rowCount(HOST)).toBe(2);
    expect(await memory.liveCount(HOST, clock.now())).toBe(2);
  });
});
