/**
 * ONE table of cases every `RobotsCacheStore` must pass: the in-memory store
 * (`robots/cacheStore.test.ts`) and the Postgres store (`robots/pgRobotsCacheStore.db.test.ts`,
 * run by `npm run test:db`). Time is always a `Date` the test writes into the entry.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import type { RobotsCacheEntry, RobotsCacheStore } from '../robots/cacheStore.ts';

export interface RobotsStoreHarness {
  readonly store: RobotsCacheStore;
}

const T0 = new Date('2026-12-22T10:00:00.000Z');
const DAY = 24 * 3_600_000;
const A = 'boards-api.greenhouse.io';
const B = 'aaff.recruitee.com';

const entry = (host: string, over: Partial<RobotsCacheEntry> = {}): RobotsCacheEntry => ({
  host,
  fetchedAt: T0,
  expiresAt: new Date(T0.getTime() + DAY),
  httpStatus: 200,
  body: 'User-agent: *\nDisallow: /embed/\n',
  ...over,
});

export function describeRobotsCacheStoreContract(name: string, makeHarness: () => Promise<RobotsStoreHarness> | RobotsStoreHarness): void {
  describe(`RobotsCacheStore contract: ${name}`, () => {
    let h: RobotsStoreHarness;
    beforeEach(async () => {
      h = await makeHarness();
    });

    test('a host that was never stored is null', async () => {
      expect(await h.store.get(A)).toBeNull();
    });

    test('put then get returns the same entry, dates included', async () => {
      await h.store.put(A, entry(A));
      expect(await h.store.get(A)).toEqual(entry(A));
    });

    test('a 4xx is stored with a null body, and the null survives', async () => {
      await h.store.put(B, entry(B, { httpStatus: 404, body: null }));
      expect(await h.store.get(B)).toEqual(entry(B, { httpStatus: 404, body: null }));
    });

    test('an empty body is not a null body', async () => {
      await h.store.put(A, entry(A, { body: '' }));
      expect((await h.store.get(A))?.body).toBe('');
    });

    test('a null status is allowed (not known)', async () => {
      await h.store.put(A, entry(A, { httpStatus: null }));
      expect((await h.store.get(A))?.httpStatus).toBeNull();
    });

    test('put on a stored host overwrites every field (an upsert, one row)', async () => {
      await h.store.put(A, entry(A));
      const later = new Date(T0.getTime() + 2 * DAY);
      await h.store.put(A, entry(A, { fetchedAt: later, expiresAt: new Date(later.getTime() + DAY), httpStatus: 404, body: null }));
      expect(await h.store.get(A)).toEqual(entry(A, { fetchedAt: later, expiresAt: new Date(later.getTime() + DAY), httpStatus: 404, body: null }));
    });

    test('the expiry is stored as given: an expired entry is still returned, the caller decides freshness', async () => {
      const old = new Date('2020-01-01T00:00:00.000Z');
      await h.store.put(A, entry(A, { fetchedAt: old, expiresAt: new Date(old.getTime() + DAY) }));
      expect((await h.store.get(A))?.expiresAt).toEqual(new Date(old.getTime() + DAY));
    });

    test('millisecond precision is kept', async () => {
      const fetchedAt = new Date('2026-12-22T10:00:00.123Z');
      const expiresAt = new Date('2026-12-23T10:00:00.456Z');
      await h.store.put(A, entry(A, { fetchedAt, expiresAt }));
      const read = await h.store.get(A);
      expect(read?.fetchedAt.getTime()).toBe(fetchedAt.getTime());
      expect(read?.expiresAt.getTime()).toBe(expiresAt.getTime());
    });

    test('two hosts are independent', async () => {
      await h.store.put(A, entry(A));
      expect(await h.store.get(B)).toBeNull();
      await h.store.put(B, entry(B, { body: 'User-agent: *\nDisallow: /v/\n' }));
      expect((await h.store.get(A))?.body).toBe('User-agent: *\nDisallow: /embed/\n');
      expect((await h.store.get(B))?.body).toBe('User-agent: *\nDisallow: /v/\n');
    });

    test('a body with non-ASCII text, CRLF and a BOM comes back byte for byte', async () => {
      const body = '\uFEFFUser-agent: *\r\nDisallow: /ツ/é\r\n';
      await h.store.put(A, entry(A, { body }));
      expect((await h.store.get(A))?.body).toBe(body);
    });

    test('a body at the column limit is kept, one more character is refused', async () => {
      await h.store.put(A, entry(A, { body: 'x'.repeat(524_288) }));
      expect((await h.store.get(A))?.body).toHaveLength(524_288);
      await expect(h.store.put(B, entry(B, { body: 'x'.repeat(524_289) }))).rejects.toThrow();
      expect(await h.store.get(B)).toBeNull();
    });

    test('a host that is not lower-case, or is empty, is refused on put and on get', async () => {
      await expect(h.store.put('Boards.Example.com', entry('Boards.Example.com'))).rejects.toThrow(RangeError);
      await expect(h.store.put('', entry(''))).rejects.toThrow(RangeError);
      await expect(h.store.get('Boards.Example.com')).rejects.toThrow(RangeError);
      await expect(h.store.get('')).rejects.toThrow(RangeError);
    });

    test('the entry must belong to the key', async () => {
      await expect(h.store.put(A, entry(B))).rejects.toThrow(RangeError);
      expect(await h.store.get(A)).toBeNull();
    });

    test.each([
      ['an expiry equal to the fetch time', { expiresAt: T0 }],
      ['an expiry before the fetch time', { expiresAt: new Date(T0.getTime() - 1) }],
      ['a status of 99', { httpStatus: 99 }],
      ['a status of 600', { httpStatus: 600 }],
      ['a fractional status', { httpStatus: 200.5 }],
      ['an invalid date', { fetchedAt: new Date(Number.NaN) }],
    ] as const)('%s is refused and stores nothing', async (_label, over) => {
      await expect(h.store.put(A, entry(A, over))).rejects.toThrow(RangeError);
      expect(await h.store.get(A)).toBeNull();
    });

    test('a refused put leaves the previous entry in place', async () => {
      await h.store.put(A, entry(A));
      await expect(h.store.put(A, entry(A, { expiresAt: T0 }))).rejects.toThrow();
      expect(await h.store.get(A)).toEqual(entry(A));
    });

    test('status edges 100 and 599 are fine', async () => {
      await h.store.put(A, entry(A, { httpStatus: 100 }));
      await h.store.put(B, entry(B, { httpStatus: 599 }));
      expect((await h.store.get(A))?.httpStatus).toBe(100);
      expect((await h.store.get(B))?.httpStatus).toBe(599);
    });

    test('parallel puts to one host leave one row, and it is one of them whole', async () => {
      const entries = Array.from({ length: 8 }, (_, n) => entry(A, { httpStatus: 200 + n, body: `# ${n}\n` }));
      await Promise.all(entries.map((e) => h.store.put(A, e)));
      const read = await h.store.get(A);
      expect(entries).toContainEqual(read);
    });
  });
}
