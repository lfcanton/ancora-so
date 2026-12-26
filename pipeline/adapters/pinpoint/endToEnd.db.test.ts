// Row BK1 (backlog 256 b): the Pinpoint adapter on a REAL local PostgreSQL (npm run test:db). The adapter (with fakeFetch) feeds the REAL loadKnownPostings, validatePostings, classifyFetch,
// normalizePosting and commitObservation, poll after poll, and the tests look at the rows: the 2 real postings are 2 postings with their description, place, work mode, department and no posted date,
// the second poll of an unchanged feed rewrites no content (AC-P1), and a removed posting takes a miss, closes and has its description deleted. Every instant is a fixed value; no wall clock, no timer,
// no network. The adapter's own request, body and failure matrix is `pinpoint.test.ts`; the pure parse is `parse.test.ts` and the pure mapping is `posting.test.ts`.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import type { FetchResult } from '../../core/adapter.ts';
import { classifyFetch } from '../../core/classifyFetch.ts';
import type { FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { commitObservation } from '../../commit/commitObservation.ts';
import { loadKnownPostings } from '../../commit/knownPostings.ts';
import type { CommitClient, CommitInput, CommitPool, CommitResult } from '../../commit/types.ts';
import { at, LEASE_OWNER, uuid } from '../../commit/testing/fixtures.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../../scheduling/policy.ts';
import { FEED_URL, HOST, json, rig, SLUG } from './testing/support.ts';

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
  await session.query('TRUNCATE postings, fetches, boards, companies, role_taxonomy, classifications RESTART IDENTITY CASCADE');
  await session.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('design', 'product', true)`);
  await session.query(`UPDATE active_policy_version SET version = 'v1'`);
  await session.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Pinpoint', 'pinpoint.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'pinpoint', $1, $2, 'active', '2026-12-01T00:00:00Z')`, [SLUG, HOST]);
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// the feed: the real 2 postings, editable, or a generated one
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const REAL_FEED = JSON.parse(fixture('real-feed.json')) as { data: Row[] };
const ONE = '610925';
const TWO = '642185';
const REAL_IDS = [ONE, TWO].sort();

/** The mutable feed of one board: change it between polls like the ATS would. One request returns every posting with its whole text. */
class Feed {
  postings: Row[];

  constructor(postings: readonly Row[]) {
    this.postings = postings.map((posting) => ({ ...posting }));
  }

  static real(): Feed {
    return new Feed(REAL_FEED.data);
  }

  remove(id: string): Row {
    const index = this.postings.findIndex((posting) => posting.id === id);
    const [removed] = this.postings.splice(index, 1);
    return removed as Row;
  }

  routes(): Record<string, FakeRoute> {
    return { [FEED_URL]: json(JSON.stringify({ data: this.postings })) };
  }
}

// ---------------------------------------------------------------------------------------
// the poll, the way D15a will run it
// ---------------------------------------------------------------------------------------

let pollCounter = 100;
let tokenCounter = 9000;
const nextPoll = () => (pollCounter += 1);
const nextToken = () => uuid((tokenCounter += 1));
const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);

const board = async (): Promise<Row> => (await session.query('SELECT * FROM boards WHERE id = 1')).rows[0];
const postingRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM postings ORDER BY external_id')).rows;
const posting = async (id: string): Promise<Row> => (await session.query('SELECT * FROM postings WHERE external_id = $1', [id])).rows[0];
const fetchRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM fetches ORDER BY id')).rows;

async function claim(token: string): Promise<void> {
  await session.query(`UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`, [1, LEASE_OWNER, token]);
}

const connection: CommitPool = {
  async connect(): Promise<CommitClient> {
    const client = await pool.connect();
    return { query: async (query, values) => (await client.query(query, values)) as never, release: (destroy) => client.release(destroy) };
  },
};

interface Polled {
  readonly result: FetchResult;
  readonly requests: string[];
  readonly input: CommitInput;
  readonly committed: CommitResult;
}

interface PollOptions {
  readonly hours: number;
  readonly poll?: number;
}

