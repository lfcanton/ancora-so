// Row D9b, D9b-4: a recompute and a REAL `commitObservation` on two connections, in both start orders. The Checker reproduced a
// deadlock (40P01): the commit reopened a closed row in its content UPDATE and needed another row for its presence UPDATE, while
// the recompute had written that other row and needed the committed closed row to clear its key. Recompute now locks the rows it
// writes with ONE `FOR NO KEY UPDATE SKIP LOCKED` statement and never waits for a row lock, so it can neither be the victim nor
// the cause. The interleavings are made with gates on the statements (promises), never with a sleep.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { commitObservation } from '../commit/commitObservation.ts';
import { at, buildCommitInput, LEASE_OWNER, ok, rawRange, uuid } from '../commit/testing/fixtures.ts';
import type { CommitClient, CommitPool, CommitResult } from '../commit/types.ts';
import { recomputeCompanyClusters } from './recompute.ts';
import { readKeys } from './testing/support.ts';

let db: TestDatabase;
let session: pg.Client;
let pool: pg.Pool;
let poll = 100;
let token = 9000;

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  pool = new pg.Pool({ connectionString: db.url, max: 6 });
});

afterAll(async () => {
  await pool?.end();
  await session?.end();
  await db?.drop();
});

beforeEach(async () => {
  await session.query('TRUNCATE postings, fetches, boards, companies, role_taxonomy RESTART IDENTITY CASCADE');
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
  await session.query(
    `INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'toy', 'acme', 'boards.example.com', 'active', '2026-12-01T00:00:00Z')`,
  );
  poll = 100;
  token = 9000;
});

