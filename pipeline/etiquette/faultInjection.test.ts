/**
 * Fault injection (AC-P2, backlog 162): one host, six boards, three shards racing, and the host
 * answers 429 with `Retry-After: 120` on its second request. Each shard is its own limiter and
 * its own breaker over ONE shared permit store, like three processes sharing the `host_permits`
 * table. No request may leave for the host while the window lasts, and no board that was never
 * asked may be marked failed: they come back `host_unavailable`, which the classifier defers.
 */
import { describe, expect, test } from 'vitest';
import { observe, type Adapter, type BoardRef, type FetchContext, type FetchLike, type FetchResult } from '../core/adapter.ts';
import { classifyFetch, type FetchClassification } from '../core/classifyFetch.ts';
import { fakeBoard, fakeClock, fakeContext, fakeRobots } from '../core/fakes.ts';
import { createHostBreaker } from './breaker.ts';
import { guardedFetch, type GuardDeps } from './guardedFetch.ts';
import { createHostPermits } from './limiter.ts';
import { createMemoryPermitStore } from './memoryPermitStore.ts';
import { makeEtiquettePolicy, type EtiquettePolicy } from './policy.ts';
import { autoSleeper, countingPermits, sequentialIds, timeoutControl, type CountingPermits } from './testing/helpers.ts';

const HOST = 'boards.example.com';

function scenario(policyOverrides: Partial<EtiquettePolicy>, boards = 6, shards = 3) {
  const clock = fakeClock();
  const policy = makeEtiquettePolicy(policyOverrides);
  const store = createMemoryPermitStore();
  const sleeper = autoSleeper(clock);

  const calls: number[] = [];
  let callsAtFirstPark: number | null = null;
  // The host: the second request it ever sees is a 429 with Retry-After: 120; all others are fine.
  const hostFetch: FetchLike = async () => {
    calls.push(calls.length + 1);
    if (calls.length === 2) return new Response('slow down', { status: 429, headers: { 'retry-after': '120' } });
    return new Response(JSON.stringify({ jobs: [] }), { status: 200 });
  };

  const toy = (deps: GuardDeps): Adapter => ({
    source: 'toy',
    isDefinitiveNotFound: () => false,
    async fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
      const result = await guardedFetch(ctx, board, `https://${board.host}/v1/boards/${board.slug}/jobs`, undefined, deps);
      if (result.kind !== 'response') return result;
      if (!result.response.ok) {
        return { kind: 'http_error', status: result.response.status, retryAfterRaw: result.response.headers.get('retry-after'), definitiveNotFound: false };
      }
      return {
        kind: 'ok',
        status: result.response.status,
        body: { kind: 'parsed', postings: [], unchanged: [], pagination: { pagesFetched: 1, totalReported: 0, complete: true, skippedByAdapter: 0 }, details: { required: 0, succeeded: 0 } },
      };
    },
  });

  let shardCount = 0;
  /** One shard: its own limiter and breaker over the shared store. */
  const makeShard = () => {
    shardCount += 1;
    const permits: CountingPermits = countingPermits(
      createHostPermits({ store, now: clock.now, sleep: sleeper, newRequestId: sequentialIds(`shard${shardCount}-`), policy }),
    );
    const park = permits.park.bind(permits);
    permits.park = async (host, until) => {
      if (callsAtFirstPark === null) callsAtFirstPark = calls.length;
      await park(host, until);
    };
    const deps: GuardDeps = { breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: sleeper, timeoutSignal: timeoutControl().timeoutSignal };
    const ctx = fakeContext({ clock, fetch: hostFetch, permits, robots: fakeRobots() });
    return { permits, ctx, adapter: toy(deps) };
  };

  const queue = Array.from({ length: boards }, (_, n) => fakeBoard({ id: n + 1, slug: `board-${n + 1}`, host: HOST }));
  const done: { board: BoardRef; result: FetchResult; classification: FetchClassification }[] = [];
  const shardList = Array.from({ length: shards }, makeShard);

  const runAll = async () => {
    await Promise.all(
      shardList.map(async (shard) => {
        for (let board = queue.shift(); board; board = queue.shift()) {
          const result = await shard.adapter.fetchBoard(board, shard.ctx);
          done.push({ board, result, classification: classifyFetch(observe(shard.ctx, result), board) });
        }
      }),
    );
  };
  return { clock, store, calls, shardList, done, runAll, callsAtFirstPark: () => callsAtFirstPark, makeShard };
}

