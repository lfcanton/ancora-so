// Row D7a (backlog 185): index-then-detail on a REAL local PostgreSQL (npm run test:db). A posting the
// feed lists at the revision the store already holds travels as PRESENCE ONLY: the commit counts it as
// present and writes no content for it, so its description, hash and department survive; it verifies
// every such entry against the stored row inside the transaction and rolls everything back on a mismatch.
// Tests are tables of cases in data; every instant is a fixed value; no wall clock, no timers.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import type { FetchResult } from '../core/adapter.ts';
import { makePosting } from '../core/fixtures/postings.ts';
import { normalizePosting } from '../core/normalize.ts';
import { commitObservation } from './commitObservation.ts';
import { UnchangedMismatchError } from './errors.ts';
import { loadKnownPostings } from './knownPostings.ts';
import { at, buildCommitInput, httpError, LEASE_OWNER, LEASE_TOKEN, ok, rawRange, T0, uuid, unchangedRange, type Scenario } from './testing/fixtures.ts';
import type { CommitClient, CommitPool, CommitResult } from './types.ts';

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
  await session.query('TRUNCATE postings, fetches, boards, companies, role_taxonomy RESTART IDENTITY CASCADE');
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  await addBoard();
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  // No commit may leave a connection checked out, whatever it did (a rejected one included).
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

/** A claim by plain SQL (D6 writes the real one): owner, token and an expiry on the database's own wall clock. */
async function claim(token: string = LEASE_TOKEN, boardId = 1): Promise<void> {
  await session.query(
    `UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`,
    [boardId, LEASE_OWNER, token],
  );
}

const board = async (id = 1): Promise<Row> => (await session.query('SELECT * FROM boards WHERE id = $1', [id])).rows[0];
const fetchRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM fetches ORDER BY id')).rows;
const postingRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM postings ORDER BY external_id')).rows;
const posting = async (externalId: string): Promise<Row> => (await session.query('SELECT * FROM postings WHERE external_id = $1', [externalId])).rows[0];

/** Every row of the three tables the commit writes, as one comparable string. */
async function snapshot(): Promise<string> {
  const rows: Row[][] = [];
  for (const table of ['boards', 'postings', 'fetches']) rows.push((await session.query(`SELECT * FROM ${table} ORDER BY id`)).rows);
  return JSON.stringify(rows);
}

/** A row without the one column an unchanged observation is allowed to move. */
const withoutSeen = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));

type Run = Omit<Scenario, 'poll' | 'observedAt'> & { poll?: number; observedAt?: Date; hours?: number; claim?: boolean };

/** One commit the way D15a will call it: the real `classifyFetch`, a claimed lease, the board's own count. */
async function run(scenario: Run): Promise<{ result: CommitResult; input: ReturnType<typeof buildCommitInput> }> {
  const current = await board(scenario.boardId ?? 1);
  const token = scenario.leaseToken ?? nextToken();
  if (scenario.claim !== false) await claim(token, scenario.boardId ?? 1);
  const input = buildCommitInput({
    lastJobCount: current.last_job_count as number | null,
    consecutiveFailures: current.consecutive_failures as number,
    possiblyInScopeSeen: true,
    ...scenario,
    leaseToken: token,
    poll: scenario.poll ?? nextPoll(),
    observedAt: scenario.observedAt ?? at(scenario.hours ?? 0),
  });
  const connection: CommitPool = {
    async connect(): Promise<CommitClient> {
      const client = await pool.connect();
      return { query: async (text, values) => (await client.query(text, values)) as never, release: (destroy) => client.release(destroy) };
    },
  };
  return { result: await commitObservation(connection, input), input };
}

const committed = (result: CommitResult) => {
  if (result.status !== 'committed') throw new Error(`expected a committed result, got ${result.status}`);
  return result;
};

/** Raw postings numbered `from` to `to`, all at the stamp `revision`. */
const revised = (from: number, to: number, revision = 'r1') => rawRange(from, to, { revision });

