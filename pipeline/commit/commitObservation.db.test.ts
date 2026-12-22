// Row D5b: the commit on a REAL local PostgreSQL (npm run test:db): one transaction per board, the
// lease fence, the observation key, suspect acceptance from the `fetches` rows, the posting writes
// with the D5a plan, the D4 board patch. Tests are tables of cases in data; the observation
// instants are fixed values, the lease is taken with plain SQL on the database's own clock.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { makePosting, parsedBody } from '../core/fixtures/postings.ts';
import { normalizePosting } from '../core/normalize.ts';
import type { FetchResult } from '../core/adapter.ts';
import { PATCH_META_KEYS as POSTING_META_KEYS } from '../lifecycle/types.ts';
import { PATCH_META_KEYS as BOARD_META_KEYS } from '../scheduling/types.ts';
import { commitObservation } from './commitObservation.ts';
import { BoardNotFoundError } from './errors.ts';
import { at, buildCommitInput, HOUR, httpError, LEASE_OWNER, LEASE_TOKEN, ok, rawRange, T0, uuid, type Scenario } from './testing/fixtures.ts';
import type { CommitClient, CommitPool, CommitResult } from './types.ts';

let db: TestDatabase;
let pool: pg.Pool;
let session: pg.Client;

/** Every statement text any commit of this file sent (the last test scans it for meta keys). */
const allStatements: string[] = [];

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  pool = new pg.Pool({ connectionString: db.url, max: 8 });
});

afterAll(async () => {
  await pool?.end();
  await db?.drop();
});

