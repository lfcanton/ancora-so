import { describe, expect, test } from 'vitest';
import type { PermitHandle } from '../core/adapter.ts';
import { fakeClock } from '../core/fakes.ts';
import { HostParkedError, isAbortError } from './errors.ts';
import { createHostPermits } from './limiter.ts';
import { createMemoryPermitStore } from './memoryPermitStore.ts';
import { nowOf, type PermitStore } from './permitStore.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from './policy.ts';
import { flush, manualSleeper, sequentialIds, virtualTime } from './testing/helpers.ts';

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

// ---------------------------------------------------------------------------------------------
// Row D7c: the gap a Crawl-delay asks for. Time is virtual (`virtualTime`): the clock only moves
// when every worker is asleep, so "starts at 0, d, 2d" is exact, with no real timer.
// ---------------------------------------------------------------------------------------------

const EPOCH = fakeClock().now().getTime();

function gapSetup(actors: number, over: { draw?: number; policy?: Partial<EtiquettePolicy>; wrap?: (store: PermitStore) => PermitStore } = {}) {
  const clock = fakeClock();
  const memory = createMemoryPermitStore();
  /** Every permit the store handed out: the host, and the injected time it was taken at (ms after the epoch). */
  const starts: { host: string; at: number }[] = [];
  const requests: { host: string; minGapMs: number | undefined }[] = [];
  const recording: PermitStore = {
    ...memory,
    tryAcquire: async (request) => {
      requests.push({ host: request.host, minGapMs: request.minGapMs });
      const result = await memory.tryAcquire(request);
      if (result.kind === 'acquired') starts.push({ host: request.host, at: nowOf(request.now).getTime() - EPOCH });
      return result;
    },
  };
  const store = over.wrap ? over.wrap(recording) : recording;
  const time = virtualTime(clock, actors);
  const permits = createHostPermits({
    store,
    now: clock.now,
    sleep: time.sleep,
    newRequestId: sequentialIds('p'),
    policy: makeEtiquettePolicy(over.policy),
    jitter: () => over.draw ?? 0,
  });
  /** One worker: acquire (with the gap), note it, give the permit back at once, finish. */
  const worker = async (host: string, minGapMs: number | undefined, signal: AbortSignal = open().signal): Promise<void> => {
    try {
      const handle = await permits.acquire(host, signal, minGapMs === undefined ? undefined : { minGapMs });
      await handle.release();
    } finally {
      time.done();
    }
  };
  return { clock, memory, starts, requests, time, permits, worker, policy: makeEtiquettePolicy(over.policy) };
}

