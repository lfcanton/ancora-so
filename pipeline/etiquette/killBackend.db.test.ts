// Row S241 (backlog 241): a backend killed while the Postgres permit store holds a connection across the statements of one `tryAcquire` or `park` (BEGIN, the per-host advisory
// lock, the reads and writes, COMMIT), on a REAL local PostgreSQL (npm run test:db). The call rejects with the error of the statement that was running, no permit row is written, the
// advisory lock goes with the dead backend, the connection is destroyed, the process survives and the pool works afterwards. The backend is killed by a SECOND connection
// (`pg_terminate_backend`, own database only). Not proven here: Neon's own proxy and pooler.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { killOnStatement, probeUncaught, terminateBackend, waitingBackend } from '../../db/testing/killBackend.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler, connectionErrorStats, resetConnectionErrorStats } from '../core/checkout.ts';
import { createPgPermitStore } from './pgPermitStore.ts';

let db: TestDatabase;
let pool: pg.Pool;
let session: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  pool = attachPoolErrorHandler(new pg.Pool({ connectionString: db.url, max: 6 })); // the CLIs attach it too: a dead client's late `error` reaches the pool's idle listener
});
afterAll(async () => {
  await pool?.end();
  await db?.drop();
});
beforeEach(async () => {
  resetConnectionErrorStats();
  await session.query('TRUNCATE host_permits');
});
afterEach(() => {
  expect(pool.waitingCount).toBe(0);
});

const NOW = new Date('2026-12-22T10:00:00.000Z');
const request = (requestId: string) => ({ host: 'boards.example.com', requestId, now: NOW, ttlMs: 60_000, maxPermits: 4 });
const rows = async () => Number((await session.query('SELECT count(*)::int AS n FROM host_permits')).rows[0].n);
const wait = () => new Promise((resolve) => setTimeout(resolve, 100));

describe('the permit store: a backend killed while it holds the host lock', () => {
  test.each([
    ['right after BEGIN, before the advisory lock', (text: string) => text.startsWith('SELECT pg_advisory_xact_lock')],
    ['before the permit insert', (text: string) => /^INSERT INTO host_permits/.test(text)],
    ['before COMMIT', (text: string) => text === 'COMMIT'],
  ])('tryAcquire killed %s: it rejects, no row is written, the pool works afterwards', async (_name, match) => {
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(pool, session, match);
      await expect(createPgPermitStore(killing).tryAcquire(request('req-1'))).rejects.toBeInstanceOf(Error);
      expect(killing.killed).toBe(1);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(await rows()).toBe(0);
      expect(connectionErrorStats().client).toBeGreaterThanOrEqual(1);
      expect(pool.idleCount).toBe(pool.totalCount);
      // the advisory lock died with the backend: the same host is acquirable at once
      expect(await createPgPermitStore(pool).tryAcquire(request('req-2'))).toMatchObject({ kind: 'acquired' });
      expect(await rows()).toBe(1);
    } finally {
      probe.stop();
    }
  });

  test('park killed before its insert: it rejects and writes nothing', async () => {
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(pool, session, (text) => /^\s*INSERT INTO host_permits/.test(text));
      await expect(createPgPermitStore(killing).park('boards.example.com', new Date(NOW.getTime() + 60_000), NOW)).rejects.toBeInstanceOf(Error);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(await rows()).toBe(0);
    } finally {
      probe.stop();
    }
  });

  test('a waiter on the host lock killed while it waits: it rejects, the holder keeps its lock and its permit', async () => {
    const holder = await db.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['boards.example.com']);
    const probe = probeUncaught();
    try {
      const pending = createPgPermitStore(pool).tryAcquire(request('req-waiter'));
      pending.catch(() => undefined);
      await terminateBackend(session, await waitingBackend(session));
      await expect(pending).rejects.toBeInstanceOf(Error);
      await wait();
      expect(probe.errors).toEqual([]);
      expect((await holder.query('SELECT 1 AS one')).rows[0].one).toBe(1);
      await holder.query('ROLLBACK');
      expect(await createPgPermitStore(pool).tryAcquire(request('req-after'))).toMatchObject({ kind: 'acquired' });
    } finally {
      probe.stop();
      await holder.query('ROLLBACK').catch(() => undefined);
    }
  });
});