beforeEach(async () => {
  await session.query('TRUNCATE postings, fetches, boards, companies, role_taxonomy RESTART IDENTITY CASCADE');
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  await addBoard();
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  // No commit may leave a connection checked out, whatever it did.
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
let pollCounter = 100;
let tokenCounter = 9000;
const nextPoll = () => (pollCounter += 1);
const nextToken = () => uuid((tokenCounter += 1));
const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);

async function addBoard(overrides: Row = {}): Promise<void> {
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example') ON CONFLICT DO NOTHING`);
  const row: Row = { id: 1, company_id: 1, ats: 'toy', slug: 'acme', host: 'boards.example.com', tier: 'active', created_at: '2026-12-01T00:00:00Z', ...overrides };
  const keys = Object.keys(row);
  await session.query(`INSERT INTO boards (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
}

/** A claim, by plain SQL (D6 writes the real one): owner, token and an expiry on the database's own wall clock. */
async function claim(o: { boardId?: number; owner?: string; token?: string; ms?: number } = {}): Promise<void> {
  await session.query(
    `UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + ($4::int * interval '1 millisecond') WHERE id = $1`,
    [o.boardId ?? 1, o.owner ?? LEASE_OWNER, o.token ?? LEASE_TOKEN, o.ms ?? 30 * 60_000],
  );
}

const board = async (id = 1): Promise<Row> => (await session.query('SELECT * FROM boards WHERE id = $1', [id])).rows[0];
const fetchRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM fetches ORDER BY id')).rows;
const postingRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM postings ORDER BY external_id')).rows;
const posting = async (externalId: string): Promise<Row> => (await session.query('SELECT * FROM postings WHERE external_id = $1', [externalId])).rows[0];
const lifecycles = async (): Promise<Record<string, string>> =>
  Object.fromEntries((await postingRows()).map((row) => [row.external_id as string, row.lifecycle as string]));

/** Every row of the three tables the commit writes, as one comparable string. */
async function snapshot(): Promise<string> {
  const rows: Row[][] = [];
  for (const table of ['boards', 'postings', 'fetches']) rows.push((await session.query(`SELECT * FROM ${table} ORDER BY id`)).rows);
  return JSON.stringify(rows);
}

interface Spy {
  readonly pool: CommitPool;
  readonly statements: string[];
  readonly releases: (boolean | undefined)[];
}

/** A pool that records every statement and release, and can fail on demand. */
function spyPool(opts: { failWhen?: (text: string) => boolean; failRollback?: boolean } = {}): Spy {
  const statements: string[] = [];
  const releases: (boolean | undefined)[] = [];
  return {
    statements,
    releases,
    pool: {
      async connect(): Promise<CommitClient> {
        const client = await pool.connect();
        return {
          async query(text, values) {
            statements.push(text);
            allStatements.push(text);
            if (opts.failWhen?.(text)) throw new Error('injected failure');
            if (opts.failRollback === true && text === 'ROLLBACK') throw new Error('injected rollback failure');
            return (await client.query(text, values)) as never;
          },
          release(destroy) {
            releases.push(destroy);
            client.release(destroy);
          },
        };
      },
    },
  };
}

type Run = Omit<Scenario, 'poll' | 'observedAt'> & { poll?: number; observedAt?: Date; hours?: number; claim?: boolean; spy?: Spy };

/**
 * One commit the way D15a will call it: the board's current count and failure count are read from the
 * row, the lease is taken by SQL (unless `claim: false`), the result is classified with the real
 * `classifyFetch`. `hours` is the observation's time after T0.
 */
async function run(scenario: Run): Promise<{ result: CommitResult; input: ReturnType<typeof buildCommitInput> }> {
  const current = await board(scenario.boardId ?? 1);
  const token = scenario.leaseToken ?? nextToken();
  if (scenario.claim !== false) await claim({ boardId: scenario.boardId ?? 1, token, owner: scenario.leaseOwner });
  const input = buildCommitInput({
    lastJobCount: current.last_job_count as number | null,
    consecutiveFailures: current.consecutive_failures as number,
    possiblyInScopeSeen: true,
    ...scenario,
    leaseToken: token,
    poll: scenario.poll ?? nextPoll(),
    observedAt: scenario.observedAt ?? at(scenario.hours ?? 0),
  });
  const result = await commitObservation(scenario.spy?.pool ?? spyPool().pool, input);
  return { result, input };
}

/** Seeds the board with `count` open postings through a real healthy commit at `hours`. */
async function seed(count: number, hours = -1): Promise<void> {
  const { result } = await run({ result: ok(rawRange(1, count)), hours });
  expect(result).toMatchObject({ status: 'committed', outcome: 'healthy' });
}

const committed = (result: CommitResult) => {
  if (result.status !== 'committed') throw new Error(`expected a committed result, got ${result.status}`);
  return result;
};

const leaseCleared = (row: Row) => [row.lease_owner, row.lease_token, row.lease_until];

// ---------------------------------------------------------------------------------------
// decisions 1, 4, 5, 6: the happy path and the lifecycle over observations
// ---------------------------------------------------------------------------------------

describe('a healthy observation', () => {
  test('the first one inserts the postings, sets the receipt, the tier and the next due time, writes the fetch row and releases the lease', async () => {
    await addBoard({ id: 2, slug: 'candidate', tier: 'candidate' });
    const { result, input } = await run({ boardId: 2, result: ok(rawRange(1, 5)), hours: 0, runId: 'run-77' });
    const done = committed(result);
    expect(done).toMatchObject({ outcome: 'healthy', acceptedSuspect: false, lifecycle: { mode: 'full', inserted: 5, updated: 0, counts: { opened: 5, missing: 0, closed: 0, reopened: 0 } } });
    expect(done.events.map((event) => event.kind)).toEqual(['opened', 'opened', 'opened', 'opened', 'opened']);
    expect(done.boardPatchMeta).toEqual({ reason: 'healthy' });
    expect(typeof done.fetchId).toBe('number');

    const rows = await postingRows();
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({ board_id: '2', lifecycle: 'open', miss_count: 0, closed_at: null });
    expect(iso(rows[0].first_seen_at)).toBe(T0.toISOString());
    expect(iso(rows[0].last_seen_at)).toBe(T0.toISOString());
    const expected = normalizePosting(makePosting(1));
    expect(rows[0]).toMatchObject({ external_id: 'job-1', url: expected.url, apply_url: expected.applyUrl, title_raw: expected.titleRaw, location_raw: expected.locationRaw, department_raw: 'Marketing', input_hash: expected.inputHash, desc_excerpt: expected.descExcerpt, desc_hash: expected.descHash, cluster_key: null });
    expect(iso(rows[0].ats_posted_at)).toBe('2026-12-01T00:00:00.000Z');

    const after = await board(2);
    expect(after).toMatchObject({ tier: 'active', last_job_count: 5, consecutive_failures: 0, cadence_seconds: 7200, suspect_streak: 0, suspect_since: null });
    expect(iso(after.last_healthy_fetch_at)).toBe(T0.toISOString());
    expect(iso(after.last_fetch_at)).toBe(T0.toISOString());
    expect(iso(after.next_due_at)).toBe(at(2).toISOString());
    expect(iso(after.last_in_scope_seen_at)).toBe(T0.toISOString());
    expect(leaseCleared(after)).toEqual([null, null, null]);

    const fetches = await fetchRows();
    expect(fetches).toHaveLength(1);
    expect(fetches[0]).toMatchObject({ board_id: '2', poll_id: input.observation.pollId, run_id: 'run-77', outcome: 'healthy', http_status: 200, job_count: 5, reported_total: 5, error: null });
    expect(iso(fetches[0].started_at)).toBe(T0.toISOString());
    expect(String(fetches[0].id)).toBe(String(done.fetchId));
  });

  test('two healthy absences: missing, then closed with closed_at at the second observation and the excerpt nulled (the CHECKs hold)', async () => {
    await seed(6);
    const first = committed((await run({ result: ok(rawRange(1, 4)), hours: 0 })).result);
    expect(first.lifecycle.counts).toEqual({ opened: 0, missing: 2, closed: 0, reopened: 0 });
    expect(await lifecycles()).toMatchObject({ 'job-1': 'open', 'job-5': 'missing', 'job-6': 'missing' });
    expect(await posting('job-5')).toMatchObject({ miss_count: 1, closed_at: null });
    expect((await posting('job-5')).desc_excerpt).not.toBeNull();
    expect(iso((await posting('job-1')).last_seen_at)).toBe(T0.toISOString());

    const second = committed((await run({ result: ok(rawRange(1, 4)), hours: 2 })).result);
    expect(second.lifecycle.counts).toEqual({ opened: 0, missing: 0, closed: 2, reopened: 0 });
    expect(await lifecycles()).toMatchObject({ 'job-5': 'closed', 'job-6': 'closed', 'job-4': 'open' });
    const closed = await posting('job-5');
    expect(closed).toMatchObject({ miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect(iso(closed.closed_at)).toBe(at(2).toISOString());
    // The receipt and the count follow the healthy observations.
    expect(await board()).toMatchObject({ last_job_count: 4 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });

  test('a third absence changes nothing more: a closed posting stays closed, never deleted here', async () => {
    await seed(6);
    for (const hours of [0, 2, 4]) await run({ result: ok(rawRange(1, 4)), hours });
    expect(await posting('job-5')).toMatchObject({ lifecycle: 'closed', miss_count: 2 });
    expect(iso((await posting('job-5')).closed_at)).toBe(at(2).toISOString());
  });

  test('reopen from missing: the same id and first_seen_at, miss count back to 0, an event with the time away', async () => {
    await seed(6);
    await run({ result: ok(rawRange(1, 4)), hours: 0 });
    const before = await posting('job-5');
    const { result } = await run({ result: ok(rawRange(1, 6)), hours: 2 });
    const done = committed(result);
    expect(done.lifecycle.counts).toMatchObject({ reopened: 2 });
    expect(done.events.filter((event) => event.kind === 'reopened').map((event) => event.externalId)).toEqual(['job-5', 'job-6']);
    const after = await posting('job-5');
    expect(after).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null });
    expect(iso(after.first_seen_at)).toBe(iso(before.first_seen_at));
    expect(iso(after.last_seen_at)).toBe(at(2).toISOString());
    expect(after.desc_excerpt).toBe(normalizePosting(makePosting(5)).descExcerpt);
  });

  test('reopen from closed: the same id, and descriptionNeeded refills the excerpt and the hash although input_hash is unchanged', async () => {
    await seed(6);
    for (const hours of [0, 2]) await run({ result: ok(rawRange(1, 4)), hours });
    const closed = await posting('job-5');
    expect(closed).toMatchObject({ lifecycle: 'closed', desc_excerpt: null, desc_hash: null });
    const { result } = await run({ result: ok(rawRange(1, 6)), hours: 4 });
    const event = committed(result).events.find((candidate) => candidate.kind === 'reopened' && candidate.externalId === 'job-5');
    expect(event).toMatchObject({ kind: 'reopened', previous: 'closed', previousClosedAt: at(2) });
    const reopened = await posting('job-5');
    const expected = normalizePosting(makePosting(5));
    expect(reopened).toMatchObject({ id: closed.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: closed.input_hash });
    expect(reopened.desc_excerpt).toBe(expected.descExcerpt);
    expect(reopened.desc_hash).toBe(expected.descHash);
    expect(reopened.desc_hash).not.toBeNull();
  });

  test('a changed posting refreshes its content, hash and excerpt; a changed apply link alone refreshes the link; an unchanged one is not touched', async () => {
    await seed(3);
    const edited = [
      makePosting(1, { titleRaw: 'Head of Brand', descriptionText: 'A brand new description.' }),
      makePosting(2, { applyUrl: 'https://boards.example.com/acme/jobs/2/apply-now' }),
      makePosting(3),
    ];
    const before = await postingRows();
    const { result } = await run({ result: ok(edited), hours: 2 });
    expect(committed(result).lifecycle).toMatchObject({ inserted: 0, updated: 3 });
    const [one, two, three] = await postingRows();
    expect(one).toMatchObject({ title_raw: 'Head of Brand', desc_excerpt: 'A brand new description.' });
    expect(one.input_hash).not.toBe(before[0].input_hash);
    expect(two).toMatchObject({ apply_url: 'https://boards.example.com/acme/jobs/2/apply-now', input_hash: before[1].input_hash, desc_excerpt: before[1].desc_excerpt });
    expect(three).toMatchObject({ title_raw: before[2].title_raw, input_hash: before[2].input_hash });
    expect(iso(three.last_seen_at)).toBe(at(2).toISOString());
  });
});

// ---------------------------------------------------------------------------------------
// decision 1: the observation key, the fence, rollback
// ---------------------------------------------------------------------------------------

describe('the observation key (C3: fetches.poll_id is unique)', () => {
  test('a replay of the same poll is already_applied: every column of every table is unchanged, and no second miss', async () => {
    await seed(4);
    const first = await run({ result: ok(rawRange(1, 3)), hours: 0, poll: 500 });
    expect(committed(first.result).lifecycle.counts.missing).toBe(1);
    const applied = await snapshot();
    expect(await lifecycles()).toMatchObject({ 'job-4': 'missing' });

    // The replay arrives with a fresh lease (the first one was released): still stopped by the key.
    const replay = await run({ result: ok(rawRange(1, 3)), hours: 0, poll: 500 });
    expect(replay.result).toEqual({ status: 'already_applied' });
    // Everything but the lease the test itself took is unchanged.
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = 1');
    expect(await snapshot()).toBe(applied);
    expect(await lifecycles()).toMatchObject({ 'job-4': 'missing' });
    expect(await posting('job-4')).toMatchObject({ miss_count: 1 });

    // The same poll, but later (a retry that arrives after the cadence): still the same key, still no second miss.
    const retry = await run({ result: ok(rawRange(1, 3)), hours: 2, poll: 500 });
    expect(retry.result).toEqual({ status: 'already_applied' });
    expect(await lifecycles()).toMatchObject({ 'job-4': 'missing' });
    expect(await fetchRows()).toHaveLength(2);
  });

  test('with the lease kept (releaseLease false) the replay passes the fence and is stopped by the key alone', async () => {
    const token = nextToken();
    const first = await run({ result: ok(rawRange(1, 3)), hours: 0, poll: 600, leaseToken: token, releaseLease: false });
    expect(first.result.status).toBe('committed');
    const applied = await snapshot();
    const replay = await run({ result: ok(rawRange(1, 3)), hours: 0, poll: 600, leaseToken: token, claim: false, releaseLease: false });
    expect(replay.result).toEqual({ status: 'already_applied' });
    expect(await snapshot()).toBe(applied);
  });

  test('a different poll with identical content is a new observation: it refreshes the receipt', async () => {
    await seed(3);
    const receipt = iso((await board()).last_healthy_fetch_at);
    const { result } = await run({ result: ok(rawRange(1, 3)), hours: 2 });
    expect(result.status).toBe('committed');
    expect(iso((await board()).last_healthy_fetch_at)).not.toBe(receipt);
    expect(await fetchRows()).toHaveLength(2);
  });
});

describe('the lease fence', () => {
  const untouched = async (scenario: Run, expected: CommitResult) => {
    await seed(3);
    const before = await snapshot();
    const { result } = await run(scenario);
    expect(result).toEqual(expected);
    return before;
  };

  test('a wrong token is stale_lease and nothing is written (not even the fetch row)', async () => {
    await seed(3);
    await claim({ token: nextToken() });
    const before = await snapshot();
    const { result } = await run({ result: ok(rawRange(1, 2)), hours: 2, claim: false, leaseToken: uuid(1234) });
    expect(result).toEqual({ status: 'stale_lease' });
    expect(await snapshot()).toBe(before);
  });

  test('a wrong owner is stale_lease and nothing is written', async () => {
    await seed(3);
    await claim({ owner: 'run-2', token: LEASE_TOKEN });
    const before = await snapshot();
    const { result } = await run({ result: ok(rawRange(1, 2)), hours: 2, claim: false, leaseOwner: 'run-1', leaseToken: LEASE_TOKEN });
    expect(result).toEqual({ status: 'stale_lease' });
    expect(await snapshot()).toBe(before);
  });

  test('an expired lease (the wall clock, not now()) is stale_lease and nothing is written', async () => {
    await seed(3);
    await claim({ token: LEASE_TOKEN, ms: -1_000 });
    const before = await snapshot();
    const { result } = await run({ result: ok(rawRange(1, 2)), hours: 2, claim: false, leaseToken: LEASE_TOKEN });
    expect(result).toEqual({ status: 'stale_lease' });
    expect(await snapshot()).toBe(before);
  });

  test('no lease at all is stale_lease', async () => {
    const before = await untouched({ result: ok(rawRange(1, 2)), hours: 2, claim: false }, { status: 'stale_lease' });
    expect(await snapshot()).toBe(before);
  });

  test('every observation kind is fenced, the ones without a fetch row included', async () => {
    await seed(3);
    const before = await snapshot();
    const results: FetchResult[] = [httpError(500), { kind: 'aborted' }, { kind: 'robots_blocked' }, { kind: 'robots_refresh_failed' }, { kind: 'host_unavailable', reason: 'parked', until: at(5) }];
    for (const [index, observation] of results.entries()) {
      const { result } = await run({ result: observation, hours: 2 + index, claim: false, leaseToken: uuid(4321) });
      expect(result, observation.kind).toEqual({ status: 'stale_lease' });
    }
    expect(await snapshot()).toBe(before);
  });

  test('the lease expires between the first and the final fence: rolled back, nothing written, the lease still held', async () => {
    await seed(4);
    const token = nextToken();
    await claim({ token });
    const before = await snapshot();
    const reads: Date[] = [];
    const fenceClock = () => {
      const now = reads.length === 0 ? new Date() : new Date(Date.now() + 2 * HOUR);
      reads.push(now);
      return now;
    };
    const { result } = await run({ result: ok(rawRange(1, 2)), hours: 2, claim: false, leaseToken: token, fenceClock });
    expect(result).toEqual({ status: 'stale_lease' });
    expect(reads).toHaveLength(2);
    expect(await snapshot()).toBe(before);
    expect((await board()).lease_token).toBe(token);
  });

  test('the clock is read twice on a successful commit, and the database clock is the default', async () => {
    const spy = spyPool();
    await run({ result: ok(rawRange(1, 2)), hours: 0, spy });
    expect(spy.statements.filter((text) => text === 'SELECT clock_timestamp() AS now')).toHaveLength(2);
  });

  test('the lease is released by default, and kept when asked', async () => {
    await run({ result: ok(rawRange(1, 2)), hours: 0 });
    expect(leaseCleared(await board())).toEqual([null, null, null]);
    const token = nextToken();
    await run({ result: ok(rawRange(1, 2)), hours: 2, leaseToken: token, releaseLease: false });
    expect(await board()).toMatchObject({ lease_owner: LEASE_OWNER, lease_token: token });
    expect((await board()).lease_until).toBeInstanceOf(Date);
    // A released claim can be taken again and used.
    await run({ result: ok(rawRange(1, 2)), hours: 4 });
    expect(leaseCleared(await board())).toEqual([null, null, null]);
  });
});

describe('an error leaves nothing behind', () => {
  test('a failure after the postings step: no fetch row, no posting change, no board change, the lease kept, the connection back in the pool', async () => {
    await seed(4);
    const token = nextToken();
    await claim({ token });
    const before = await snapshot();
    const spy = spyPool({ failWhen: (text) => /^UPDATE boards SET (?!lease_owner)/.test(text) });
    await expect(run({ result: ok(rawRange(2, 6)), hours: 2, claim: false, leaseToken: token, spy })).rejects.toThrow('injected failure');
    expect(spy.statements.some((text) => text.startsWith('INSERT INTO postings'))).toBe(true);
    expect(spy.statements.at(-1)).toBe('ROLLBACK');
    expect(spy.releases).toEqual([false]);
    expect(await snapshot()).toBe(before);
    // The same observation then commits cleanly: nothing was half-applied.
    const retry = await run({ result: ok(rawRange(2, 6)), hours: 2, claim: false, leaseToken: token, poll: 700 });
    expect(retry.result.status).toBe('committed');
    expect(await lifecycles()).toMatchObject({ 'job-1': 'missing', 'job-5': 'open', 'job-6': 'open' });
  });

  test('a failure while writing the fetch row or reading the postings also rolls back', async () => {
    await seed(3);
    for (const marker of ['INSERT INTO fetches', 'SELECT id::text AS id, external_id', 'UPDATE postings AS p SET', 'lease_until FROM boards']) {
      const token = nextToken();
      await claim({ token });
      const before = await snapshot();
      const spy = spyPool({ failWhen: (text) => text.includes(marker) });
      await expect(run({ result: ok(rawRange(1, 2)), hours: 2, claim: false, leaseToken: token, spy }), marker).rejects.toThrow('injected failure');
      expect(await snapshot(), marker).toBe(before);
    }
  });

  test('a ROLLBACK that fails destroys the connection instead of returning it to the pool', async () => {
    await seed(3);
    const token = nextToken();
    await claim({ token });
    const before = await snapshot();
    const spy = spyPool({ failWhen: (text) => /^UPDATE boards SET (?!lease_owner)/.test(text), failRollback: true });
    await expect(run({ result: ok(rawRange(1, 3)), hours: 2, claim: false, leaseToken: token, spy })).rejects.toThrow('injected failure');
    expect(spy.releases).toEqual([true]);
    // The server rolled the abandoned transaction back when the connection closed: nothing changed, the row lock is free.
    expect(await snapshot()).toBe(before);
    await session.query('UPDATE boards SET suspect_streak = 0 WHERE id = 1');
  });

  test('a board that does not exist is a typed error and nothing is written', async () => {
    const input = buildCommitInput({ boardId: 99, result: ok(rawRange(1, 2)), poll: nextPoll(), observedAt: at(0) });
    const before = await snapshot();
    await expect(commitObservation(spyPool().pool, input)).rejects.toBeInstanceOf(BoardNotFoundError);
    expect(await snapshot()).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------
// decision 2: the other outcomes
// ---------------------------------------------------------------------------------------

describe('outcomes that never change a posting', () => {
  const CASES: Array<{
    name: string;
    result: FetchResult;
    fetchRow: { outcome: string; http_status: number | null } | null;
    board: (before: Row, after: Row) => void;
  }> = [
    {
      name: 'failed (500): a fetch row, the failure count, the 2 h backoff, the receipt untouched',
      result: httpError(500),
      fetchRow: { outcome: 'failed', http_status: 500 },
      board: (before, after) => {
        expect(after).toMatchObject({ consecutive_failures: 1, last_job_count: before.last_job_count });
        expect(iso(after.next_due_at)).toBe(at(2).toISOString());
        expect(iso(after.last_fetch_at)).toBe(T0.toISOString());
        expect(iso(after.last_healthy_fetch_at)).toBe(iso(before.last_healthy_fetch_at));
      },
    },
    {
      name: 'failed (429 with Retry-After): the host window is the minimum wait',
      result: httpError(429, { retryAfterRaw: '21600' }),
      fetchRow: { outcome: 'failed', http_status: 429 },
      board: (_before, after) => {
        expect(after.consecutive_failures).toBe(1);
        expect(iso(after.next_due_at)).toBe(at(6).toISOString());
      },
    },
    {
      name: 'not_found, unconfirmed (404): a fetch row, counted as a failure, not toward gone',
      result: httpError(404),
      fetchRow: { outcome: 'not_found', http_status: 404 },
      board: (_before, after) => {
        expect(after).toMatchObject({ consecutive_failures: 1, not_found_count: 0, first_not_found_at: null, tier: 'active' });
      },
    },
    {
      name: 'not_found, definitive (404): a fetch row and the first count toward gone, never a tier change on the first',
      result: httpError(404, { definitiveNotFound: true }),
      fetchRow: { outcome: 'not_found', http_status: 404 },
      board: (_before, after) => {
        expect(after).toMatchObject({ not_found_count: 1, consecutive_failures: 0, tier: 'active' });
        expect(iso(after.first_not_found_at)).toBe(T0.toISOString());
        expect(iso(after.next_due_at)).toBe(at(24).toISOString());
      },
    },
    {
      name: 'defer (robots refresh failed): NO fetch row, retried after 15 minutes',
      result: { kind: 'robots_refresh_failed' },
      fetchRow: null,
      board: (_before, after) => {
        expect(iso(after.next_due_at)).toBe(new Date(T0.getTime() + 15 * 60_000).toISOString());
        expect(after.consecutive_failures).toBe(0);
      },
    },
    {
      name: 'defer (host parked): NO fetch row, the board waits for the host',
      result: { kind: 'host_unavailable', reason: 'parked', until: at(3) },
      fetchRow: null,
      board: (_before, after) => {
        expect(iso(after.next_due_at)).toBe(at(3).toISOString());
      },
    },
    {
      name: 'blocked (robots disallows): NO fetch row, the board is flagged and rechecked daily',
      result: { kind: 'robots_blocked' },
      fetchRow: null,
      board: (_before, after) => {
        expect(after.blocked_by_robots).toBe(true);
        expect(iso(after.next_due_at)).toBe(at(24).toISOString());
      },
    },
    {
      name: 'aborted: NO fetch row, the board keeps its due time',
      result: { kind: 'aborted' },
      fetchRow: null,
      board: (before, after) => {
        expect(iso(after.next_due_at)).toBe(iso(before.next_due_at));
        expect(after.consecutive_failures).toBe(0);
      },
    },
  ];

  test.each(CASES.map((c) => [c.name, c] as const))('%s', async (_name, c) => {
    await seed(4);
    const before = await board();
    const postings = JSON.stringify(await postingRows());
    const fetchesBefore = (await fetchRows()).length;
    const { result } = await run({ result: c.result, hours: 0 });
    const done = committed(result);
    expect(done.lifecycle).toEqual({ mode: 'none', inserted: 0, updated: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } });
    expect(done.events).toEqual([]);
    expect(JSON.stringify(await postingRows())).toBe(postings);
    const fetches = await fetchRows();
    if (c.fetchRow === null) {
      expect(fetches).toHaveLength(fetchesBefore);
      expect(done.fetchId).toBeNull();
    } else {
      expect(fetches).toHaveLength(fetchesBefore + 1);
      expect(fetches.at(-1)).toMatchObject(c.fetchRow);
      expect(fetches.at(-1)?.error).toEqual(expect.any(String));
      expect(done.fetchId).not.toBeNull();
    }
    c.board(before, await board());
    expect(leaseCleared(await board())).toEqual([null, null, null]);
  });

  test('a replay of a defer, blocked or aborted observation cannot be stopped by a key (no fetch row), but it changes nothing it did not change the first time', async () => {
    await seed(3);
    const first = await run({ result: { kind: 'robots_blocked' }, hours: 0, poll: 900 });
    const state = await snapshot();
    const replay = await run({ result: { kind: 'robots_blocked' }, hours: 0, poll: 900 });
    expect(first.result.status).toBe('committed');
    expect(replay.result.status).toBe('committed');
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = 1');
    expect(await snapshot()).toBe(state);
  });
});

// ---------------------------------------------------------------------------------------
// decision 3: suspect acceptance, AC-F3
// ---------------------------------------------------------------------------------------

describe('AC-F3 end to end', () => {
  test('a partial pagination is failed: nothing is missed, nothing is closed', async () => {
    await seed(6);
    const partial: FetchResult = { kind: 'ok', status: 200, body: parsedBody(2, { postings: rawRange(1, 2), pagination: { complete: false, totalReported: 6 } }) };
    const { result } = await run({ result: partial, hours: 0 });
    expect(committed(result)).toMatchObject({ outcome: 'failed', lifecycle: { mode: 'none' } });
    expect(Object.values(await lifecycles()).every((state) => state === 'open')).toBe(true);
    expect((await fetchRows()).at(-1)).toMatchObject({ outcome: 'failed', job_count: null, reported_total: null });
  });

  test('a total that disagrees with the postings is failed too', async () => {
    await seed(6);
    const { result } = await run({ result: ok(rawRange(1, 4), 9), hours: 0 });
    expect(committed(result).outcome).toBe('failed');
    expect(Object.values(await lifecycles()).every((state) => state === 'open')).toBe(true);
  });

  test('an empty 200 from a 10-job board at 0, 3 and 6 h: suspect twice, accepted at the third because it spans 6 h; then ONE miss, nothing closes until the next healthy observation', async () => {
    await seed(10);
    const receipt = iso((await board()).last_healthy_fetch_at);

    const a = committed((await run({ result: ok([]), hours: 0 })).result);
    expect(a).toMatchObject({ outcome: 'suspect', acceptedSuspect: false, lifecycle: { mode: 'seen_only', inserted: 0, updated: 0 } });
    expect(await board()).toMatchObject({ suspect_streak: 1, last_job_count: 10 });
    expect(iso((await board()).suspect_since)).toBe(T0.toISOString());
    expect(iso((await board()).last_healthy_fetch_at)).toBe(receipt);
    expect(iso((await board()).next_due_at)).toBe(at(3).toISOString());
    expect(Object.values(await lifecycles()).every((state) => state === 'open')).toBe(true);
    expect((await fetchRows()).at(-1)).toMatchObject({ outcome: 'suspect', job_count: 0, reported_total: 0 });

    const b = committed((await run({ result: ok([]), hours: 3 })).result);
    expect(b.acceptedSuspect).toBe(false);
    expect(await board()).toMatchObject({ suspect_streak: 2 });
    expect(iso((await board()).suspect_since)).toBe(T0.toISOString());
    expect(Object.values(await lifecycles()).every((state) => state === 'open')).toBe(true);

    const c = committed((await run({ result: ok([]), hours: 6 })).result);
    expect(c).toMatchObject({ outcome: 'suspect', acceptedSuspect: true, lifecycle: { mode: 'full', counts: { missing: 10, closed: 0 } } });
    // Accepted: the receipt advances to the accepting observation, the count is the accepted one, the cache resets, ONE miss applied.
    const accepted = await board();
    expect(iso(accepted.last_healthy_fetch_at)).toBe(at(6).toISOString());
    expect(accepted).toMatchObject({ last_job_count: 0, suspect_streak: 0, suspect_since: null, consecutive_failures: 0 });
    expect(iso(accepted.next_due_at)).toBe(at(8).toISOString());
    expect(Object.values(await lifecycles()).every((state) => state === 'missing')).toBe(true);
    expect((await postingRows()).every((row) => row.miss_count === 1 && row.closed_at === null && row.desc_excerpt !== null)).toBe(true);
    expect(c.boardPatchMeta).toEqual({ reason: 'suspect_drop_to_zero' });

    // A fourth empty observation cannot be suspect: the accepted 0 is now the board's count. It is healthy and applies the next miss.
    const d = committed((await run({ result: ok([]), hours: 9 })).result);
    expect(d).toMatchObject({ outcome: 'healthy', acceptedSuspect: false, lifecycle: { counts: { closed: 10 } } });
    expect(Object.values(await lifecycles()).every((state) => state === 'closed')).toBe(true);
  });

  test('three suspect observations that span less than 6 h are not accepted; the next one, once the span is there, is', async () => {
    await seed(10);
    const hours = [0, 3, 5.5];
    for (const h of hours) expect(committed((await run({ result: ok([]), hours: h })).result).acceptedSuspect, `${h} h`).toBe(false);
    expect(await board()).toMatchObject({ suspect_streak: 3 });
    expect(Object.values(await lifecycles()).every((state) => state === 'open')).toBe(true);
    const fourth = committed((await run({ result: ok([]), hours: 8.5 })).result);
    expect(fourth).toMatchObject({ acceptedSuspect: true, lifecycle: { mode: 'full' } });
    expect(Object.values(await lifecycles()).every((state) => state === 'missing')).toBe(true);
  });

  test('an empty 200 from a 10-job board for 4 h (0, 2, 4): nothing closes, nothing is even missed', async () => {
    await seed(10);
    for (const h of [0, 2, 4]) expect(committed((await run({ result: ok([]), hours: h })).result)).toMatchObject({ outcome: 'suspect', acceptedSuspect: false });
    expect(Object.values(await lifecycles()).every((state) => state === 'open')).toBe(true);
  });

  test('a 1-job board returning 0 once: suspect, nothing missed; the next healthy fetch clears the streak', async () => {
    await seed(1);
    const once = committed((await run({ result: ok([]), hours: 0 })).result);
    expect(once).toMatchObject({ outcome: 'suspect', acceptedSuspect: false });
    expect(await lifecycles()).toEqual({ 'job-1': 'open' });
    expect(await board()).toMatchObject({ suspect_streak: 1, last_job_count: 1 });
    const back = committed((await run({ result: ok(rawRange(1, 1)), hours: 2 })).result);
    expect(back.outcome).toBe('healthy');
    expect(await board()).toMatchObject({ suspect_streak: 0, suspect_since: null });
  });

  test('a conflicting count resets the streak', async () => {
    await seed(10);
    await run({ result: ok([]), hours: 0 });
    await run({ result: ok([]), hours: 3 });
    // 10 to 2 is a 80 % drop: suspect, but not the same count as the two before.
    const conflicting = committed((await run({ result: ok(rawRange(1, 2)), hours: 6 })).result);
    expect(conflicting).toMatchObject({ outcome: 'suspect', acceptedSuspect: false });
    expect(await board()).toMatchObject({ suspect_streak: 1 });
    expect(iso((await board()).suspect_since)).toBe(at(6).toISOString());
  });

  test('a changed pagination total resets the streak (same count, another total the feed reports)', async () => {
    await seed(10);
    await run({ result: ok([], 0), hours: 0 });
    await run({ result: ok([], 0), hours: 3 });
    // The feed now reports 7 postings and the adapter deliberately returned none of them: complete, count 0, total 7.
    const skipped: FetchResult = { kind: 'ok', status: 200, body: parsedBody(0, { postings: [], pagination: { totalReported: 7, skippedByAdapter: 7 } }) };
    const otherTotal = committed((await run({ result: skipped, hours: 6 })).result);
    expect(otherTotal).toMatchObject({ outcome: 'suspect', acceptedSuspect: false });
    expect(await board()).toMatchObject({ suspect_streak: 1 });
    expect((await fetchRows()).at(-1)).toMatchObject({ job_count: 0, reported_total: 7 });
    expect(iso((await board()).suspect_since)).toBe(at(6).toISOString());
  });

  test('a failed fetch in between does not restart the clock: suspect at 0, failed at 2, suspect at 4 and 6 is accepted at 6', async () => {
    await seed(10);
    await run({ result: ok([]), hours: 0 });
    await run({ result: httpError(500), hours: 2 });
    expect(committed((await run({ result: ok([]), hours: 4 })).result).acceptedSuspect).toBe(false);
    expect(committed((await run({ result: ok([]), hours: 6 })).result)).toMatchObject({ acceptedSuspect: true, lifecycle: { mode: 'full' } });
  });

  test('a healthy fetch in between resets the streak', async () => {
    await seed(10);
    await run({ result: ok([]), hours: 0 });
    expect(committed((await run({ result: ok(rawRange(1, 10)), hours: 1.5 })).result).outcome).toBe('healthy');
    await run({ result: ok([]), hours: 3 });
    const sixth = committed((await run({ result: ok([]), hours: 6 })).result);
    expect(sixth.acceptedSuspect).toBe(false);
    expect(await board()).toMatchObject({ suspect_streak: 2 });
    expect(iso((await board()).suspect_since)).toBe(at(3).toISOString());
  });

  test('a gap of more than 12 h resets the streak', async () => {
    await seed(10);
    await run({ result: ok([]), hours: 0 });
    await run({ result: ok([]), hours: 3 });
    const late = committed((await run({ result: ok([]), hours: 16 })).result);
    expect(late.acceptedSuspect).toBe(false);
    expect(await board()).toMatchObject({ suspect_streak: 1 });
  });

  test('the fetches rows are the source of truth: a lost cache cannot change the decision, a forged one cannot force it', async () => {
    await seed(10);
    await run({ result: ok([]), hours: 0 });
    await run({ result: ok([]), hours: 3 });
    await session.query('UPDATE boards SET suspect_streak = 0, suspect_since = NULL WHERE id = 1');
    expect(committed((await run({ result: ok([]), hours: 6 })).result).acceptedSuspect).toBe(true);

    await session.query('TRUNCATE postings, fetches RESTART IDENTITY CASCADE');
    await session.query(`UPDATE boards SET last_job_count = 10, suspect_streak = 2, suspect_since = $1 WHERE id = 1`, [at(-20)]);
    expect(committed((await run({ result: ok([]), hours: 0 })).result).acceptedSuspect).toBe(false);
    expect(await board()).toMatchObject({ suspect_streak: 1 });
  });

  test('a not-accepted suspect body leaves a missing or closed posting untouched, refreshes an open one and inserts a new one', async () => {
    await seed(6);
    // job-5 missing, job-6 closed (set up through real observations).
    await run({ result: ok(rawRange(1, 4)), hours: -0.5 });
    await run({ result: ok(rawRange(1, 4)), hours: -0.25 });
    await session.query(`UPDATE postings SET lifecycle = 'missing', miss_count = 1, closed_at = NULL, desc_excerpt = 'kept' WHERE external_id = 'job-5'`);
    await session.query(`UPDATE boards SET last_job_count = 10 WHERE id = 1`);
    const missing = await posting('job-5');
    const closed = await posting('job-6');
    expect(closed.lifecycle).toBe('closed');

    // 10 to 3 listed postings (job-1, the closed job-6, a new job-9): suspect, not accepted.
    const body = [makePosting(1), makePosting(6), makePosting(9)];
    const { result } = await run({ result: ok(body), hours: 0 });
    expect(committed(result)).toMatchObject({ outcome: 'suspect', acceptedSuspect: false, lifecycle: { mode: 'seen_only', inserted: 1, updated: 1, counts: { opened: 1, missing: 0, closed: 0, reopened: 0 } } });
    expect(await posting('job-5')).toEqual(missing);
    expect(await posting('job-6')).toEqual(closed);
    expect((await posting('job-9')).lifecycle).toBe('open');
    expect(iso((await posting('job-1')).last_seen_at)).toBe(T0.toISOString());
    expect(await posting('job-2')).toMatchObject({ lifecycle: 'open', miss_count: 0 });
  });
});

// ---------------------------------------------------------------------------------------
// concurrency: FOR UPDATE serialises the commits of one board
// ---------------------------------------------------------------------------------------

describe('two commits for one board', () => {
  test('two connections, different polls, one lease released by the first: exactly one passes the fence', async () => {
    for (let round = 0; round < 5; round += 1) {
      await session.query('TRUNCATE postings, fetches RESTART IDENTITY CASCADE');
      const token = nextToken();
      await claim({ token });
      const inputs = [1, 2].map((n) => buildCommitInput({ result: ok(rawRange(1, 3 + n)), poll: nextPoll(), observedAt: at(n), leaseToken: token, possiblyInScopeSeen: true }));
      const results = await Promise.all(inputs.map((input) => commitObservation(spyPool().pool, input)));
      expect(results.map((r) => r.status).sort(), `round ${round}`).toEqual(['committed', 'stale_lease']);
      expect(await fetchRows()).toHaveLength(1);
      expect((await board()).lease_token).toBeNull();
    }
  });

  test('with the lease kept, both pass the fence one after the other and both apply', async () => {
    const token = nextToken();
    await claim({ token });
    const inputs = [1, 2].map((n) => buildCommitInput({ result: ok(rawRange(1, 5)), poll: nextPoll(), observedAt: at(n), leaseToken: token, possiblyInScopeSeen: true, releaseLease: false }));
    const results = await Promise.all(inputs.map((input) => commitObservation(spyPool().pool, input)));
    expect(results.map((r) => r.status)).toEqual(['committed', 'committed']);
    expect(await fetchRows()).toHaveLength(2);
    expect(await postingRows()).toHaveLength(5);
  });

  test('a commit waits for the row lock, then sees the lease the other writer left (READ COMMITTED re-reads the locked row)', async () => {
    const token = nextToken();
    await claim({ token });
    const other = await db.connect();
    await other.query('BEGIN');
    await other.query('SELECT id FROM boards WHERE id = 1 FOR UPDATE');
    const input = buildCommitInput({ result: ok(rawRange(1, 3)), poll: nextPoll(), observedAt: at(0), leaseToken: token, possiblyInScopeSeen: true });
    const pending = commitObservation(spyPool().pool, input);
    let settled = false;
    void pending.then(() => {
      settled = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(settled).toBe(false);
    // The other writer takes the claim over and commits: the waiting commit must find its token gone.
    await other.query(`UPDATE boards SET lease_token = $1::uuid WHERE id = 1`, [nextToken()]);
    await other.query('COMMIT');
    expect(await pending).toEqual({ status: 'stale_lease' });
    expect(await fetchRows()).toHaveLength(0);
    expect(await postingRows()).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------
// decision 4: set-based, bounded statements
// ---------------------------------------------------------------------------------------

describe('a batch of 2,000 postings', () => {
  const statementsOf = (spy: Spy, prefix: string) => spy.statements.filter((text) => text.startsWith(prefix)).length;

  test('inserts in a bounded number of statements, then updates them in a bounded number of statements', async () => {
    const small = spyPool();
    await run({ result: ok(rawRange(1, 20)), hours: -2, spy: small });
    await session.query('TRUNCATE postings, fetches RESTART IDENTITY CASCADE');

    const spy = spyPool();
    const { result } = await run({ result: ok(rawRange(1, 2000)), hours: 0, spy });
    expect(committed(result).lifecycle).toMatchObject({ inserted: 2000, updated: 0 });
    expect((await session.query('SELECT count(*)::int AS n FROM postings')).rows[0].n).toBe(2000);
    // 10 fixed statements (BEGIN, board lock, clock, fetch row, postings read, board patch, lease read, clock, release, COMMIT) plus one INSERT per 500 rows.
    expect(statementsOf(spy, 'INSERT INTO postings')).toBe(4);
    expect(statementsOf(spy, 'UPDATE postings')).toBe(0);
    expect(spy.statements.length).toBe(small.statements.length + 3);
    console.info(`D5b statements: 20 postings = ${small.statements.length}, 2,000 postings = ${spy.statements.length}`);

    const edited = rawRange(1, 2000, { titleRaw: 'Retitled Role' });
    const again = spyPool();
    const second = await run({ result: ok(edited), hours: 2, spy: again });
    expect(committed(second.result).lifecycle).toMatchObject({ inserted: 0, updated: 2000 });
    expect(statementsOf(again, 'UPDATE postings')).toBe(4);
    expect(statementsOf(again, 'INSERT INTO postings')).toBe(0);
    expect(again.statements.length).toBeLessThanOrEqual(15);
    console.info(`D5b statements: 2,000 updates = ${again.statements.length}`);
    expect((await posting('job-1700')).title_raw).toBe('Retitled Role');

    // A replay of identical content changes no row and sends no posting statement at all.
    const quiet = spyPool();
    await run({ result: ok(edited), hours: 2, poll: nextPoll(), spy: quiet });
    expect(statementsOf(quiet, 'UPDATE postings')).toBe(0);
  });

  test('500 closures among 2,000 touched rows still take four UPDATE statements, never one per posting', async () => {
    await run({ result: ok(rawRange(1, 2000)), hours: -4 });
    // 2,000 to 1,500 is a 25 % drop: healthy.
    const spy = spyPool();
    await run({ result: ok(rawRange(1, 1500)), hours: -2 });
    const closing = spyPool();
    const { result } = await run({ result: ok(rawRange(1, 1500)), hours: 0, spy: closing });
    expect(committed(result).lifecycle.counts).toMatchObject({ closed: 500 });
    expect(statementsOf(closing, 'UPDATE postings')).toBe(4);
    expect(closing.statements.length).toBeLessThanOrEqual(15);
    expect(spy.statements.length).toBeLessThanOrEqual(15);
    expect((await session.query(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'closed' AND desc_excerpt IS NULL`)).rows[0].n).toBe(500);
  });
});

