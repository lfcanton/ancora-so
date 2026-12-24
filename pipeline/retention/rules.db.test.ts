// Row D19 (AC-P9), parts A and B on a REAL local PostgreSQL (npm run test:db): each retention rule at its boundary, idempotency (`xmin`), batch bounds and `maxBatches` with the
// remainder, the FK cascades, the replay window of the fetch rule (against the REAL commit), the reopen race, `runPurge` (order, summary shape, interruption) and decision (d).
// No network, no `.env`, no model call: the clock is the injected `now`.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { commitObservation } from '../commit/commitObservation.ts';
import { buildCommitInput, LEASE_OWNER, LEASE_TOKEN, ok, rawRange, uuid } from '../commit/testing/fixtures.ts';
import { DAY_MS, DEFAULT_MAX_ATTEMPTS, DEFAULT_REPLAY_WINDOW_MS, runPurge, RULE_ORDER, nullRecheckIpHashes, nullSuggestionIpHashes, purgeClosedPostings, purgeFetches, purgeScheduledPolls, type PurgeOptions } from './index.ts';
import { addBoard, addClassifications, addFetch, addPoll, addPosting, addRecheck, addSuggestion, count, HOUR, HASH, IP_HASH, MINUTE, NOW, resetTables, xminDigest, xminDigests } from './testing/db.ts';

let db: TestDatabase;
let session: pg.Client;
let pool: pg.Pool;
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
  await resetTables(session);
});

const options = (extra: Partial<PurgeOptions> = {}): PurgeOptions => ({ client: session, now: () => NOW, ...extra });

