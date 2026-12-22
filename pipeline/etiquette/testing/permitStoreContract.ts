/**
 * ONE table of cases that every `PermitStore` implementation must pass: the in-memory store
 * (`memoryPermitStore.test.ts`) and the Postgres store (`pgPermitStore.db.test.ts`, run by
 * `npm run test:db`). Time is always a `Date` the test passes in: nothing here sleeps.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import { PARK_ID, type PermitStore, type TryAcquireResult } from '../permitStore.ts';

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

    const acquire = (host: string, id: string, now: Date = T0, extra: { ttlMs?: number; maxPermits?: number } = {}): Promise<TryAcquireResult> =>
      h.store.tryAcquire({ host, requestId: id, now, ttlMs: extra.ttlMs ?? TTL, maxPermits: extra.maxPermits ?? MAX });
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
  });
}
