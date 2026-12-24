// Row S241 (backlog 241): a backend killed while `claimBoards` or `releaseLease` has its connection checked out, on a REAL local PostgreSQL (npm run test:db). The claim rejects with
// the error of the statement that was running, no lease is half-written (the claim is one transaction), the dead connection is destroyed, the process survives and the pool works
// afterwards. The backend is killed by a SECOND connection (`pg_terminate_backend`, own database only). Not proven here: Neon's own proxy and pooler.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { killOnStatement, probeUncaught, terminateBackend, waitingBackend } from '../../db/testing/killBackend.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler, connectionErrorStats, resetConnectionErrorStats } from '../core/checkout.ts';
import { claimBoards } from './claimBoards.ts';
import { makeClaimPolicy } from './policy.ts';
import { releaseLease, releaseRunLeases } from './releaseLease.ts';
import { insertBoard, lateBoard, leaseOf, mutableClock, resetTables, T0, HOUR } from './testing/support.ts';

let db: TestDatabase;
let pool: pg.Pool;
let session: pg.Client;
const clock = mutableClock();

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  pool = attachPoolErrorHandler(new pg.Pool({ connectionString: db.url, max: 4 })); // the CLIs attach it too: a dead client's late `error` reaches the pool's idle listener
});
afterAll(async () => {
  await pool?.end();
  await db?.drop();
});
beforeEach(async () => {
  resetConnectionErrorStats();
  await resetTables(session);
  clock.set(T0);
});
afterEach(() => {
  expect(pool.waitingCount).toBe(0);
});

const claimWith = (target: Pick<pg.Pool, 'connect'>, runId: string) => claimBoards(target, { runId, shardIndex: 0, maxBoards: 10, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: clock.read });
const wait = () => new Promise((resolve) => setTimeout(resolve, 100));
const leased = async () => Number((await session.query(`SELECT count(*)::int AS n FROM boards WHERE lease_token IS NOT NULL`)).rows[0].n);

describe('claimBoards: a backend killed mid-transaction', () => {
  test.each([
    ['before the lease update', (text: string) => /^\s*UPDATE boards/.test(text)],
    ['before the commit', (text: string) => text === 'COMMIT'],
  ])('%s: it rejects, no lease is written, the process survives, the pool works afterwards', async (_name, match) => {
    for (const id of [1, 2, 3]) await insertBoard(session, lateBoard(id, 'active', 2 * HOUR));
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(pool, session, match);
      await expect(claimWith(killing, 'run-killed')).rejects.toBeInstanceOf(Error);
      expect(killing.killed).toBe(1);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(await leased()).toBe(0);
      expect(connectionErrorStats().client).toBeGreaterThanOrEqual(1);
      expect(pool.idleCount).toBe(pool.totalCount);
      const again = await claimWith(pool, 'run-again');
      expect(again.map((board) => board.id).sort()).toEqual([1, 2, 3]);
    } finally {
      probe.stop();
    }
  });
});

describe('releaseLease and releaseRunLeases: a backend killed under the statement', () => {
  const token = '00000000-0000-4000-8000-000000000001';
  beforeEach(async () => {
    await insertBoard(session, lateBoard(1, 'active', 2 * HOUR, T0, { leaseOwner: 'run-1', leaseToken: token, leaseUntil: new Date(T0.getTime() + 30 * 60_000) }));
  });

  test('releaseLease killed while it waits for the board row: it rejects, the lease stays, the pool works afterwards', async () => {
    const holder = await db.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM boards WHERE id = 1 FOR UPDATE');
    const probe = probeUncaught();
    try {
      const pending = releaseLease(pool, { boardId: 1, token });
      pending.catch(() => undefined);
      await terminateBackend(session, await waitingBackend(session));
      await expect(pending).rejects.toBeInstanceOf(Error);
      await wait();
      expect(probe.errors).toEqual([]);
      await holder.query('ROLLBACK');
      expect((await leaseOf(session, 1)).token).toBe(token);
      expect(await releaseLease(pool, { boardId: 1, token })).toBe(true);
    } finally {
      probe.stop();
      await holder.query('ROLLBACK').catch(() => undefined);
    }
  });

  test('releaseRunLeases killed between checkout and statement: it rejects, the process survives, a retry frees the lease', async () => {
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(pool, session, (text) => /^UPDATE boards SET/.test(text));
      await expect(releaseRunLeases(killing, { runId: 'run-1', tokens: [token] })).rejects.toBeInstanceOf(Error);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(pool.idleCount).toBe(pool.totalCount);
      expect((await leaseOf(session, 1)).token).toBe(token);
      expect(await releaseRunLeases(pool, { runId: 'run-1', tokens: [token] })).toBe(1);
    } finally {
      probe.stop();
    }
  });
});