describe('(a) fetches: 30 days, and never inside the replay window', () => {
  test('29 d 23 h is kept, 30 d 0 h 1 min is deleted; a recheck request that named a deleted fetch keeps its row with the reference set NULL', async () => {
    const kept = await addFetch(session, 29 * DAY_MS + 23 * HOUR);
    const recent = await addFetch(session, HOUR);
    const old = await addFetch(session, 30 * DAY_MS + MINUTE);
    await addFetch(session, 90 * DAY_MS);
    const posting = await addPosting(session);
    await addRecheck(session, posting, 40 * DAY_MS, { concludedFetchId: old, ipHash: null });
    await addRecheck(session, posting, 2 * HOUR, { concludedFetchId: kept, ipHash: null });
    const result = await purgeFetches(options());
    expect(result).toMatchObject({ deleted: 2, batches: 1, remaining: 0 });
    expect(result.stopped).toBeUndefined();
    expect((await session.query(`SELECT id::int AS id FROM fetches ORDER BY id`)).rows.map((row) => row.id)).toEqual([kept, recent]);
    const requests = (await session.query(`SELECT concluded_fetch_id::int AS f, status FROM recheck_requests ORDER BY id`)).rows;
    expect(requests).toEqual([
      { f: null, status: 'concluded' },
      { f: kept, status: 'concluded' },
    ]);
  });

  test('a second run changes nothing: not one row is rewritten (xmin)', async () => {
    await addFetch(session, 31 * DAY_MS);
    await addFetch(session, DAY_MS);
    await purgeFetches(options());
    const before = await xminDigest(session, 'fetches', 'id');
    const second = await purgeFetches(options());
    expect(second).toMatchObject({ deleted: 0, batches: 0, remaining: 0 });
    expect(await xminDigest(session, 'fetches', 'id')).toBe(before);
  });

  test('the replay window: a poll applied 29 days ago still short-circuits after a purge; the window comes from the claim policy in force', async () => {
    // A REAL commit with `startedAt` 29 days back writes the `fetches` row whose `poll_id` is the idempotency key (C3).
    await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (2, 1, 'toy', 'acme', 'boards.example.com', 'active', '2026-12-01T00:00:00Z')`);
    const claim = () =>
      session.query(`UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`, [2, LEASE_OWNER, LEASE_TOKEN]);
    const commit = (poll: number, ageMs: number) => {
      const startedAt = new Date(NOW.getTime() - ageMs);
      return commitObservation(pool, buildCommitInput({ boardId: 2, result: ok(rawRange(1, 3)), poll, observedAt: startedAt, startedAt }));
    };
    await claim();
    expect((await commit(1, 29 * DAY_MS)).status).toBe('committed');
    await claim();
    expect((await commit(2, 31 * DAY_MS)).status).toBe('committed');
    const rows = async () => (await session.query(`SELECT poll_id::text AS p FROM fetches ORDER BY started_at`)).rows.map((row) => row.p);
    expect(await rows()).toEqual([uuid(2), uuid(1)]);

    const result = await purgeFetches(options());
    expect(result.deleted).toBe(1);
    expect(await rows()).toEqual([uuid(1)]);
    // The poll inside the window is still known: its replay stops before anything is applied.
    await claim();
    const before = await xminDigest(session, 'postings', 'id');
    expect((await commit(1, 29 * DAY_MS)).status).toBe('already_applied');
    expect(await xminDigest(session, 'postings', 'id')).toBe(before);

    // A policy that lets a pending poll be reused for 30 days (the policy's maximum) with a one-day lease widens the window to 31 days: a 30 d 1 min fetch is kept.
    await addFetch(session, 30 * DAY_MS + MINUTE);
    const widened = { claimPolicy: { pollReuseWindowMs: 30 * DAY_MS, leaseMs: DAY_MS } };
    expect((await purgeFetches(options(widened))).deleted).toBe(0);
    await addFetch(session, 31 * DAY_MS + MINUTE);
    expect((await purgeFetches(options(widened))).deleted).toBe(1);
    expect(DEFAULT_REPLAY_WINDOW_MS).toBe(6 * HOUR + 30 * MINUTE);
  });

  test('batches: a batch of 2 over 7 old fetches takes 4 batches; maxBatches 2 stops with the remainder reported, the next run finishes', async () => {
    for (let index = 0; index < 7; index += 1) await addFetch(session, 40 * DAY_MS + index * MINUTE);
    await addFetch(session, DAY_MS);
    const first = await purgeFetches(options({ batchSize: 2, maxBatches: 2 }));
    expect(first).toMatchObject({ deleted: 4, batches: 2, remaining: 3, stopped: 'maxBatches' });
    const second = await purgeFetches(options({ batchSize: 2, maxBatches: 2 }));
    expect(second).toMatchObject({ deleted: 3, batches: 2, remaining: 0 });
    expect(second.stopped).toBeUndefined();
    expect(await count(session, `SELECT 1 FROM fetches`)).toBe(1);
  });
});

describe('(b) ip_hash: 7 days, the row stays', () => {
  test('recheck_requests: 6 d 23 h keeps the hash, 7 d 0 h 1 min nulls it; the rest of the row is untouched', async () => {
    const posting = await addPosting(session);
    const keep = await addRecheck(session, posting, 6 * DAY_MS + 23 * HOUR);
    const drop = await addRecheck(session, posting, 7 * DAY_MS + MINUTE);
    const already = await addRecheck(session, posting, 9 * DAY_MS, { ipHash: null });
    const beforeRow = (await session.query(`SELECT id::int AS id, posting_id::int AS posting_id, status, requested_at, concluded_at FROM recheck_requests ORDER BY id`)).rows;
    const result = await nullRecheckIpHashes(options());
    expect(result).toMatchObject({ nulled: 1, batches: 1, remaining: 0 });
    const rows = (await session.query(`SELECT id::int AS id, ip_hash FROM recheck_requests ORDER BY id`)).rows;
    expect(rows).toEqual([{ id: keep, ip_hash: IP_HASH }, { id: drop, ip_hash: null }, { id: already, ip_hash: null }]);
    expect((await session.query(`SELECT id::int AS id, posting_id::int AS posting_id, status, requested_at, concluded_at FROM recheck_requests ORDER BY id`)).rows).toEqual(beforeRow);
    const digest = await xminDigest(session, 'recheck_requests', 'id');
    expect(await nullRecheckIpHashes(options())).toMatchObject({ nulled: 0 });
    expect(await xminDigest(session, 'recheck_requests', 'id')).toBe(digest);
  });

  test('suggestions: the same boundary on created_at', async () => {
    const keep = await addSuggestion(session, 6 * DAY_MS + 23 * HOUR);
    const drop = await addSuggestion(session, 7 * DAY_MS + MINUTE);
    const result = await nullSuggestionIpHashes(options());
    expect(result).toMatchObject({ nulled: 1, remaining: 0 });
    expect((await session.query(`SELECT id::int AS id, ip_hash, status FROM suggestions ORDER BY id`)).rows).toEqual([
      { id: keep, ip_hash: IP_HASH, status: 'new' },
      { id: drop, ip_hash: null, status: 'new' },
    ]);
    const digest = await xminDigest(session, 'suggestions', 'id');
    expect(await nullSuggestionIpHashes(options())).toMatchObject({ nulled: 0 });
    expect(await xminDigest(session, 'suggestions', 'id')).toBe(digest);
  });

  test('batches and maxBatches report the remainder', async () => {
    for (let index = 0; index < 5; index += 1) await addSuggestion(session, 8 * DAY_MS + index * MINUTE);
    expect(await nullSuggestionIpHashes(options({ batchSize: 2, maxBatches: 2 }))).toMatchObject({ nulled: 4, batches: 2, remaining: 1, stopped: 'maxBatches' });
    expect(await nullSuggestionIpHashes(options({ batchSize: 2, maxBatches: 2 }))).toMatchObject({ nulled: 1, batches: 1, remaining: 0 });
  });
});

describe('(c) closed postings: 90 days, with their children, and no effect on an open row', () => {
  async function seed() {
    const open = await addPosting(session, { externalId: 'open', clusterKey: 'c1' });
    const sibling = await addPosting(session, { externalId: 'sibling', clusterKey: 'c1' }); // an open member of a cluster whose smallest id is `open`
    const missing = await addPosting(session, { externalId: 'missing', lifecycle: 'missing' });
    const young = await addPosting(session, { externalId: 'young', lifecycle: 'closed', closedAgo: 89 * DAY_MS + 23 * HOUR });
    const old = await addPosting(session, { externalId: 'old', lifecycle: 'closed', closedAgo: 90 * DAY_MS + MINUTE });
    const older = await addPosting(session, { externalId: 'older', lifecycle: 'closed', closedAgo: 200 * DAY_MS });
    // `smallest` was the smallest id of a cluster of open postings: its key names an id that is about to be deleted
    const survivor = await addPosting(session, { externalId: 'survivor', clusterKey: `c${old}` });
    for (const id of [open, young, old, older]) await addClassifications(session, id);
    await addRecheck(session, old, 91 * DAY_MS, { ipHash: null });
    await addRecheck(session, young, 3 * DAY_MS, { ipHash: null });
    return { open, sibling, missing, young, old, older, survivor };
  }

  test('89 d 23 h is kept, 90 d 1 min is deleted with its classifications, negatives and recheck requests; open and missing rows are byte for byte what they were', async () => {
    const ids = await seed();
    const openRows = () => session.query(`SELECT * FROM postings WHERE lifecycle <> 'closed' ORDER BY id`).then((r) => JSON.stringify(r.rows));
    const before = await openRows();
    const result = await purgeClosedPostings(options());
    expect(result).toMatchObject({ deleted: 2, batches: 1, remaining: 0 });
    expect((await session.query(`SELECT id::int AS id FROM postings ORDER BY id`)).rows.map((row) => row.id)).toEqual([ids.open, ids.sibling, ids.missing, ids.young, ids.survivor]);
    expect(await openRows()).toBe(before);
    // the cascades: only `open` and `young` still have rows
    expect((await session.query(`SELECT DISTINCT posting_id::int AS p FROM classifications ORDER BY p`)).rows.map((row) => row.p)).toEqual([ids.open, ids.young]);
    expect((await session.query(`SELECT DISTINCT posting_id::int AS p FROM classification_negatives ORDER BY p`)).rows.map((row) => row.p)).toEqual([ids.open, ids.young]);
    expect((await session.query(`SELECT DISTINCT posting_id::int AS p FROM recheck_requests ORDER BY p`)).rows.map((row) => row.p)).toEqual([ids.young]);
    // the cluster keys of the surviving open postings did not change, and the one that names a deleted id still is a stable, unique key of its own
    expect((await session.query(`SELECT external_id, cluster_key FROM postings WHERE cluster_key IS NOT NULL ORDER BY id`)).rows).toEqual([
      { external_id: 'open', cluster_key: 'c1' },
      { external_id: 'sibling', cluster_key: 'c1' },
      { external_id: 'survivor', cluster_key: `c${ids.old}` },
    ]);
  });

  test('a second run changes nothing: not one row is rewritten (xmin)', async () => {
    await seed();
    await purgeClosedPostings(options());
    const tables = [['postings', 'id'], ['classifications', 'id'], ['recheck_requests', 'id']] as const;
    const before = await xminDigests(session, tables);
    expect(await purgeClosedPostings(options())).toMatchObject({ deleted: 0, batches: 0, remaining: 0 });
    expect(await xminDigests(session, tables)).toEqual(before);
  });

  test('a reopened posting is never deleted: a reopen that holds the row is skipped, never waited for, and survives', async () => {
    const reopening = await addPosting(session, { externalId: 'reopening', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await addPosting(session, { externalId: 'stale', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    const other = await db.connect();
    await other.query('BEGIN');
    // what the ingest commit does to a closed posting that the feed lists again (an UPDATE inside its transaction)
    await other.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL, miss_count = 0, desc_excerpt = 'again' WHERE id = $1`, [reopening]);
    const startedAt = Date.now();
    const result = await purgeClosedPostings(options({ lockTimeoutMs: 5000 }));
    expect(Date.now() - startedAt).toBeLessThan(2000); // it did not wait for the reopen's lock
    expect(result).toMatchObject({ deleted: 1, remaining: 1 }); // the locked row is skipped and still owed
    expect(result.stopped).toBeUndefined();
    await other.query('COMMIT');
    expect(await purgeClosedPostings(options())).toMatchObject({ deleted: 0, remaining: 0 }); // it is open now: not a candidate any more
    expect((await session.query(`SELECT id::int AS id, lifecycle FROM postings ORDER BY id`)).rows).toEqual([{ id: reopening, lifecycle: 'open' }]);
  });

  test('the DELETE re-checks lifecycle and age itself: a row reopened after the pick, inside the batch, is not deleted', async () => {
    const reopened = await addPosting(session, { externalId: 'reopened', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await addPosting(session, { externalId: 'gone', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    const result = await purgeClosedPostings(
      options({
        beforeDelete: async () => {
          // the batch has its rows locked (PICK done) and the DELETE has not run: the row changes under it (same transaction, so no lock wait)
          await session.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL, miss_count = 0 WHERE id = $1`, [reopened]);
        },
      }),
    );
    expect(result.deleted).toBe(1);
    expect((await session.query(`SELECT id::int AS id, lifecycle FROM postings ORDER BY id`)).rows).toEqual([{ id: reopened, lifecycle: 'open' }]);
  });

  test('batches: 7 old closed postings in batches of 2 take 4 batches; maxBatches 2 reports the remainder', async () => {
    for (let index = 0; index < 7; index += 1) await addClassifications(session, await addPosting(session, { lifecycle: 'closed', closedAgo: (100 + index) * DAY_MS }));
    const first = await purgeClosedPostings(options({ batchSize: 2, maxBatches: 2 }));
    expect(first).toMatchObject({ deleted: 4, batches: 2, remaining: 3, stopped: 'maxBatches' });
    expect(await purgeClosedPostings(options({ batchSize: 2 }))).toMatchObject({ deleted: 3, batches: 2, remaining: 0 });
    expect(await count(session, `SELECT 1 FROM classifications`)).toBe(0);
    expect(await count(session, `SELECT 1 FROM classification_negatives`)).toBe(0);
  });
});

describe('(c2) closed postings: a board that a commit may be writing is left alone (D19-1)', () => {
  test('a board with a live lease is skipped (reported), one whose lease has ended is purged; the next run takes the skipped board', async () => {
    await addBoard(session, 2);
    await addBoard(session, 3);
    await addPosting(session, { boardId: 1, externalId: 'free', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await addPosting(session, { boardId: 2, externalId: 'leased', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await addPosting(session, { boardId: 3, externalId: 'expired', lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    const lease = (id: number, until: string) =>
      session.query(`UPDATE boards SET lease_owner = 'run-1', lease_token = gen_random_uuid(), lease_until = $2::timestamptz WHERE id = $1`, [id, until]);
    await lease(2, new Date(NOW.getTime() + 20 * MINUTE).toISOString());
    await lease(3, new Date(NOW.getTime() - MINUTE).toISOString());
    const result = await purgeClosedPostings(options());
    expect(result).toMatchObject({ deleted: 2, remaining: 1, skippedBoards: 1 });
    expect((await session.query(`SELECT external_id FROM postings`)).rows).toEqual([{ external_id: 'leased' }]);
    await session.query(`UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = 2`);
    expect(await purgeClosedPostings(options())).toMatchObject({ deleted: 1, remaining: 0 });
  });

  test('a board row that is locked (a commit in flight) is skipped without waiting, its rows stay, and the rest of the batch is deleted; every skipped board is counted once', async () => {
    await addBoard(session, 2);
    await addBoard(session, 3);
    for (const boardId of [1, 2, 3]) for (let index = 0; index < 3; index += 1) await addPosting(session, { boardId, lifecycle: 'closed', closedAgo: (100 + index) * DAY_MS });
    const commit = await db.connect();
    await commit.query('BEGIN');
    await commit.query(`SELECT id FROM boards WHERE id = 2 FOR UPDATE`); // what the ingest commit does first
    const startedAt = Date.now();
    const result = await purgeClosedPostings(options({ batchSize: 4, lockTimeoutMs: 10_000 }));
    expect(Date.now() - startedAt).toBeLessThan(2000);
    expect(result).toMatchObject({ deleted: 6, remaining: 3, skippedBoards: 1 });
    expect(result.stopped).toBeUndefined();
    expect((await session.query(`SELECT DISTINCT board_id::int AS b FROM postings`)).rows).toEqual([{ b: 2 }]);
    await commit.query('COMMIT');
    expect(await purgeClosedPostings(options())).toMatchObject({ deleted: 3, remaining: 0 });
  });

  test('when every candidate sits on a skipped board the rule still ends (the window shrinks, nothing loops)', async () => {
    await addBoard(session, 2);
    for (const boardId of [1, 2]) for (let index = 0; index < 5; index += 1) await addPosting(session, { boardId, lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await session.query(`UPDATE boards SET lease_owner = 'run-1', lease_token = gen_random_uuid(), lease_until = $1::timestamptz WHERE id IN (1, 2)`, [new Date(NOW.getTime() + HOUR).toISOString()]);
    const result = await purgeClosedPostings(options({ batchSize: 3 }));
    expect(result).toMatchObject({ deleted: 0, batches: 0, remaining: 10, skippedBoards: 2 });
  });
});

describe('(c3) the attempted windows are bounded (D19-R2)', () => {
  test('a run stops after maxAttempts windows even when none of them deletes (every board leased), and says what is owed', async () => {
    for (let board = 2; board <= 6; board += 1) await addBoard(session, board);
    for (let board = 1; board <= 6; board += 1) await addPosting(session, { boardId: board, lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await session.query(`UPDATE boards SET lease_owner = 'run-1', lease_token = gen_random_uuid(), lease_until = $1::timestamptz`, [new Date(NOW.getTime() + HOUR).toISOString()]);
    const bounded = await purgeClosedPostings(options({ batchSize: 1, maxAttempts: 2 }));
    expect(bounded).toMatchObject({ deleted: 0, batches: 0, stopped: 'maxAttempts', skippedBoards: 2, remaining: 6 });
    // unbounded by this cap (the default is large), the same run ends by itself: each window drops its boards from the next one
    expect(await purgeClosedPostings(options({ batchSize: 1 }))).toMatchObject({ deleted: 0, skippedBoards: 6, remaining: 6 });
    expect((await purgeClosedPostings(options({ batchSize: 1 }))).stopped).toBeUndefined();
    expect(DEFAULT_MAX_ATTEMPTS).toBe(5_000);
    await expect(purgeClosedPostings(options({ maxAttempts: 0 }))).rejects.toThrow(RangeError);
  });
});

describe('(d) the excerpt of a closed posting is NULL by construction', () => {
  test('the CHECK refuses a closed row that keeps an excerpt, at insert and at update', async () => {
    await expect(
      session.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, lifecycle, closed_at, desc_excerpt) VALUES (1, 'x', 'https://acme.example/x', 'T', $1, 'closed', now(), 'kept')`, [HASH]),
    ).rejects.toMatchObject({ code: '23514', constraint: 'postings_closed_excerpt_check' });
    const open = await addPosting(session);
    await expect(session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now() WHERE id = $1`, [open])).rejects.toMatchObject({ code: '23514', constraint: 'postings_closed_excerpt_check' });
  });

  test('the closing commit writes the excerpt NULL in the same statement as the lifecycle (two healthy absences close two postings)', async () => {
    await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (2, 1, 'toy', 'acme', 'boards.example.com', 'active', '2026-12-01T00:00:00Z')`);
    const claim = () => session.query(`UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`, [2, LEASE_OWNER, LEASE_TOKEN]);
    const at = (hours: number) => new Date(NOW.getTime() - (200 - hours) * 3_600_000);
    const run = async (poll: number, raw: ReturnType<typeof rawRange>, hours: number) => {
      await claim();
      return commitObservation(pool, buildCommitInput({ boardId: 2, result: ok(raw), poll, observedAt: at(hours), startedAt: at(hours) }));
    };
    await run(1, rawRange(1, 3), 0);
    expect(await count(session, `SELECT 1 FROM postings WHERE board_id = 2 AND desc_excerpt IS NOT NULL`)).toBe(3);
    await run(2, rawRange(1, 1), 2); // job-2 and job-3 go missing
    await run(3, rawRange(1, 1), 4); // and close
    const rows = (await session.query(`SELECT external_id, lifecycle, desc_excerpt, desc_hash FROM postings WHERE board_id = 2 ORDER BY external_id`)).rows;
    expect(rows).toEqual([
      { external_id: 'job-1', lifecycle: 'open', desc_excerpt: expect.any(String), desc_hash: expect.any(String) },
      { external_id: 'job-2', lifecycle: 'closed', desc_excerpt: null, desc_hash: null },
      { external_id: 'job-3', lifecycle: 'closed', desc_excerpt: null, desc_hash: null },
    ]);
  });
});

describe('(e) scheduled_polls: 7 days, with or without a fetch row', () => {
  test('6 d 23 h is kept, 7 d 0 h 1 min is deleted whether or not its poll has a fetches row (the idempotency key is fetches.poll_id, never this table)', async () => {
    const keptPending = await addPoll(session, 6 * DAY_MS + 23 * HOUR);
    const appliedId = await addPoll(session, 7 * DAY_MS + MINUTE);
    await addFetch(session, 7 * DAY_MS, 1, appliedId);
    await addPoll(session, 8 * DAY_MS); // never fetched, older than a week: a pending poll can no longer be reused (reuse window 6 h)
    await addBoard(session, 2);
    await addPoll(session, 20 * DAY_MS, 2); // a board that was never fetched
    const result = await purgeScheduledPolls(options());
    expect(result).toMatchObject({ deleted: 3, batches: 1, remaining: 0 });
    expect((await session.query(`SELECT poll_id::text AS p FROM scheduled_polls`)).rows).toEqual([{ p: keptPending }]);
    // the applied poll's key is untouched
    expect((await session.query(`SELECT poll_id::text AS p FROM fetches`)).rows).toEqual([{ p: appliedId }]);
    const digest = await xminDigest(session, 'scheduled_polls', 'poll_id');
    expect(await purgeScheduledPolls(options())).toMatchObject({ deleted: 0 });
    expect(await xminDigest(session, 'scheduled_polls', 'poll_id')).toBe(digest);
  });

  test('a policy that reuses pending polls for 30 days keeps them that long (the window is the policy in force, never copied)', async () => {
    await addPoll(session, 8 * DAY_MS);
    await addPoll(session, 31 * DAY_MS + 2 * HOUR);
    expect((await purgeScheduledPolls(options({ claimPolicy: { pollReuseWindowMs: 30 * DAY_MS, leaseMs: DAY_MS } }))).deleted).toBe(1);
    expect(await count(session, `SELECT 1 FROM scheduled_polls`)).toBe(1);
  });
});

describe('(B) runPurge: order, summary, budget, interruption', () => {
  async function everything() {
    const posting = await addPosting(session, { lifecycle: 'closed', closedAgo: 100 * DAY_MS });
    await addClassifications(session, posting);
    const live = await addPosting(session);
    await addRecheck(session, live, 8 * DAY_MS);
    await addSuggestion(session, 8 * DAY_MS);
    await addFetch(session, 40 * DAY_MS);
    await addPoll(session, 9 * DAY_MS);
    return { posting, live };
  }

  test('runs the rules in the fixed order and returns counts only: no id, no hash, no URL, no host', async () => {
    await everything();
    await session.query(`INSERT INTO host_permits (host, request_id, expires_at) VALUES ('boards-api.greenhouse.io', 'r1', now()), ('boards-api.greenhouse.io', '__park__', now())`);
    await session.query(`INSERT INTO robots_cache (host, fetched_at, expires_at, http_status, body) VALUES ('boards-api.greenhouse.io', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', 200, 'User-agent: *')`);
    const summary = await runPurge(options());
    expect(Object.keys(summary.rules)).toEqual([...RULE_ORDER]);
    expect(RULE_ORDER).toEqual(['recheck_ip_hashes', 'suggestion_ip_hashes', 'scheduled_polls', 'fetches', 'closed_postings']);
    expect(summary.errors).toEqual([]);
    expect(summary.startedAt).toBe(NOW.toISOString());
    expect(summary.finishedAt).toBe(NOW.toISOString());
    expect(summary.rules.recheck_ip_hashes).toMatchObject({ nulled: 1, batches: 1, remaining: 0 });
    expect(summary.rules.suggestion_ip_hashes).toMatchObject({ nulled: 1 });
    expect(summary.rules.scheduled_polls).toMatchObject({ deleted: 1 });
    expect(summary.rules.fetches).toMatchObject({ deleted: 1 });
    expect(summary.rules.closed_postings).toMatchObject({ deleted: 1 });
    expect(summary.growth).toMatchObject({ estimated: true, robotsCacheHosts: { count: 1, capped: false } });
    const tables = (summary.growth as Exclude<typeof summary.growth, 'skipped' | null>).tables;
    expect(Object.keys(tables).sort()).toEqual(['attempts', 'counters', 'drained_batches', 'host_permits', 'model_spend', 'reservations', 'robots_cache']);
    for (const table of Object.values(tables)) {
      expect(table.bytes).toBeGreaterThan(0);
      expect(table.estimatedRows === null || table.estimatedRows >= 0).toBe(true); // an estimate: null before the first analyze
    }

    // the summary holds numbers, booleans, timestamps and fixed words only
    const text = JSON.stringify(summary);
    expect(text).not.toMatch(/https?:|[0-9a-f]{16}|[0-9a-f]{8}-[0-9a-f]{4}|greenhouse|acme/i);
    const leaves: [string, unknown][] = [];
    const walk = (value: unknown, path: string): void => {
      if (value !== null && typeof value === 'object') for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
      else leaves.push([path, value]);
    };
    walk(summary, '');
    for (const [path, value] of leaves) {
      if (path === '.startedAt' || path === '.finishedAt') expect(value).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/);
      else if (value !== null) expect(['number', 'boolean'], path).toContain(typeof value); // null: an estimate before the first analyze
    }
  });

  test('a second whole run changes nothing', async () => {
    await everything();
    await runPurge(options());
    const tables = [['fetches', 'id'], ['scheduled_polls', 'poll_id'], ['recheck_requests', 'id'], ['suggestions', 'id'], ['postings', 'id']] as const;
    const before = await xminDigests(session, tables);
    const second = await runPurge(options());
    for (const result of Object.values(second.rules)) expect(result).toMatchObject({ batches: 0, remaining: 0 });
    expect(await xminDigests(session, tables)).toEqual(before);
  });

  test('an interrupted run (a throw between batches) leaves a consistent state, reports the error, and the next run finishes', async () => {
    for (let index = 0; index < 7; index += 1) await addClassifications(session, await addPosting(session, { lifecycle: 'closed', closedAgo: (100 + index) * DAY_MS }));
    await addFetch(session, 40 * DAY_MS);
    const first = await runPurge(
      options({
        batchSize: 2,
        onBatch: ({ rule, batch }) => {
          if (rule === 'closed_postings' && batch === 2) throw new Error('boom: the process was killed here');
        },
      }),
    );
    expect(first.errors).toEqual([{ rule: 'closed_postings', code: 'Error' }]);
    expect(first.rules.closed_postings).toMatchObject({ deleted: 4, batches: 2, remaining: 3, error: { code: 'Error' } });
    expect(first.rules.fetches).toMatchObject({ deleted: 1 }); // the other rules were not stopped
    expect(JSON.stringify(first)).not.toContain('boom');
    // consistent: whole batches only, and no child row without its parent (the FKs) nor a parent that lost only some children
    expect(await count(session, `SELECT 1 FROM postings`)).toBe(3);
    expect(await count(session, `SELECT 1 FROM classifications`)).toBe(3);
    expect(await count(session, `SELECT 1 FROM classification_negatives`)).toBe(3);
    const second = await runPurge(options({ batchSize: 2 }));
    expect(second.errors).toEqual([]);
    expect(second.rules.closed_postings).toMatchObject({ deleted: 3, remaining: 0 });
    expect(await count(session, `SELECT 1 FROM postings`)).toBe(0);
  });

  test('a statement that fails inside a batch rolls the whole batch back: never half a batch', async () => {
    for (let index = 0; index < 4; index += 1) await addClassifications(session, await addPosting(session, { lifecycle: 'closed', closedAgo: (100 + index) * DAY_MS }));
    let deletes = 0;
    const failing = {
      query: async (text: string, values?: unknown[]) => {
        if (text.startsWith('DELETE FROM postings') && (deletes += 1) === 2) throw Object.assign(new Error('disk full'), { code: '53100' });
        return session.query(text, values);
      },
    };
    const result = await purgeClosedPostings(options({ client: failing, batchSize: 2 }));
    expect(result).toMatchObject({ deleted: 2, batches: 1, remaining: 2, error: { code: '53100' } });
    expect(await count(session, `SELECT 1 FROM postings`)).toBe(2);
    expect(await count(session, `SELECT 1 FROM classifications`)).toBe(2);
    expect((await purgeClosedPostings(options({ batchSize: 2 }))).remaining).toBe(0);
  });

  test('the budget and the abort signal are checked between batches: the rule stops, reports what is owed, and the committed batches stay', async () => {
    for (let index = 0; index < 6; index += 1) await addFetch(session, (40 + index) * DAY_MS);
    let clock = 0;
    const timer = () => clock;
    const budget = await purgeFetches(options({ batchSize: 2, timer, deadlineAt: 10, onBatch: () => void (clock += 6) }));
    expect(budget).toMatchObject({ deleted: 4, batches: 2, remaining: 2, stopped: 'deadline' });
    const controller = new AbortController();
    const aborted = await purgeFetches(options({ batchSize: 1, signal: controller.signal, onBatch: () => controller.abort() }));
    expect(aborted).toMatchObject({ deleted: 1, batches: 1, remaining: 1, stopped: 'aborted' });
    // with a budget already spent, runPurge starts no batch at all and says so for every rule
    const spent = await runPurge(options({ timer: () => (clock += 5), budgetMs: 1 }));
    expect(Object.values(spent.rules).every((rule) => rule.batches === 0)).toBe(true);
    expect(spent.rules.fetches).toMatchObject({ stopped: 'deadline', remaining: 1 });
    expect(spent.growth).toBe('skipped'); // the telemetry does not run past the budget
  });

  test('D19-2: one purge at a time: a second purge on another connection returns skipped without touching a row, and the lock is released afterwards, on abort too', async () => {
    await everything();
    const other = await db.connect();
    const tables = [['fetches', 'id'], ['scheduled_polls', 'poll_id'], ['recheck_requests', 'id'], ['suggestions', 'id'], ['postings', 'id']] as const;
    let second: Awaited<ReturnType<typeof runPurge>> | undefined;
    let during: string[] = [];
    const first = await runPurge(
      options({
        batchSize: 1,
        // after a committed batch, outside any transaction, with the purge lock still held: a second purge arrives
        onBatch: async ({ rule, batch }) => {
          if (rule !== 'recheck_ip_hashes' || batch !== 1) return;
          during = await xminDigests(session, tables);
          second = await runPurge({ client: other, now: () => NOW });
          expect(await xminDigests(session, tables)).toEqual(during); // the second purge touched nothing
        },
      }),
    );
    expect(second).toMatchObject({ skipped: 'already_running', rules: {}, growth: null, errors: [] });
    expect(first.skipped).toBeUndefined();
    expect(first.errors).toEqual([]);
    expect(first.rules.fetches).toMatchObject({ deleted: 1 });
    // released: the other connection can purge now
    expect((await runPurge({ client: other, now: () => NOW })).skipped).toBeUndefined();
    // and after an abort
    const controller = new AbortController();
    controller.abort();
    expect((await runPurge(options({ signal: controller.signal }))).skipped).toBeUndefined();
    expect((await runPurge({ client: other, now: () => NOW })).skipped).toBeUndefined();
    // pg_locks is cluster-wide and every test file's scratch database lives on the same server (files run in parallel): count only THIS database's lock on the purge key
    expect(
      (
        await session.query(
          `SELECT count(*)::int AS n FROM pg_locks
            WHERE locktype = 'advisory' AND granted AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
              AND ((classid::bigint << 32) | objid::bigint) = hashtextextended('ancora.purge', 0)`,
        )
      ).rows[0]?.n,
    ).toBe(0);
  });

  test("D19-2: the Checker's FK crossing: unserialised, a fetch SET NULL and a posting CASCADE deadlock through the same recheck rows (40P01); two purges cannot", async () => {
    const other = await db.connect();
    // A row trigger that sleeps AFTER the row is locked makes the crossing certain: each side locks its first request row, sleeps, then wants the other side's
    await session.query(`CREATE FUNCTION slow_request() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_sleep(0.4); RETURN COALESCE(NEW, OLD); END $$`);
    await session.query(`CREATE TRIGGER slow_request BEFORE UPDATE OR DELETE ON recheck_requests FOR EACH ROW EXECUTE FUNCTION slow_request()`);
    const seedCrossing = async () => {
      await resetTables(session);
      const [p1, p2] = [await addPosting(session, { lifecycle: 'closed', closedAgo: 101 * DAY_MS }), await addPosting(session, { lifecycle: 'closed', closedAgo: 100 * DAY_MS })];
      const [f1, f2] = [await addFetch(session, 41 * DAY_MS), await addFetch(session, 40 * DAY_MS)];
      // the fetch rule reaches request A (on f1) then B (on f2); the posting rule reaches B (on p1) then A (on p2)
      await addRecheck(session, p2 as number, 50 * DAY_MS, { concludedFetchId: f1 as number, ipHash: null });
      await addRecheck(session, p1 as number, 50 * DAY_MS, { concludedFetchId: f2 as number, ipHash: null });
    };
    try {
      await seedCrossing();
      const bare = await Promise.all([purgeFetches(options({ batchSize: 2 })), purgeClosedPostings({ client: other, now: () => NOW, batchSize: 2 })]);
      expect(bare.map((result) => result.error?.code)).toContain('40P01'); // the hazard is real
      await session.query('ROLLBACK').catch(() => undefined);

      await seedCrossing();
      const settled = await Promise.all([runPurge(options({ batchSize: 2 })), runPurge({ client: other, now: () => NOW, batchSize: 2 })]);
      for (const summary of settled) expect(summary.errors).toEqual([]);
      expect(settled.filter((summary) => summary.skipped === 'already_running')).toHaveLength(1);
      expect(await count(session, `SELECT 1 FROM fetches`)).toBe(0);
      expect(await count(session, `SELECT 1 FROM postings`)).toBe(0);
    } finally {
      await session.query(`DROP TRIGGER slow_request ON recheck_requests`);
      await session.query(`DROP FUNCTION slow_request()`);
    }
  });

  test('options are validated before any statement', async () => {
    const calls: string[] = [];
    const client = { query: async (text: string) => (calls.push(text), { rows: [], rowCount: 0 }) };
    for (const bad of [{ batchSize: 0 }, { batchSize: 5001 }, { batchSize: 1.5 }, { maxBatches: 0 }, { lockTimeoutMs: 0 }, { statementTimeoutMs: 50 }, { budgetMs: 0 }]) {
      await expect(runPurge({ client, now: () => NOW, ...bad })).rejects.toThrow(RangeError);
    }
    expect(calls).toEqual([]);
  });
});
