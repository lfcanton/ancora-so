// Row D9a (migration 0007, backlog 166, 201, 214, 217; contracts C4): the commit persists the requisition id, the
// listed locations (in order) and the structured pay, on a REAL local PostgreSQL (npm run test:db). The requisition id
// is outside `input_hash`; the list and the pay are inside it from hash version 3 (review D9a-1), so a change in them
// hides a classified posting until it is reclassified. Each column is written when it differs from the stored row, and
// nothing else may move on a re-poll of the same feed. Tests are tables of cases in data; every instant is a fixed value.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { makePosting } from '../core/fixtures/postings.ts';
import type { RawPostingInput } from '../core/normalize.ts';
import { normalizePosting } from '../core/normalize.ts';
import { commitObservation } from './commitObservation.ts';
import { UnchangedMismatchError } from './errors.ts';
import { loadKnownPostings } from './knownPostings.ts';
import { at, buildCommitInput, LEASE_OWNER, ok, rawRange, uuid, unchangedRange, type Scenario } from './testing/fixtures.ts';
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
  await addBoard();
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// helpers (the same shape as unchanged.db.test.ts)
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
let pollCounter = 100;
let tokenCounter = 9000;
const nextPoll = () => (pollCounter += 1);
const nextToken = () => uuid((tokenCounter += 1));

async function addBoard(): Promise<void> {
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example') ON CONFLICT DO NOTHING`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'toy', 'acme', 'boards.example.com', 'active', '2026-12-01T00:00:00Z')`);
}

async function claim(token: string): Promise<void> {
  await session.query(
    `UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`,
    [1, LEASE_OWNER, token],
  );
}

const board = async (): Promise<Row> => (await session.query('SELECT * FROM boards WHERE id = 1')).rows[0];
const postingRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM postings ORDER BY external_id')).rows;
const posting = async (externalId: string): Promise<Row> => (await session.query('SELECT * FROM postings WHERE external_id = $1', [externalId])).rows[0];
const withoutSeen = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));
const identity = (row: Row) => ({ requisition_id: row.requisition_id, locations_raw: row.locations_raw, salary: row.salary });

type Run = Omit<Scenario, 'poll' | 'observedAt'> & { poll?: number; hours?: number };

async function run(scenario: Run): Promise<CommitResult> {
  const current = await board();
  const token = nextToken();
  await claim(token);
  const input = buildCommitInput({
    lastJobCount: current.last_job_count as number | null,
    consecutiveFailures: current.consecutive_failures as number,
    possiblyInScopeSeen: true,
    ...scenario,
    leaseToken: token,
    poll: scenario.poll ?? nextPoll(),
    observedAt: at(scenario.hours ?? 0),
  });
  const connection: CommitPool = {
    async connect(): Promise<CommitClient> {
      const client = await pool.connect();
      return { query: async (text, values) => (await client.query(text, values)) as never, release: (destroy) => client.release(destroy) };
    },
  };
  return commitObservation(connection, input);
}

const committed = (result: CommitResult) => {
  if (result.status !== 'committed') throw new Error(`expected a committed result, got ${result.status}`);
  return result;
};

const PAY = { min: 60_000, max: 80_000, currency: 'EUR', period: 'year' } as const;
/** One posting with its identity columns set; the salary TEXT is fixed so the structure is the only thing that can differ. */
const rich = (overrides: Partial<RawPostingInput> = {}) =>
  makePosting(1, { requisitionId: 'REQ-1', locationsRaw: ['Paris', 'Berlin'], locationRaw: null, salaryRaw: '€60-80k', salary: PAY, revision: 'r1', ...overrides });

// ---------------------------------------------------------------------------------------
// decision 5: the insert, and a re-poll that changes nothing
// ---------------------------------------------------------------------------------------

