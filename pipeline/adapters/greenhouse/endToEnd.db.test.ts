// Row D7b: the heart of D7 on a REAL local PostgreSQL (npm run test:db). The Greenhouse adapter (with
// fakeFetch) feeds the REAL loadKnownPostings, validatePostings, classifyFetch, normalizePosting and
// commitObservation, poll after poll, and the tests look at the rows: the second poll of an
// unchanged board is ONE request and rewrites no content (AC-P1), a changed job costs one detail,
// a vanished job closes and returns, a repost under a new id is a new posting, a failing detail
// writes nothing but the fetch row (AC-F3), and a replayed poll is already applied.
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
import { GREENHOUSE_HOST } from './adapter.ts';
import { detailUrl, INDEX_URL, rig, text } from './testing/support.ts';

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
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Figma', 'figma.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'greenhouse', 'figma', $1, 'active', '2026-12-01T00:00:00Z')`, [GREENHOUSE_HOST]);
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// the feed: the 7 real jobs, editable
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const REAL_IDS = [6231027004, 6247174004, 6203089004, 6180005004, 6283245004, 6235282004, 6251950004] as const;
const CHANGED = REAL_IDS[2]; // the job the feed edits in poll 3
const REAL_DESCRIPTION_START = 'Figma is growing our team of passionate creatives and builders';

interface FeedJob {
  index: Row;
  detail: Row;
}

/** The mutable feed of one board: change it between polls like the ATS would. */
class Feed {
  readonly jobs = new Map<number, FeedJob>();
  detailOverrides = new Map<number, FakeRoute>();
  constructor() {
    const index = JSON.parse(fixture('real-index.json')) as { jobs: Row[] };
    for (const entry of index.jobs) {
      const id = entry.id as number;
      this.jobs.set(id, { index: entry, detail: JSON.parse(fixture(`real-detail-${id}.json`)) as Row });
    }
  }
  /** Edits a job the way an editor does: new content and a new stamp in both the index and the detail. */
  edit(id: number, stamp: string, content: string): void {
    const job = this.jobs.get(id) as FeedJob;
    job.index.updated_at = stamp;
    job.detail.updated_at = stamp;
    job.detail.content = content;
  }
  remove(id: number): FeedJob {
    const job = this.jobs.get(id) as FeedJob;
    this.jobs.delete(id);
    return job;
  }
  add(id: number, job: FeedJob): void {
    this.jobs.set(id, job);
  }
  routes(): Record<string, FakeRoute> {
    const jobs = [...this.jobs.values()];
    const routes: Record<string, FakeRoute> = { [INDEX_URL]: text(JSON.stringify({ jobs: jobs.map((job) => job.index), meta: { total: jobs.length } })) };
    for (const [id, job] of this.jobs) routes[detailUrl(id)] = this.detailOverrides.get(id) ?? text(JSON.stringify(job.detail));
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
const posting = async (id: number | string): Promise<Row> => (await session.query('SELECT * FROM postings WHERE external_id = $1', [String(id)])).rows[0];
const fetchRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM fetches ORDER BY id')).rows;

async function claim(token: string): Promise<void> {
  await session.query(
    `UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`,
    [1, LEASE_OWNER, token],
  );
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
    unchanged: body?.unchanged ?? [],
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
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['DE'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

const sorted = (ids: readonly (number | string)[]) => ids.map(String).sort();
const ALL_IDS = sorted(REAL_IDS);
/** A row without the columns an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at' && key !== 'updated_at'));
const CONTENT_COLUMNS = ['desc_excerpt', 'desc_hash', 'department_raw', 'input_hash', 'ats_revision'] as const;
const contentOf = (row: Row) => Object.fromEntries(CONTENT_COLUMNS.map((column) => [column, row[column]]));

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board', () => {
  test('8 requests, 7 postings inserted with their description, department, revision and exact posting time', async () => {
    const polled = await poll(new Feed(), { hours: 0 });
    expect(polled.requests).toEqual([INDEX_URL, ...REAL_IDS.map((id) => detailUrl(id))]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 7, counts: { opened: 7 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(ALL_IDS);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0 });
      expect(row.ats_posted_at).toBeInstanceOf(Date);
      expect(String(row.desc_excerpt).startsWith(REAL_DESCRIPTION_START)).toBe(true);
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.department_raw).not.toBeNull();
      expect(row.ats_revision).not.toBeNull();
    }
    expect(await posting(6231027004)).toMatchObject({
      title_raw: 'Product Designer, Core Experience',
      department_raw: 'Design',
      ats_revision: '2026-10-29T09:58:28-04:00',
      location_raw: 'San Francisco, CA • New York, NY • United States',
      url: 'https://boards.greenhouse.io/figma/jobs/6231027004?gh_jid=6231027004',
    });
    expect(iso((await posting(6231027004)).ats_posted_at)).toBe('2026-10-26T14:48:17.000Z');
    expect((await posting(6251950004)).title_raw).toBe('Director, Product Design - Systems & Infrastructure ');
    expect(await board()).toMatchObject({ last_job_count: 7, consecutive_failures: 0 });
  });
});

describe('poll 2: the same feed again (AC-P1, backlog 185)', () => {
  test('exactly ONE request; description, department, hashes and revision of all 7 rows are byte-identical; all 7 stay visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    expect(await visibleIds()).toEqual(ALL_IDS);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([INDEX_URL]);
    expect(polled.input.unchanged).toHaveLength(7);
    expect(polled.input.postings).toHaveLength(0);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(7);
    for (const [index, row] of after.entries()) {
      expect(contentOf(row)).toEqual(contentOf(before[index]));
      expect(row.desc_excerpt).not.toBeNull();
      expect(row.department_raw).not.toBeNull();
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
    }
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 7, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });
});

describe('poll 3: one job edited', () => {
  test('2 requests (the index and that one detail); only that row changes; the other 6 stay byte-identical and visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    const before = await postingRows();

    feed.edit(CHANGED, '2026-12-22T09:00:00-05:00', '&lt;p&gt;A brand new description for the edited role, with &amp;amp; and more.&lt;/p&gt;');
    const polled = await poll(feed, { hours: 4 });
    expect(polled.requests).toEqual([INDEX_URL, detailUrl(CHANGED)]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });

    const after = await postingRows();
    for (const [index, row] of after.entries()) {
      if (row.external_id === String(CHANGED)) {
        expect(row.ats_revision).toBe('2026-12-22T09:00:00-05:00');
        expect(row.desc_excerpt).toBe('A brand new description for the edited role, with & and more.');
        expect(row.desc_hash).not.toBe(before[index].desc_hash);
        expect(row.input_hash).not.toBe(before[index].input_hash);
        expect(row.department_raw).toBe(before[index].department_raw);
      } else {
        expect(stable(row)).toEqual(stable(before[index]));
      }
    }
    // The classifier has not seen the new text yet, so exactly that row waits; the six others are untouched and shown.
    expect(await visibleIds()).toEqual(sorted(REAL_IDS.filter((id) => id !== CHANGED)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a new stamp over identical content updates the stamp only: no content write, nothing reclassified (the stamp is not in the input hash)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(CHANGED);
    const job = feed.jobs.get(CHANGED) as FeedJob;
    feed.edit(CHANGED, '2026-12-22T09:00:00-05:00', job.detail.content as string);
    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([INDEX_URL, detailUrl(CHANGED)]);
    const after = await posting(CHANGED);
    expect(after.ats_revision).toBe('2026-12-22T09:00:00-05:00');
    expect(after.input_hash).toBe(before.input_hash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });
});

describe('a job disappears and comes back (the description is deleted at close and refilled on return)', () => {
  test('missing at the first absence, closed with no description at the second, refilled by a full detail when it returns', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const gone = REAL_IDS[4];
    const removed = feed.remove(gone);
    const before = await posting(gone);

    const first = await poll(feed, { hours: 2 });
    expect(first.requests).toEqual([INDEX_URL]);
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(gone)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(gone)).desc_excerpt).toBe(before.desc_excerpt);

    const second = await poll(feed, { hours: 4 });
    expect(second.requests).toEqual([INDEX_URL]);
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(gone)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect(iso((await posting(gone)).closed_at)).toBe(at(4).toISOString());
    expect((await loadKnownPostings(pool, 1)).has(String(gone))).toBe(false);

    // It returns at the SAME stamp as before: a closed posting is not in `known`, so its detail is fetched.
    feed.add(gone, removed);
    const back = await poll(feed, { hours: 6 });
    expect(back.requests).toEqual([INDEX_URL, detailUrl(gone)]);
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(gone);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
    expect(reopened.desc_hash).toBe(before.desc_hash);
    expect(reopened.department_raw).toBe(before.department_raw);
  });

  test('a missing (not yet closed) job that returns is reopened WITHOUT a detail: its description was never deleted', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const gone = REAL_IDS[1];
    const removed = feed.remove(gone);
    await poll(feed, { hours: 2 });
    expect((await posting(gone)).lifecycle).toBe('missing');
    feed.add(gone, removed);
    const back = await poll(feed, { hours: 4 });
    expect(back.requests).toEqual([INDEX_URL]);
    expect(await posting(gone)).toMatchObject({ lifecycle: 'open', miss_count: 0 });
    expect((await posting(gone)).desc_excerpt).not.toBeNull();
  });
});

describe('AC-P1: a repost under a new id', () => {
  test('the old id takes its misses and closes; the new id is a new posting with its own full detail', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const oldId = REAL_IDS[3];
    const newId = 6999999999;
    const reposted = feed.remove(oldId);
    reposted.index = { ...reposted.index, id: newId, absolute_url: `https://boards.greenhouse.io/figma/jobs/${newId}?gh_jid=${newId}` };
    reposted.detail = { ...reposted.detail, id: newId, absolute_url: reposted.index.absolute_url };
    feed.add(newId, reposted);

    const first = await poll(feed, { hours: 2 });
    expect(first.requests).toEqual([INDEX_URL, detailUrl(newId)]);
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 1, counts: { opened: 1, missing: 1 } } });
    expect(await posting(oldId)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open', title_raw: 'Product Design Intern (2027)' });
    expect((await posting(newId)).id).not.toBe((await posting(oldId)).id);
    expect((await posting(newId)).desc_excerpt).not.toBeNull();
    expect(await board()).toMatchObject({ last_job_count: 7 });

    const second = await poll(feed, { hours: 4 });
    expect(second.requests).toEqual([INDEX_URL]);
    expect(await posting(oldId)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open' });
  });
});

