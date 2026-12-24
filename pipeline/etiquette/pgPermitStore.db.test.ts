// Row D3a: the Postgres `PermitStore` on the existing `host_permits` table, on a REAL local
// PostgreSQL (npm run test:db). The shared contract suite runs first; then what only Postgres
// can show: the advisory lock across pools (two "processes"), time that comes from the
// injected clock and never from the database, and a failed statement that leaves nothing held.

import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { fakeBoard, fakeClock, fakeContext } from '../core/fakes.ts';
import { createHostBreaker } from './breaker.ts';
import { guardedFetch, type GuardDeps } from './guardedFetch.ts';
import { createHostPermits } from './limiter.ts';
import { makeEtiquettePolicy } from './policy.ts';
import { createPgPermitStore } from './pgPermitStore.ts';
import { flush, manualSleeper, sequentialIds, timeoutControl, virtualTime } from './testing/helpers.ts';
import { nowOf } from './permitStore.ts';
import { describePermitStoreContract } from './testing/permitStoreContract.ts';

let db: TestDatabase;
let pool: pg.Pool;
let otherPool: pg.Pool;

beforeAll(async () => {
  db = await createTestDatabase();
  const client = await db.connect();
  await migrateTo(client, 'latest');
  pool = new pg.Pool({ connectionString: db.url, max: 12 });
  otherPool = new pg.Pool({ connectionString: db.url, max: 12 });
});

afterAll(async () => {
  await Promise.allSettled([pool?.end(), otherPool?.end()]);
  await db?.drop();
});

beforeEach(async () => {
  await pool.query('TRUNCATE host_permits');
});

const rowCount = async (host: string): Promise<number> => {
  const result = await pool.query('SELECT count(*)::int AS n FROM host_permits WHERE host = $1', [host]);
  return result.rows[0].n as number;
};

describePermitStoreContract('Postgres (host_permits)', async () => {
  await pool.query('TRUNCATE host_permits');
  return { store: createPgPermitStore(pool), rowCount };
});