describe('fault injection: a 429 with Retry-After 120 on the second request', () => {
  test('one permit per host: exactly two requests leave, the other four boards are deferred, none is failed', async () => {
    const s = scenario({ maxPermitsPerHost: 1 });
    await s.runAll();

    expect(s.calls).toHaveLength(2);
    expect(s.callsAtFirstPark()).toBe(2);
    expect(s.done).toHaveLength(6);

    const failed = s.done.filter((d) => d.classification.outcome === 'failed');
    expect(failed).toHaveLength(1);
    expect(failed[0].classification).toMatchObject({ reason: 'rate_limited', parkHost: { host: HOST } });

    const deferred = s.done.filter((d) => d.classification.outcome === 'defer');
    expect(deferred).toHaveLength(4);
    for (const { result, classification } of deferred) {
      expect(result).toMatchObject({ kind: 'host_unavailable', reason: 'parked' });
      expect(classification).toMatchObject({ reason: 'host_parked', receiptAdvance: false, applyMisses: false, parkHost: null });
      expect(classification.retry).toMatchObject({ kind: 'after_host' });
    }
    expect(s.done.filter((d) => d.classification.outcome === 'healthy')).toHaveLength(1);

    // Every deferral names the same end of the window, and the window is the 120 s the host asked for.
    const ends = new Set(deferred.map((d) => (d.result as { until: Date }).until.getTime()));
    expect(ends.size).toBe(1);
    const parkEnd = [...ends][0];
    const failedAt = failed[0].classification.parkHost!.until.getTime();
    expect(failedAt).toBeGreaterThanOrEqual(parkEnd);
    expect(failedAt - parkEnd).toBeLessThan(5_000); // only the injected poll sleeps separate the two readings

    // Nothing is left held by any shard.
    for (const shard of s.shardList) expect(shard.permits.outstanding()).toBe(0);
    expect(await s.store.liveCount(HOST, s.clock.now())).toBe(0);

    // The window ends and the host is asked again.
    s.clock.advance(parkEnd - s.clock.now().getTime());
    const again = s.makeShard();
    const result = await again.adapter.fetchBoard(fakeBoard({ id: 9, slug: 'board-9', host: HOST }), again.ctx);
    expect(result.kind).toBe('ok');
    expect(s.calls).toHaveLength(3);
  });

  test('four permits and three racing shards: no request leaves after the park, and nobody is wrongly failed', async () => {
    const s = scenario({});
    await s.runAll();

    expect(s.done).toHaveLength(6);
    // Requests that were already on the wire when the 429 came back cannot be recalled, but no new one leaves.
    expect(s.calls.length).toBe(s.callsAtFirstPark());
    expect(s.calls.length).toBeLessThanOrEqual(3);

    expect(s.done.filter((d) => d.classification.outcome === 'failed')).toHaveLength(1);
    for (const { classification, result } of s.done) {
      expect(['healthy', 'defer', 'failed']).toContain(classification.outcome);
      if (classification.outcome === 'defer') expect(result).toMatchObject({ kind: 'host_unavailable', reason: 'parked' });
      if (classification.outcome === 'failed') expect(classification.reason).toBe('rate_limited');
    }
    expect(s.done.filter((d) => d.classification.outcome === 'defer').length).toBe(6 - s.calls.length);
    for (const shard of s.shardList) expect(shard.permits.outstanding()).toBe(0);
    expect(await s.store.liveCount(HOST, s.clock.now())).toBe(0);
  });

  test('a second host is untouched by the first one\'s park', async () => {
    const s = scenario({ maxPermitsPerHost: 1 });
    await s.runAll();
    const other = s.makeShard();
    const result = await other.adapter.fetchBoard(fakeBoard({ id: 20, slug: 'x', host: 'jobs.other.example' }), other.ctx);
    expect(result.kind).toBe('ok');
  });
});