/** The recorded detail of `id`, edited to `stamp`, with its `content` key gone (what a feed that drops the field would send). */
function detailWithoutContent(id: number, stamp: string): Row {
  const detail = JSON.parse(fixture(`real-detail-${id}.json`)) as Row;
  detail.updated_at = stamp;
  delete detail.content;
  return detail;
}

describe('AC-F3: a failing detail commits nothing but the fetch row', () => {
  const FAILURES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['a detail 500', { status: 500 }, 'failed', 'details_failed'],
    ['a detail 404 (the job vanished between index and detail)', { status: 404, headers: { 'content-type': 'application/json' }, body: '{"status":404,"error":"Job not found"}' }, 'failed', 'details_failed'],
    ['a detail that is not JSON', { status: 200, body: '<html>oops</html>' }, 'failed', 'body_malformed'],
    ['a detail with no content key (D7b-2)', { status: 200, body: JSON.stringify(detailWithoutContent(CHANGED, '2026-12-22T09:00:00-05:00')) }, 'failed', 'schema_changed'],
    ['a detail that is another job', { status: 200, body: JSON.stringify(JSON.parse(fixture(`real-detail-${REAL_IDS[0]}.json`))) }, 'failed', 'schema_changed'],
  ];

  test.each(FAILURES)('%s', async (_name, route, outcome, reason) => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    feed.edit(CHANGED, '2026-12-22T09:00:00-05:00', '&lt;p&gt;edited&lt;/p&gt;');
    const postingsBefore = JSON.stringify(await postingRows());
    const boardBefore = await board();
    const fetchesBefore = (await fetchRows()).length;
    feed.detailOverrides.set(CHANGED, route);

    const polled = await poll(feed, { hours: 4 });
    expect(committedOf(polled)).toMatchObject({ outcome, lifecycle: { inserted: 0, updated: 0 } });
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    const fetches = await fetchRows();
    expect(fetches).toHaveLength(fetchesBefore + 1);
    expect(fetches.at(-1)).toMatchObject({ outcome, job_count: null });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(iso(boardBefore.last_healthy_fetch_at));
    expect(await board()).toMatchObject({ last_job_count: 7, consecutive_failures: 1 });
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D7b-2: a changed detail without content leaves the stored description, hashes, revision and visibility intact; the observation is failed', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    const before = await posting(CHANGED);
    expect(before.desc_excerpt).not.toBeNull();
    expect(before.desc_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await visibleIds()).toEqual(ALL_IDS);

    const stamp = '2026-12-22T09:00:00-05:00';
    feed.edit(CHANGED, stamp, 'unused');
    feed.detailOverrides.set(CHANGED, text(JSON.stringify(detailWithoutContent(CHANGED, stamp))));
    const polled = await poll(feed, { hours: 4 });
    expect(polled.requests).toEqual([INDEX_URL, detailUrl(CHANGED)]);
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(committedOf(polled)).toMatchObject({ outcome: 'failed', lifecycle: { inserted: 0, updated: 0 } });

    const after = await posting(CHANGED);
    expect(after.desc_excerpt).toBe(before.desc_excerpt);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.input_hash).toBe(before.input_hash);
    expect(after.ats_revision).toBe(before.ats_revision);
    expect(after.ats_revision).not.toBe(stamp);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 7, consecutive_failures: 1 });

    // The stored stamp never moved, so the next healthy poll still fetches the detail.
    feed.detailOverrides.delete(CHANGED);
    feed.edit(CHANGED, stamp, '&lt;p&gt;back with content&lt;/p&gt;');
    const retry = await poll(feed, { hours: 6 });
    expect(retry.requests).toEqual([INDEX_URL, detailUrl(CHANGED)]);
    expect((await posting(CHANGED)).desc_excerpt).toBe('back with content');
  });

  test('a detail 429 stops the poll, parks nothing in the postings and leaves the board waiting', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.edit(CHANGED, '2026-12-22T09:00:00-05:00', '&lt;p&gt;edited&lt;/p&gt;');
    const postingsBefore = JSON.stringify(await postingRows());
    feed.detailOverrides.set(CHANGED, { status: 429, headers: { 'retry-after': '300' } });
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'rate_limited' });
    expect(polled.requests).toEqual([INDEX_URL, detailUrl(CHANGED)]);
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
  });

  test('after the failure the next healthy poll still fetches the detail: the stored stamp never moved', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.edit(CHANGED, '2026-12-22T09:00:00-05:00', '&lt;p&gt;edited&lt;/p&gt;');
    feed.detailOverrides.set(CHANGED, { status: 500 });
    await poll(feed, { hours: 2 });
    feed.detailOverrides.delete(CHANGED);
    const retry = await poll(feed, { hours: 4 });
    expect(retry.requests).toEqual([INDEX_URL, detailUrl(CHANGED)]);
    expect(committedOf(retry)).toMatchObject({ outcome: 'healthy' });
    expect((await posting(CHANGED)).ats_revision).toBe('2026-12-22T09:00:00-05:00');
    expect((await posting(CHANGED)).desc_excerpt).toBe('edited');
  });
});

describe('replay', () => {
  test('the same poll_id committed twice is already_applied and changes nothing', async () => {
    const feed = new Feed();
    const first = await poll(feed, { hours: 0, poll: 555 });
    expect(committedOf(first).outcome).toBe('healthy');
    const snapshot = JSON.stringify([await postingRows(), await fetchRows()]);
    const token = nextToken();
    await claim(token);
    const replay = await commitObservation(connection, { ...first.input, lease: { owner: LEASE_OWNER, token } });
    expect(replay).toEqual({ status: 'already_applied' });
    expect(JSON.stringify([await postingRows(), await fetchRows()])).toBe(snapshot);
  });

  test('a replayed ONE-request poll (all unchanged) is already_applied too', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const second = await poll(feed, { hours: 2, poll: 777 });
    const snapshot = JSON.stringify([await postingRows(), await fetchRows()]);
    const token = nextToken();
    await claim(token);
    expect(await commitObservation(connection, { ...second.input, lease: { owner: LEASE_OWNER, token } })).toEqual({ status: 'already_applied' });
    expect(JSON.stringify([await postingRows(), await fetchRows()])).toBe(snapshot);
  });
});
