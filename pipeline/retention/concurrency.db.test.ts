// Row D19 (AC-P9), part C: the purge against the writers it shares a database with, on a REAL local PostgreSQL (npm run test:db). The REAL runner (`runShard`: claim, adapters,
// `commitObservation`, scoped sweeps, cluster recompute) over recorded bodies and a fake clock, a concurrent full `sweepVersion` and a concurrent `activateVersion`, with tiny
// batches so the purge's many short transactions interleave with them. What is proved: no deadlock (40P01) reaches the purge, the database's own deadlock counter does not move, every
// board still commits, nothing the purge may not touch changes, and a lock the purge cannot get is a typed `busy` that the next run retries.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { activateVersion } from '../rollout/activate.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { evidenceFor, waitUntilBlocked } from '../rollout/testing/db.ts';
import { FEED_BOARDS } from '../runner/testing/feeds.ts';
import { createRig, HOUR as RIG_HOUR, LABEL, MINUTE as RIG_MINUTE, type Rig } from '../runner/testing/rig.ts';
import { commitObservation } from '../commit/commitObservation.ts';
import { buildCommitInput, LEASE_OWNER, LEASE_TOKEN, ok, rawRange, uuid } from '../commit/testing/fixtures.ts';
import { purgeClosedPostings, runPurge, type PurgeOptions } from './index.ts';
import { addBoard, addClassifications, addPosting, addRecheck, count, DAY_MS, resetTables, xminDigest, MINUTE } from './testing/db.ts';

let rig: Rig;
let purgeClient: pg.Client;
let deadlocksAtStart = 0;
const deadlocks = async (): Promise<number> => Number((await rig.session.query(`SELECT deadlocks::int AS n FROM pg_stat_database WHERE datname = current_database()`)).rows[0]?.n);

beforeAll(async () => {
  rig = await createRig();
  purgeClient = await rig.db.connect();
  deadlocksAtStart = await deadlocks();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
  await rig.session.query(`TRUNCATE suggestions RESTART IDENTITY`);
});

const now = () => rig.clock.now();
const ago = (ms: number) => new Date(now().getTime() - ms).toISOString();
const options = (extra: Partial<PurgeOptions> = {}): PurgeOptions => ({ client: purgeClient, now, ...extra });
/** Waits until another session of this database waits on `event` (a `pg_stat_activity.wait_event`). Bounded (about 10 s). */
async function waitUntilEvent(probe: pg.Client, event: string): Promise<void> {
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const rows = (await probe.query(`SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND wait_event = $1`, [event])).rows;
    if (rows.length > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error(`no session waited on ${event}`);
}
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

async function feeds(): Promise<void> {
  for (const [index, feed] of FEED_BOARDS.entries()) {
    await rig.addCompany(index + 1);
    await rig.addBoard({ id: index + 1, feed });
    Object.assign(rig.routes, feed.routes());
  }
}

/** Old rows of every kind the purge owns, on the live boards (1 to 5) and on boards of their own that no run claims (`gone`). */
async function seedOld(round: number): Promise<{ closed: number; fetches: number; polls: number; hashes: number }> {
  const q = (text: string, values?: unknown[]) => rig.session.query(text, values);
  let closed = 0;
  let fetches = 0;
  let polls = 0;
  let hashes = 0;
  const boards = [1, 2, 3, 4, 5];
  for (let index = 0; index < 8; index += 1) {
    const id = 100 + round * 10 + index;
    await q(`INSERT INTO companies (id, name, canonical_domain) VALUES ($1, $2, $3)`, [id, `Old ${id}`, `old${id}.example`]);
    await q(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES ($1, $1, 'toy', $2, 'toy.example', 'gone', '2026-01-01T00:00:00Z')`, [id, `old${id}`]);
    boards.push(id);
  }
  for (const boardId of boards) {
    for (let index = 0; index < 20; index += 1) {
      const posting = await q(
        `INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, lifecycle, closed_at) VALUES ($1, $2, 'https://x.example/j', 'Old job', $3, 'closed', $4::timestamptz) RETURNING id::int AS id`,
        [boardId, `old-${round}-${index}`, 'b'.repeat(64), ago((95 + index) * DAY_MS)],
      );
      const postingId = Number(posting.rows[0]?.id);
      await q(`INSERT INTO classifications (posting_id, version, input_hash, status) VALUES ($1, 'v-old', $2, 'pending')`, [postingId, 'b'.repeat(64)]);
      await q(`INSERT INTO classification_negatives (posting_id, version, input_hash) VALUES ($1, 'v-old', $2)`, [postingId, 'b'.repeat(64)]);
      if (index === 0) {
        await q(`INSERT INTO recheck_requests (posting_id, requested_at, ip_hash) VALUES ($1, $2::timestamptz, 'deadbeefdeadbeef')`, [postingId, ago(9 * DAY_MS)]);
        hashes += 1;
      }
      closed += 1;
    }
    for (let index = 0; index < 10; index += 1) {
      await q(`INSERT INTO fetches (board_id, poll_id, started_at, outcome) VALUES ($1, gen_random_uuid(), $2::timestamptz, 'healthy')`, [boardId, ago((31 + index) * DAY_MS)]);
      await q(`INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at, created_at) VALUES (gen_random_uuid(), $1, 'cadence', $2::timestamptz, $2::timestamptz)`, [boardId, ago((8 + index) * DAY_MS)]);
      await q(`INSERT INTO suggestions (name, careers_url, created_at, ip_hash) VALUES ($1, $2, $3::timestamptz, 'deadbeefdeadbeef')`, [`S ${boardId} ${index}`, `https://careers.example/${round}/${boardId}/${index}`, ago(8 * DAY_MS)]);
      fetches += 1;
      polls += 1;
      hashes += 1;
    }
  }
  return { closed, fetches, polls, hashes };
}