describe('PermitStore on Postgres: what only Postgres shows', () => {
  const T0 = new Date('2026-12-22T10:00:00.000Z');
  const request = (host: string, id: string, now = T0) => ({ host, requestId: id, now, ttlMs: 60_000, maxPermits: 4 });

  test('two stores on two pools (two processes): 24 parallel acquires on one host give exactly 4', async () => {
    const stores = [createPgPermitStore(pool), createPgPermitStore(otherPool)];
    const results = await Promise.all(Array.from({ length: 24 }, (_, n) => stores[n % 2].tryAcquire(request('boards.example.com', `r${n}`))));
    expect(results.filter((r) => r.kind === 'acquired')).toHaveLength(4);
    expect(await rowCount('boards.example.com')).toBe(4);
  });

  test('three hosts raced at once across two pools: each host gets exactly 4', async () => {
    const stores = [createPgPermitStore(pool), createPgPermitStore(otherPool)];
    const hosts = ['a.example.com', 'b.example.com', 'c.example.com'];
    const results = await Promise.all(
      Array.from({ length: 30 }, (_, n) => stores[n % 2].tryAcquire(request(hosts[n % 3], `r${n}`)).then((r) => ({ host: hosts[n % 3], kind: r.kind }))),
    );
    for (const host of hosts) expect(results.filter((r) => r.host === host && r.kind === 'acquired')).toHaveLength(4);
  });

  test('a park set through one pool stops an acquire through the other', async () => {
    const [mine, theirs] = [createPgPermitStore(pool), createPgPermitStore(otherPool)];
    await mine.park('boards.example.com', new Date(T0.getTime() + 120_000), T0);
    expect(await theirs.tryAcquire(request('boards.example.com', 'r1'))).toEqual({ kind: 'parked', until: new Date(T0.getTime() + 120_000) });
  });

  test('time is the injected clock, never the database clock: a clock in 2020 and one in 2100 behave alike', async () => {
    const store = createPgPermitStore(pool);
    for (const start of [new Date('2020-01-01T00:00:00.000Z'), new Date('2100-01-01T00:00:00.000Z')]) {
      await pool.query('TRUNCATE host_permits');
      const results = [];
      for (let n = 1; n <= 5; n += 1) results.push((await store.tryAcquire(request('boards.example.com', `r${n}`, start))).kind);
      expect(results).toEqual(['acquired', 'acquired', 'acquired', 'acquired', 'full']);
      expect(await store.liveCount('boards.example.com', start)).toBe(4);
      expect((await store.tryAcquire(request('boards.example.com', 'late', new Date(start.getTime() + 61_000)))).kind).toBe('acquired');
    }
  });

  test('a failed statement rolls back, releases the advisory lock and returns its connection', async () => {
    const store = createPgPermitStore(pool);
    await store.tryAcquire(request('boards.example.com', 'r1'));
    await expect(store.tryAcquire(request('boards.example.com', 'r1'))).rejects.toThrow();
    expect(pool.totalCount).toBe(pool.idleCount);
    const locks = await pool.query(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`);
    expect(locks.rows[0].n).toBe(0);
    expect((await store.tryAcquire(request('boards.example.com', 'r2'))).kind).toBe('acquired');
  });

  test('the table is the one D1a built: no new column, no migration', async () => {
    const columns = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'host_permits' ORDER BY ordinal_position`);
    expect(columns.rows.map((row) => row.column_name)).toEqual(['host', 'request_id', 'expires_at']);
  });

  test('park rows and permit rows share the table and the park id is the only reserved one', async () => {
    const store = createPgPermitStore(pool);
    await store.tryAcquire(request('boards.example.com', 'r1'));
    await store.park('boards.example.com', new Date(T0.getTime() + 10_000), T0);
    const rows = await pool.query('SELECT request_id FROM host_permits WHERE host = $1 ORDER BY request_id', ['boards.example.com']);
    expect(rows.rows.map((row) => row.request_id)).toEqual(['__park__', 'r1']);
  });

  test('park, gap and permit rows share the table; the gap id and the park id are the only reserved ones', async () => {
    const store = createPgPermitStore(pool);
    await store.tryAcquire({ ...request('boards.example.com', 'r1'), minGapMs: 5_000 });
    await store.park('boards.example.com', new Date(T0.getTime() + 10_000), T0);
    const rows = await pool.query('SELECT request_id, expires_at FROM host_permits WHERE host = $1 ORDER BY request_id', ['boards.example.com']);
    expect(rows.rows.map((row) => row.request_id)).toEqual(['__gap__', '__park__', 'r1']);
    expect(rows.rows[0].expires_at).toEqual(new Date(T0.getTime() + 5_000));
    expect(await store.liveCount('boards.example.com', T0)).toBe(1);
  });

  test('a gap set through one pool stops an acquire through the other, until exactly its end', async () => {
    const [mine, theirs] = [createPgPermitStore(pool), createPgPermitStore(otherPool)];
    await mine.tryAcquire({ ...request('boards.example.com', 'r1'), minGapMs: 2_000 });
    expect(await theirs.tryAcquire(request('boards.example.com', 'r2', new Date(T0.getTime() + 1_999)))).toEqual({ kind: 'gap', until: new Date(T0.getTime() + 2_000) });
    expect((await theirs.tryAcquire(request('boards.example.com', 'r2', new Date(T0.getTime() + 2_000)))).kind).toBe('acquired');
  });

  test('24 raw acquires with a gap across two pools at the same instant: exactly one wins, the rest are told the gap, one gap row', async () => {
    const stores = [createPgPermitStore(pool), createPgPermitStore(otherPool)];
    const results = await Promise.all(Array.from({ length: 24 }, (_, n) => stores[n % 2].tryAcquire({ ...request('boards.example.com', `r${n}`), minGapMs: 1_000 })));
    expect(results.filter((r) => r.kind === 'acquired')).toHaveLength(1);
    expect(results.filter((r) => r.kind === 'gap')).toHaveLength(23);
    expect(await rowCount('boards.example.com')).toBe(2);
  });

  test.each([
    [6, 1_000],
    [8, 250],
    [5, 30_000],
  ])('two pools, %s acquirers at once, Crawl-delay %s ms: the starts on the injected clock are 0, d, 2d, ... and no two are within d', async (workers, gap) => {
    const clock = fakeClock(T0);
    const time = virtualTime(clock, workers);
    const starts: number[] = [];
    const limiterOn = (target: pg.Pool, prefix: string) => {
      const inner = createPgPermitStore(target);
      return createHostPermits({
        store: {
          ...inner,
          tryAcquire: async (asked) => {
            const result = await inner.tryAcquire(asked);
            if (result.kind === 'acquired') starts.push(nowOf(asked.now).getTime() - T0.getTime());
            return result;
          },
        },
        now: clock.now,
        sleep: time.sleep,
        newRequestId: sequentialIds(prefix),
        policy: makeEtiquettePolicy(),
      });
    };
    const limiters = [limiterOn(pool, 'a'), limiterOn(otherPool, 'b')];
    await Promise.all(
      Array.from({ length: workers }, async (_, n) => {
        try {
          const handle = await limiters[n % 2].acquire('boards.example.com', new AbortController().signal, { minGapMs: gap });
          await handle.release();
        } finally {
          time.done();
        }
      }),
    );
    const ordered = [...starts].sort((a, b) => a - b);
    expect(ordered).toEqual(Array.from({ length: workers }, (_, n) => n * gap));
    for (let n = 1; n < ordered.length; n += 1) expect(ordered[n] - ordered[n - 1]).toBeGreaterThanOrEqual(gap);
    expect(time.pending()).toBe(0);
  });

  test('two hosts raced across two pools keep separate gaps', async () => {
    const clock = fakeClock(T0);
    const time = virtualTime(clock, 6);
    const starts: { host: string; at: number }[] = [];
    const limiterOn = (target: pg.Pool, prefix: string) => {
      const inner = createPgPermitStore(target);
      return createHostPermits({
        store: {
          ...inner,
          tryAcquire: async (asked) => {
            const result = await inner.tryAcquire(asked);
            if (result.kind === 'acquired') starts.push({ host: asked.host, at: nowOf(asked.now).getTime() - T0.getTime() });
            return result;
          },
        },
        now: clock.now,
        sleep: time.sleep,
        newRequestId: sequentialIds(prefix),
        policy: makeEtiquettePolicy(),
      });
    };
    const limiters = [limiterOn(pool, 'a'), limiterOn(otherPool, 'b')];
    const hosts = ['a.example.com', 'b.example.com'];
    await Promise.all(
      Array.from({ length: 6 }, async (_, n) => {
        try {
          const handle = await limiters[n % 2].acquire(hosts[n % 2 === 0 ? 0 : 1], new AbortController().signal, { minGapMs: n % 2 === 0 ? 1_000 : 400 });
          await handle.release();
        } finally {
          time.done();
        }
      }),
    );
    const of = (host: string) => starts.filter((s) => s.host === host).map((s) => s.at).sort((a, b) => a - b);
    expect(of('a.example.com')).toEqual([0, 1_000, 2_000]);
    expect(of('b.example.com')).toEqual([0, 400, 800]);
  });
});