describe('the limiter and the gap (row D7c, Crawl-delay)', () => {
  test.each([
    [1, 1_000],
    [2, 1_000],
    [4, 1_000],
    [7, 1_000],
    [5, 500],
    [3, 30_000],
    [6, 1_500],
  ])('%s concurrent acquirers with a gap of %s ms start at 0, d, 2d, ... exactly', async (workers, gap) => {
    const { worker, starts, time, memory, clock } = gapSetup(workers);
    await Promise.all(Array.from({ length: workers }, () => worker(HOST, gap)));
    expect(starts.map((s) => s.at)).toEqual(Array.from({ length: workers }, (_, n) => n * gap));
    // Everybody who found the gap waited exactly what was left of it (the first waiter all of it).
    if (workers > 1) expect(time.calls[0]).toBe(gap);
    expect(time.calls.every((ms) => ms > 0 && ms <= gap)).toBe(true);
    expect(time.pending()).toBe(0);
    expect(await memory.gapUntil(HOST, clock.now())).toEqual(new Date(EPOCH + workers * gap));
  });

  test('with jitter the spacing is never LESS than the gap (jitter only lengthens a wait)', async () => {
    for (const draw of [0.25, 1]) {
      const { worker, starts } = gapSetup(5, { draw });
      await Promise.all(Array.from({ length: 5 }, () => worker(HOST, 1_000)));
      const at = starts.map((s) => s.at);
      expect(at).toHaveLength(5);
      for (let n = 1; n < at.length; n += 1) expect(at[n] - at[n - 1]).toBeGreaterThanOrEqual(1_000);
      // The first waiter slept the gap plus the jitter (up to +20 %), not a poll step.
      expect(at[1]).toBe(Math.round(1_000 * (1 + 0.2 * draw)));
    }
  });

  test('no delay: concurrent acquirers start together (up to the 4 permits) and nothing sleeps', async () => {
    const { permits, time, starts } = gapSetup(4);
    const { signal } = open();
    for (let n = 0; n < 4; n += 1) await permits.acquire(HOST, signal);
    expect(starts.map((s) => s.at)).toEqual([0, 0, 0, 0]);
    expect(time.calls).toEqual([]);
  });

  test.each([[0], [-1], [-0.5], [Number.NaN], [Number.POSITIVE_INFINITY], [undefined]])('a minGapMs of %s sets no gap, whatever the store would do', async (minGapMs) => {
    const { worker, starts, memory, clock, requests } = gapSetup(3);
    await Promise.all([worker(HOST, minGapMs), worker(HOST, minGapMs), worker(HOST, minGapMs)]);
    expect(starts.map((s) => s.at)).toEqual([0, 0, 0]);
    expect(await memory.gapUntil(HOST, clock.now())).toBeNull();
    expect(requests.every((r) => r.minGapMs === undefined)).toBe(true);
  });

  test('the limiter hands the store the gap, rounded up to a whole millisecond', async () => {
    const { worker, requests } = gapSetup(1);
    await worker(HOST, 1_500.2);
    expect(requests).toEqual([{ host: HOST, minGapMs: 1_501 }]);
  });

  test('two hosts do not delay each other: each has its own gap', async () => {
    const { worker, starts } = gapSetup(4);
    await Promise.all([worker(HOST, 1_000), worker(OTHER, 250), worker(HOST, 1_000), worker(OTHER, 250)]);
    expect(starts.filter((s) => s.host === HOST).map((s) => s.at)).toEqual([0, 1_000]);
    expect(starts.filter((s) => s.host === OTHER).map((s) => s.at)).toEqual([0, 250]);
  });

  test('a host without a delay is not slowed by another host\'s gap', async () => {
    const { worker, starts } = gapSetup(3);
    await Promise.all([worker(HOST, 5_000), worker(OTHER, undefined), worker(OTHER, undefined)]);
    expect(starts.filter((s) => s.host === OTHER).map((s) => s.at)).toEqual([0, 0]);
  });

  test('a delay that changes: the next gap uses the new value, and a longer gap already there is waited out first', async () => {
    const { worker, starts } = gapSetup(4);
    await Promise.all([worker(HOST, 1_000), worker(HOST, 3_000), worker(HOST, 500), worker(HOST, 500)]);
    // 1st at 0 (gap to 1000). 2nd at 1000 (its own 3000: next at 4000). 3rd at 4000 (500). 4th at 4500.
    expect(starts.map((s) => s.at)).toEqual([0, 1_000, 4_000, 4_500]);
  });

  test('a permit that comes back at once (the request failed) does not refund the gap', async () => {
    const { worker, starts, permits, time } = gapSetup(1);
    const first = await permits.acquire(HOST, open().signal, { minGapMs: 2_000 });
    await first.release();
    await worker(HOST, 2_000);
    expect(starts.map((s) => s.at)).toEqual([0, 2_000]);
    expect(time.calls[0]).toBe(2_000);
  });

  test('a gap wait is never a busy loop: one sleep of the time left, even when the store says it is already over', async () => {
    let skew = true;
    const { worker, time, starts } = gapSetup(1, {
      wrap: (inner) => ({
        ...inner,
        tryAcquire: async (request) => {
          if (skew) {
            skew = false;
            return { kind: 'gap', until: nowOf(request.now) };
          }
          return inner.tryAcquire(request);
        },
      }),
    });
    await worker(HOST, 1_000);
    expect(time.calls).toEqual([1]);
    expect(starts).toHaveLength(1);
  });

  test('an abort while waiting for the gap rejects with an AbortError, takes nothing and leaves nothing behind', async () => {
    const { memory, clock, permits, time, starts } = gapSetup(2);
    await permits.acquire(HOST, open().signal, { minGapMs: 5_000 });
    const controller = open();
    const waiting = permits.acquire(HOST, controller.signal, { minGapMs: 5_000 }).then(
      () => 'acquired' as const,
      (error: unknown) => error,
    );
    await flush();
    expect(time.pending()).toBe(1);
    controller.abort();
    expect(isAbortError(await waiting)).toBe(true);
    expect(time.pending()).toBe(0);
    expect(starts).toHaveLength(1);
    expect(await memory.liveCount(HOST, clock.now())).toBe(1);
    expect(memory.rowCount(HOST)).toBe(2);
    expect(await memory.gapUntil(HOST, clock.now())).toEqual(new Date(EPOCH + 5_000));
  });

  test('an abort that lands while the store answers "gap" is an AbortError at once, with no sleep', async () => {
    const controller = open();
    const { permits, time } = gapSetup(1, {
      wrap: (inner) => ({
        ...inner,
        tryAcquire: async (request) => {
          const result = await inner.tryAcquire(request);
          if (result.kind === 'gap') controller.abort();
          return result;
        },
      }),
    });
    await permits.acquire(HOST, open().signal, { minGapMs: 5_000 });
    await expect(permits.acquire(HOST, controller.signal, { minGapMs: 5_000 })).rejects.toMatchObject({ name: 'AbortError' });
    expect(time.calls).toEqual([]);
  });

  test('a park wins over a gap: a host parked while a caller waits for the gap rejects it with HostParkedError', async () => {
    const { permits, time, clock } = gapSetup(2);
    await permits.acquire(HOST, open().signal, { minGapMs: 5_000 });
    const waiting = permits.acquire(HOST, open().signal, { minGapMs: 5_000 }).then(
      () => 'acquired' as const,
      (error: unknown) => error,
    );
    await flush();
    await permits.park(HOST, new Date(clock.now().getTime() + 60_000)); // another shard parks the host
    time.done();
    time.done();
    expect(await waiting).toBeInstanceOf(HostParkedError);
  });

  test('a parked host with a gap rejects at once and sleeps for neither', async () => {
    const { permits, time, clock } = gapSetup(1);
    await permits.acquire(HOST, open().signal, { minGapMs: 5_000 });
    await permits.park(HOST, new Date(clock.now().getTime() + 60_000));
    await expect(permits.acquire(HOST, open().signal, { minGapMs: 5_000 })).rejects.toBeInstanceOf(HostParkedError);
    expect(time.calls).toEqual([]);
  });

  test('a gap and a full host together: the gap is waited out first, then the poll step until a slot frees (here the TTL of the holder)', async () => {
    const { permits, worker, time, starts } = gapSetup(1, { policy: { maxPermitsPerHost: 1 } });
    await permits.acquire(HOST, open().signal, { minGapMs: 1_000 }); // never released: its TTL (60 s) frees the slot
    await worker(HOST, 1_000);
    expect(time.calls[0]).toBe(1_000);
    expect(time.calls.slice(1).every((ms) => ms === 250)).toBe(true);
    expect(starts.map((s) => s.at)).toEqual([0, 60_000]);
  });
});