/** Seeds the board with `count` open postings, each with a description and the stamp r1, through a real healthy commit. */
async function seed(count: number, hours = -1): Promise<void> {
  const { result } = await run({ result: ok(revised(1, count)), hours });
  expect(committed(result)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: count } });
}

/** The same posting as the seed wrote it. */
const descriptionOf = (n: number) => normalizePosting(makePosting(n)).descExcerpt;

// ---------------------------------------------------------------------------------------
// the heart of backlog 185: description kept
// ---------------------------------------------------------------------------------------

describe('description kept: an unchanged posting travels as presence only', () => {
  test('3 postings with descriptions and r1, then the same 3 as unchanged: only last_seen_at, the board and the fetches row move', async () => {
    await seed(3);
    const before = { postings: await postingRows(), fetches: await fetchRows(), board: await board() };
    for (const row of before.postings) {
      expect(row).toMatchObject({ ats_revision: 'r1', department_raw: 'Marketing' });
      expect(row.desc_excerpt).not.toBeNull();
      expect(row.desc_hash).not.toBeNull();
    }

    const { result } = await run({ result: ok([], 0, unchangedRange(1, 3)), hours: 1 });
    expect(committed(result)).toMatchObject({
      outcome: 'healthy',
      acceptedSuspect: false,
      lifecycle: { mode: 'full', inserted: 0, updated: 3, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } },
    });

    const after = { postings: await postingRows(), fetches: await fetchRows(), board: await board() };
    expect(after.postings).toHaveLength(3);
    after.postings.forEach((row, index) => {
      // desc_excerpt, desc_hash, department_raw, input_hash, ats_revision and every other column are what they were.
      expect(withoutSeen(row)).toEqual(withoutSeen(before.postings[index]));
      expect(row.desc_excerpt).toBe(descriptionOf(index + 1));
      expect(iso(row.last_seen_at)).toBe(at(1).toISOString());
      expect(iso(before.postings[index].last_seen_at)).toBe(at(-1).toISOString());
    });

    // The whole-table picture: the earlier fetch row is untouched and one is new; the board moved only where an observation moves it.
    expect(after.fetches.slice(0, before.fetches.length)).toEqual(before.fetches);
    expect(after.fetches).toHaveLength(before.fetches.length + 1);
    expect(after.fetches.at(-1)).toMatchObject({ board_id: '1', outcome: 'healthy', job_count: 3, reported_total: 3, error: null });
    const moved = Object.keys(after.board).filter((key) => JSON.stringify(after.board[key]) !== JSON.stringify(before.board[key]));
    // (The lease was taken and released again by the commit, so it reads as before.)
    expect(moved.sort()).toEqual(['last_fetch_at', 'last_healthy_fetch_at', 'last_in_scope_seen_at', 'next_due_at']);
    expect(iso(after.board.last_healthy_fetch_at)).toBe(at(1).toISOString());
    expect(after.board).toMatchObject({ last_job_count: 3, tier: 'active' });
  });

  test('it stays that way over many observations: the description of a posting that was never refetched survives ten polls', async () => {
    await seed(3);
    const first = await postingRows();
    for (let poll = 0; poll < 10; poll += 1) {
      const { result } = await run({ result: ok([], 0, unchangedRange(1, 3)), hours: poll });
      expect(committed(result).outcome).toBe('healthy');
    }
    const last = await postingRows();
    last.forEach((row, index) => expect(withoutSeen(row)).toEqual(withoutSeen(first[index])));
    expect(await fetchRows()).toHaveLength(11);
  });

  test('an observation that is all unchanged keeps every posting open: no miss for a posting that is still on the board', async () => {
    await seed(4);
    for (const hours of [0, 2, 4, 6]) await run({ result: ok(revised(1, 1), 1, unchangedRange(2, 4)), hours });
    expect((await postingRows()).map((row) => [row.lifecycle, row.miss_count])).toEqual([['open', 0], ['open', 0], ['open', 0], ['open', 0]]);
  });
});