// D7c-1 (fix round): the clock is read AFTER the host's advisory lock, so a long wait for the lock
// cannot leave the gap computed from a stale instant. These tests hold the REAL lock from a third
// connection, move the injected clock while pool A waits for it, and release it.
describe('PermitStore on Postgres: the clock is read after the lock (D7c-1)', () => {
  const HOST = 'boards.example.com';
  const T0 = new Date('2026-12-22T10:00:00.000Z');
  const at = (ms: number) => new Date(T0.getTime() + ms);
  const request = (id: string) => ({ host: HOST, requestId: id, ttlMs: 60_000, maxPermits: 4 });

  /** Holds the host's advisory lock on its own connection, as another process in its transaction would. */
  async function holdLock() {
    const client = await pool.connect();
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [HOST]);
    return {
      async release() {
        await client.query('COMMIT');
        client.release();
      },
    };
  }
  /** Resolves once a backend is blocked on an advisory lock (the acquire we started is waiting for the holder). */
  const waitUntilBlocked = () =>
    vi.waitFor(async () => {
      const blocked = await pool.query(`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())`);
      expect(blocked.rows[0].n).toBeGreaterThan(0);
    });

  test('pool A waits on the lock, the clock moves a whole gap, the lock is released: A is granted at the NEW instant, so B finds the gap live', async () => {
    const clock = fakeClock(T0);
    const [a, b] = [createPgPermitStore(pool), createPgPermitStore(otherPool)];
    const lock = await holdLock();
    const granted = a.tryAcquire({ ...request('a1'), now: clock.now, minGapMs: 1_000 });
    await waitUntilBlocked();
    clock.advance(1_000);
    await lock.release();
    expect((await granted).kind).toBe('acquired');
    expect(await a.gapUntil(HOST, clock.now())).toEqual(at(2_000));
    expect(await b.tryAcquire({ ...request('b1'), now: clock.now, minGapMs: 1_000 })).toEqual({ kind: 'gap', until: at(2_000) });
  });

  test('end to end through guardedFetch on two pools: the clock moves while A waits for the lock, and the two fetch invocations are a whole gap apart', async () => {
    const clock = fakeClock(T0);
    const policy = makeEtiquettePolicy();
    const sleeper = manualSleeper(clock);
    const fetchStarts: number[] = [];
    let holdA: () => void = () => undefined;
    const inFlight = new Promise<void>((resolve) => {
      holdA = resolve;
    });
    const process = (target: pg.Pool, prefix: string, hold: boolean) => {
      const permits = createHostPermits({ store: createPgPermitStore(target), now: clock.now, sleep: sleeper, newRequestId: sequentialIds(prefix), policy });
      const ctx = fakeContext({
        clock,
        permits,
        robots: { check: async () => ({ kind: 'allowed', crawlDelaySeconds: 1 }) },
        fetch: async () => {
          fetchStarts.push(clock.now().getTime() - T0.getTime());
          if (hold) await inFlight; // A's request stays in flight while B asks
          return new Response('{}', { status: 200 });
        },
      });
      const deps: GuardDeps = { breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: sleeper, timeoutSignal: timeoutControl().timeoutSignal };
      return () => guardedFetch(ctx, fakeBoard({ host: HOST }), `https://${HOST}/jobs`, undefined, deps);
    };
    const runA = process(pool, 'a', true);
    const runB = process(otherPool, 'b', false);
    const lock = await holdLock();
    const first = runA();
    await waitUntilBlocked();
    clock.advance(1_000); // pool A has been waiting a whole gap for the lock
    await lock.release();
    await vi.waitFor(() => expect(fetchStarts).toEqual([1_000]));
    const second = runB();
    await flush(200);
    await vi.waitFor(() => expect(sleeper.pending()).toBe(1)); // B found A's gap live (it ends at 2 s) and waits for it
    expect(fetchStarts).toEqual([1_000]);
    await sleeper.tick();
    holdA();
    expect((await first).kind).toBe('response');
    expect((await second).kind).toBe('response');
    expect(fetchStarts).toEqual([1_000, 2_000]);
  });
});
