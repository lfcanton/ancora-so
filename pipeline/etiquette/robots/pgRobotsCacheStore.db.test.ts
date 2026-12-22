// Row D3b: the Postgres `RobotsCacheStore` on the `robots_cache` table (migration 0004), on a REAL
// local PostgreSQL (npm run test:db). The shared contract suite runs first; then what only Postgres
// can show: the table's own check constraints (the last line of defence behind the store's
// checks), the upsert on the host key across two pools (two "processes"), and that the store reads
// no clock: a database row written in 2020 reads back as written.

import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../../db/migrate.ts';
import { createTestDatabase, failure, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import { describeRobotsCacheStoreContract } from '../testing/robotsCacheStoreContract.ts';
import { createPgRobotsCacheStore } from './pgRobotsCacheStore.ts';

let db: TestDatabase;
let pool: pg.Pool;
let otherPool: pg.Pool;

beforeAll(async () => {
  db = await createTestDatabase();
  const client = await db.connect();
  await migrateTo(client, 'latest');
  pool = new pg.Pool({ connectionString: db.url, max: 8 });
  otherPool = new pg.Pool({ connectionString: db.url, max: 8 });
});

afterAll(async () => {
  await Promise.allSettled([pool?.end(), otherPool?.end()]);
  await db?.drop();
});

beforeEach(async () => {
  await pool.query('TRUNCATE robots_cache');
});

describeRobotsCacheStoreContract('Postgres (robots_cache)', async () => {
  await pool.query('TRUNCATE robots_cache');
  return { store: createPgRobotsCacheStore(pool) };
});

describe('RobotsCacheStore on Postgres: what only Postgres shows', () => {
  const T0 = new Date('2026-12-22T10:00:00.000Z');
  const entry = (host: string, over: Partial<{ body: string | null; httpStatus: number | null }> = {}) => ({
    host,
    fetchedAt: T0,
    expiresAt: new Date(T0.getTime() + 24 * 3_600_000),
    httpStatus: 200,
    body: 'User-agent: *\n',
    ...over,
  });

  test('a put is one row per host, however many writes', async () => {
    const store = createPgRobotsCacheStore(pool);
    for (let n = 0; n < 5; n += 1) await store.put('boards.example.com', entry('boards.example.com', { body: `# ${n}\n` }));
    expect((await pool.query('SELECT count(*)::int AS n FROM robots_cache')).rows[0].n).toBe(1);
    expect((await store.get('boards.example.com'))?.body).toBe('# 4\n');
  });

  test('two pools write one host at once: still one row, and it is one of the two whole', async () => {
    const stores = [createPgRobotsCacheStore(pool), createPgRobotsCacheStore(otherPool)];
    await Promise.all(Array.from({ length: 20 }, (_, n) => stores[n % 2].put('boards.example.com', entry('boards.example.com', { body: `# ${n}\n`, httpStatus: 200 + (n % 2) }))));
    expect((await pool.query('SELECT count(*)::int AS n FROM robots_cache')).rows[0].n).toBe(1);
    const row = await stores[1].get('boards.example.com');
    expect(row?.body).toMatch(/^# \d+\n$/);
  });

  test('what one pool stores the other reads', async () => {
    await createPgRobotsCacheStore(pool).put('boards.example.com', entry('boards.example.com'));
    expect(await createPgRobotsCacheStore(otherPool).get('boards.example.com')).toEqual(entry('boards.example.com'));
  });

  test('the store reads no clock: dates from 2020 and 2100 come back as written', async () => {
    const store = createPgRobotsCacheStore(pool);
    for (const year of [2020, 2100]) {
      const fetchedAt = new Date(`${year}-01-01T00:00:00.000Z`);
      await store.put('boards.example.com', { ...entry('boards.example.com'), fetchedAt, expiresAt: new Date(fetchedAt.getTime() + 1_000) });
      expect(await store.get('boards.example.com')).toMatchObject({ fetchedAt, expiresAt: new Date(fetchedAt.getTime() + 1_000) });
    }
  });

  test('the table itself refuses what the store would refuse (a row written some other way)', async () => {
    const insert = (host: string, fetched: string, expires: string, status: number | null, body: string | null) =>
      pool.query('INSERT INTO robots_cache (host, fetched_at, expires_at, http_status, body) VALUES ($1, $2, $3, $4, $5)', [host, fetched, expires, status, body]);
    expect((await failure(insert('Upper.example.com', '2026-12-22T00:00:00Z', '2026-12-23T00:00:00Z', 200, null))).constraint).toBe('robots_cache_host_check');
    expect((await failure(insert('', '2026-12-22T00:00:00Z', '2026-12-23T00:00:00Z', 200, null))).constraint).toBe('robots_cache_host_check');
    expect((await failure(insert('a.example.com', '2026-12-22T00:00:00Z', '2026-12-22T00:00:00Z', 200, null))).constraint).toBe('robots_cache_expiry_check');
    expect((await failure(insert('a.example.com', '2026-12-22T00:00:00Z', '2026-12-23T00:00:00Z', 99, null))).constraint).toBe('robots_cache_http_status_check');
    expect((await failure(insert('a.example.com', '2026-12-22T00:00:00Z', '2026-12-23T00:00:00Z', 200, 'x'.repeat(524_289)))).constraint).toBe('robots_cache_body_check');
    expect((await pool.query('SELECT count(*)::int AS n FROM robots_cache')).rows[0].n).toBe(0);
  });

  test('a body with a NUL character cannot be stored (Postgres text): the gate strips it first', async () => {
    const store = createPgRobotsCacheStore(pool);
    await expect(store.put('boards.example.com', entry('boards.example.com', { body: 'a\u0000b' }))).rejects.toThrow();
  });

  test('the table has the columns and the index of the schema', async () => {
    const columns = await pool.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'robots_cache' ORDER BY ordinal_position`);
    expect(columns.rows.map((row) => row.column_name)).toEqual(['host', 'fetched_at', 'expires_at', 'http_status', 'body']);
    const indexes = await pool.query(`SELECT indexname FROM pg_indexes WHERE tablename = 'robots_cache' ORDER BY indexname`);
    expect(indexes.rows.map((row) => row.indexname)).toEqual(['robots_cache_expires_at_idx', 'robots_cache_pkey']);
  });
});
