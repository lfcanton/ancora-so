// Row D3a: the Postgres `PermitStore` on the existing `host_permits` table, on a REAL local
// PostgreSQL (npm run test:db). The shared contract suite runs first; then what only Postgres
// can show: the advisory lock across pools (two "processes"), time that comes from the
// injected clock and never from the database, and a failed statement that leaves nothing held.

import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { createPgPermitStore } from './pgPermitStore.ts';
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
});