describe('the limiter: fix round D7c (D7c-1, D7c-2, D7c-6)', () => {
  // D7c-1: the store reads the clock after it holds its lock, so the limiter hands it the clock, not an instant.
  test('the limiter hands the store its clock as a function, and the policy cap as the largest gap', async () => {
    const seen: { now: string; maxGapMs: number | undefined; ignoreGap: boolean | undefined }[] = [];
    const { worker } = gapSetup(1, {
      wrap: (inner) => ({
        ...inner,
        tryAcquire: async (request) => {
          seen.push({ now: typeof request.now, maxGapMs: request.maxGapMs, ignoreGap: request.ignoreGap });
          return inner.tryAcquire(request);
        },
      }),
    });
    await worker(HOST, 1_000);
    expect(seen).toEqual([{ now: 'function', maxGapMs: 30_000, ignoreGap: undefined }]);
  });

  test('a clock that moves while the store is waiting (its lock) is what the grant and the gap are made from', async () => {
    // Pool A waits for the lock; the clock moves a whole gap meanwhile; when A is served the gap it
    // sets must start at the NEW instant, so a second acquirer one instant later still finds it live.
    const { clock, memory, starts, permits, time } = gapSetup(2, {
      wrap: (inner) => {
        let first = true;
        return {
          ...inner,
          tryAcquire: async (request) => {
            if (first) {
              first = false;
              clock.advance(1_000); // the lock wait
            }
            return inner.tryAcquire(request);
          },
        };
      },
    });
    const a = await permits.acquire(HOST, open().signal, { minGapMs: 1_000 });
    expect(starts.map((s) => s.at)).toEqual([1_000]);
    expect(await memory.gapUntil(HOST, clock.now())).toEqual(new Date(EPOCH + 2_000));
    // B, asking at the same instant, finds the gap live and waits for what is left of it.
    const b = permits.acquire(HOST, open().signal, { minGapMs: 1_000 });
    await flush();
    expect(time.pending()).toBe(1);
    expect(time.calls).toEqual([1_000]);
    await a.release();
    time.done();
    await (await b).release();
    time.done();
    expect(starts.map((s) => s.at)).toEqual([1_000, 2_000]);
  });

  // D7c-2: ignoreGap (the robots.txt request).
  test('ignoreGap: a live gap does not delay it and it sets none; the gap keeps its end', async () => {
    const { permits, time, memory, clock } = gapSetup(1);
    await permits.acquire(HOST, open().signal, { minGapMs: 5_000 });
    const robots = await permits.acquire(HOST, open().signal, { ignoreGap: true });
    expect(time.calls).toEqual([]);
    expect(await memory.gapUntil(HOST, clock.now())).toEqual(new Date(EPOCH + 5_000));
    expect(await memory.liveCount(HOST, clock.now())).toBe(2);
    await robots.release();
  });

  test('ignoreGap: a park still rejects it, and a full host still makes it wait one poll step (never the gap)', async () => {
    const parked = gapSetup(1);
    await parked.permits.acquire(HOST, open().signal, { minGapMs: 5_000 });
    await parked.memory.park(HOST, new Date(EPOCH + 9_000), parked.clock.now());
    await expect(parked.permits.acquire(HOST, open().signal, { ignoreGap: true })).rejects.toBeInstanceOf(HostParkedError);

    const { permits, sleeper } = setup({ maxPermitsPerHost: 1 });
    await permits.acquire(HOST, open().signal, { minGapMs: 5_000 });
    const controller = open();
    const robots = permits.acquire(HOST, controller.signal, { ignoreGap: true }).catch((error: unknown) => error);
    await flush();
    expect(sleeper.calls).toEqual([250]);
    controller.abort();
    expect(isAbortError(await robots)).toBe(true);
  });

  // D7c-6a: one sleep is bounded by the cap, however far away the gap row says the end is.
  test.each([
    ['a ten-hour clock rollback with zero jitter', 30, 36_000_000, 0, 30_000],
    ['a ten-hour rollback with the largest jitter: the cap plus at most +20 %', 30, 36_000_000, 1, 36_000],
    ['a gap row far in the future under a 2 s cap', 2, 10_000_000, 0, 2_000],
    ['a gap inside the cap is waited as is', 30, 1_500, 0, 1_500],
    ['a gap equal to the cap', 30, 30_000, 0, 30_000],
    ['a gap already over is one millisecond, never zero', 30, -5_000, 0, 1],
  ])('the gap wait is bounded: %s', async (_name, capSeconds, untilOffsetMs, draw, expectedSleep) => {
    let first = true;
    const { worker, time } = gapSetup(1, {
      draw,
      policy: { crawlDelayMaxSeconds: capSeconds },
      wrap: (inner) => ({
        ...inner,
        tryAcquire: async (request) => {
          if (first) {
            first = false;
            return { kind: 'gap', until: new Date(nowOf(request.now).getTime() + untilOffsetMs) };
          }
          return inner.tryAcquire(request);
        },
      }),
    });
    await worker(HOST, 1_000);
    expect(time.calls).toEqual([expectedSleep]);
  });

  // D7c-6 (round 2): no single sleep ever exceeds Node's 2^31-1 ms timer limit, jitter included.
  test.each([
    ['the largest allowed cap (one hour) with the largest jitter (+20 %)', 3_600, 1, 10_000_000_000, 4_320_000],
    ['the largest allowed cap, no jitter', 3_600, 0, 10_000_000_000, 3_600_000],
  ])('a gap wait stays inside the timer range: %s', async (_name, capSeconds, draw, untilOffsetMs, expectedSleep) => {
    let first = true;
    const { worker, time } = gapSetup(1, {
      draw,
      policy: { crawlDelayMaxSeconds: capSeconds },
      wrap: (inner) => ({
        ...inner,
        tryAcquire: async (request) => {
          if (first) {
            first = false;
            return { kind: 'gap', until: new Date(nowOf(request.now).getTime() + untilOffsetMs) };
          }
          return inner.tryAcquire(request);
        },
      }),
    });
    await worker(HOST, 1_000);
    expect(time.calls).toEqual([expectedSleep]);
    expect(Math.max(...time.calls)).toBeLessThanOrEqual(2 ** 31 - 1);
  });

  test.each([
    ['a poll step of 3e9 ms, no jitter', 3_000_000_000, 0, 2 ** 31 - 1],
    ['a poll step of 2e9 ms with full jitter doubles past the limit and is clamped', 2_000_000_000, 1, 2 ** 31 - 1],
  ])('a full host never sleeps past the timer range: %s', async (_name, pollMs, draw, expectedSleep) => {
    const { permits, sleeper } = setup({ maxPermitsPerHost: 1, permitPollMs: pollMs, permitTtlMs: 4_000_000_000, jitterRatio: 1 }, draw);
    await permits.acquire(HOST, open().signal);
    const controller = open();
    const waiting = permits.acquire(HOST, controller.signal).catch((error: unknown) => error);
    await flush();
    expect(sleeper.calls).toEqual([expectedSleep]);
    controller.abort();
    expect(isAbortError(await waiting)).toBe(true);
  });

  test('a bounded wait asks again and gets the real answer: a rolled-back clock cannot hold a worker for hours', async () => {
    // The first answer says "the gap ends in 10 hours"; the worker sleeps 30 s, asks again and starts.
    const { worker, starts, time, memory } = gapSetup(1, {
      wrap: (inner) => {
        let first = true;
        return {
          ...inner,
          tryAcquire: async (request) => {
            if (first) {
              first = false;
              return { kind: 'gap', until: new Date(nowOf(request.now).getTime() + 36_000_000) };
            }
            return inner.tryAcquire(request);
          },
        };
      },
    });
    await worker(HOST, 1_000);
    expect(time.calls).toEqual([30_000]);
    expect(starts.map((s) => s.at)).toEqual([30_000]);
    expect(await memory.gapUntil(HOST, new Date(EPOCH + 30_000))).toEqual(new Date(EPOCH + 31_000));
  });

  test('a gap above the policy cap is a RangeError and takes nothing (the store is told the cap)', async () => {
    const { permits, memory, clock } = gapSetup(1, { policy: { crawlDelayMaxSeconds: 2 } });
    await expect(permits.acquire(HOST, open().signal, { minGapMs: 2_001 })).rejects.toThrow(RangeError);
    expect(await memory.liveCount(HOST, clock.now())).toBe(0);
    expect(memory.rowCount(HOST)).toBe(0);
  });
});

describe('virtualTime (the test double): the clock moves only when every worker is asleep or done', () => {
  test('two sleepers wake in time order and the clock lands exactly on each wake-up', async () => {
    const clock = fakeClock();
    const time = virtualTime(clock, 2);
    const { signal } = open();
    const woke: number[] = [];
    const a = time.sleep(300, signal).then(() => woke.push(clock.now().getTime() - EPOCH));
    expect(clock.now().getTime() - EPOCH).toBe(0);
    const b = time.sleep(100, signal).then(() => woke.push(clock.now().getTime() - EPOCH));
    await b;
    expect(clock.now().getTime() - EPOCH).toBe(100);
    time.done();
    await a;
    expect(woke).toEqual([100, 300]);
  });

  test('a worker that is still busy keeps the clock where it is', async () => {
    const clock = fakeClock();
    const time = virtualTime(clock, 2);
    const sleeping = time.sleep(500, open().signal);
    await flush();
    expect(time.pending()).toBe(1);
    expect(clock.now().getTime() - EPOCH).toBe(0);
    time.done();
    await sleeping;
    expect(clock.now().getTime() - EPOCH).toBe(500);
  });
});