/** Everything D15a does for one board: known map, adapter, classifier, validation, normalisation, commit. */
async function poll(feed: Feed, { hours, poll: pollNumber }: PollOptions): Promise<Polled> {
  const current = await board();
  const known = await loadKnownPostings(pool, 1); // read as the runner does; a full-body feed ignores it
  const r = rig({
    routes: feed.routes(),
    known: Object.fromEntries(known),
    now: at(hours),
    board: { id: 1, lastJobCount: current.last_job_count as number | null, consecutiveFailures: current.consecutive_failures as number },
  });
  const result = await r.adapter.fetchBoard(r.board, r.ctx);
  const observation = { pollId: uuid(pollNumber ?? nextPoll()), observedAt: at(hours), result };
  const classification = classifyFetch(observation, r.board, DEFAULT_SCHEDULE_POLICY.fetch);
  const body = result.kind === 'ok' && result.body.kind === 'parsed' ? result.body : null;
  const validation = body === null ? null : validatePostings(body.postings, { source: r.board.ats }, body.unchanged);
  const usable = classification.count !== null && validation?.ok === true;
  const token = nextToken();
  await claim(token);
  const input: CommitInput = {
    boardId: 1,
    runId: 'run-1',
    startedAt: at(hours),
    observation,
    classification,
    postings: usable ? validation.postings.map(normalizePosting) : [],
    unchanged: usable ? validation.unchanged : [],
    possiblyInScopeSeen: true,
    lease: { owner: LEASE_OWNER, token },
    schedulePolicy: DEFAULT_SCHEDULE_POLICY,
    fetchPolicy: DEFAULT_SCHEDULE_POLICY.fetch,
  };
  const committed = await commitObservation(connection, input);
  await session.query(`SELECT set_config('jb.as_of', $1, false)`, [new Date(at(hours).getTime() + 1_800_000).toISOString()]);
  return { result, requests: [...r.fetcher.calls], input, committed };
}

function committedOf(polled: Polled) {
  if (polled.committed.status !== 'committed') throw new Error(`expected committed, got ${polled.committed.status}`);
  return polled.committed;
}

/** What the page would read: the ids visible through `visible_postings` (the one visibility rule). */
async function visibleIds(): Promise<string[]> {
  const rows = await session.query<{ external_id: string }>(`SELECT p.external_id FROM visible_postings v JOIN postings p ON p.id = v.posting_id ORDER BY p.external_id`);
  return rows.rows.map((row) => row.external_id);
}