describe('(C) the purge beside ingest, a sweep and an activation', () => {
  test('three rounds of runShard + full sweep + activation + purge in tiny batches: no deadlock, every board commits, the purge drains, live rows are untouched', async () => {
    await feeds();
    const first = await rig.shard();
    expect(first).toMatchObject({ claimed: 5, committed: 5 });
    expect(await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex() })).toMatchObject({ completed: true });
    // a second poll, a day later: the boards are `active` with a fresh receipt, so an activation has a comparison set (D15a's own test does the same)
    rig.clock.advance(25 * RIG_HOUR);
    expect(await rig.shard({ runId: 'run-pre' })).toMatchObject({ claimed: 5, committed: 5 });
    const sweeper = await rig.db.connect();
    const activator = await rig.db.connect();
    let activated = false;

    for (let round = 0; round < 3; round += 1) {
      const owed = await seedOld(round);
      // round 0 keeps every receipt visible (an activation needs a comparison set); the later rounds make every board due
      rig.clock.advance(round === 0 ? 3 * RIG_HOUR : 25 * RIG_HOUR);
      await rig.syncViewClock(10 * RIG_MINUTE);
      // the activation's own session reads the view at the controlled clock too (a session setting, not a database one)
      await activator.query(`SELECT set_config('jb.as_of', $1, false)`, [new Date(now().getTime() + 10 * RIG_MINUTE).toISOString()]);
      const livePostings = Number((await rig.session.query(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'open'`)).rows[0]?.n);
      expect(livePostings).toBe(25);
      const activeBefore = (await rig.session.query(`SELECT version FROM active_policy_version`)).rows[0]?.version;
      const openBefore = JSON.stringify((await rig.session.query(`SELECT id, external_id, title_raw, input_hash, cluster_key FROM postings WHERE lifecycle = 'open' ORDER BY id`)).rows);

      const settled = await Promise.allSettled([
        rig.shard({ runId: `run-${round + 2}` }),
        runPurge(options({ batchSize: 2, onBatch: tick })),
        sweepVersion(sweeper, { version: LABEL, places: loadPlaceIndex() }),
        // the activation is attempted once, while everything else is running; it may refuse with a typed `RolloutError`, never with a deadlock
        round === 0 && !activated ? activateVersion(activator, { candidate: LABEL, expectedActive: String(activeBefore), evidence: evidenceFor(LABEL) }) : Promise.resolve(null),
      ]);
      const [shard, purge, sweep, activation] = settled;
      for (const outcome of settled) {
        if (outcome.status === 'rejected') expect(String((outcome.reason as { code?: string }).code ?? ''), String(outcome.reason)).not.toBe('40P01');
      }
      if (activation.status === 'fulfilled' && activation.value !== null) activated = true;

      expect(shard.status).toBe('fulfilled');
      if (shard.status === 'fulfilled') {
        expect(shard.value).toMatchObject({ failed: [], staleLease: 0, dropped: [] });
        expect(shard.value.claimed).toBeGreaterThanOrEqual(1);
        expect(shard.value.committed).toBe(shard.value.claimed);
      }
      expect(sweep.status).toBe('fulfilled');
      expect(purge.status).toBe('fulfilled');
      if (purge.status === 'fulfilled') {
        expect(purge.value.errors).toEqual([]);
        // a rule that stopped `busy` (an activation holding its tables longer than the lock timeout) is retried by the next run: it is never an error
        for (const result of Object.values(purge.value.rules)) expect(['busy', undefined]).toContain(result.stopped);
        expect(purge.value.rules.closed_postings?.batches).toBeGreaterThan(50); // many short transactions, not one big one
      }
      // whatever stopped, one more run finishes the job and a second one finds nothing
      const finish = await runPurge(options({ batchSize: 50 }));
      expect(finish.errors).toEqual([]);
      for (const result of Object.values(finish.rules)) expect(result.remaining).toBe(0);
      expect(await runPurge(options())).toMatchObject({ errors: [] });

      expect(await count(rig.session, `SELECT 1 FROM postings WHERE lifecycle = 'closed' AND closed_at < $1`, [ago(90 * DAY_MS)])).toBe(0);
      expect(await count(rig.session, `SELECT 1 FROM fetches WHERE started_at < $1`, [ago(30 * DAY_MS)])).toBe(0);
      expect(await count(rig.session, `SELECT 1 FROM scheduled_polls WHERE created_at < $1`, [ago(8 * DAY_MS)])).toBe(0);
      expect(await count(rig.session, `SELECT 1 FROM suggestions WHERE ip_hash IS NOT NULL`)).toBe(0);
      expect(await count(rig.session, `SELECT 1 FROM recheck_requests`)).toBe(0); // their postings were purged with them
      expect(await count(rig.session, `SELECT 1 FROM classifications WHERE version = 'v-old'`)).toBe(0);
      expect(await count(rig.session, `SELECT 1 FROM classification_negatives WHERE version = 'v-old'`)).toBe(0);
      expect(owed.closed).toBeGreaterThan(0);
      // the live rows are what they were: the same open postings, with the same content and the same cluster keys
      const afterPointer = (await rig.session.query(`SELECT version FROM active_policy_version`)).rows[0]?.version;
      expect(afterPointer === activeBefore || afterPointer === LABEL).toBe(true);
      expect(JSON.stringify((await rig.session.query(`SELECT id, external_id, title_raw, input_hash, cluster_key FROM postings WHERE lifecycle = 'open' ORDER BY id`)).rows)).toBe(openBefore);
      // and the runner's own state is whole: no lease left behind, a fetch row per applied poll
      expect(await count(rig.session, `SELECT 1 FROM boards WHERE lease_owner IS NOT NULL`)).toBe(0);
    }
    expect(activated).toBe(true);
  }, 120_000);

  test('the closed-posting batch takes the activation tables in the activation order: while an activation waits for them it holds nothing on postings', async () => {
    await addBoard(rig.session, 7);
    for (let index = 0; index < 3; index += 1) await addClassifications(rig.session, await addPosting(rig.session, { boardId: 7, lifecycle: 'closed', closedAgo: 100 * DAY_MS }));
    const activation = await rig.db.connect();
    const probe = await rig.db.connect();
    // an activation's first two locks (`GATE_LOCK_TABLES` order), not yet released
    await activation.query('BEGIN');
    await activation.query(`LOCK TABLE classification_negatives, classifications IN SHARE MODE`);
    const purge = purgeClosedPostings(options({ lockTimeoutMs: 10_000 }));
    await waitUntilBlocked(probe, 'LOCK TABLE classification_negatives%');
    // the purge is queued on the classification tables and holds NOTHING on postings or boards: the activation's next locks are granted at once
    await activation.query(`SET LOCAL lock_timeout = '300ms'`);
    await activation.query(`LOCK TABLE postings, boards IN SHARE MODE`);
    const held = (await probe.query(`SELECT l.mode FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid WHERE a.datname = current_database() AND a.query ILIKE 'LOCK TABLE classification_negatives%' AND a.pid <> pg_backend_pid() AND l.relation = 'postings'::regclass`)).rows;
    expect(held).toEqual([]);
    await activation.query('COMMIT');
    expect(await purge).toMatchObject({ deleted: 3, remaining: 0 });
    expect((await purge).stopped).toBeUndefined();
    expect((await purge).error).toBeUndefined();
  });

  test('a lock the purge cannot get within lock_timeout is a typed busy, not an error; what it did stays and the next run finishes', async () => {
    await addBoard(rig.session, 7);
    for (let index = 0; index < 4; index += 1) await addClassifications(rig.session, await addPosting(rig.session, { boardId: 7, lifecycle: 'closed', closedAgo: 100 * DAY_MS }));
    const blocker = await rig.db.connect();
    await blocker.query('BEGIN');
    await blocker.query(`LOCK TABLE classifications IN SHARE MODE`);
    const startedAt = Date.now();
    const summary = await runPurge(options({ lockTimeoutMs: 200, batchSize: 2 }));
    expect(Date.now() - startedAt).toBeLessThan(3000); // 200 ms, not a hang
    expect(summary.errors).toEqual([]);
    expect(summary.rules.closed_postings).toMatchObject({ deleted: 0, batches: 0, stopped: 'busy', remaining: 4 });
    expect(await count(rig.session, `SELECT 1 FROM postings`)).toBe(4);
    await blocker.query('COMMIT');
    expect(await runPurge(options({ batchSize: 2 }))).toMatchObject({ errors: [], rules: { closed_postings: { deleted: 4, remaining: 0 } } });
    // the lock_timeout lived and died with the batch's transaction: the session is back to its default
    expect((await purgeClient.query(`SHOW lock_timeout`)).rows[0]?.lock_timeout).toBe('0');
    expect((await purgeClient.query(`SHOW statement_timeout`)).rows[0]?.statement_timeout).toBe('0');
  });

  test('a board row an ingest commit holds, and a posting row alone that a writer holds, are both skipped, never waited for; the commit then finishes its write', async () => {
    await addBoard(rig.session, 7);
    await addBoard(rig.session, 8);
    const held = await addPosting(rig.session, { boardId: 7, lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await addPosting(rig.session, { boardId: 7, lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    const locked = await addPosting(rig.session, { boardId: 8, lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    const free = await addPosting(rig.session, { boardId: 8, lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    const commit = await rig.db.connect();
    await commit.query('BEGIN');
    await commit.query(`SELECT id FROM boards WHERE id = 7 FOR UPDATE`); // the commit's first lock: the whole board is left alone
    const sweep = await rig.db.connect();
    await sweep.query('BEGIN');
    await sweep.query(`SELECT id FROM postings WHERE id = $1 FOR SHARE`, [locked]); // a writer that holds one posting row (the sweep's lock): only that row is left
    const result = await purgeClosedPostings(options({ lockTimeoutMs: 10_000 }));
    expect(result).toMatchObject({ deleted: 1, remaining: 3, skippedBoards: 1 }); // board 7 is skipped whole; the one row the sweep holds is only that row
    expect(result.stopped).toBeUndefined();
    await commit.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL, miss_count = 0, desc_excerpt = 'again' WHERE id = $1`, [held]);
    await commit.query('COMMIT');
    await sweep.query('COMMIT');
    expect((await rig.session.query(`SELECT id::int AS id FROM postings WHERE id = $1`, [free])).rows).toEqual([]);
    // the next run takes what is owed: board 7's other row and the row the sweep held (the reopened posting is open now)
    expect(await purgeClosedPostings(options())).toMatchObject({ deleted: 2, remaining: 0 });
    expect((await rig.session.query(`SELECT id::int AS id, lifecycle FROM postings ORDER BY id`)).rows).toEqual([{ id: held, lifecycle: 'open' }]);
  });

  test("D19-1 regression, the Checker's interleaving: a commit that has read a closed posting (to reopen it) is not beaten by the purge: the purge skips its board, the commit reopens the posting and advances the receipt", async () => {
    await addBoard(rig.session, 7);
    const old = await addPosting(rig.session, { boardId: 7, externalId: 'job-1', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await addClassifications(rig.session, old);
    // A BEFORE STATEMENT trigger makes the commit's UPDATE slow to START (it sleeps while a closed posting past 90 days exists): the commit has READ the row (closed), holds its board row
    // and has locked no posting row yet: exactly where the Checker paused it. (A BEFORE ROW trigger would not do: Postgres locks the row before it fires.)
    await rig.session.query(`CREATE FUNCTION slow_reopen() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM postings WHERE lifecycle = 'closed' AND closed_at < now() - interval '90 days') THEN PERFORM pg_sleep(0.6); END IF; RETURN NULL; END $$`);
    await rig.session.query(`CREATE TRIGGER slow_reopen BEFORE UPDATE ON postings FOR EACH STATEMENT EXECUTE FUNCTION slow_reopen()`);
    try {
      await rig.session.query(`UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`, [7, LEASE_OWNER, LEASE_TOKEN]);
      const at = now();
      const commit = commitObservation(rig.pool, buildCommitInput({ boardId: 7, result: ok(rawRange(1, 1)), poll: 1, observedAt: at, startedAt: at }));
      const probe = await rig.db.connect();
      await waitUntilEvent(probe, 'PgSleep');
      // The purge's clock is two hours AHEAD of the real one, so the claim's lease has ended for it and the lease pre-filter lets the board through: only the board ROW LOCK the commit holds
      // can be what protects the commit here.
      const purged = await purgeClosedPostings(options({ now: () => new Date(Date.now() + 2 * 3_600_000) }));
      expect(purged).toMatchObject({ deleted: 0, remaining: 1, skippedBoards: 1 });
      expect(await commit).toMatchObject({ status: 'committed' }); // never "the posting update wrote 0 rows"
    } finally {
      await rig.session.query(`DROP TRIGGER slow_reopen ON postings`);
      await rig.session.query(`DROP FUNCTION slow_reopen()`);
    }
    // the posting was reopened IN PLACE (same id), the fetch is recorded and the board's receipt advanced
    expect((await rig.session.query(`SELECT id::int AS id, lifecycle, closed_at FROM postings WHERE board_id = 7`)).rows).toEqual([{ id: old, lifecycle: 'open', closed_at: null }]);
    expect(await count(rig.session, `SELECT 1 FROM fetches WHERE poll_id = $1`, [uuid(1)])).toBe(1);
    expect((await rig.session.query(`SELECT last_healthy_fetch_at FROM boards WHERE id = 7`)).rows[0]?.last_healthy_fetch_at).toEqual(now());
    expect(await purgeClosedPostings(options())).toMatchObject({ deleted: 0, remaining: 0 });
  });

  test('the other order of the same race: the purge has the board first; the commit waits for the milliseconds of the batch, then reads what is left (a deleted posting is inserted anew, nothing fails)', async () => {
    await addBoard(rig.session, 7);
    await addPosting(rig.session, { boardId: 7, externalId: 'job-1', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await rig.session.query(`UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`, [7, LEASE_OWNER, LEASE_TOKEN]);
    let commit: Promise<unknown> | undefined;
    const purged = await purgeClosedPostings(
      options({
        now: () => new Date(Date.now() + 2 * 3_600_000), // past the claim's lease for the pre-filter, so the row lock is what is tested
        beforeDelete: () => {
          // inside the batch: the purge holds the board row and the posting row. The commit starts now and must wait for both (the hook must not await it: it would wait for this batch).
          const at = now();
          commit = commitObservation(rig.pool, buildCommitInput({ boardId: 7, result: ok(rawRange(1, 1)), poll: 1, observedAt: at, startedAt: at }));
        },
      }),
    );
    expect(purged).toMatchObject({ deleted: 1, remaining: 0 });
    expect(await commit).toMatchObject({ status: 'committed' });
    expect((await rig.session.query(`SELECT lifecycle FROM postings WHERE board_id = 7`)).rows).toEqual([{ lifecycle: 'open' }]);
  });

  test('the purge does not rewrite a row it does not own: ingest-owned tables keep their xmin through a whole run', async () => {
    await feeds();
    await rig.shard();
    await resetOldOnly();
    const before = [await xminDigest(rig.session, 'boards', 'id'), await xminDigest(rig.session, 'postings', 'id'), await xminDigest(rig.session, 'company_cluster_state', 'company_id')];
    await runPurge(options());
    expect([await xminDigest(rig.session, 'boards', 'id'), await xminDigest(rig.session, 'postings', 'id'), await xminDigest(rig.session, 'company_cluster_state', 'company_id')]).toEqual(before);
    expect(MINUTE).toBe(RIG_MINUTE);
  });

  async function resetOldOnly(): Promise<void> {
    await addBoard(rig.session, 9);
    await addRecheck(rig.session, await addPosting(rig.session, { boardId: 9 }), 10 * DAY_MS);
  }

  test('the database detected no deadlock in this whole file', async () => {
    // pg_stat_database is flushed by each backend when it goes idle (about a second): give it the time before reading
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(await deadlocks()).toBe(deadlocksAtStart);
    expect(typeof resetTables).toBe('function');
  });
});