afterEach(() => {
  // No commit may leave a connection checked out.
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

/** A gate: `reached` resolves when the instrumented statement has run, and the statement's caller then waits for `open()`. */
function gate() {
  let open!: () => void;
  let reach!: () => void;
  const opened = new Promise<void>((resolve) => (open = resolve));
  const reached = new Promise<void>((resolve) => (reach = resolve));
  return { open, opened, reach, reached };
}
type Gate = ReturnType<typeof gate>;

/** A commit pool whose first statement matching `after` completes, then waits for the gate (the connection keeps its locks). */
function gatedPool(after: RegExp | null, g: Gate | null): CommitPool {
  let fired = false;
  return {
    async connect(): Promise<CommitClient> {
      const client = await pool.connect();
      return {
        async query(text, values) {
          const result = (await client.query(text, values)) as never;
          if (g !== null && after !== null && !fired && after.test(text)) {
            fired = true;
            g.reach();
            await g.opened;
          }
          return result;
        },
        release(destroy) {
          client.release(destroy);
        },
      };
    },
  };
}

/** One commit the way D15a will call it: lease by SQL, the real classification and normalisation. */
async function commit(hours: number, count: number, via: CommitPool = gatedPool(null, null)): Promise<CommitResult> {
  const board = (await session.query('SELECT last_job_count, consecutive_failures FROM boards WHERE id = 1')).rows[0];
  token += 1;
  poll += 1;
  await session.query(`UPDATE boards SET lease_owner = $1, lease_token = $2::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = 1`, [LEASE_OWNER, uuid(token)]);
  const input = buildCommitInput({
    result: ok(rawRange(1, count)),
    lastJobCount: board.last_job_count as number | null,
    consecutiveFailures: board.consecutive_failures as number,
    possiblyInScopeSeen: true,
    leaseToken: uuid(token),
    poll,
    observedAt: at(hours),
  });
  return commitObservation(via, input);
}

/** Six postings; 5 and 6 then close through two real commits that list only 1 to 4 (as the commit's own tests do). Stale keys stay on 5 and 6. */
async function seedWithClosedRows(): Promise<void> {
  expect(await commit(-1, 6)).toMatchObject({ status: 'committed', outcome: 'healthy' });
  for (const hours of [0, 2]) expect(await commit(hours, 4)).toMatchObject({ status: 'committed' });
  expect((await session.query(`SELECT id::text AS id FROM postings WHERE lifecycle = 'closed' ORDER BY id`)).rows.map((row) => row.id)).toEqual(['5', '6']);
  await session.query(`UPDATE postings SET cluster_key = 'cold' || id WHERE id IN (5, 6)`);
}

const EXPECTED = { 1: 'c1', 2: 'c2', 3: 'c3', 4: 'c4', 5: 'c5', 6: 'c6' };

describe('D9b-4: a real commit and a recompute never deadlock, in either start order', () => {
  test('the commit starts first: it holds the closed rows it reopens while the recompute runs; the recompute skips them and finishes', async () => {
    await seedWithClosedRows();
    const commitGate = gate();
    const recomputer = await db.connect();
    try {
      await recomputer.query(`SET lock_timeout = '3s'`);
      // The commit's first posting UPDATE reopens rows 5 and 6 (content); it then waits at the gate, holding their locks.
      const committing = commit(4, 6, gatedPool(/^UPDATE postings AS p/, commitGate));
      await commitGate.reached;
      let recomputed: Awaited<ReturnType<typeof recomputeCompanyClusters>>;
      try {
        recomputed = await recomputeCompanyClusters(recomputer, 1);
      } finally {
        commitGate.open();
      }
      // Rows 1 to 4 were written; rows 5 and 6 (held) were skipped, with their old key.
      expect(recomputed).toEqual({ postings: 4, clusters: 4, merged: 0, changed: 4, deferred: 2 });
      const done = await committing;
      expect(done).toMatchObject({ status: 'committed', outcome: 'healthy' });
      expect(await readKeys(session)).toMatchObject({ 1: 'c1', 2: 'c2', 3: 'c3', 4: 'c4' });
      // D15a retries a recompute whose result has deferred > 0.
      const retry = await recomputeCompanyClusters(recomputer, 1);
      expect(retry).toMatchObject({ postings: 6, changed: 2, deferred: 0 });
      expect(await readKeys(session)).toEqual(EXPECTED);
      expect(await recomputeCompanyClusters(recomputer, 1)).toMatchObject({ changed: 0, deferred: 0 });
    } finally {
      commitGate.open();
      await recomputer.end();
    }
  });

  test('the recompute starts first: it holds its rows between its statements; the commit waits for it and both finish', async () => {
    await seedWithClosedRows();
    const recomputeGate = gate();
    const gatedClient = await db.connect();
    const gated = {
      async query(text: string, values?: unknown[]) {
        const result = await gatedClient.query(text, values);
        // after the keys of the live rows are written, before the closed keys are cleared: the recompute holds every row it needs
        if (/UPDATE postings p SET cluster_key = v\.key/.test(text)) {
          recomputeGate.reach();
          await recomputeGate.opened;
        }
        return result;
      },
    };
    try {
      await gatedClient.query(`SET lock_timeout = '10s'`);
      const recomputing = recomputeCompanyClusters(gated, 1);
      await recomputeGate.reached;
      // The commit now reopens rows 5 and 6 and presences rows 1 to 4: every one of those rows is held by the recompute.
      const committing = commit(4, 6);
      recomputeGate.open();
      const recomputed = await recomputing;
      const done = await committing;
      expect(done).toMatchObject({ status: 'committed', outcome: 'healthy' });
      expect(recomputed).toEqual({ postings: 4, clusters: 4, merged: 0, changed: 6, deferred: 0 });
      // The recompute cleared 5 and 6 while they were closed; the commit then reopened them with no key. One more recompute assigns it.
      expect(await readKeys(session)).toEqual({ 1: 'c1', 2: 'c2', 3: 'c3', 4: 'c4', 5: null, 6: null });
      expect(await recomputeCompanyClusters(session, 1)).toMatchObject({ postings: 6, changed: 2, deferred: 0 });
      expect(await readKeys(session)).toEqual(EXPECTED);
    } finally {
      recomputeGate.open();
      await gatedClient.end();
    }
  });

  test('two recomputes of one company and a commit together: nothing deadlocks and the keys end right', async () => {
    await seedWithClosedRows();
    const first = await db.connect();
    const second = await db.connect();
    try {
      await first.query(`SET lock_timeout = '10s'`);
      await second.query(`SET lock_timeout = '10s'`);
      const results = await Promise.all([recomputeCompanyClusters(first, 1), commit(4, 6), recomputeCompanyClusters(second, 1)]);
      expect(results[1]).toMatchObject({ status: 'committed' });
      // Whatever each recompute deferred, one more run after the commit puts every key right.
      expect(await recomputeCompanyClusters(first, 1)).toMatchObject({ postings: 6, deferred: 0 });
      expect(await readKeys(session)).toEqual(EXPECTED);
    } finally {
      await first.end();
      await second.end();
    }
  });
});
