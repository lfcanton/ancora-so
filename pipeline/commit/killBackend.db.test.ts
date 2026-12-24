// Row S241 (backlog 241): a backend killed while `commitObservation` has its connection checked out, on a REAL local PostgreSQL (npm run test:db). pg-pool removes its own `error`
// listener while a client is checked out, so before the shared checkout helper this was an uncaught exception that crashed the process. Now the commit rejects with the error of the
// statement that was running, nothing is half-committed, the lease stays held, the dead connection is destroyed and the pool is usable afterwards. The backend is killed by a SECOND
// connection (`pg_terminate_backend`, own database only) between two statements of the transaction. Not proven here: Neon's own proxy and pooler.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { killOnStatement, probeUncaught } from '../../db/testing/killBackend.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { attachPoolErrorHandler, connectionErrorStats, resetConnectionErrorStats } from '../core/checkout.ts';
import { commitObservation } from './commitObservation.ts';
import { at, buildCommitInput, LEASE_OWNER, LEASE_TOKEN, ok, rawRange } from './testing/fixtures.ts';

let db: TestDatabase;
let pool: pg.Pool;
let session: pg.Client;
let polls = 100;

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
  await session.query('TRUNCATE company_cluster_state, postings, fetches, boards, companies RESTART IDENTITY CASCADE');
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'toy', 'acme', 'boards.example.com', 'active', '2026-12-01T00:00:00Z')`);
  await session.query(`UPDATE boards SET lease_owner = $1, lease_token = $2::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = 1`, [LEASE_OWNER, LEASE_TOKEN]);
});
afterEach(() => {
  expect(pool.waitingCount).toBe(0);
});

const input = () => buildCommitInput({ result: ok(rawRange(1, 3)), poll: (polls += 1), observedAt: at(0) });
const counts = async () => (await session.query(`SELECT (SELECT count(*)::int FROM postings) AS postings, (SELECT count(*)::int FROM fetches) AS fetches, (SELECT lease_token::text FROM boards WHERE id = 1) AS lease`)).rows[0];

describe('a backend killed mid-transaction', () => {
  test.each([
    ['before the posting writes', (text: string) => /^INSERT INTO postings/.test(text)],
    ['before the fetch row', (text: string) => /^INSERT INTO fetches/.test(text)],
    ['before the commit itself', (text: string) => text === 'COMMIT'],
  ])('%s: the commit rejects, nothing is half-committed, the lease is kept, the process survives and the pool works afterwards', async (_name, match) => {
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(pool, session, match);
      await expect(commitObservation(killing, input())).rejects.toBeInstanceOf(Error);
      expect(killing.killed).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(probe.errors).toEqual([]);
      expect(await counts()).toEqual({ postings: 0, fetches: 0, lease: LEASE_TOKEN }); // rolled back by the backend's death: not one row, the lease still the claimer's
      expect(connectionErrorStats().client).toBeGreaterThanOrEqual(1); // the dead connection's `error` was recorded, not thrown
      expect(pool.idleCount).toBe(pool.totalCount); // the dead client was destroyed, not left checked out
      // the same pool commits the same board afterwards
      const again = await commitObservation(pool, input());
      expect(again).toMatchObject({ status: 'committed' });
      expect(await counts()).toMatchObject({ postings: 3, fetches: 1, lease: null });
    } finally {
      probe.stop();
    }
  });
});
