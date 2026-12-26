// Row D26a: the Workable adapter on a REAL local PostgreSQL (npm run test:db). The adapter (with fakeFetch) feeds the REAL loadKnownPostings, validatePostings, classifyFetch,
// normalizePosting and commitObservation, poll after poll, and the tests look at the rows: 6 rows of the list are 2 postings, the second poll of an unchanged board is ONE request
// and rewrites no content (AC-P1), a new shortcode costs exactly one detail, a vanished job closes and returns, a capped first run is saved `seen_only` and stays invisible until
// the first healthy receipt (J128 d), a failing detail writes nothing but the fetch row (AC-F3), and a 404 or a malformed body changes no posting.
// Tables of cases in data; every instant is a fixed value; no wall clock, no timer, no network.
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
import { MAX_DETAILS_PER_RUN, WORKABLE_HOST } from './adapter.ts';
import { detailOf, jobUrl, json, LIST_URL, listOf, listRow, PLAIN_404_HEADERS, rig, shortcodeOf, SLUG, text } from './testing/support.ts';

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
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'AirHelp', 'airhelp.example')`);
  // An ACTIVE board with no receipt yet: only the receipt (never the tier) keeps a capped run's postings hidden.
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'workable', $1, $2, 'active', '2026-12-01T00:00:00Z')`, [SLUG, WORKABLE_HOST]);
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// the feed: the real list (6 rows, 2 jobs), editable, or a generated one
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const ONE = '42280F3F66';
const TWO = '7522F59670';
const THREE = shortcodeOf(3);

/** The mutable feed of one board: change it between polls like the ATS would. Every job is its list rows plus its detail. */
class Feed {
  /** shortcode to its list rows (one per place) and its detail. */
  readonly jobs = new Map<string, { rows: Row[]; detail: Row }>();
  detailOverrides = new Map<string, FakeRoute>();
  listOverride: FakeRoute | null = null;

  static real(): Feed {
    const feed = new Feed();
    const list = JSON.parse(fixture('real-list.json')) as { jobs: Row[] };
    for (const row of list.jobs) {
      const code = row.shortcode as string;
      const known = feed.jobs.get(code);
      if (known) known.rows.push(row);
      else feed.jobs.set(code, { rows: [row], detail: code === ONE ? (JSON.parse(fixture('real-detail.json')) as Row) : detailOf(row, { workplace: null, type: null, department: [] }) });
    }
    return feed;
  }

  /** `count` generated jobs of one place each. */
  static generated(count: number, rowChange: Row = {}): Feed {
    const feed = new Feed();
    for (let n = 1; n <= count; n += 1) feed.add(n, rowChange);
    return feed;
  }

  add(n: number, rowChange: Row = {}): void {
    const row = listRow(n, rowChange);
    this.jobs.set(row.shortcode as string, { rows: [row], detail: detailOf(row, row.published_on === null ? { published: null } : {}) });
  }

  remove(code: string): { rows: Row[]; detail: Row } {
    const job = this.jobs.get(code) as { rows: Row[]; detail: Row };
    this.jobs.delete(code);
    return job;
  }

  put(code: string, job: { rows: Row[]; detail: Row }): void {
    this.jobs.set(code, job);
  }