/** Classifies every current row the way the classifier would (the row's own input hash), so the view can show it. */
async function classifyAll(): Promise<void> {
  await session.query('DELETE FROM classifications');
  await session.query(
    `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, seniority, work_mode, countries)
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['GB'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

/** A row without the columns an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at' && key !== 'updated_at'));
const CONTENT_COLUMNS = [
  'desc_excerpt',
  'desc_hash',
  'department_raw',
  'input_hash',
  'ats_revision',
  'location_raw',
  'locations_raw',
  'workplace_raw',
  'employment_type_raw',
  'title_raw',
  'url',
  'apply_url',
  'ats_posted_at',
  'requisition_id',
  'salary_raw',
  'salary',
  'team_raw',
] as const;
const contentOf = (row: Row) => Object.fromEntries(CONTENT_COLUMNS.map((column) => [column, row[column]]));

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board (the real feed, 2 postings in ONE request)', () => {
  test('1 request, 2 postings inserted with description, department, place, work mode, employment label, requisition id; no revision and no posted date; healthy', async () => {
    const polled = await poll(Feed.real(), { hours: 0 });
    expect(polled.requests).toEqual([FEED_URL]);
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 2, receiptAdvance: true, applyMisses: true });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 2, counts: { opened: 2 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(REAL_IDS);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0, ats_revision: null, ats_posted_at: null, team_raw: null, salary_raw: null, salary: null });
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(String(row.desc_excerpt).startsWith('Hi ')).toBe(true); // the real description text starts with its greeting
      expect(row.locations_raw).toEqual([row.location_raw]); // one place a posting: the stored list is its single text (D9a)
    }
    expect(await posting(ONE)).toMatchObject({
      title_raw: 'Senior Technical Success Engineer',
      url: 'https://workwithus.pinpointhq.com/en/postings/6fc547ee-7139-41eb-92c8-add28d89e8c5',
      apply_url: 'https://workwithus.pinpointhq.com/en/postings/6fc547ee-7139-41eb-92c8-add28d89e8c5',
      location_raw: 'London', // `Remote` is a work mode, not a place
      workplace_raw: 'remote',
      employment_type_raw: 'Full Time',
      department_raw: 'Technical Success',
      requisition_id: 'PIN-0415',
    });
    expect(await posting(TWO)).toMatchObject({
      title_raw: 'Customer Support Specialist',
      url: 'https://workwithus.pinpointhq.com/en/postings/72a4d698-b0dc-4976-ab4a-ba1e0e63db2e',
      apply_url: 'https://workwithus.pinpointhq.com/en/postings/72a4d698-b0dc-4976-ab4a-ba1e0e63db2e',
      location_raw: 'Washington, DC, United States',
      workplace_raw: 'remote',
      employment_type_raw: 'Full Time',
      department_raw: 'Customer Support',
      requisition_id: 'PIN-0420',
    });
    expect(iso((await posting(ONE)).ats_posted_at)).toBeNull();
    expect(await board()).toMatchObject({ last_job_count: 2, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(0).toISOString());
    expect(await fetchRows()).toHaveLength(1);
    expect((await fetchRows())[0]).toMatchObject({ outcome: 'healthy', job_count: 2 });

    await classifyAll();
    expect(await visibleIds()).toEqual(REAL_IDS);
  });
});

describe('poll 2: the same feed again (AC-P1)', () => {
  test('ONE request, content, hashes and ids of both rows are byte-identical; only last_seen_at moves; both stay visible', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    expect(await visibleIds()).toEqual(REAL_IDS);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([FEED_URL]);
    expect(polled.input.unchanged).toHaveLength(0); // a full-body feed: nothing is "unchanged", every posting is sent again
    expect(polled.input.postings).toHaveLength(2);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(2);
    for (const [index, row] of after.entries()) {
      expect(contentOf(row)).toEqual(contentOf(before[index]));
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
    }
    expect(await visibleIds()).toEqual(REAL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 2, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
    expect(await fetchRows()).toHaveLength(2);
    expect((await fetchRows())[1]).toMatchObject({ outcome: 'healthy', job_count: 2 });
  });
});

describe('a posting disappears and comes back (the description is deleted at close and refilled on return)', () => {
  test('missing at the first absence, closed with no description at the second, refilled by the feed when it returns (the same row, the same input hash)', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const removed = feed.remove(TWO);
    const before = await posting(TWO);

    const first = await poll(feed, { hours: 2 });
    expect(first.requests).toEqual([FEED_URL]);
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(TWO)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(TWO)).desc_excerpt).toBe(before.desc_excerpt);
    expect(await posting(ONE)).toMatchObject({ lifecycle: 'open', miss_count: 0 });

    const second = await poll(feed, { hours: 4 });
    expect(second.requests).toEqual([FEED_URL]);
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(TWO)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect((await loadKnownPostings(pool, 1)).has(TWO)).toBe(false);
    expect([...(await loadKnownPostings(pool, 1)).keys()]).toEqual([]); // a feed with no revision has no known postings: every poll is a full body
    await classifyAll();
    expect(await visibleIds()).toEqual([ONE]);

    // It returns at the SAME feed content as before: the full body reopens the same row with its own id and input hash.
    feed.postings.unshift(removed);
    feed.postings.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    const back = await poll(feed, { hours: 6 });
    expect(back.requests).toEqual([FEED_URL]);
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(TWO);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
    await classifyAll();
    expect(await visibleIds()).toEqual(REAL_IDS);
  });
});
