// Row D15a fix round (D15a-3): the `inTransaction` hook of `commitObservation` and `postingsChanged`, on a REAL local PostgreSQL. A duty that must be durable WITH an observation runs
// inside its transaction, only when a posting changed, and commits or rolls back with it. Instants are fixed values; the lease is taken with plain SQL.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { makePosting } from '../core/fixtures/postings.ts';
import { commitObservation } from './commitObservation.ts';
import { at, buildCommitInput, httpError, LEASE_OWNER, LEASE_TOKEN, ok, rawRange } from './testing/fixtures.ts';
import type { CommitClient, CommitInput, CommitPool, CommitResult } from './types.ts';

let db: TestDatabase;
let pool: pg.Pool;
let session: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
});
afterAll(async () => {
  await pool?.end();
  await db?.drop();
});
beforeEach(async () => {
  await session.query('TRUNCATE company_cluster_state, postings, fetches, boards, companies RESTART IDENTITY CASCADE');
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'toy', 'acme', 'boards.example.com', 'active', '2026-12-01T00:00:00Z')`);
  polls = 100;
});
afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

let polls = 100;
const connection: CommitPool = {
  async connect(): Promise<CommitClient> {
    const client = await pool.connect();
    return { query: async (text, values) => (await client.query(text, values)) as never, release: (destroy) => client.release(destroy) };
  },
};
const claim = () => session.query(`UPDATE boards SET lease_owner = $1, lease_token = $2::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = 1`, [LEASE_OWNER, LEASE_TOKEN]);
const MARK = `INSERT INTO company_cluster_state (company_id, retry_marked_at, retry_reason) VALUES (1, clock_timestamp(), 'pending') ON CONFLICT (company_id) DO UPDATE SET retry_marked_at = clock_timestamp(), retry_reason = 'pending'`;
const marks = async () => (await session.query(`SELECT retry_reason FROM company_cluster_state`)).rows;

/** One commit of `raw` at hour `hours` with a hook that records that it ran and writes the cluster mark. */
async function commit(raw: Parameters<typeof ok>[0], hours: number, extra: Partial<CommitInput> = {}): Promise<{ result: CommitResult; ran: number }> {
  await claim();
  let ran = 0;
  const input = buildCommitInput({ result: ok(raw), poll: (polls += 1), observedAt: at(hours) });
  const result = await commitObservation(connection, {
    ...input,
    inTransaction: async (tx) => {
      ran += 1;
      await tx.query(MARK);
    },
    ...extra,
  });
  return { result, ran };
}

describe('inTransaction and postingsChanged (D15a-3)', () => {
  test('a poll that inserts postings runs the hook once, inside the transaction: its write is durable with the observation', async () => {
    const { result, ran } = await commit(rawRange(1, 3), 0);
    expect(result).toMatchObject({ status: 'committed', postingsChanged: true });
    expect(ran).toBe(1);
    expect(await marks()).toEqual([{ retry_reason: 'pending' }]);
  });

  test('a replay with a NEW poll id and identical content refreshes receipts only: postingsChanged is false and the hook never runs', async () => {
    await commit(rawRange(1, 3), 0);
    await session.query(`DELETE FROM company_cluster_state`);
    const before = (await session.query(`SELECT id, xmin::text AS xmin FROM postings ORDER BY id`)).rows;
    const { result, ran } = await commit(rawRange(1, 3), 2);
    expect(result).toMatchObject({ status: 'committed', postingsChanged: false, lifecycle: { updated: 3 } }); // the receipts (`last_seen_at`) moved, nothing else
    expect(ran).toBe(0);
    expect(await marks()).toEqual([]);
    expect((await session.query(`SELECT count(*)::int AS n FROM postings WHERE last_seen_at = $1`, [at(2)])).rows).toEqual([{ n: 3 }]);
    expect(before).toHaveLength(3);
  });

  test.each([
    ['a title change', (n: number) => makePosting(n, { titleRaw: `Changed title ${n}` })],
    ['an apply link change (the Checker\'s cluster case)', (n: number) => makePosting(n, { applyUrl: `https://boards.example.com/acme/jobs/${n}/apply-v2` })],
    ['a location change', (n: number) => makePosting(n, { locationRaw: 'Lisbon, Portugal' })],
    ['a workplace change', (n: number) => makePosting(n, { workplaceRaw: 'remote' })],
    ['a requisition id change (outside the hash)', (n: number) => makePosting(n, { requisitionId: 'REQ-77' })],
  ])('%s of one posting is a change: the hook runs', async (_name, edit) => {
    await commit(rawRange(1, 3), 0);
    await session.query(`DELETE FROM company_cluster_state`);
    const { result, ran } = await commit([makePosting(1), edit(2), makePosting(3)], 2);
    expect(result).toMatchObject({ status: 'committed', postingsChanged: true });
    expect(ran).toBe(1);
    expect(await marks()).toEqual([{ retry_reason: 'pending' }]);
  });

  test('a lifecycle event is a change: a miss (open to missing) and a reopening each run the hook', async () => {
    await commit(rawRange(1, 3), 0);
    await session.query(`DELETE FROM company_cluster_state`);
    expect((await commit(rawRange(1, 2), 2)).ran).toBe(1); // posting 3 missing
    await session.query(`DELETE FROM company_cluster_state`);
    expect((await commit(rawRange(1, 3), 4)).ran).toBe(1); // posting 3 reopened
  });

  test('failed, not_found and aborted observations change no posting: no hook', async () => {
    await commit(rawRange(1, 3), 0);
    await session.query(`DELETE FROM company_cluster_state`);
    await claim();
    for (const result of [httpError(500), httpError(404, { definitiveNotFound: true }), { kind: 'aborted' } as const]) {
      let ran = 0;
      await claim();
      const outcome = await commitObservation(connection, { ...buildCommitInput({ result, poll: (polls += 1), observedAt: at(3) }), inTransaction: async () => void (ran += 1) });
      expect(outcome).toMatchObject({ status: 'committed', postingsChanged: false });
      expect(ran).toBe(0);
    }
  });

  test('a hook that throws rolls the WHOLE observation back: no posting, no fetch row, no mark, the lease still held and the same poll can be applied again', async () => {
    await claim();
    const input = buildCommitInput({ result: ok(rawRange(1, 3)), poll: 500, observedAt: at(0) });
    await expect(commitObservation(connection, { ...input, inTransaction: async (tx) => { await tx.query(MARK); throw new Error('the mark failed'); } })).rejects.toThrow('the mark failed');
    expect((await session.query(`SELECT count(*)::int AS n FROM postings`)).rows).toEqual([{ n: 0 }]);
    expect((await session.query(`SELECT count(*)::int AS n FROM fetches`)).rows).toEqual([{ n: 0 }]);
    expect(await marks()).toEqual([]);
    expect((await session.query(`SELECT lease_owner FROM boards`)).rows).toEqual([{ lease_owner: LEASE_OWNER }]);
    expect(await commitObservation(connection, input)).toMatchObject({ status: 'committed', postingsChanged: true });
  });

  test('a stale lease and an already-applied poll never run the hook (it runs only after the fence and the observation key)', async () => {
    let ran = 0;
    const hook = async () => void (ran += 1);
    const input = buildCommitInput({ result: ok(rawRange(1, 2)), poll: 600, observedAt: at(0) });
    await session.query(`UPDATE boards SET lease_owner = 'someone-else', lease_token = gen_random_uuid(), lease_until = clock_timestamp() + interval '30 minutes' WHERE id = 1`);
    expect(await commitObservation(connection, { ...input, inTransaction: hook })).toEqual({ status: 'stale_lease' });
    await claim();
    expect(await commitObservation(connection, { ...input, inTransaction: hook })).toMatchObject({ status: 'committed' });
    expect(ran).toBe(1);
    await claim();
    expect(await commitObservation(connection, { ...input, inTransaction: hook })).toEqual({ status: 'already_applied' });
    expect(ran).toBe(1);
  });
});
