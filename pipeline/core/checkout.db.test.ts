// Row S241: the checkout helper against a REAL local PostgreSQL (npm run test:db): a backend killed with `pg_terminate_backend` (by a second connection, scoped to this test's own
// database) while a client is in use, while it is checked out and idle, while it sits idle in the pool, and while it is a script's bare client. The process must survive each
// one: an `uncaughtException` probe is installed for the whole file and must stay empty. What this does NOT prove: the behaviour of Neon's own proxy or pooler on a restart.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { backendPid, probeUncaught, terminateBackend, waitingBackend } from '../../db/testing/killBackend.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler, connectionErrorStats, resetConnectionErrorStats, watchClient, withClient } from './checkout.ts';

let db: TestDatabase;
let admin: pg.Client;
let pool: pg.Pool;
let probe: ReturnType<typeof probeUncaught>;

beforeAll(async () => {
  db = await createTestDatabase();
  admin = await db.connect();
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(() => {
  resetConnectionErrorStats();
  pool = attachPoolErrorHandler(new pg.Pool({ connectionString: db.url, max: 4 }));
  probe = probeUncaught();
});
afterEach(async () => {
  probe.stop();
  await pool.end().catch(() => undefined);
});

/** `pg.Pool.connect` is overloaded, so the client type is named here. */
const use = <T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> => withClient<pg.PoolClient, T>(pool, work);
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 100));

describe('a backend killed under a checked-out client is a failed query, never an uncaught exception', () => {
  test('in the middle of a statement: the work rejects, the connection is destroyed, the pool works afterwards', async () => {
    const running = use(async (client) => {
      const pending = client.query('SELECT pg_sleep(30)');
      pending.catch(() => undefined);
      return pending;
    });
    running.catch(() => undefined);
    // the victim is the pool backend that runs pg_sleep: find it, then kill it
    let pid = 0;
    for (let attempt = 0; attempt < 2000 && pid === 0; attempt += 1) {
      const rows = (await admin.query(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND query LIKE 'SELECT pg_sleep%' AND pid <> pg_backend_pid()`)).rows;
      if (rows[0] !== undefined) pid = Number(rows[0].pid);
      else await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(pid).not.toBe(0);
    await terminateBackend(admin, pid);
    await expect(running).rejects.toBeInstanceOf(Error);
    await settle();
    expect(probe.errors).toEqual([]);
    expect(pool.totalCount).toBe(0); // the dead client was destroyed, not returned
    expect((await use((client) => client.query('SELECT 1 AS one'))).rows[0].one).toBe(1);
  });

  test('between statements (checked out and idle): the next statement rejects, the client is destroyed', async () => {
    await expect(
      use(async (client) => {
        await client.query('BEGIN');
        await terminateBackend(admin, await backendPid(client));
        await client.query('SELECT 1');
      }),
    ).rejects.toBeInstanceOf(Error);
    await settle();
    expect(probe.errors).toEqual([]);
    expect(pool.totalCount).toBe(0);
    expect(connectionErrorStats().client).toBeGreaterThanOrEqual(1);
  });

  test('while it waits for a lock: the waiter\'s statement rejects and the holder is untouched', async () => {
    const holder = await db.connect();
    await holder.query('CREATE TABLE IF NOT EXISTS kill_lock (id int PRIMARY KEY)');
    await holder.query('INSERT INTO kill_lock VALUES (1) ON CONFLICT DO NOTHING');
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM kill_lock WHERE id = 1 FOR UPDATE');
    const waiting = use((client) => client.query('SELECT 1 FROM kill_lock WHERE id = 1 FOR UPDATE'));
    waiting.catch(() => undefined);
    await terminateBackend(admin, await waitingBackend(admin));
    await expect(waiting).rejects.toBeInstanceOf(Error);
    await settle();
    expect(probe.errors).toEqual([]);
    expect((await holder.query('SELECT 1 AS one')).rows[0].one).toBe(1);
    await holder.query('ROLLBACK');
  });

  test('the process-wide listener count stays flat over many kills and clean checkouts', async () => {
    const before = pool.listenerCount('error');
    for (let index = 0; index < 5; index += 1) {
      await use(async (client) => {
        await terminateBackend(admin, await backendPid(client));
        await client.query('SELECT 1');
      }).catch(() => undefined);
      await use((client) => client.query('SELECT 1'));
    }
    await settle();
    expect(probe.errors).toEqual([]);
    expect(pool.listenerCount('error')).toBe(before);
  });
});

describe('the idle and bare cases', () => {
  test('an idle client of the pool whose backend dies is a recorded pool error, not a crash', async () => {
    const pid = await use((client) => backendPid(client));
    expect(pool.idleCount).toBe(1);
    await terminateBackend(admin, pid);
    await settle();
    expect(probe.errors).toEqual([]);
    expect(connectionErrorStats().pool).toBe(1);
    expect(pool.idleCount).toBe(0); // pg-pool removed it
    expect((await use((client) => client.query('SELECT 1 AS one'))).rows[0].one).toBe(1);
  });

  test('a bare client whose backend dies is recorded, and its next query rejects into the caller\'s own error path', async () => {
    const client = new pg.Client({ connectionString: db.url });
    const watch = watchClient(client);
    await client.connect();
    await terminateBackend(admin, await backendPid(client));
    await settle();
    expect(probe.errors).toEqual([]);
    expect(watch.error).toBeInstanceOf(Error);
    expect(connectionErrorStats().client).toBeGreaterThanOrEqual(1);
    await expect(client.query('SELECT 1')).rejects.toBeInstanceOf(Error);
    await client.end().catch(() => undefined);
  });
});