  routes(): Record<string, FakeRoute> {
    const rows = [...this.jobs.values()].flatMap((job) => job.rows);
    const routes: Record<string, FakeRoute> = { [LIST_URL]: this.listOverride ?? json(listOf(rows)) };
    for (const [code, job] of this.jobs) routes[jobUrl(code)] = this.detailOverrides.get(code) ?? json(job.detail);
    return routes;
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
  const known = await loadKnownPostings(pool, 1);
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
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['ES'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

const REAL_IDS = [ONE, TWO].sort();
/** A row without the columns an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at' && key !== 'updated_at'));
const CONTENT_COLUMNS = ['desc_excerpt', 'desc_hash', 'department_raw', 'input_hash', 'ats_revision', 'location_raw', 'title_raw'] as const;
const contentOf = (row: Row) => Object.fromEntries(CONTENT_COLUMNS.map((column) => [column, row[column]]));

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board (6 rows of the list, 2 distinct jobs)', () => {
  test('3 requests, 2 postings inserted (5 rows of one job are ONE posting) with description, department, revision, the day it was posted and every place', async () => {
    const polled = await poll(Feed.real(), { hours: 0 });
    expect(polled.requests).toEqual([LIST_URL, jobUrl(ONE), jobUrl(TWO)]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 2, counts: { opened: 2 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(REAL_IDS);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0 });
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.ats_revision).not.toBeNull();
    }
    expect(await posting(ONE)).toMatchObject({
      title_raw: 'Chief of Staff to the CEO',
      department_raw: 'Management',
      ats_revision: expect.stringMatching(/^k1:[0-9a-z]+:[0-9a-f]{16}$/),
      location_raw: 'Barcelona, Catalonia, Spain',
      url: 'https://apply.workable.com/j/42280F3F66',
      apply_url: 'https://apply.workable.com/j/42280F3F66/apply',
    });
    expect(String((await posting(ONE)).desc_excerpt).startsWith('We are hiring a Chief of Staff')).toBe(true);
    expect(iso((await posting(ONE)).ats_posted_at)).toBe('2026-09-29T00:00:00.000Z'); // a DAY at midnight UTC, never an instant it does not have
    expect(await posting(TWO)).toMatchObject({ title_raw: 'Future opportunities at AirHelp', ats_revision: expect.stringMatching(/^k1:/), department_raw: null });
    expect((await posting(TWO)).locations_raw).toEqual([
      'Warsaw, Masovian Voivodeship, Poland',
      'Kraków, Lesser Poland Voivodeship, Poland',
      'Gdańsk, Pomeranian Voivodeship, Poland',
      'Barcelona, Catalonia, Spain',
      'Berlin, Germany',
    ]);
    expect(await board()).toMatchObject({ last_job_count: 2, consecutive_failures: 0 });
  });
});

describe('poll 2: the same list again (AC-P1)', () => {
  test('exactly ONE request, nothing fetched for a known job; content, hashes and revision of both rows are byte-identical; only last_seen_at moves; both stay visible', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    expect(await visibleIds()).toEqual(REAL_IDS);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([LIST_URL]);
    expect(polled.input.unchanged).toHaveLength(2);
    expect(polled.input.postings).toHaveLength(0);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(2);
    for (const [index, row] of after.entries()) {
      expect(contentOf(row)).toEqual(contentOf(before[index]));
      expect(row.desc_excerpt).not.toBeNull();
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
    }
    expect(await visibleIds()).toEqual(REAL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 2, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });

  test('a new shortcode costs exactly ONE detail; the two known jobs are untouched', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    feed.add(3);
    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([LIST_URL, jobUrl(THREE)]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 1, counts: { opened: 1 } } });
    const after = await postingRows();
    expect(after.map((row) => row.external_id)).toEqual([ONE, TWO, THREE].sort());
    for (const row of before) expect(contentOf(after.find((candidate) => candidate.external_id === row.external_id) as Row)).toEqual(contentOf(row));
    expect(await board()).toMatchObject({ last_job_count: 3 });
  });

  test('D26a-2: a title change with the SAME published_on, then a place change, then a republish: each fetches that one detail again and rewrites the posting; no change fetches nothing', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(ONE);
    const job = feed.jobs.get(ONE) as { rows: Row[]; detail: Row };

    // Nothing changed: no detail at all.
    expect((await poll(feed, { hours: 1 })).requests).toEqual([LIST_URL]);

    // A title change at the same published_on: the stamp moves, the detail is fetched, the title is stored (never stale and visible).
    job.rows[0] = { ...job.rows[0], title: 'Chief of Staff (renamed)' };
    const renamed = await poll(feed, { hours: 2 });
    expect(renamed.requests).toEqual([LIST_URL, jobUrl(ONE)]);
    const afterTitle = await posting(ONE);
    expect(afterTitle).toMatchObject({ title_raw: 'Chief of Staff (renamed)', ats_revision: (renamed.input.postings[0] as unknown as { atsRevision: string }).atsRevision });
    expect(afterTitle.ats_revision).not.toBe(before.ats_revision);
    expect(afterTitle.input_hash).not.toBe(before.input_hash);
    expect(iso(afterTitle.ats_posted_at)).toBe('2026-09-29T00:00:00.000Z');

    // A place change at the same published_on: stored too.
    job.rows[0] = { ...job.rows[0], locations: [{ country: 'Spain', countryCode: 'ES', city: 'Madrid', region: 'Madrid', hidden: false }] };
    const moved = await poll(feed, { hours: 3 });
    expect(moved.requests).toEqual([LIST_URL, jobUrl(ONE)]);
    expect(await posting(ONE)).toMatchObject({ title_raw: 'Chief of Staff (renamed)', location_raw: 'Madrid, Spain' });
    expect((await poll(feed, { hours: 3.5 })).requests).toEqual([LIST_URL]);

    // The day changes (a republish) and the description is rewritten: fetched again, the new text and the new day are stored.
    job.rows[0] = { ...job.rows[0], published_on: '2026-12-01' };
    job.detail = { ...job.detail, published: '2026-12-01T00:00:00.000Z', description: '<p>A rewritten description.</p>', requirements: '', benefits: '' };
    const republished = await poll(feed, { hours: 4 });
    expect(republished.requests).toEqual([LIST_URL, jobUrl(ONE)]);
    const after = await posting(ONE);
    expect(after.desc_excerpt).toBe('A rewritten description.');
    expect(after.desc_hash).not.toBe(before.desc_hash);
    expect(iso(after.ats_posted_at)).toBe('2026-12-01T00:00:00.000Z');
    await classifyAll();
    expect(await visibleIds()).toEqual(REAL_IDS);
  });

  test('a description-only edit with an unchanged list stays unseen (documented, backlog 244a): the stored text is the old one and nothing is fetched', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const before = await posting(ONE);
    (feed.jobs.get(ONE) as { detail: Row }).detail = { ...(feed.jobs.get(ONE) as { detail: Row }).detail, description: '<p>Edited at the source only.</p>' };
    expect((await poll(feed, { hours: 2 })).requests).toEqual([LIST_URL]);
    expect((await posting(ONE)).desc_excerpt).toBe(before.desc_excerpt);
  });
});

describe('a job disappears and comes back (the description is deleted at close and refilled on return)', () => {
  test('missing at the first absence, closed with no description at the second, refilled by a full detail when it returns', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(ONE);
    const before = await posting(ONE);

    const first = await poll(feed, { hours: 2 });
    expect(first.requests).toEqual([LIST_URL]);
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(ONE)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(ONE)).desc_excerpt).toBe(before.desc_excerpt);

    const second = await poll(feed, { hours: 4 });
    expect(second.requests).toEqual([LIST_URL]);
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(ONE)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect((await loadKnownPostings(pool, 1)).has(ONE)).toBe(false);

    // It returns at the SAME day as before: a closed posting is not in `known`, so its detail is fetched.
    feed.put(ONE, removed);
    const back = await poll(feed, { hours: 6 });
    expect(back.requests).toEqual([LIST_URL, jobUrl(ONE)]);
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(ONE);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
  });

  test('a missing (not yet closed) job that returns is reopened WITHOUT a detail: its description was never deleted', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(TWO);
    await poll(feed, { hours: 2 });
    expect((await posting(TWO)).lifecycle).toBe('missing');
    feed.put(TWO, removed);
    const back = await poll(feed, { hours: 4 });
    expect(back.requests).toEqual([LIST_URL]);
    expect(await posting(TWO)).toMatchObject({ lifecycle: 'open', miss_count: 0 });
    expect((await posting(TWO)).desc_excerpt).not.toBeNull();
  });

  test('a repost under a new shortcode is a NEW posting (AC-P1): the old one takes its misses and closes', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const old = feed.remove(ONE);
    const row = { ...old.rows[0], shortcode: 'NEWCODE001', url: 'https://apply.workable.com/j/NEWCODE001', application_url: 'https://apply.workable.com/j/NEWCODE001/apply' };
    feed.put('NEWCODE001', { rows: [row], detail: { ...old.detail, shortcode: 'NEWCODE001' } });
    const first = await poll(feed, { hours: 2 });
    expect(first.requests).toEqual([LIST_URL, jobUrl('NEWCODE001')]);
    expect(await posting(ONE)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await posting('NEWCODE001')).toMatchObject({ lifecycle: 'open', title_raw: 'Chief of Staff to the CEO' });
    await poll(feed, { hours: 4 });
    expect(await posting(ONE)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
  });
});

describe('a posting that is not public is never written (listed:false, as D8b and D8c)', () => {
  test('a draft or an internal job in the list is not inserted and not counted; it never becomes visible', async () => {
    const feed = Feed.real();
    feed.add(3);
    (feed.jobs.get(THREE) as { detail: Row }).detail = { ...(feed.jobs.get(THREE) as { detail: Row }).detail, state: 'draft' };
    feed.add(4);
    (feed.jobs.get(shortcodeOf(4)) as { detail: Row }).detail = { ...(feed.jobs.get(shortcodeOf(4)) as { detail: Row }).detail, isInternal: true };
    const polled = await poll(feed, { hours: 0 });
    expect(polled.requests).toEqual([LIST_URL, jobUrl(ONE), jobUrl(TWO), jobUrl(THREE), jobUrl(shortcodeOf(4))]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 2 } });
    expect((await postingRows()).map((row) => row.external_id)).toEqual(REAL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 2 });
    await classifyAll();
    expect(await visibleIds()).toEqual(REAL_IDS);
  });

  test('a stored open job whose detail later says draft (after a republish) is treated as absent: a miss, then closed', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const job = feed.jobs.get(ONE) as { rows: Row[]; detail: Row };
    job.rows[0] = { ...job.rows[0], published_on: '2026-12-02' };
    job.detail = { ...job.detail, state: 'draft' };
    const first = await poll(feed, { hours: 2 });
    expect(first.requests).toEqual([LIST_URL, jobUrl(ONE)]);
    expect(await posting(ONE)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await board()).toMatchObject({ last_job_count: 1 });
    await poll(feed, { hours: 4 });
    expect(await posting(ONE)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
  });
});

describe('J128 d: a capped first run is saved seen_only and invisible until the first healthy receipt', () => {
  test('250 jobs converge in 3 runs: 100 + 100 + 50. Runs 1 and 2 are failed / details_deferred (saved, no receipt, no miss, no close, no failure count); run 3 is healthy and shows all 250', async () => {
    const feed = Feed.generated(250);

    const one = await poll(feed, { hours: 0 });
    expect(one.requests).toHaveLength(1 + MAX_DETAILS_PER_RUN);
    expect(one.input.classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 100, applyMisses: false, receiptAdvance: false });
    expect(committedOf(one)).toMatchObject({ outcome: 'failed', lifecycle: { mode: 'seen_only', inserted: 100, counts: { opened: 100, missing: 0, closed: 0, reopened: 0 } } });
    expect(await postingRows()).toHaveLength(100);
    expect(await board()).toMatchObject({ last_healthy_fetch_at: null, last_job_count: 250, consecutive_failures: 0, tier: 'active', not_found_count: 0 }); // backlog 257 a: the whole list (100 saved + 150 owed), not a receipt
    expect(iso((await board()).next_due_at)).toBe(at(0.25).toISOString()); // the next slice in 15 minutes, not on the 2 h ladder
    await classifyAll(); // the classifier has seen everything the run saved...
    expect(await visibleIds()).toEqual([]); // ...and still nothing shows: the board has no healthy receipt

    const two = await poll(feed, { hours: 0.25 });
    expect(two.requests).toHaveLength(1 + MAX_DETAILS_PER_RUN);
    expect(two.input.unchanged).toHaveLength(100);
    expect(two.input.classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 200 });
    expect(committedOf(two)).toMatchObject({ lifecycle: { mode: 'seen_only', inserted: 100 } });
    expect(await postingRows()).toHaveLength(200);
    expect(await board()).toMatchObject({ last_healthy_fetch_at: null, consecutive_failures: 0 });
    await classifyAll();
    expect(await visibleIds()).toEqual([]);

    const three = await poll(feed, { hours: 0.5 });
    expect(three.requests).toHaveLength(1 + 50);
    expect(three.input.classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 250, receiptAdvance: true });
    expect(committedOf(three)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 50, counts: { missing: 0, closed: 0 } } });
    expect(await postingRows()).toHaveLength(250);
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(0.5).toISOString());
    expect(await board()).toMatchObject({ last_job_count: 250, consecutive_failures: 0 });
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0 && row.closed_at === null)).toBe(true);
    await classifyAll();
    expect((await visibleIds()).length).toBe(250); // the first healthy receipt shows them all
  });

  test('D26a-2: 150 jobs and EVERY row without published_on converge in 2 runs (100 + 50), through the real commit, and show only after the first healthy receipt', async () => {
    const feed = Feed.generated(150, { published_on: null });

    const one = await poll(feed, { hours: 0 });
    expect(one.requests).toHaveLength(1 + MAX_DETAILS_PER_RUN);
    expect(one.input.classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 100 });
    expect(committedOf(one)).toMatchObject({ lifecycle: { mode: 'seen_only', inserted: 100 } });
    expect((await postingRows()).every((row) => /^k1:/.test(row.ats_revision as string) && row.ats_posted_at === null)).toBe(true);
    await classifyAll();
    expect(await visibleIds()).toEqual([]);

    const two = await poll(feed, { hours: 0.25 });
    expect(two.requests).toHaveLength(1 + 50); // the 100 saved are known by their stamp: only the other 50 cost a detail
    expect(two.input.unchanged).toHaveLength(100);
    expect(two.input.classification).toMatchObject({ outcome: 'healthy', count: 150, receiptAdvance: true });
    expect(committedOf(two)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 50 } });
    expect(await postingRows()).toHaveLength(150);
    await classifyAll();
    expect((await visibleIds()).length).toBe(150);

    expect((await poll(feed, { hours: 2 })).requests).toEqual([LIST_URL]); // converged: one request, nothing refetched
  });

  test('a capped run never misses what it did not see: a saved job that left the list stays open with no miss', async () => {
    const feed = Feed.generated(250);
    await poll(feed, { hours: 0 });
    const leaving = shortcodeOf(1); // the first saved job disappears
    feed.remove(leaving);
    const before = await posting(leaving);
    const two = await poll(feed, { hours: 0.25 });
    expect(two.input.classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
    const after = await posting(leaving);
    expect(after).toMatchObject({ lifecycle: 'open', miss_count: 0, closed_at: null });
    expect(iso(after.last_seen_at)).toBe(iso(before.last_seen_at)); // not refreshed (it was not listed), not missed either
  });
});

describe('AC-F3: a failing detail commits nothing but the fetch row', () => {
  const FAILURES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['a detail 500', { status: 500 }, 'failed', 'details_failed'],
    ['a detail 404 with the real "Job not found" (weak evidence for the posting: never a close)', { status: 404, headers: PLAIN_404_HEADERS, body: fixture('real-detail-404.txt') }, 'failed', 'details_failed'],
    ['a detail that is not JSON', { status: 200, body: '<html>oops</html>' }, 'failed', 'body_malformed'],
    ['a detail with no description part at all', { status: 200, body: fixture('synthetic-detail-all-parts-absent.json').replace(ONE, shortcodeOf(3)) }, 'failed', 'schema_changed'],
    ['a detail that is another job', { status: 200, body: fixture('real-detail.json') }, 'failed', 'schema_changed'],
  ];

  test.each(FAILURES)('%s', async (_name, route, outcome, reason) => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    feed.add(3);
    const postingsBefore = JSON.stringify(await postingRows());
    const boardBefore = await board();
    const fetchesBefore = (await fetchRows()).length;
    feed.detailOverrides.set(THREE, route);

    const polled = await poll(feed, { hours: 4 });
    expect(committedOf(polled)).toMatchObject({ outcome, lifecycle: { inserted: 0, updated: 0 } });
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    const fetches = await fetchRows();
    expect(fetches).toHaveLength(fetchesBefore + 1);
    expect(fetches.at(-1)).toMatchObject({ outcome, job_count: null });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(iso(boardBefore.last_healthy_fetch_at));
    expect(await board()).toMatchObject({ last_job_count: 2, consecutive_failures: 1 });
    expect(await visibleIds()).toEqual(REAL_IDS);
  });

  test('a detail 429 stops the poll, writes nothing to the postings and leaves the board waiting', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    feed.add(3);
    const postingsBefore = JSON.stringify(await postingRows());
    feed.detailOverrides.set(THREE, { status: 429, headers: { 'retry-after': '300' } });
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'rate_limited' });
    expect(polled.requests).toEqual([LIST_URL, jobUrl(THREE)]);
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
  });

  test('after the failure the next healthy poll still asks for the detail: nothing was stored for it', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    feed.add(3);
    feed.detailOverrides.set(THREE, { status: 500 });
    await poll(feed, { hours: 2 });
    feed.detailOverrides.delete(THREE);
    const retry = await poll(feed, { hours: 4 });
    expect(retry.requests).toEqual([LIST_URL, jobUrl(THREE)]);
    expect(committedOf(retry)).toMatchObject({ outcome: 'healthy' });
    expect(await posting(THREE)).toMatchObject({ lifecycle: 'open', ats_revision: expect.stringMatching(/^k1:/) });
  });
});

describe('a 404, a redirect and a malformed body commit no posting change', () => {
  const BODIES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['the real unknown-slug 404 (definitive, counted toward gone once)', { status: 404, headers: PLAIN_404_HEADERS, body: fixture('real-list-404.txt') }, 'not_found', 'not_found_definitive'],
    ['a generic 404', { status: 404, headers: { 'content-type': 'text/html' }, body: fixture('synthetic-404-generic.html') }, 'not_found', 'not_found_unconfirmed'],
    ['a malformed body (HTML under a 200)', text(fixture('synthetic-html-200.html'), { headers: { 'content-type': 'text/html' } }), 'failed', 'body_malformed'],
    ['a truncated body', text(fixture('synthetic-truncated.json')), 'failed', 'body_malformed'],
    ['a schema change (jobs: null)', text(fixture('synthetic-schema-jobs-null.json')), 'failed', 'schema_changed'],
    ['rows of one job that disagree on the title', text(fixture('synthetic-list-title-disagrees.json')), 'failed', 'schema_changed'],
    // D26a-1: a redirect to another account's list is never followed (it used to be read as THIS board's healthy list: the foreign job was stored)
    ['a 302 to another account\'s list (never followed)', { status: 302, headers: { location: 'https://apply.workable.com/api/v1/widget/accounts/someoneelse' } }, 'failed', 'unexpected_status'],
    ['a 301 to /airhelp/ (never followed)', { status: 301, headers: { location: 'https://apply.workable.com/airhelp/' } }, 'failed', 'unexpected_status'],
  ];

  test.each(BODIES)('%s', async (_name, route, outcome, reason) => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const postingsBefore = JSON.stringify(await postingRows());
    const fetchesBefore = (await fetchRows()).length;
    feed.listOverride = route;

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([LIST_URL]);
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    expect((await fetchRows()).length).toBe(fetchesBefore + 1);
    expect(await visibleIds()).toEqual(REAL_IDS);
  });
});

describe('replay', () => {
  test('the same poll_id committed twice is already_applied and changes nothing', async () => {
    const feed = Feed.real();
    const first = await poll(feed, { hours: 0, poll: 555 });
    expect(committedOf(first).outcome).toBe('healthy');
    const snapshot = JSON.stringify([await postingRows(), await fetchRows()]);
    const token = nextToken();
    await claim(token);
    expect(await commitObservation(connection, { ...first.input, lease: { owner: LEASE_OWNER, token } })).toEqual({ status: 'already_applied' });
    expect(JSON.stringify([await postingRows(), await fetchRows()])).toBe(snapshot);
  });

  test('a replayed ONE-request poll (all unchanged) is already_applied too', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const second = await poll(feed, { hours: 2, poll: 777 });
    const snapshot = JSON.stringify([await postingRows(), await fetchRows()]);
    const token = nextToken();
    await claim(token);
    expect(await commitObservation(connection, { ...second.input, lease: { owner: LEASE_OWNER, token } })).toEqual({ status: 'already_applied' });
    expect(JSON.stringify([await postingRows(), await fetchRows()])).toBe(snapshot);
  });
});