// ---------------------------------------------------------------------------------------
// the visibility rule (principle 6): an unchanged posting stays visible, a changed hash hides it
// ---------------------------------------------------------------------------------------

describe('join with visible_postings', () => {
  const visible = async (): Promise<number[]> => (await session.query(`SELECT posting_id::text FROM visible_postings ORDER BY posting_id`)).rows.map((row) => Number(row.posting_id));
  const setClock = (instant: Date) => session.query(`SELECT set_config('jb.as_of', $1, false)`, [instant.toISOString()]);

  /** One classified row per stored posting, at the active version, matching the posting's CURRENT input_hash. */
  async function classifyAll(): Promise<void> {
    await session.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('marketing', 'growth', true)`);
    await session.query(`UPDATE active_policy_version SET version = 'v1'`);
    await session.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
    await session.query(
      `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence)
       SELECT id, 'v1', input_hash, 'classified', 'marketing', 'growth', 0.900 FROM postings`,
    );
  }

  test('visible before and after an unchanged observation (it was NOT hidden pending reclassification); hidden when a hash changes; hidden again 9 h after the last receipt', async () => {
    await seed(3);
    await classifyAll();
    await setClock(at(-0.5));
    expect(await visible()).toEqual([1, 2, 3]);

    // Unchanged for all three: the receipt moves to at(1), the classification still matches input_hash.
    committed((await run({ result: ok([], 0, unchangedRange(1, 3)), hours: 1 })).result);
    await setClock(at(2));
    expect(await visible()).toEqual([1, 2, 3]);

    // Posting 2 really changed (a new title and a new stamp): its input_hash moves, its old classification no longer matches.
    const edited = makePosting(2, { titleRaw: 'Head of Brand', descriptionText: 'A new description.', revision: 'r2' });
    committed((await run({ result: ok([edited], 1, [{ externalId: 'job-1', revision: 'r1' }, { externalId: 'job-3', revision: 'r1' }]), hours: 3 })).result);
    await setClock(at(4));
    expect(await visible()).toEqual([1, 3]);

    // AC-F2: with no further healthy observation the receipt expires and everything is hidden (an unchanged listing renews it, nothing else does).
    await setClock(at(3 + 9));
    expect(await visible()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------
// mixed observations, and the stamp on its own
// ---------------------------------------------------------------------------------------

describe('a mixed observation', () => {
  test('1 unchanged + 1 changed (new stamp, new description) + 1 new: only the changed and the new are written', async () => {
    await seed(3);
    const before = await postingRows();
    const changed = makePosting(2, { titleRaw: 'Head of Brand', descriptionText: 'A brand new description.', revision: 'r2' });
    const added = makePosting(4, { revision: 'r1' });
    const { result } = await run({ result: ok([changed, added], 2, [{ externalId: 'job-1', revision: 'r1' }, { externalId: 'job-3', revision: 'r1' }]), hours: 1 });
    expect(committed(result).lifecycle).toMatchObject({ inserted: 1, updated: 3, counts: { opened: 1, missing: 0, closed: 0, reopened: 0 } });

    const after = await postingRows();
    expect(after.map((row) => row.external_id)).toEqual(['job-1', 'job-2', 'job-3', 'job-4']);
    // job-1 and job-3: content untouched, presence refreshed.
    for (const [index, id] of [[0, 'job-1'], [2, 'job-3']] as const) {
      expect(withoutSeen(after[index]), id).toEqual(withoutSeen(before[index]));
      expect(iso(after[index].last_seen_at), id).toBe(at(1).toISOString());
    }
    // job-2: every content column follows the new revision.
    expect(after[1]).toMatchObject({ title_raw: 'Head of Brand', desc_excerpt: 'A brand new description.', ats_revision: 'r2', lifecycle: 'open' });
    expect(after[1].input_hash).not.toBe(before[1].input_hash);
    expect(after[1].desc_hash).not.toBe(before[1].desc_hash);
    expect(after[1].id).toBe(before[1].id);
    // job-4: inserted whole.
    expect(after[3]).toMatchObject({ lifecycle: 'open', ats_revision: 'r1', desc_excerpt: normalizePosting(added).descExcerpt, desc_hash: normalizePosting(added).descHash, department_raw: 'Marketing' });
    expect(iso(after[3].first_seen_at)).toBe(at(1).toISOString());
  });

  test('a new stamp over identical content writes only ats_revision (and last_seen_at); input_hash, description and the rest are kept', async () => {
    await seed(3);
    const before = await postingRows();
    const { result } = await run({ result: ok([makePosting(1, { revision: 'r1' }), makePosting(2, { revision: 'r2' }), makePosting(3, { revision: 'r1' })]), hours: 1 });
    expect(committed(result).lifecycle).toMatchObject({ inserted: 0, updated: 3 });
    const after = await postingRows();
    const changed = (a: Row, b: Row) => Object.keys(a).filter((key) => JSON.stringify(a[key]) !== JSON.stringify(b[key])).sort();
    expect(changed(after[0], before[0])).toEqual(['last_seen_at']);
    expect(changed(after[1], before[1])).toEqual(['ats_revision', 'last_seen_at']);
    expect(changed(after[2], before[2])).toEqual(['last_seen_at']);
    expect(after[1]).toMatchObject({ ats_revision: 'r2', input_hash: before[1].input_hash, desc_hash: before[1].desc_hash, desc_excerpt: before[1].desc_excerpt });
  });

  test('D7a-4: a new stamp over a legacy row whose department_raw is "" (same hash as NULL) changes ats_revision and last_seen_at only: the column stays ""', async () => {
    const bare = (revision: string) => makePosting(1, { departmentRaw: null, revision });
    committed((await run({ result: ok([bare('r1')]), hours: -1 })).result);
    await session.query(`UPDATE postings SET department_raw = '' WHERE external_id = 'job-1'`);
    const before = (await postingRows())[0];
    expect(before.department_raw).toBe('');
    committed((await run({ result: ok([bare('r2')]), hours: 1 })).result);
    const after = (await postingRows())[0];
    expect(after.department_raw).toBe('');
    const changed = Object.keys(after).filter((key) => JSON.stringify(after[key]) !== JSON.stringify(before[key])).sort();
    expect(changed).toEqual(['ats_revision', 'last_seen_at']);
  });

  test('the new stamp is what the next poll compares: it is unchanged at r2 and no longer at r1', async () => {
    await seed(1);
    committed((await run({ result: ok([makePosting(1, { revision: 'r2' })]), hours: 1 })).result);
    expect([...(await loadKnownPostings(pool, 1))]).toEqual([['job-1', 'r2']]);
    committed((await run({ result: ok([], 0, [{ externalId: 'job-1', revision: 'r2' }]), hours: 2 })).result);
    await expect(run({ result: ok([], 0, [{ externalId: 'job-1', revision: 'r1' }]), hours: 3 })).rejects.toBeInstanceOf(UnchangedMismatchError);
  });

  test('a feed that drops its stamp (revision null) clears it, and the posting is then fetched in full next time', async () => {
    await seed(1);
    committed((await run({ result: ok([makePosting(1)]), hours: 1 })).result);
    expect((await posting('job-1')).ats_revision).toBeNull();
    expect((await loadKnownPostings(pool, 1)).size).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------
// reopening
// ---------------------------------------------------------------------------------------

describe('reopening with unchanged entries', () => {
  test('an unchanged posting that was missing is reopened (the event is logged) with its description intact, and it was offered as known while missing', async () => {
    await seed(3);
    const before = await posting('job-3');
    // A healthy absence of job-3: it goes missing; its description is untouched.
    committed((await run({ result: ok([], 0, unchangedRange(1, 2)), hours: 0 })).result);
    expect(await posting('job-3')).toMatchObject({ lifecycle: 'missing', miss_count: 1, desc_excerpt: before.desc_excerpt, ats_revision: 'r1' });
    expect((await loadKnownPostings(pool, 1)).get('job-3')).toBe('r1');

    const { result } = await run({ result: ok([], 0, unchangedRange(1, 3)), hours: 2 });
    const done = committed(result);
    expect(done.lifecycle.counts).toMatchObject({ reopened: 1 });
    expect(done.events.filter((event) => event.kind === 'reopened').map((event) => event.externalId)).toEqual(['job-3']);
    const after = await posting('job-3');
    expect(after).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, desc_excerpt: before.desc_excerpt, desc_hash: before.desc_hash, input_hash: before.input_hash, department_raw: 'Marketing', ats_revision: 'r1' });
    expect(iso(after.first_seen_at)).toBe(iso(before.first_seen_at));
    expect(iso(after.last_seen_at)).toBe(at(2).toISOString());
  });

  test('a posting that CLOSED and returns is not in known, arrives as a full posting, and gets its description refilled (descriptionNeeded)', async () => {
    await seed(3);
    const first = await posting('job-3');
    for (const hours of [0, 2]) committed((await run({ result: ok([], 0, unchangedRange(1, 2)), hours })).result);
    const closed = await posting('job-3');
    expect(closed).toMatchObject({ lifecycle: 'closed', desc_excerpt: null, desc_hash: null, ats_revision: 'r1' });
    // Not offered: a closed row lost its description, so an adapter must fetch it in full.
    expect([...(await loadKnownPostings(pool, 1)).keys()].sort()).toEqual(['job-1', 'job-2']);

    const { result } = await run({ result: ok([makePosting(3, { revision: 'r1' })], 1, unchangedRange(1, 2)), hours: 4 });
    const done = committed(result);
    expect(done.events.find((event) => event.kind === 'reopened' && event.externalId === 'job-3')).toMatchObject({ previous: 'closed' });
    const reopened = await posting('job-3');
    expect(reopened).toMatchObject({ id: first.id, lifecycle: 'open', miss_count: 0, closed_at: null, ats_revision: 'r1', input_hash: first.input_hash });
    expect(reopened.desc_excerpt).toBe(descriptionOf(3));
    expect(reopened.desc_hash).toBe(first.desc_hash);
    expect(reopened.desc_hash).not.toBeNull();
    // And it is known again from now on.
    expect((await loadKnownPostings(pool, 1)).get('job-3')).toBe('r1');
  });
});

// ---------------------------------------------------------------------------------------
// the verification: a mismatch rolls back everything
// ---------------------------------------------------------------------------------------

describe('an unchanged entry that does not match the store', () => {
  interface MismatchCase {
    readonly name: string;
    /** Brings the store to the state the case needs (the board always starts with job-1..job-3 at r1). */
    readonly prepare?: () => Promise<void>;
    readonly unchanged: readonly { externalId: string; revision: string }[];
    readonly full?: readonly number[];
    readonly expected: readonly { externalId: string; reason: string }[];
  }

  const closeJob3 = async () => {
    for (const hours of [-0.5, -0.25]) committed((await run({ result: ok([], 0, unchangedRange(1, 2)), hours })).result);
    expect((await posting('job-3')).lifecycle).toBe('closed');
  };

  const table: MismatchCase[] = [
    { name: 'an id with no stored row', unchanged: [...unchangedRange(1, 3), { externalId: 'job-99', revision: 'r1' }], expected: [{ externalId: 'job-99', reason: 'no_stored_row' }] },
    { name: 'a row at another revision', unchanged: [{ externalId: 'job-1', revision: 'r1' }, { externalId: 'job-2', revision: 'r7' }, { externalId: 'job-3', revision: 'r1' }], expected: [{ externalId: 'job-2', reason: 'revision_differs' }] },
    { name: 'a row with no stamp at all', prepare: async () => void (await session.query(`UPDATE postings SET ats_revision = NULL WHERE external_id = 'job-1'`)), unchanged: unchangedRange(1, 3), expected: [{ externalId: 'job-1', reason: 'revision_differs' }] },
    { name: 'a closed row, even at the same revision', prepare: closeJob3, unchanged: unchangedRange(1, 3), expected: [{ externalId: 'job-3', reason: 'closed' }] },
    { name: 'a closed row beside a full posting of another id', prepare: closeJob3, unchanged: unchangedRange(1, 2).concat([{ externalId: 'job-3', revision: 'r1' }]), full: [4], expected: [{ externalId: 'job-3', reason: 'closed' }] },
    { name: 'three kinds at once, in the order of the entries', prepare: closeJob3, unchanged: [{ externalId: 'job-99', revision: 'r1' }, { externalId: 'job-1', revision: 'r2' }, { externalId: 'job-3', revision: 'r1' }], expected: [{ externalId: 'job-99', reason: 'no_stored_row' }, { externalId: 'job-1', reason: 'revision_differs' }, { externalId: 'job-3', reason: 'closed' }] },
  ];

  test.each(table)('$name: UnchangedMismatchError, and not one table changes (the fetches row, the board row and the observation key included)', async ({ prepare, unchanged, full, expected }) => {
    await seed(3);
    await prepare?.();
    const token = nextToken();
    await claim(token);
    const before = await snapshot();
    const fetchesBefore = (await fetchRows()).length;

    const fullPostings = (full ?? []).map((n) => makePosting(n, { revision: 'r1' }));
    const attempt = run({ result: ok(fullPostings, fullPostings.length, unchanged), hours: 6, poll: 700, claim: false, leaseToken: token });
    await expect(attempt).rejects.toBeInstanceOf(UnchangedMismatchError);
    await expect(attempt).rejects.toMatchObject({ mismatches: expected, total: expected.length });
    expect(await snapshot()).toBe(before);
    expect(await fetchRows()).toHaveLength(fetchesBefore);

    // The key was not consumed: the same poll id commits once the entries are right.
    const fixed = await run({ result: ok(revised(1, 3)), hours: 6, poll: 700, claim: false, leaseToken: token });
    expect(committed(fixed.result).outcome).toBe('healthy');
  });

  test('the error message names ids and reasons, never a title, a description or a stamp', async () => {
    await seed(2);
    const token = nextToken();
    await claim(token);
    const error = await run({ result: ok([], 0, [{ externalId: 'job-1', revision: 'secret-stamp-xyz' }, { externalId: 'job-2', revision: 'r1' }]), hours: 1, claim: false, leaseToken: token }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnchangedMismatchError);
    const { message } = error as Error;
    expect(message).toContain('job-1 (revision_differs)');
    expect(message).not.toMatch(/secret-stamp-xyz|Marketing|We are hiring/);
  });

  test('a replay of the same poll id with unchanged entries is already_applied, and nothing changes', async () => {
    await seed(3);
    const first = await run({ result: ok([], 0, unchangedRange(1, 3)), hours: 1, poll: 800 });
    expect(committed(first.result).outcome).toBe('healthy');
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = 1');
    const applied = await snapshot();

    const replay = await run({ result: ok([], 0, unchangedRange(1, 3)), hours: 1, poll: 800 });
    expect(replay.result).toEqual({ status: 'already_applied' });
    await session.query('UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = 1');
    expect(await snapshot()).toBe(applied);
    // A later retry of the same poll is stopped by the key as well, before the entries are even looked at.
    const retry = await run({ result: ok([], 0, [{ externalId: 'job-99', revision: 'r1' }]), hours: 3, poll: 800 });
    expect(retry.result).toEqual({ status: 'already_applied' });
  });

  test('a stale lease is stale_lease before anything about the entries is checked (the fence comes first)', async () => {
    await seed(3);
    await claim(nextToken());
    const before = await snapshot();
    const { result } = await run({ result: ok([], 0, [{ externalId: 'job-99', revision: 'r1' }]), hours: 2, claim: false, leaseToken: uuid(4321) });
    expect(result).toEqual({ status: 'stale_lease' });
    expect(await snapshot()).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------
// AC-F3: an observation that is not a healthy or suspect body applies nothing, unchanged entries included
// ---------------------------------------------------------------------------------------

describe('AC-F3: failed, not_found, defer, blocked and aborted observations carrying unchanged entries write no posting', () => {
  const results: [string, FetchResult][] = [
    ['failed (a 500)', httpError(500)],
    ['not_found (a definitive 404)', httpError(404, { definitiveNotFound: true })],
    ['defer (robots refresh failed)', { kind: 'robots_refresh_failed' }],
    ['blocked (robots disallows)', { kind: 'robots_blocked' }],
    ['aborted (the shard budget)', { kind: 'aborted' }],
  ];

  test.each(results)('%s', async (_name, result) => {
    await seed(3);
    const before = JSON.stringify(await postingRows());
    // Entries that would be a mismatch in a healthy body (an unknown id, a wrong stamp) are not even looked at.
    const unchanged = [{ externalId: 'job-1', revision: 'r1' }, { externalId: 'job-2', revision: 'wrong' }, { externalId: 'ghost', revision: 'x' }];
    const outcome = await run({ result, unchanged, hours: 1 });
    expect(committed(outcome.result)).toMatchObject({ lifecycle: { mode: 'none', inserted: 0, updated: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } }, events: [] });
    expect(JSON.stringify(await postingRows())).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------
// seen_only: a suspect body that is not accepted
// ---------------------------------------------------------------------------------------

describe('seen_only (a suspect body that is not accepted)', () => {
  test('unchanged entries refresh last_seen_at of OPEN postings only; a missing one and a closed one stay exactly as they are', async () => {
    await seed(6);
    // job-5 missing, job-6 closed, through real absences then a direct touch-up of job-5 (as the D5b suite does).
    for (const hours of [-0.5, -0.25]) await run({ result: ok(revised(1, 4)), hours });
    await session.query(`UPDATE postings SET lifecycle = 'missing', miss_count = 1, closed_at = NULL, desc_excerpt = 'kept' WHERE external_id = 'job-5'`);
    await session.query(`UPDATE boards SET last_job_count = 10 WHERE id = 1`);
    const open2 = await posting('job-2');
    const missing = await posting('job-5');
    const closed = await posting('job-6');
    expect([missing.lifecycle, closed.lifecycle]).toEqual(['missing', 'closed']);

    // 10 to 3 listed: job-1 (open) and job-5 (missing) as unchanged, and a new job-9 in full. Suspect, not accepted.
    const { result } = await run({ result: ok([makePosting(9, { revision: 'r1' })], 1, [{ externalId: 'job-1', revision: 'r1' }, { externalId: 'job-5', revision: 'r1' }]), hours: 0 });
    expect(committed(result)).toMatchObject({ outcome: 'suspect', acceptedSuspect: false, lifecycle: { mode: 'seen_only', inserted: 1, updated: 1, counts: { opened: 1, missing: 0, closed: 0, reopened: 0 } } });
    expect(iso((await posting('job-1')).last_seen_at)).toBe(T0.toISOString());
    expect(await posting('job-5')).toEqual(missing);
    expect(await posting('job-6')).toEqual(closed);
    expect(await posting('job-2')).toEqual(open2);
    expect((await posting('job-9')).lifecycle).toBe('open');
    // The open posting's description was not touched by being listed as unchanged.
    expect((await posting('job-1')).desc_excerpt).toBe(descriptionOf(1));
  });

  test('a closed row listed as unchanged in a suspect body is still a mismatch: the verification does not depend on the mode', async () => {
    await seed(6);
    for (const hours of [-0.5, -0.25]) await run({ result: ok(revised(1, 4)), hours });
    await session.query(`UPDATE boards SET last_job_count = 10 WHERE id = 1`);
    expect((await posting('job-6')).lifecycle).toBe('closed');
    const token = nextToken();
    await claim(token);
    const before = await snapshot();
    await expect(run({ result: ok([], 0, [{ externalId: 'job-6', revision: 'r1' }]), hours: 0, claim: false, leaseToken: token })).rejects.toMatchObject({ mismatches: [{ externalId: 'job-6', reason: 'closed' }] });
    expect(await snapshot()).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------
// loadKnownPostings
// ---------------------------------------------------------------------------------------

describe('loadKnownPostings', () => {
  const HASH = 'a'.repeat(64);
  async function insertPosting(boardId: number, externalId: string, overrides: Row = {}): Promise<void> {
    const row: Row = { board_id: boardId, external_id: externalId, url: `https://boards.example.com/${externalId}`, title_raw: 'Brand Manager', input_hash: HASH, first_seen_at: '2026-12-01T00:00:00Z', last_seen_at: '2026-12-01T00:00:00Z', ...overrides };
    const keys = Object.keys(row);
    await session.query(`INSERT INTO postings (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
  }

  beforeEach(async () => {
    await addBoard({ id: 2, slug: 'other' });
    await insertPosting(1, 'open-r1', { ats_revision: 'r1', desc_excerpt: 'text' });
    await insertPosting(1, 'missing-r2', { ats_revision: 'r2', lifecycle: 'missing', miss_count: 1, desc_excerpt: 'text' });
    await insertPosting(1, 'closed-r3', { ats_revision: 'r3', lifecycle: 'closed', miss_count: 2, closed_at: '2026-12-20T00:00:00Z' });
    await insertPosting(1, 'open-no-stamp', {});
    await insertPosting(1, 'empty-description', { ats_revision: '2026-12-21T09:00:00.000Z', desc_excerpt: null, desc_hash: null });
    await insertPosting(2, 'other-board', { ats_revision: 'x1' });
  });

  test('only the board\'s postings that are not closed and have a revision, as external id to stamp', async () => {
    const known = await loadKnownPostings(pool, 1);
    expect(Object.fromEntries(known)).toEqual({ 'open-r1': 'r1', 'missing-r2': 'r2', 'empty-description': '2026-12-21T09:00:00.000Z' });
    expect(known).toBeInstanceOf(Map);
  });

  test('a posting with an EMPTY description is still known (its stamp is set: there is nothing to refetch)', async () => {
    expect((await loadKnownPostings(pool, 1)).has('empty-description')).toBe(true);
  });

  test('it is scoped to its board: the other board sees only its own, and a board with no postings gets an empty map', async () => {
    expect(Object.fromEntries(await loadKnownPostings(pool, 2))).toEqual({ 'other-board': 'x1' });
    await addBoard({ id: 3, slug: 'empty' });
    expect((await loadKnownPostings(pool, 3)).size).toBe(0);
    expect((await loadKnownPostings(pool, 99)).size).toBe(0);
  });

  test('a pool and a plain client both satisfy the structural interface, and a string id works', async () => {
    expect(await loadKnownPostings(session, '1')).toEqual(await loadKnownPostings(pool, 1));
  });

  test.each([['a fraction', 1.5], ['NaN', Number.NaN], ['a word', 'one'], ['an injection', '1; DROP TABLE postings'], ['empty', ''], ['negative text', '-1']])('a board id that is %s is refused before any query', async (_name, id) => {
    const failing = { query: () => Promise.reject(new Error('a query was sent')) };
    await expect(loadKnownPostings(failing, id as never)).rejects.toBeInstanceOf(RangeError);
  });

  test('it feeds the contract end to end: what it returns is exactly what the commit accepts as unchanged', async () => {
    const known = await loadKnownPostings(pool, 1);
    const entries = [...known].map(([externalId, revision]) => ({ externalId, revision }));
    expect(entries).toHaveLength(3);
    // The rows of this describe were inserted by SQL and last seen before the observation, so the commit accepts every one of them.
    const outcome = await run({ result: ok([], 0, entries), hours: 1 });
    // The three known ones are refreshed (the missing one reopens); the open row WITHOUT a stamp was not offered, so it is not listed and misses.
    expect(committed(outcome.result)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0, updated: 4, counts: { reopened: 1, missing: 1 } } });
    expect((await posting('open-no-stamp')).lifecycle).toBe('missing');
    expect((await posting('missing-r2')).lifecycle).toBe('open');
  });
});