describe('the insert persists the three columns', () => {
  test('requisition id (trimmed), the list in feed order without exact repeats, and the structured pay as the core validated it', async () => {
    const feed = [
      rich({ requisitionId: '  REQ-1 ', locationsRaw: ['Paris', 'Berlin', 'Paris', 'Amsterdam'] }),
      makePosting(2, { locationRaw: 'Berlin, Germany' }),
      makePosting(3, { locationRaw: null }),
      makePosting(4, { requisitionId: 'xxx', salary: { min: 10, max: null, currency: null, period: 'week' } }),
    ];
    committed(await run({ result: ok(feed), hours: 0 }));
    expect(identity(await posting('job-1'))).toEqual({ requisition_id: 'REQ-1', locations_raw: ['Paris', 'Berlin', 'Amsterdam'], salary: PAY });
    // The joined text is what it always was, repeats included: the hash does not move because of D9a.
    expect((await posting('job-1')).location_raw).toBe('Paris | Berlin | Paris | Amsterdam');
    expect(identity(await posting('job-2'))).toEqual({ requisition_id: null, locations_raw: ['Berlin, Germany'], salary: null });
    expect(identity(await posting('job-3'))).toEqual({ requisition_id: null, locations_raw: [], salary: null });
    expect(identity(await posting('job-4'))).toEqual({ requisition_id: 'xxx', locations_raw: ['Berlin, Germany'], salary: { min: 10, max: null, currency: null, period: 'week' } });
  });

  test('the order of a hundred locations, and the hostile characters of a location, survive the round trip through the statement', async () => {
    const many = Array.from({ length: 100 }, (_, index) => `City ${99 - index}`);
    const odd = ['Zürich, "Switzerland"', "O'Brien's, {home}", 'back\\slash, comma', 'emoji 🇩🇪', ' padded ', 'NULL', '{}', 'a | b'];
    committed(await run({ result: ok([makePosting(1, { locationRaw: null, locationsRaw: many }), makePosting(2, { locationRaw: null, locationsRaw: odd })]), hours: 0 }));
    expect((await posting('job-1')).locations_raw).toEqual(many);
    expect((await posting('job-2')).locations_raw).toEqual(odd);
  });
});

