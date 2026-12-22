/**
 * ONE table of cases that every `PermitStore` implementation must pass: the in-memory store
 * (`memoryPermitStore.test.ts`) and the Postgres store (`pgPermitStore.db.test.ts`, run by
 * `npm run test:db`). Time is always a `Date` the test passes in: nothing here sleeps.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { GAP_ID, MAX_INSTANT_MS, MIN_INSTANT_MS, PARK_ID, type PermitStore, type TryAcquireResult } from '../permitStore.ts';

export interface StoreHarness {
  readonly store: PermitStore;
  /** Every row held for `host`, expired ones included (the purge cases read it). */
  rowCount(host: string): Promise<number>;
}

const T0 = new Date('2026-12-22T10:00:00.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);
const TTL = 60_000;
const MAX = 4;
const A = 'boards-a.example.com';
const B = 'boards-b.example.com';

export function describePermitStoreContract(name: string, makeHarness: () => Promise<StoreHarness> | StoreHarness): void {
  describe(`PermitStore contract: ${name}`, () => {
    let h: StoreHarness;
    beforeEach(async () => {
      h = await makeHarness();
    });

    const acquire = (
      host: string,
      id: string,
      now: Date | (() => Date) = T0,
      extra: { ttlMs?: number; maxPermits?: number; minGapMs?: number; maxGapMs?: number; ignoreGap?: boolean } = {},
    ): Promise<TryAcquireResult> =>
      h.store.tryAcquire({
        host,
        requestId: id,
        now,
        ttlMs: extra.ttlMs ?? TTL,
        maxPermits: extra.maxPermits ?? MAX,
        ...(extra.minGapMs === undefined ? {} : { minGapMs: extra.minGapMs }),
        ...(extra.maxGapMs === undefined ? {} : { maxGapMs: extra.maxGapMs }),
        ...(extra.ignoreGap === undefined ? {} : { ignoreGap: extra.ignoreGap }),
      });
    const kinds = (results: TryAcquireResult[]) => results.map((r) => r.kind);

    test('takes a permit and says when it expires', async () => {
      expect(await acquire(A, 'r1')).toEqual({ kind: 'acquired', expiresAt: at(TTL) });
      expect(await h.store.liveCount(A, T0)).toBe(1);
    });

    test('at most 4 live permits on a host: the 5th is full, in order', async () => {
      const results = [];
      for (let n = 1; n <= 6; n += 1) results.push(await acquire(A, `r${n}`));
      expect(kinds(results)).toEqual(['acquired', 'acquired', 'acquired', 'acquired', 'full', 'full']);
      expect(await h.store.liveCount(A, T0)).toBe(4);
    });

    test('12 parallel acquires on one host: exactly 4 succeed and the rest are full', async () => {
      const results = await Promise.all(Array.from({ length: 12 }, (_, n) => acquire(A, `r${n}`)));
      expect(results.filter((r) => r.kind === 'acquired')).toHaveLength(4);
      expect(results.filter((r) => r.kind === 'full')).toHaveLength(8);
      expect(await h.store.liveCount(A, T0)).toBe(4);
    });

    test('the limit is a parameter, not a constant', async () => {
      const results = [await acquire(A, 'r1', T0, { maxPermits: 1 }), await acquire(A, 'r2', T0, { maxPermits: 1 })];
      expect(kinds(results)).toEqual(['acquired', 'full']);
    });

    test('two hosts do not block each other', async () => {
      for (let n = 1; n <= 4; n += 1) await acquire(A, `a${n}`);
      expect((await acquire(A, 'a5')).kind).toBe('full');
      expect(kinds(await Promise.all([1, 2, 3, 4].map((n) => acquire(B, `b${n}`))))).toEqual(['acquired', 'acquired', 'acquired', 'acquired']);
      expect(await h.store.liveCount(B, T0)).toBe(4);
    });

    test('release frees exactly one slot, and releasing twice or an unknown id is a no-op', async () => {
      for (let n = 1; n <= 4; n += 1) await acquire(A, `r${n}`);
      await h.store.release(A, 'r2');
      expect(await h.store.liveCount(A, T0)).toBe(3);
      await h.store.release(A, 'r2');
      await h.store.release(A, 'never-held');
      await h.store.release(B, 'r1');
      expect(await h.store.liveCount(A, T0)).toBe(3);
      expect((await acquire(A, 'r5')).kind).toBe('acquired');
      expect((await acquire(A, 'r6')).kind).toBe('full');
    });

    test('a permit is live until its expiry and dead at exactly that instant', async () => {
      for (let n = 1; n <= 4; n += 1) await acquire(A, `r${n}`);
      expect((await acquire(A, 'late', at(TTL - 1))).kind).toBe('full');
      expect((await acquire(A, 'on-time', at(TTL))).kind).toBe('acquired');
    });

    test('a crashed holder frees its slots by expiry alone (no release ever called)', async () => {
      for (let n = 1; n <= 4; n += 1) await acquire(A, `r${n}`);
      const results = await Promise.all([1, 2, 3, 4, 5].map((n) => acquire(A, `s${n}`, at(TTL + 1))));
      // Parallel callers may be served in any order: four get a slot, one is told the host is full.
      expect(kinds(results).sort()).toEqual(['acquired', 'acquired', 'acquired', 'acquired', 'full']);
    });

    test('expired rows are purged for THAT host on acquire, other hosts are untouched', async () => {
      for (let n = 1; n <= 3; n += 1) await acquire(A, `a${n}`);
      await acquire(B, 'b1');
      expect(await h.rowCount(A)).toBe(3);
      await acquire(A, 'a4', at(TTL + 1));
      expect(await h.rowCount(A)).toBe(1);
      expect(await h.rowCount(B)).toBe(1);
    });

    test('a live park makes acquire answer parked with its end, and counts no permit', async () => {
      await h.store.park(A, at(30_000), T0);
      expect(await acquire(A, 'r1')).toEqual({ kind: 'parked', until: at(30_000) });
      expect(await h.store.parkedUntil(A, T0)).toEqual(at(30_000));
      expect(await h.store.liveCount(A, T0)).toBe(0);
      expect(await h.rowCount(A)).toBe(1);
    });

    test('the park row is not one of the 4: 3 permits plus a park count 3', async () => {
      for (let n = 1; n <= 3; n += 1) await acquire(A, `r${n}`);
      await h.store.park(A, at(30_000), T0);
      expect(await h.store.liveCount(A, T0)).toBe(3);
      expect(await h.rowCount(A)).toBe(4);
      // Once the park is over, the 4th slot is free: the park never held one.
      expect((await acquire(A, 'r4', at(30_000))).kind).toBe('acquired');
      expect((await acquire(A, 'r5', at(30_000))).kind).toBe('full');
    });

    test('a park ends at exactly its end time, and the host is free again', async () => {
      await h.store.park(A, at(30_000), T0);
      expect((await acquire(A, 'early', at(29_999))).kind).toBe('parked');
      expect(await h.store.parkedUntil(A, at(30_000))).toBeNull();
      expect((await acquire(A, 'r1', at(30_000))).kind).toBe('acquired');
    });

    test('park only extends: a shorter window never shortens a longer one', async () => {
      await h.store.park(A, at(60_000), T0);
      await h.store.park(A, at(30_000), T0);
      expect(await h.store.parkedUntil(A, T0)).toEqual(at(60_000));
      await h.store.park(A, at(90_000), T0);
      expect(await h.store.parkedUntil(A, T0)).toEqual(at(90_000));
      await h.store.park(A, at(90_000), T0);
      expect(await h.store.parkedUntil(A, T0)).toEqual(at(90_000));
    });

    test('parallel parks keep the longest', async () => {
      await Promise.all([10, 120, 30, 60, 5].map((s) => h.store.park(A, at(s * 1000), T0)));
      expect(await h.store.parkedUntil(A, T0)).toEqual(at(120_000));
    });

    test('a park already over writes nothing, and an expired park is replaced by a new one', async () => {
      await h.store.park(A, T0, T0);
      await h.store.park(A, at(-5_000), T0);
      expect(await h.rowCount(A)).toBe(0);
      await h.store.park(A, at(10_000), T0);
      await h.store.park(A, at(50_000), at(20_000));
      expect(await h.store.parkedUntil(A, at(20_000))).toEqual(at(50_000));
    });

    test('an expired park is purged by the next acquire', async () => {
      await h.store.park(A, at(10_000), T0);
      expect(await h.rowCount(A)).toBe(1);
      expect((await acquire(A, 'r1', at(10_001))).kind).toBe('acquired');
      expect(await h.rowCount(A)).toBe(1);
    });

    test('parking one host leaves another untouched, and leaves its own permits in place', async () => {
      await acquire(A, 'r1');
      await h.store.park(A, at(30_000), T0);
      expect((await acquire(B, 'r1')).kind).toBe('acquired');
      expect(await h.store.liveCount(A, T0)).toBe(1);
      await h.store.release(A, 'r1');
      expect(await h.store.liveCount(A, T0)).toBe(0);
      expect(await h.store.parkedUntil(A, T0)).toEqual(at(30_000));
    });

    test('release never removes a park row', async () => {
      await h.store.park(A, at(30_000), T0);
      await h.store.release(A, PARK_ID);
      expect(await h.store.parkedUntil(A, T0)).toEqual(at(30_000));
    });

    test('the reserved park id is refused as a permit id', async () => {
      await expect(acquire(A, PARK_ID)).rejects.toThrow(RangeError);
      await expect(acquire(A, '')).rejects.toThrow(RangeError);
      expect(await h.rowCount(A)).toBe(0);
    });

    test('a request id held twice on one host is an error, and the host keeps working', async () => {
      await acquire(A, 'r1');
      await expect(acquire(A, 'r1')).rejects.toThrow();
      expect((await acquire(A, 'r2')).kind).toBe('acquired');
      expect(await h.store.liveCount(A, T0)).toBe(2);
    });

    test('the same request id on two hosts is two permits', async () => {
      expect((await acquire(A, 'r1')).kind).toBe('acquired');
      expect((await acquire(B, 'r1')).kind).toBe('acquired');
    });
    test('the reserved gap id is refused as a permit id', async () => {
      await expect(acquire(A, GAP_ID)).rejects.toThrow(RangeError);
      expect(await h.rowCount(A)).toBe(0);
    });

    describe('the gap row (row D7c, Crawl-delay)', () => {
      const GAP = 5_000;

      test('a permit taken with minGapMs also sets the gap, and says nothing more than "acquired"', async () => {
        expect(await acquire(A, 'r1', T0, { minGapMs: GAP })).toEqual({ kind: 'acquired', expiresAt: at(TTL) });
        expect(await h.store.gapUntil(A, T0)).toEqual(at(GAP));
        expect(await h.store.liveCount(A, T0)).toBe(1);
        expect(await h.rowCount(A)).toBe(2);
      });

      test('no minGapMs, and a zero, negative or non-finite one, set no gap', async () => {
        for (const [n, minGapMs] of [undefined, 0, -1, -0.5, Number.NaN, Number.POSITIVE_INFINITY].entries()) {
          expect((await acquire(A, `r${n}`, T0, { maxPermits: 10, ...(minGapMs === undefined ? {} : { minGapMs }) })).kind).toBe('acquired');
          expect(await h.store.gapUntil(A, T0)).toBeNull();
        }
        expect(await h.rowCount(A)).toBe(6);
      });

      test('a fractional delay rounds UP to the next millisecond, never down', async () => {
        await acquire(A, 'r1', T0, { minGapMs: 1_500.4 });
        expect(await h.store.gapUntil(A, T0)).toEqual(at(1_501));
        await acquire(B, 'r1', T0, { minGapMs: 0.2 });
        expect(await h.store.gapUntil(B, T0)).toEqual(at(1));
      });

      test('a live gap blocks the next acquire, takes no permit and sets nothing, with or without minGapMs', async () => {
        await acquire(A, 'r1', T0, { minGapMs: GAP });
        expect(await acquire(A, 'r2', at(1))).toEqual({ kind: 'gap', until: at(GAP) });
        expect(await acquire(A, 'r3', at(GAP - 1), { minGapMs: 60_000 })).toEqual({ kind: 'gap', until: at(GAP) });
        expect(await h.store.liveCount(A, at(GAP - 1))).toBe(1);
        expect(await h.rowCount(A)).toBe(2);
        expect(await h.store.gapUntil(A, at(GAP - 1))).toEqual(at(GAP));
      });

      test('a gap is live until its end and dead at exactly that instant', async () => {
        await acquire(A, 'r1', T0, { minGapMs: GAP });
        expect((await acquire(A, 'early', at(GAP - 1))).kind).toBe('gap');
        expect(await h.store.gapUntil(A, at(GAP))).toBeNull();
        expect((await acquire(A, 'on-time', at(GAP))).kind).toBe('acquired');
      });

      test('an expired gap is purged by the next acquire', async () => {
        await acquire(A, 'r1', T0, { minGapMs: GAP });
        expect(await h.rowCount(A)).toBe(2);
        expect((await acquire(A, 'r2', at(TTL + 1))).kind).toBe('acquired');
        expect(await h.rowCount(A)).toBe(1);
      });

      test('the next gap is the next request\'s own: a longer delay stretches it, a shorter one only starts after the longer one is over', async () => {
        await acquire(A, 'r1', T0, { minGapMs: 10_000 });
        // A shorter delay cannot shorten the live gap: the request waits for it, then sets its own.
        expect((await acquire(A, 'r2', at(2_000), { minGapMs: 1_000 })).kind).toBe('gap');
        expect(await h.store.gapUntil(A, at(2_000))).toEqual(at(10_000));
        expect((await acquire(A, 'r2', at(10_000), { minGapMs: 1_000 })).kind).toBe('acquired');
        expect(await h.store.gapUntil(A, at(10_000))).toEqual(at(11_000));
        // A longer one stretches the next gap.
        expect((await acquire(A, 'r3', at(11_000), { minGapMs: 20_000 })).kind).toBe('acquired');
        expect(await h.store.gapUntil(A, at(11_000))).toEqual(at(31_000));
      });

      test('the gap is never counted among the permits: 4 permits and a gap row make 4, and the 5th is full once the gap is over', async () => {
        for (let n = 1; n <= 4; n += 1) expect((await acquire(A, `r${n}`, at((n - 1) * 1_000), { minGapMs: 1_000 })).kind).toBe('acquired');
        expect(await h.store.liveCount(A, at(3_000))).toBe(4);
        expect(await h.rowCount(A)).toBe(5);
        expect((await acquire(A, 'r5', at(4_000))).kind).toBe('full');
      });

      test('a live gap is answered before full: 4 permits held and the gap not yet over say gap, then full', async () => {
        for (let n = 1; n <= 4; n += 1) await acquire(A, `r${n}`, at((n - 1) * 1_000), { minGapMs: 1_000 });
        expect(await acquire(A, 'r5', at(3_500))).toEqual({ kind: 'gap', until: at(4_000) });
        expect((await acquire(A, 'r5', at(4_000))).kind).toBe('full');
      });

      test('release never refunds the gap (a request that fails still spent its start), and releasing the gap id is a no-op', async () => {
        await acquire(A, 'r1', T0, { minGapMs: GAP });
        await h.store.release(A, 'r1');
        expect(await h.store.liveCount(A, T0)).toBe(0);
        await h.store.release(A, GAP_ID);
        expect(await h.store.gapUntil(A, T0)).toEqual(at(GAP));
        expect(await acquire(A, 'r2', at(1))).toEqual({ kind: 'gap', until: at(GAP) });
        expect(await h.rowCount(A)).toBe(1);
      });

      test('a park wins over a gap, and the gap is still there when the park is over', async () => {
        await acquire(A, 'r1', T0, { minGapMs: 5_000 });
        await h.store.park(A, at(3_000), T0);
        expect(await acquire(A, 'r2', at(1_000))).toEqual({ kind: 'parked', until: at(3_000) });
        expect(await acquire(A, 'r2', at(3_000))).toEqual({ kind: 'gap', until: at(5_000) });
        expect((await acquire(A, 'r2', at(5_000))).kind).toBe('acquired');
      });

      test('a park longer than the gap wins too, and the gap row is not counted by liveCount or parkedUntil', async () => {
        await acquire(A, 'r1', T0, { minGapMs: 5_000 });
        await h.store.park(A, at(30_000), T0);
        expect(await acquire(A, 'r2', at(6_000))).toEqual({ kind: 'parked', until: at(30_000) });
        expect(await h.store.parkedUntil(A, T0)).toEqual(at(30_000));
        expect(await h.store.liveCount(A, T0)).toBe(1);
      });

      test('park does not touch the gap and the gap does not touch the park', async () => {
        await acquire(A, 'r1', T0, { minGapMs: 5_000 });
        await h.store.park(A, at(1_000), T0);
        await h.store.park(A, at(500), T0);
        expect(await h.store.gapUntil(A, T0)).toEqual(at(5_000));
        expect(await h.store.parkedUntil(A, T0)).toEqual(at(1_000));
      });

      test('two hosts keep independent gaps', async () => {
        await acquire(A, 'a1', T0, { minGapMs: 5_000 });
        expect((await acquire(B, 'b1', at(1))).kind).toBe('acquired');
        expect(await h.store.gapUntil(B, at(1))).toBeNull();
        expect((await acquire(B, 'b2', at(1), { minGapMs: 100 })).kind).toBe('acquired');
        expect(await h.store.gapUntil(B, at(1))).toEqual(at(101));
        expect(await h.store.gapUntil(A, at(1))).toEqual(at(5_000));
        expect((await acquire(A, 'a2', at(2))).kind).toBe('gap');
      });

      test('12 parallel acquires with a gap on one host: exactly one takes the permit, the other 11 are told the gap', async () => {
        const results = await Promise.all(Array.from({ length: 12 }, (_, n) => acquire(A, `r${n}`, T0, { minGapMs: 1_000 })));
        expect(results.filter((r) => r.kind === 'acquired')).toHaveLength(1);
        expect(results.filter((r) => r.kind === 'gap')).toHaveLength(11);
        expect(results.filter((r) => r.kind === 'gap').every((r) => r.kind === 'gap' && r.until.getTime() === at(1_000).getTime())).toBe(true);
        expect(await h.store.liveCount(A, T0)).toBe(1);
        expect(await h.rowCount(A)).toBe(2);
      });

      // D7c-1: the clock is a function the store calls AFTER it holds the host lock.
      test('a clock function is called once, and its instant is the one every write and the gap use', async () => {
        let calls = 0;
        const clock = () => {
          calls += 1;
          return at(7_000);
        };
        expect(await acquire(A, 'r1', clock, { minGapMs: GAP })).toEqual({ kind: 'acquired', expiresAt: at(7_000 + TTL) });
        expect(calls).toBe(1);
        expect(await h.store.gapUntil(A, T0)).toEqual(at(7_000 + GAP));
        // The same clock function asked again, a gap later: the instant it says NOW is what is compared with the gap.
        let later = at(7_000 + GAP - 1);
        expect((await acquire(A, 'r2', () => later)).kind).toBe('gap');
        later = at(7_000 + GAP);
        expect((await acquire(A, 'r2', () => later)).kind).toBe('acquired');
      });

      test('a clock that moves between two calls is read afresh each time (a long wait for the lock cannot leave a stale instant)', async () => {
        let now = T0;
        const clock = () => now;
        expect((await acquire(A, 'r1', clock, { minGapMs: GAP })).kind).toBe('acquired');
        now = at(GAP); // the gap is over by the clock, however long ago the request was made
        expect((await acquire(A, 'r2', clock, { minGapMs: GAP })).kind).toBe('acquired');
        expect(await h.store.gapUntil(A, now)).toEqual(at(2 * GAP));
        expect((await acquire(A, 'r3', clock)).kind).toBe('gap');
      });

      // D7c-2: the robots.txt request ignores a live gap, sets none, and keeps every other rule.
      test('ignoreGap: a live gap does not delay the request, it takes a permit and leaves the gap exactly as it was', async () => {
        await acquire(A, 'feed', T0, { minGapMs: GAP });
        expect(await acquire(A, 'robots', at(1), { ignoreGap: true })).toEqual({ kind: 'acquired', expiresAt: at(1 + TTL) });
        expect(await h.store.gapUntil(A, at(1))).toEqual(at(GAP));
        expect(await h.store.liveCount(A, at(1))).toBe(2);
        // ... and it sets none even when it also asks for one.
        await acquire(A, 'robots2', at(2), { ignoreGap: true, minGapMs: 60_000 });
        expect(await h.store.gapUntil(A, at(2))).toEqual(at(GAP));
        // A feed request still waits for the gap.
        expect((await acquire(A, 'feed2', at(3))).kind).toBe('gap');
      });

      test('ignoreGap does not set a gap on a host that has none, and a park and the permit limit still apply', async () => {
        await acquire(A, 'robots', T0, { ignoreGap: true, minGapMs: 5_000 });
        expect(await h.store.gapUntil(A, T0)).toBeNull();
        await acquire(B, 'feed', T0, { minGapMs: GAP });
        for (let n = 1; n <= 3; n += 1) expect((await acquire(B, `x${n}`, T0, { ignoreGap: true, maxPermits: 4 })).kind).toBe('acquired');
        expect((await acquire(B, 'x4', T0, { ignoreGap: true, maxPermits: 4 })).kind).toBe('full');
        await h.store.park(B, at(9_000), T0);
        expect(await acquire(B, 'x5', at(1), { ignoreGap: true })).toEqual({ kind: 'parked', until: at(9_000) });
      });

      test('sustained feed contention never starves the ignoreGap request: at every opening of a 30 s gap it is granted at once', async () => {
        for (let round = 0; round < 29; round += 1) {
          const start = round * 30_000;
          expect((await acquire(A, `feed${round}`, at(start), { minGapMs: 30_000 })).kind).toBe('acquired');
          await h.store.release(A, `feed${round}`);
          expect((await acquire(A, `robots${round}`, at(start + 1), { ignoreGap: true })).kind).toBe('acquired');
          await h.store.release(A, `robots${round}`);
        }
      });
    });

    // D7c-6: the same instants are refused the same way by every store, and nothing is written.
    describe('instants and gaps are validated before anything is written (D7c-6)', () => {
      const INVALID: [string, Parameters<typeof acquire>[2], Parameters<typeof acquire>[3]][] = [
        ['an invalid Date as now', new Date(Number.NaN), { minGapMs: 1_000 }],
        ['a clock function that returns an invalid Date', () => new Date(Number.NaN), undefined],
        ['a clock function that returns something that is not a Date', (() => 5) as unknown as () => Date, undefined],
        ['now before year 1', new Date(MIN_INSTANT_MS - 1), { minGapMs: 1_000 }],
        ['now at the last accepted instant (year 9999) with a ttl past it', new Date(MAX_INSTANT_MS), undefined],
        ['a ttl that overflows the Date range', T0, { ttlMs: Number.MAX_VALUE }],
        ['a ttl that is NaN', T0, { ttlMs: Number.NaN }],
        ['a finite but astronomical gap (Number.MAX_VALUE)', T0, { minGapMs: Number.MAX_VALUE }],
        ['a gap that ends past year 9999', T0, { minGapMs: MAX_INSTANT_MS }],
        ['a gap above the caller\'s cap', T0, { minGapMs: 30_001, maxGapMs: 30_000 }],
      ];

      test.each(INVALID)('%s: RangeError, no row written, no gap, no permit', async (_name, now, extra) => {
        await expect(acquire(A, 'r1', now, extra)).rejects.toThrow(RangeError);
        expect(await h.rowCount(A)).toBe(0);
        expect(await h.store.gapUntil(A, T0)).toBeNull();
        expect(await h.store.liveCount(A, T0)).toBe(0);
        // The host keeps working.
        expect((await acquire(A, 'r2')).kind).toBe('acquired');
      });

      test('an invalid acquire leaves a live gap and a live park exactly as they were', async () => {
        await acquire(A, 'r1', T0, { minGapMs: 5_000 });
        await h.store.park(A, at(3_000), T0);
        await expect(acquire(A, 'r2', T0, { minGapMs: Number.MAX_VALUE })).rejects.toThrow(RangeError);
        expect(await h.store.gapUntil(A, T0)).toEqual(at(5_000));
        expect(await h.store.parkedUntil(A, T0)).toEqual(at(3_000));
        expect(await h.rowCount(A)).toBe(3);
      });

      test('a gap equal to the caller\'s cap is accepted; one millisecond more is not', async () => {
        expect((await acquire(A, 'r1', T0, { minGapMs: 30_000, maxGapMs: 30_000 })).kind).toBe('acquired');
        expect(await h.store.gapUntil(A, T0)).toEqual(at(30_000));
        await expect(acquire(B, 'r1', T0, { minGapMs: 30_000.5, maxGapMs: 30_000 })).rejects.toThrow(RangeError);
        expect(await h.rowCount(B)).toBe(0);
      });

      test('a park with an invalid end or an invalid now throws RangeError and writes nothing', async () => {
        await expect(h.store.park(A, new Date(Number.NaN), T0)).rejects.toThrow(RangeError);
        await expect(h.store.park(A, at(1_000), new Date(Number.NaN))).rejects.toThrow(RangeError);
        await expect(h.store.park(A, new Date(MAX_INSTANT_MS + 1), T0)).rejects.toThrow(RangeError);
        expect(await h.rowCount(A)).toBe(0);
      });

      test.each([
        ['one day before the epoch', -86_400_000],
        ['the epoch itself', 0],
        ['year 1000', Date.UTC(1000, 0, 1)],
        ['year 1', MIN_INSTANT_MS],
      ])('instants before and at the epoch behave like any other (%s): the gap and the park are exact', async (_name, ms) => {
        const t = new Date(ms);
        const plus = (n: number) => new Date(ms + n);
        expect((await acquire(A, 'r1', t, { minGapMs: 1_000 })).kind).toBe('acquired');
        expect(await h.store.gapUntil(A, t)).toEqual(plus(1_000));
        expect(await acquire(A, 'r2', plus(999))).toEqual({ kind: 'gap', until: plus(1_000) });
        expect((await acquire(A, 'r2', plus(1_000))).kind).toBe('acquired');
        await h.store.park(B, plus(500), t);
        expect(await h.store.parkedUntil(B, t)).toEqual(plus(500));
        expect(await acquire(B, 'r1', plus(499))).toEqual({ kind: 'parked', until: plus(500) });
        expect((await acquire(B, 'r1', plus(500))).kind).toBe('acquired');
      });

      test('the last accepted instant works as now when nothing is added to it (a gap-free, ttl-free read)', async () => {
        expect(await h.store.gapUntil(A, new Date(MAX_INSTANT_MS))).toBeNull();
        expect(await h.store.parkedUntil(A, new Date(MAX_INSTANT_MS))).toBeNull();
      });
    });
  });
}
