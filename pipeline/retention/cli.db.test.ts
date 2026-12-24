// Row D19 decision 4, the thin CLI (`scripts/purge.ts`) on a REAL local PostgreSQL: the database here is the test's own `jb_test_<uuid>`, on this machine. The script is NOT run against any
// real database. The guard cases that need no database are in `cli.test.ts`.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { purge } from '../../scripts/purge.ts';
import { PURGE_LOCK_SQL, PURGE_UNLOCK_SQL } from './index.ts';
import { addClassifications, addFetch, addPoll, addPosting, addRecheck, addSuggestion, count, DAY_MS, HOUR, NOW, resetTables } from './testing/db.ts';

let db: TestDatabase;
let session: pg.Client;
beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
});
afterAll(async () => {
  await db?.drop();
});
beforeEach(async () => {
  await resetTables(session);
});

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

describe('scripts/purge.ts', () => {
  test('one purge end to end: one JSON line that is the summary, exit code 0, the old rows gone and the young ones kept', async () => {
    const closed = await addPosting(session, { lifecycle: 'closed', closedAgo: 91 * DAY_MS });
    await addClassifications(session, closed);
    const live = await addPosting(session);
    await addRecheck(session, live, 8 * DAY_MS);
    await addSuggestion(session, 8 * DAY_MS);
    await addFetch(session, 31 * DAY_MS);
    await addFetch(session, 2 * HOUR);
    await addPoll(session, 8 * DAY_MS);
    const stdout = sink();
    const stderr = sink();
    const result = await purge({ DATABASE_URL: db.url, PURGE_BATCH_SIZE: '1' }, { stdout, stderr, now: () => NOW });
    expect(result.code).toBe(0);
    expect(stderr.chunks).toEqual([]);
    expect(stdout.chunks).toHaveLength(1);
    expect(stdout.chunks[0]?.endsWith('\n')).toBe(true);
    const line = JSON.parse(stdout.chunks[0] as string);
    expect(line).toEqual(JSON.parse(JSON.stringify(result.summary)));
    expect(line).toMatchObject({ errors: [], startedAt: NOW.toISOString(), rules: { fetches: { deleted: 1 }, closed_postings: { deleted: 1 }, scheduled_polls: { deleted: 1 }, recheck_ip_hashes: { nulled: 1 }, suggestion_ip_hashes: { nulled: 1 } } });
    expect(stdout.chunks[0]).not.toContain(db.url);
    expect(await count(session, `SELECT 1 FROM fetches`)).toBe(1);
    expect(await count(session, `SELECT 1 FROM postings WHERE lifecycle = 'closed'`)).toBe(0);
    expect(await count(session, `SELECT 1 FROM classifications`)).toBe(0);
    expect(await count(session, `SELECT 1 FROM recheck_requests WHERE ip_hash IS NOT NULL`)).toBe(0);
    // the session is closed: nothing of the CLI's stays connected
    expect((await session.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state <> 'idle'`)).rows[0]?.n).toBe(0);
  });

  test('a run that stops (here: an abort signal fired before it starts) is still exit code 0, with the owed rows in the summary', async () => {
    await addFetch(session, 40 * DAY_MS);
    const controller = new AbortController();
    controller.abort();
    const stdout = sink();
    const result = await purge({ DATABASE_URL: db.url }, { stdout, stderr: sink(), signal: controller.signal, now: () => NOW });
    expect(result.code).toBe(0);
    expect(result.summary?.rules.fetches).toMatchObject({ deleted: 0, batches: 0, stopped: 'aborted', remaining: 1 });
    expect(await count(session, `SELECT 1 FROM fetches`)).toBe(1);
  });

  test('a second purge while one holds the purge lock prints a summary that says so, touches nothing and exits 0 (D19-2)', async () => {
    await addFetch(session, 40 * DAY_MS);
    const holder = await db.connect();
    await holder.query(PURGE_LOCK_SQL);
    const stdout = sink();
    const result = await purge({ DATABASE_URL: db.url }, { stdout, stderr: sink(), now: () => NOW });
    expect(result.code).toBe(0);
    expect(JSON.parse(stdout.chunks[0] as string)).toMatchObject({ skipped: 'already_running', rules: {}, errors: [] });
    expect(await count(session, `SELECT 1 FROM fetches`)).toBe(1);
    await holder.query(PURGE_UNLOCK_SQL);
    expect((await purge({ DATABASE_URL: db.url }, { stdout: sink(), stderr: sink(), now: () => NOW })).summary?.rules.fetches).toMatchObject({ deleted: 1 });
  });

  test('a database that cannot be reached is exit code 1 with one line on stderr and no password in it', async () => {
    const stdout = sink();
    const stderr = sink();
    const result = await purge({ DATABASE_URL: 'postgres://nobody:hunter2@127.0.0.1:1/none' }, { stdout, stderr, now: () => NOW });
    expect(result.code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]).not.toContain('hunter2');
  });

  test('the default clock is the system clock: with no `now` the cutoffs are real (a fetch of 2026 is not older than 30 days next to the real today)', async () => {
    // a row 40 days before the REAL now is deleted; one 29 days before it is kept: proves `now` defaults to `new Date()` and the CLI reads no other clock
    const real = Date.now();
    const insert = (days: number) => session.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome) VALUES (1, gen_random_uuid(), $1::timestamptz, 'healthy')`, [new Date(real - days * DAY_MS).toISOString()]);
    await insert(40);
    await insert(29);
    const result = await purge({ DATABASE_URL: db.url }, { stdout: sink(), stderr: sink() });
    expect(result.code).toBe(0);
    expect(await count(session, `SELECT 1 FROM fetches`)).toBe(1);
  });
});