describe('a re-poll of the same feed changes nothing but last_seen_at', () => {
  test('every column of every row, the identity columns included', async () => {
    committed(await run({ result: ok([rich(), makePosting(2, { locationRaw: 'Berlin' }), makePosting(3)]), hours: 0 }));
    const before = await postingRows();
    const result = committed(await run({ result: ok([rich(), makePosting(2, { locationRaw: 'Berlin' }), makePosting(3)]), hours: 2 }));
    const after = await postingRows();
    expect(after.map(withoutSeen)).toEqual(before.map(withoutSeen));
    // Three rows touched for the receipt only: no content, no stamp, no description in those updates.
    expect(result.lifecycle).toMatchObject({ inserted: 0, updated: 3 });
    expect(after.every((row) => (row.last_seen_at as Date).getTime() === at(2).getTime())).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------
// decision 5: a change in ONE of the three columns, input_hash unchanged, is still written
// ---------------------------------------------------------------------------------------

describe('a difference in ONLY one identity column is written although input_hash is unchanged', () => {
  /** The feed, and a statement that puts the STORED row into a different state of one column (as an older write would have left it). */
  const CASES: { name: string; column: 'requisition_id' | 'locations_raw' | 'salary'; stale: string; params: unknown[] }[] = [
    { name: 'locations_raw order', column: 'locations_raw', stale: `UPDATE postings SET locations_raw = ARRAY['Berlin', 'Paris']`, params: [] },
    { name: 'locations_raw a missing entry', column: 'locations_raw', stale: `UPDATE postings SET locations_raw = ARRAY['Paris']`, params: [] },
    { name: 'locations_raw empty (a row from before 0007)', column: 'locations_raw', stale: `UPDATE postings SET locations_raw = '{}'`, params: [] },
    { name: 'requisition_id another value', column: 'requisition_id', stale: `UPDATE postings SET requisition_id = 'REQ-0'`, params: [] },
    { name: 'requisition_id missing', column: 'requisition_id', stale: `UPDATE postings SET requisition_id = NULL`, params: [] },
    { name: 'salary another maximum', column: 'salary', stale: `UPDATE postings SET salary = '{"min": 60000, "max": 99000, "currency": "EUR", "period": "year"}'`, params: [] },
    { name: 'salary missing', column: 'salary', stale: `UPDATE postings SET salary = NULL`, params: [] },
  ];

  test.each(CASES)('$name', async ({ column, stale }) => {
    committed(await run({ result: ok([rich(), makePosting(2)]), hours: 0 }));
    const fresh = await postingRows();
    await session.query(`${stale} WHERE external_id = 'job-1'`);
    const hash = (await posting('job-1')).input_hash;
    expect(hash).toBe(fresh[0].input_hash); // only the one column differs from the feed

    // The same feed again: job-1 is rewritten (the stored value is replaced), job-2 only gets its receipt.
    const result = committed(await run({ result: ok([rich(), makePosting(2)]), hours: 2 }));
    expect(result.lifecycle).toMatchObject({ inserted: 0, updated: 2 });
    const after = await postingRows();
    expect(after[0][column]).toEqual(fresh[0][column]);
    expect(withoutSeen(after[0])).toEqual(withoutSeen(fresh[0]));
    expect(withoutSeen(after[1])).toEqual(withoutSeen(fresh[1]));
    expect(after[0].input_hash).toBe(hash);
  });

  test('without the stale row there is nothing to do: the control of the table above is a no-write re-poll', async () => {
    committed(await run({ result: ok([rich()]), hours: 0 }));
    const before = await posting('job-1');
    committed(await run({ result: ok([rich()]), hours: 2 }));
    expect(withoutSeen(await posting('job-1'))).toEqual(withoutSeen(before));
  });
});

describe('the feed itself changes ONLY one identity column (the feed text is the same)', () => {
  // `hashChanges`: the pay and the list are in input_hash since version 3 (D9a-1); the requisition id never is.
  const FEED_CASES: { name: string; first: Partial<RawPostingInput>; second: Partial<RawPostingInput>; expected: Row; hashChanges: boolean }[] = [
    // location_raw is the joined text: "Berlin | Paris" for both feeds, so only the list tells them apart (and it is hashed).
    { name: 'two entries become one entry with the same joined text', first: { locationsRaw: ['Berlin', 'Paris'] }, second: { locationsRaw: ['Berlin | Paris'] }, expected: { locations_raw: ['Berlin | Paris'] }, hashChanges: true },
    { name: 'one entry with a separator becomes two', first: { locationsRaw: ['Berlin | Paris'] }, second: { locationsRaw: ['Berlin', 'Paris'] }, expected: { locations_raw: ['Berlin', 'Paris'] }, hashChanges: true },
    { name: 'requisition id replaced', first: { requisitionId: 'REQ-1' }, second: { requisitionId: 'REQ-2' }, expected: { requisition_id: 'REQ-2' }, hashChanges: false },
    { name: 'requisition id dropped by the feed writes NULL (an identity hint is never kept stale)', first: { requisitionId: 'REQ-1' }, second: { requisitionId: null }, expected: { requisition_id: null }, hashChanges: false },
    { name: 'requisition id appears', first: { requisitionId: null }, second: { requisitionId: 'REQ-7' }, expected: { requisition_id: 'REQ-7' }, hashChanges: false },
    { name: 'structured pay changes under the same text', first: { salary: PAY }, second: { salary: { ...PAY, max: 85_000 } }, expected: { salary: { ...PAY, max: 85_000 } }, hashChanges: true },
    { name: 'structured pay appears under the same text', first: { salary: null }, second: { salary: PAY }, expected: { salary: PAY }, hashChanges: true },
    { name: 'structured pay disappears under the same text', first: { salary: PAY }, second: { salary: null }, expected: { salary: null }, hashChanges: true },
  ];

  test.each(FEED_CASES)('$name', async ({ first, second, expected, hashChanges }) => {
    committed(await run({ result: ok([rich(first)]), hours: 0 }));
    const before = await posting('job-1');
    const result = committed(await run({ result: ok([rich(second)]), hours: 2 }));
    expect(result.lifecycle).toMatchObject({ inserted: 0, updated: 1 });
    const after = await posting('job-1');
    if (hashChanges) expect(after.input_hash).not.toBe(before.input_hash);
    else expect(after.input_hash).toBe(before.input_hash);
    expect(after.input_hash).toBe(normalizePosting(rich(second)).inputHash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after).toMatchObject(expected);
    // Everything else, the description included, is as it was.
    const keys = [...Object.keys(expected), ...(hashChanges ? ['input_hash'] : [])];
    const strip = (row: Row) => Object.fromEntries(Object.entries(withoutSeen(row)).filter(([key]) => !keys.includes(key)));
    expect(strip(after)).toEqual(strip(before));
  });
});

// ---------------------------------------------------------------------------------------
// review D9a-1: a change of the pay or of the list hides a CLASSIFIED posting until it is reclassified
// ---------------------------------------------------------------------------------------

describe('a changed structured pay or location list invalidates the stored classification (D9a-1)', () => {

  /** The clock of the view is the observation instant, so the board's healthy fetch (stamped by the commit) is fresh. */
  async function setUpView(): Promise<void> {
    await session.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('design', 'product', true) ON CONFLICT DO NOTHING`);
    await session.query(`UPDATE active_policy_version SET version = 'v1'`);
    await session.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
    await session.query(`SELECT set_config('jb.as_of', $1, false)`, [at(3).toISOString()]);
  }

  /** An active classification whose hash is the posting's CURRENT stored hash (what a reclassification of the stored row would produce). */
  async function classifyCurrent(externalId: string): Promise<string> {
    const stored = await posting(externalId);
    await session.query(
      `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, salary_min, salary_max, salary_currency, salary_period)
       VALUES ($1, 'v1', $2, 'classified', 'design', 'product', 0.900, 60000, 80000, 'EUR', 'year')
       ON CONFLICT (posting_id, version) DO UPDATE SET input_hash = EXCLUDED.input_hash`,
      [stored.id, stored.input_hash],
    );
    return stored.input_hash as string;
  }

  const visible = async (): Promise<string[]> => (await session.query(`SELECT external_id FROM visible_postings v JOIN postings p ON p.id = v.posting_id ORDER BY 1`)).rows.map((row) => row.external_id as string);

  const CASES: { name: string; first: Partial<RawPostingInput>; second: Partial<RawPostingInput>; column: 'salary' | 'locations_raw' }[] = [
    {
      name: '(a) a pay-only change with the SAME salary text',
      first: { salaryRaw: '€60-80k', salary: PAY },
      second: { salaryRaw: '€60-80k', salary: { ...PAY, max: 175_000 } },
      column: 'salary',
    },
    {
      name: '(b) a Recruitee-style minimum-only to maximum-only change with NO text (both render alike)',
      first: { salaryRaw: null, salary: { min: 60_000, max: null, currency: 'EUR', period: 'year' } },
      second: { salaryRaw: null, salary: { min: null, max: 60_000, currency: 'EUR', period: 'year' } },
      column: 'salary',
    },
    {
      name: '(c) a list-only change with the same joined location text',
      first: { locationsRaw: ['Paris', 'Berlin'], locationRaw: null },
      second: { locationsRaw: ['Paris | Berlin'], locationRaw: null },
      column: 'locations_raw',
    },
  ];

  test.each(CASES)('$name', async ({ first, second, column }) => {
    await setUpView();
    committed(await run({ result: ok([rich(first)]), hours: 0 }));
    const oldHash = await classifyCurrent('job-1');
    expect(await visible(), 'seeded: visible with its classification').toEqual(['job-1']);
    // The text of the change is identical in both feeds, so the OLD hash (version 2 and before) could not tell them apart.
    expect(normalizePosting(rich(second)).salaryRaw).toBe(normalizePosting(rich(first)).salaryRaw);
    expect(normalizePosting(rich(second)).locationRaw).toBe(normalizePosting(rich(first)).locationRaw);

    committed(await run({ result: ok([rich(second)]), hours: 2 }));
    const after = await posting('job-1');
    expect(after.input_hash, 'the stored hash moved').not.toBe(oldHash);
    expect(after[column], 'the new value is stored').toEqual(normalizePosting(rich(second))[column === 'salary' ? 'salary' : 'locationsRaw']);
    expect(await visible(), 'hidden until reclassified: the old amount is never shown').toEqual([]);

    // Reclassified against the new hash, it is shown again.
    await classifyCurrent('job-1');
    expect(await visible()).toEqual(['job-1']);
  });

  test('a re-poll of the unchanged feed changes nothing but last_seen_at, and the posting stays visible', async () => {
    await setUpView();
    committed(await run({ result: ok([rich()]), hours: 0 }));
    await classifyCurrent('job-1');
    const before = await posting('job-1');
    committed(await run({ result: ok([rich()]), hours: 2 }));
    expect(withoutSeen(await posting('job-1'))).toEqual(withoutSeen(before));
    expect((await posting('job-1')).last_seen_at).toEqual(at(2));
    expect(await visible()).toEqual(['job-1']);
  });

  test('a presence-only (unchanged) poll leaves the three columns and the hash as stored, and the posting visible', async () => {
    await setUpView();
    committed(await run({ result: ok([rich()]), hours: 0 }));
    await classifyCurrent('job-1');
    const before = await posting('job-1');
    committed(await run({ result: ok([], 0, unchangedRange(1, 1)), hours: 2 }));
    expect(withoutSeen(await posting('job-1'))).toEqual(withoutSeen(before));
    expect(await visible()).toEqual(['job-1']);
  });

  test('D9a-2: the presence-only update statement names no content column, so an UPDATE OF trigger on the three columns does not fire', async () => {
    await session.query(`CREATE TABLE trigger_log (n int)`);
    await session.query(`CREATE FUNCTION log_identity_write() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN INSERT INTO trigger_log VALUES (1); RETURN NEW; END $$`);
    await session.query(`CREATE TRIGGER identity_probe AFTER UPDATE OF requisition_id, locations_raw, salary ON postings FOR EACH ROW EXECUTE FUNCTION log_identity_write()`);
    try {
      committed(await run({ result: ok([rich()]), hours: 0 }));
      await session.query('TRUNCATE trigger_log');
      committed(await run({ result: ok([rich()]), hours: 2 })); // the same feed: receipt only
      committed(await run({ result: ok([], 0, unchangedRange(1, 1)), hours: 3 })); // presence only
      expect((await session.query('SELECT count(*)::int AS n FROM trigger_log')).rows[0].n).toBe(0);
      // Control: a real change of the pay DOES fire it (the probe works).
      committed(await run({ result: ok([rich({ salary: { ...PAY, max: 99_000 } })]), hours: 4 }));
      expect((await session.query('SELECT count(*)::int AS n FROM trigger_log')).rows[0].n).toBe(1);
    } finally {
      await session.query('DROP TRIGGER identity_probe ON postings');
      await session.query('DROP FUNCTION log_identity_write()');
      await session.query('DROP TABLE trigger_log');
    }
  });
});

// ---------------------------------------------------------------------------------------
// decision 5: an unchanged (stamp-only) entry writes none of them
// ---------------------------------------------------------------------------------------

describe('a Greenhouse-style unchanged entry leaves the three columns as stored', () => {
  test('the stored values (even ones the feed would not send now) are kept: an unchanged entry carries no content', async () => {
    committed(await run({ result: ok([rich(), makePosting(2, { revision: 'r1', requisitionId: 'REQ-2' })]), hours: 0 }));
    // Put the stored identity into a state no feed would produce today, to prove the unchanged entry writes nothing at all.
    await session.query(
      `UPDATE postings SET requisition_id = 'KEPT', locations_raw = ARRAY['Kept 1', 'Kept 2'], salary = '{"min": 1, "max": 2, "currency": "GBP", "period": "day"}' WHERE external_id = 'job-1'`,
    );
    const before = await postingRows();
    const result = committed(await run({ result: ok([], 0, unchangedRange(1, 2)), hours: 2 }));
    expect(result.lifecycle).toMatchObject({ inserted: 0, updated: 2 });
    const after = await postingRows();
    expect(after.map(withoutSeen)).toEqual(before.map(withoutSeen));
    expect(identity(after[0])).toEqual({ requisition_id: 'KEPT', locations_raw: ['Kept 1', 'Kept 2'], salary: { min: 1, max: 2, currency: 'GBP', period: 'day' } });
  });
});

// ---------------------------------------------------------------------------------------
// decisions 1 and 5: the migration's stamp reset makes a previously known posting be fetched in full
// ---------------------------------------------------------------------------------------

describe('the stamp reset of migration 0007 (backlog 201), through the known map', () => {
  // Said plainly: this goes through `loadKnownPostings` (the map the runner hands to the adapter), not through the
  // Greenhouse adapter. The adapter's own rule ("a posting absent from `known` is fetched in full") is D7b's tested
  // behaviour; here the proof is that, after 0007, the map no longer offers the row, and that the commit refuses an
  // `unchanged` entry for it anyway.
  test('a row stored at schema 0006 with a stamp is in the map; after 0007 it is not, and a full posting then fills the three columns', async () => {
    await migrateTo(session, '0006_postings_team_raw');
    try {
      const previous = normalizePosting(makePosting(1, { revision: 'r1', locationRaw: 'Berlin, Germany' }));
      await session.query(
        `INSERT INTO postings (board_id, external_id, url, apply_url, title_raw, location_raw, department_raw, desc_excerpt, desc_hash, ats_revision, input_hash, first_seen_at, last_seen_at)
         VALUES (1, 'job-1', $1, $2, $3, $4, 'Marketing', $5, $6, 'r1', $7, $8, $8)`,
        [previous.url, previous.applyUrl, previous.titleRaw, previous.locationRaw, previous.descExcerpt, previous.descHash, previous.inputHash, at(-5).toISOString()],
      );
      expect(await loadKnownPostings(session, 1)).toEqual(new Map([['job-1', 'r1']]));
    } finally {
      await migrateTo(session, 'latest');
    }
    expect(await loadKnownPostings(session, 1)).toEqual(new Map());
    expect(identity(await posting('job-1'))).toEqual({ requisition_id: null, locations_raw: [], salary: null });

    // An adapter that still believed "unchanged" would be refused (the stored stamp is NULL now): nothing is written.
    await expect(run({ result: ok([], 0, unchangedRange(1, 1)), hours: 1 })).rejects.toBeInstanceOf(UnchangedMismatchError);

    // The adapter, seeing no stamp, fetches in full: the posting arrives whole, and the three columns are filled.
    const full = makePosting(1, { revision: 'r1', locationRaw: 'Berlin, Germany', requisitionId: 'REQ-1', salaryRaw: null, salary: null });
    const result = committed(await run({ result: ok([full]), hours: 1 }));
    expect(result.lifecycle).toMatchObject({ inserted: 0, updated: 1 });
    const row = await posting('job-1');
    expect(identity(row)).toEqual({ requisition_id: 'REQ-1', locations_raw: ['Berlin, Germany'], salary: null });
    expect(row.ats_revision).toBe('r1');
    // The description was refilled too? No: the hash is unchanged (the same text, the same list, the same pay), so it stays what it was.
    expect(row.input_hash).toBe(normalizePosting(full).inputHash);
    expect(await loadKnownPostings(session, 1)).toEqual(new Map([['job-1', 'r1']]));
  });
});

describe('what the commit never writes (D9a leaves clustering alone)', () => {
  test('cluster_key stays NULL after an insert and an update that carry the new columns', async () => {
    committed(await run({ result: ok(rawRange(1, 2, { requisitionId: 'REQ-1', locationsRaw: ['A', 'B'], locationRaw: null })), hours: 0 }));
    committed(await run({ result: ok(rawRange(1, 2, { requisitionId: 'REQ-2', locationsRaw: ['A', 'B'], locationRaw: null })), hours: 2 }));
    expect((await postingRows()).map((row) => [row.cluster_key, row.requisition_id])).toEqual([[null, 'REQ-2'], [null, 'REQ-2']]);
  });
});