// ---------------------------------------------------------------------------------------
// the one visibility rule, after a commit
// ---------------------------------------------------------------------------------------

describe('visible_postings after a commit', () => {
  const visible = async (): Promise<string[]> =>
    (await session.query(`SELECT p.external_id FROM visible_postings v JOIN postings p ON p.id = v.posting_id ORDER BY p.external_id`)).rows.map((row) => row.external_id as string);

  async function classifyAll(): Promise<void> {
    await session.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('family_x', 'role_x', true) ON CONFLICT DO NOTHING`);
    await session.query(`UPDATE active_policy_version SET version = 'v1'`);
    await session.query(`DELETE FROM classifications`);
    await session.query(
      `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence)
       SELECT id, 'v1', input_hash, 'classified', 'family_x', 'role_x', 0.9 FROM postings`,
    );
  }

  test('a classified posting is shown; a healthy absence hides it at once (missing); a second one closes it; an edited one waits for its new classification', async () => {
    await run({ result: ok(rawRange(1, 6)), hours: 0 });
    await classifyAll();
    await session.query(`SELECT set_config('jb.as_of', $1, false)`, [at(1).toISOString()]);
    expect(await visible()).toEqual(['job-1', 'job-2', 'job-3', 'job-4', 'job-5', 'job-6']);

    await run({ result: ok(rawRange(1, 4)), hours: 0.5 });
    expect(await visible()).toEqual(['job-1', 'job-2', 'job-3', 'job-4']);
    expect(await lifecycles()).toMatchObject({ 'job-5': 'missing', 'job-6': 'missing' });

    await run({ result: ok(rawRange(1, 4)), hours: 0.75 });
    expect(await visible()).toEqual(['job-1', 'job-2', 'job-3', 'job-4']);
    expect(await lifecycles()).toMatchObject({ 'job-5': 'closed', 'job-6': 'closed' });

    // Editing a title changes input_hash: hidden until reclassified (C6).
    await run({ result: ok([makePosting(1, { titleRaw: 'Head of Growth' }), ...rawRange(2, 4)]), hours: 1 });
    expect(await visible()).toEqual(['job-2', 'job-3', 'job-4']);
    await classifyAll();
    expect(await visible()).toEqual(['job-1', 'job-2', 'job-3', 'job-4']);
  });

  test('the receipt hides everything 8 h later when no healthy observation arrives (AC-F2), a suspect one does not renew it', async () => {
    await run({ result: ok(rawRange(1, 6)), hours: 0 });
    await classifyAll();
    await run({ result: ok([]), hours: 3 });
    await session.query(`SELECT set_config('jb.as_of', $1, false)`, [at(7.9).toISOString()]);
    expect((await visible()).length).toBe(6);
    await session.query(`SELECT set_config('jb.as_of', $1, false)`, [at(8.1).toISOString()]);
    expect(await visible()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// decision 5 and 6: nothing but the allow-list reaches SQL; the result
// ---------------------------------------------------------------------------------------

describe('the result and the statements', () => {
  test('boardPatchMeta carries the report fields and never reaches SQL', async () => {
    await addBoard({ id: 3, slug: 'parked', tier: 'candidate', consecutive_failures: 3 });
    const { result } = await run({ boardId: 3, result: httpError(500), hours: 0 });
    expect(committed(result).boardPatchMeta).toEqual({ reason: 'server_error', report: true, parkedReason: 'candidate_retries_exhausted' });
    expect(await board(3)).toMatchObject({ next_due_at: null });
  });

  test('a commit that changes nothing on the board writes no board UPDATE at all', async () => {
    await seed(2);
    const spy = spyPool();
    await run({ result: { kind: 'aborted' }, hours: 0, spy });
    expect(spy.statements.filter((text) => /^UPDATE boards SET (?!lease_owner)/.test(text))).toEqual([]);
  });

  test('every SQL statement of this file is parameterised: no meta key, no feed value, no cluster column', async () => {
    // Rich scenario on top of the whole file: a hostile title and description travel only as values.
    const hostile = makePosting(1, { titleRaw: "Role'); DROP TABLE postings; --", descriptionText: "'; DELETE FROM boards; --" });
    await run({ result: ok([hostile]), hours: 0 });
    expect((await posting('job-1')).title_raw).toBe("Role'); DROP TABLE postings; --");
    const metaKeys = [...POSTING_META_KEYS, ...BOARD_META_KEYS, 'cluster_key'];
    expect(allStatements.length).toBeGreaterThan(0);
    for (const text of allStatements) {
      for (const key of metaKeys) expect(text, key).not.toMatch(new RegExp(`\\b${key}\\b`));
      expect(text).not.toMatch(/DROP TABLE|DELETE FROM boards|Role'/);
    }
    // And the one lease statement is the only place `lease_*` is assigned.
    const writesLease = allStatements.filter((text) => /^UPDATE boards SET .*lease_/.test(text));
    expect(new Set(writesLease)).toEqual(new Set(['UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = $1']));
  });

  test('a commit never writes a classification or a cluster key', async () => {
    await seed(3);
    expect((await session.query('SELECT count(*)::int AS n FROM classifications')).rows[0].n).toBe(0);
    expect((await postingRows()).every((row) => row.cluster_key === null)).toBe(true);
  });
});

// A compile-time check that a pg.Pool is a CommitPool (no driver type in pipeline/commit).
export const poolFits = (candidate: pg.Pool): CommitPool => candidate;
