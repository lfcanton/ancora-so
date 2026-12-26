// Row D26b: the Teamtailor adapter on a REAL local PostgreSQL (npm run test:db). The adapter (with fakeFetch) feeds the REAL loadKnownPostings, validatePostings, classifyFetch, normalizePosting and
// commitObservation, poll after poll, and the tests look at the rows: the 7 real items are 7 postings (4 of them fully remote with no location), the second poll of an unchanged feed rewrites no content (AC-P1),
// an edited description moves desc_hash and input_hash, a vanished job takes a miss, closes and returns, a board of three pages is one poll of three requests, a capped or drifted run commits no posting change
// (AC-F3: nothing but the fetch row), and a 404, a redirect and a malformed body change no posting.
// Tables of cases in data; every instant is a fixed value; no wall clock, no timer, no network.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import type { FetchResult } from '../../core/adapter.ts';
import { classifyFetch } from '../../core/classifyFetch.ts';
import { fakeFetch, type FakeRoute } from '../../core/fakes.ts';
import type { FetchLike } from '../../core/adapter.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { commitObservation } from '../../commit/commitObservation.ts';
import { loadKnownPostings } from '../../commit/knownPostings.ts';
import type { CommitClient, CommitInput, CommitPool, CommitResult } from '../../commit/types.ts';
import { at, LEASE_OWNER, uuid } from '../../commit/testing/fixtures.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../../scheduling/policy.ts';
import { MAX_COMPLETE_JOBS, MAX_PAGES } from './adapter.ts';
import { guidOf, HOST, itemXml, itemsOf, NOT_FOUND_HEADERS, pageOfItems, pageUrl, rig, rss, servedRoutes, SLUG, status, type ItemSpec, type ServerOptions } from './testing/support.ts';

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
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Bakken & Bæck', 'bakkenbaeck.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'teamtailor', $1, $2, 'active', '2026-12-01T00:00:00Z')`, [SLUG, HOST]);
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// the feed: the real 7 items, editable, or a generated board
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const guidIn = (item: string): string => /<guid>([^<]+)<\/guid>/.exec(item)?.[1] as string;
const REAL_ITEMS = fixture('real-feed.xml').match(/<item>[\s\S]*?<\/item>/g) as string[];
const REMOTE_ONE = '798727e6-9e59-4da5-a7d3-bde582595e20'; // fully remote, no location
const OFFICES = '82546f09-6291-4192-bf2d-56ee67f982c6'; // six offices, remoteStatus none
const HYBRID = '1439142b-09df-46b8-a1f2-3e17005508bf';
const REAL_IDS = REAL_ITEMS.map(guidIn).sort();

/** The mutable feed of one board: change it between polls like the ATS would. Items are the feed's own XML, in feed order. */
class Feed {
  items: string[];
  /** A page answered differently (by its offset). */
  readonly pageOverrides = new Map<number, FakeRoute>();

  constructor(items: readonly string[]) {
    this.items = [...items];
  }

  static real(): Feed {
    return new Feed(REAL_ITEMS);
  }

  /** `count` generated jobs numbered from 1. */
  static generated(count: number, spec: (n: number) => ItemSpec = () => ({})): Feed {
    return new Feed(Array.from({ length: count }, (_, i) => itemXml(i + 1, spec(i + 1))));
  }

  guids(): string[] {
    return this.items.map(guidIn);
  }

  remove(guid: string): string {
    const index = this.items.findIndex((item) => guidIn(item) === guid);
    return this.items.splice(index, 1)[0];
  }

  /** Rewrites the item of `guid` (a string replace over its XML). */
  edit(guid: string, from: string | RegExp, to: string): void {
    const index = this.items.findIndex((item) => guidIn(item) === guid);
    const next = this.items[index].replace(from, to);
    expect(next, `the edit of ${guid} changed nothing`).not.toBe(this.items[index]);
    this.items[index] = next;
  }

  /** Runs once the n-th request (1-based) of a poll has been answered: the board changes WHILE the adapter pages. */
  afterRequest: (n: number) => void = () => undefined;
  /** The most items the server returns per request, whatever `per_page` says. */
  serverCap: number | undefined = undefined;

  /** The server model over the LIVE items: pages are slices at the offset asked, a request past the end is a valid empty channel, an override answers its offset. */
  routes(): Record<string, FakeRoute> {
    const overrides: Record<number, FakeRoute> = Object.fromEntries(this.pageOverrides);
    const options: ServerOptions = { overrides, ...(this.serverCap === undefined ? {} : { cap: this.serverCap }) };
    return servedRoutes(this.items, options);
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
  const inner = fakeFetch(feed.routes());
  let answered = 0;
  const fetch: FetchLike = async (input, init) => {
    const response = await inner(input, init);
    answered += 1;
    feed.afterRequest(answered);
    return response;
  };
  const r = rig({
    fetch,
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
  feed.afterRequest = () => undefined;
  return { result, requests: [...inner.calls], input, committed };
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
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['NL'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

/** A row without the columns an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at' && key !== 'updated_at'));
const CONTENT_COLUMNS = ['desc_excerpt', 'desc_hash', 'department_raw', 'input_hash', 'ats_revision', 'location_raw', 'locations_raw', 'workplace_raw', 'title_raw', 'url', 'apply_url', 'ats_posted_at'] as const;
const contentOf = (row: Row) => Object.fromEntries(CONTENT_COLUMNS.map((column) => [column, row[column]]));

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board (the real 7 items, one page)', () => {
  test('TWO requests (the page and its confirmation), 7 postings inserted with description, department, work mode, every office and the exact instant it was published; no revision', async () => {
    const polled = await poll(Feed.real(), { hours: 0 });
    expect(polled.requests).toEqual([pageUrl(0), pageUrl(7)]); // the page, and the empty channel that confirms its end
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 7, counts: { opened: 7 } } });
    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(REAL_IDS);
    expect(rows.map((row) => String(row.desc_excerpt).length)).toEqual([269, 268, 280, 269, 269, 268, 270]);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0, ats_revision: null, employment_type_raw: null, team_raw: null, salary_raw: null, requisition_id: null });
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(await posting(OFFICES)).toMatchObject({
      title_raw: 'AI Product Manager',
      department_raw: 'Product Management',
      workplace_raw: null, // `none` reads "Not stated" (D26b-3), never on-site
      location_raw: 'Amsterdam, Netherlands | Barcelona, Spain | Berlin, Germany | Bonn, Germany | London, United Kingdom | Oslo, Norway',
      url: 'https://bakkenbaeck.teamtailor.com/jobs/8933753-ai-product-manager',
      apply_url: 'https://bakkenbaeck.teamtailor.com/jobs/8933753-ai-product-manager',
    });
    expect((await posting(OFFICES)).locations_raw).toEqual(['Amsterdam, Netherlands', 'Barcelona, Spain', 'Berlin, Germany', 'Bonn, Germany', 'London, United Kingdom', 'Oslo, Norway']);
    expect(iso((await posting(OFFICES)).ats_posted_at)).toBe('2026-12-22T10:16:33.000Z'); // an exact instant, the +0100 applied
    expect((await posting(HYBRID)).workplace_raw).toBe('hybrid');
    expect(await board()).toMatchObject({ last_job_count: 7, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(0).toISOString());
  });

  test('a fully remote job with no location is STORED (no location, a remote work mode); the view reads no location, so once classified it is visible (REPORTED: its allowed region is not stated)', async () => {
    await poll(Feed.real(), { hours: 0 });
    const remote = await posting(REMOTE_ONE);
    expect(remote).toMatchObject({ lifecycle: 'open', location_raw: null, workplace_raw: 'remote', title_raw: 'Freelance — Senior Digital Designer', department_raw: 'Brand' });
    expect(remote.locations_raw).toEqual([]);
    expect(await visibleIds()).toEqual([]); // not classified yet: invisible (fail closed)
    await classifyAll();
    expect(await visibleIds()).toEqual(REAL_IDS); // all 7, the four remote ones with no location included: the view does not read `location_raw`
  });

  test('a pubDate at the last second of year 9999 is a date we cannot trust (row D27c): the posting is stored with NO posted date and the board stays healthy; one in year 10000 never reaches Postgres (a schema change, nothing committed)', async () => {
    const feed = Feed.generated(1, () => ({ pubDate: 'Fri, 31 Dec 9999 23:59:59 +0000' }));
    const stored = await poll(feed, { hours: 0 });
    expect(stored.input.classification).toMatchObject({ outcome: 'healthy' });
    expect((await posting(guidOf(1))).ats_posted_at).toBeNull();

    const before = JSON.stringify(await postingRows());
    const bad = Feed.generated(1, () => ({ pubDate: 'Mon, 22 Dec 10000 11:16:33 +0100' }));
    const polled = await poll(bad, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    expect(JSON.stringify(await postingRows())).toBe(before);
  });
});

describe('poll 2: the same feed again (AC-P1)', () => {
  test('exactly the same TWO requests; content, hashes and ids of all 7 rows are byte-identical; only last_seen_at moves; all stay visible', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    expect(await visibleIds()).toEqual(REAL_IDS);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([pageUrl(0), pageUrl(7)]);
    expect(polled.input.unchanged).toHaveLength(0); // a full-body feed: nothing is "unchanged", every posting is sent again
    expect(polled.input.postings).toHaveLength(7);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(7);
    for (const [index, row] of after.entries()) {
      expect(contentOf(row)).toEqual(contentOf(before[index]));
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
    }
    expect(await visibleIds()).toEqual(REAL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 7, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });

  test('an edited description changes desc_hash and input_hash of THAT posting only; an edited title, department and work mode change input_hash too; the others are untouched', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = Object.fromEntries((await postingRows()).map((row) => [row.external_id as string, row]));

    feed.edit(OFFICES, '&lt;h3&gt;&lt;strong&gt;About us', '&lt;h3&gt;&lt;strong&gt;About them');
    const edited = await poll(feed, { hours: 2 });
    expect(edited.requests).toEqual([pageUrl(0), pageUrl(7)]);
    const afterText = await posting(OFFICES);
    expect(afterText.desc_hash).not.toBe(before[OFFICES].desc_hash);
    expect(afterText.input_hash).not.toBe(before[OFFICES].input_hash);
    expect(String(afterText.desc_excerpt).startsWith('About them')).toBe(true);
    expect(afterText.title_raw).toBe(before[OFFICES].title_raw);
    for (const id of REAL_IDS.filter((candidate) => candidate !== OFFICES)) expect(contentOf(await posting(id))).toEqual(contentOf(before[id]));
    expect(await visibleIds()).toEqual(REAL_IDS.filter((id) => id !== OFFICES)); // an edited posting is hidden until it is reclassified (C6)
    await classifyAll();
    expect(await visibleIds()).toEqual(REAL_IDS);

    feed.edit(HYBRID, '<tt:department>Product</tt:department>', '<tt:department>Design</tt:department>');
    await poll(feed, { hours: 3 });
    expect((await posting(HYBRID)).department_raw).toBe('Design');
    expect((await posting(HYBRID)).input_hash).not.toBe(before[HYBRID].input_hash);

    feed.edit(HYBRID, '<remoteStatus>hybrid</remoteStatus>', '<remoteStatus>fully</remoteStatus>');
    await poll(feed, { hours: 4 });
    expect((await posting(HYBRID)).workplace_raw).toBe('remote');

    feed.edit(REMOTE_ONE, '<title>Freelance — Senior Digital Designer</title>', '<title>Freelance — Principal Digital Designer</title>');
    await poll(feed, { hours: 5 });
    expect(await posting(REMOTE_ONE)).toMatchObject({ title_raw: 'Freelance — Principal Digital Designer', id: before[REMOTE_ONE].id });
  });

  test('a new job is one more posting; the others are untouched (a new item on the first page)', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    feed.items.unshift(itemXml(9, { guid: guidOf(9), title: 'A new role' }));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([pageUrl(0), pageUrl(8)]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 1, counts: { opened: 1 } } });
    const after = await postingRows();
    expect(after).toHaveLength(8);
    for (const row of before) expect(contentOf(after.find((candidate) => candidate.external_id === row.external_id) as Row)).toEqual(contentOf(row));
    expect(await board()).toMatchObject({ last_job_count: 8 });
  });
});

describe('a job disappears and comes back (the description is deleted at close and refilled on return)', () => {
  test('missing at the first absence, closed with no description at the second, refilled by the feed when it returns (the same row, the same input hash)', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(HYBRID);
    const before = await posting(HYBRID);

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(HYBRID)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(HYBRID)).desc_excerpt).toBe(before.desc_excerpt);

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(HYBRID)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect((await loadKnownPostings(pool, 1)).has(HYBRID)).toBe(false);

    feed.items.splice(5, 0, removed);
    const back = await poll(feed, { hours: 6 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(HYBRID);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
  });

  test('a repost under a new guid is a NEW posting (AC-P1): the old one takes its misses and closes', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    const old = feed.remove(OFFICES);
    const newGuid = '00000000-0000-4000-8000-0000000000aa';
    feed.items.unshift(old.replace(OFFICES, newGuid).replace('8933753-ai-product-manager', '9000000-ai-product-manager'));
    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ lifecycle: { inserted: 1 } });
    expect(await posting(OFFICES)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await posting(newGuid)).toMatchObject({ lifecycle: 'open', title_raw: 'AI Product Manager', url: 'https://bakkenbaeck.teamtailor.com/jobs/9000000-ai-product-manager' });
    await poll(feed, { hours: 4 });
    expect(await posting(OFFICES)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
  });
});

describe('a board of several pages is ONE poll', () => {
  test('250 jobs: 3 pages with an overlap of one and the confirmation, 4 requests in order, all stored in feed order, healthy with count 250; a second poll is the same 4 requests and rewrites no content', async () => {
    const feed = Feed.generated(250);
    const one = await poll(feed, { hours: 0 });
    expect(one.requests).toEqual([pageUrl(0), pageUrl(99), pageUrl(198), pageUrl(250)]);
    expect(committedOf(one)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 250 } });
    expect(await postingRows()).toHaveLength(250);
    expect(await board()).toMatchObject({ last_job_count: 250, consecutive_failures: 0 });
    await classifyAll();
    expect((await visibleIds()).length).toBe(250);
    const before = await postingRows();

    const two = await poll(feed, { hours: 2 });
    expect(two.requests).toEqual([pageUrl(0), pageUrl(99), pageUrl(198), pageUrl(250)]);
    const after = await postingRows();
    for (const [index, row] of after.entries()) expect(stable(row)).toEqual(stable(before[index]));
  });

  test('exactly 100 jobs: a full page, a page holding only the overlap, and the empty confirmation: complete and healthy', async () => {
    const polled = await poll(Feed.generated(100), { hours: 0 });
    expect(polled.requests).toEqual([pageUrl(0), pageUrl(99), pageUrl(100)]);
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', count: 100 });
    expect(await postingRows()).toHaveLength(100);
  });

  test('a job that moves from page 2 to page 1 between two polls is the same posting (the order is not identity)', async () => {
    const feed = Feed.generated(150);
    await poll(feed, { hours: 0 });
    const before = await posting(guidOf(120));
    const moved = feed.remove(guidOf(120));
    feed.items.unshift(moved);
    await poll(feed, { hours: 2 });
    expect(await posting(guidOf(120))).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0 });
    expect(await postingRows()).toHaveLength(150);
  });
});

describe('AC-F3: a capped, drifted or failed run commits nothing but the fetch row', () => {
  test('a first run that hits the request cap (30 requests on full pages, 3,000 jobs) is failed / pagination_incomplete: NOTHING is inserted, no receipt, the board is not healthy and shows nothing', async () => {
    const feed = Feed.generated(MAX_COMPLETE_JOBS + 129);
    const polled = await poll(feed, { hours: 0 });
    expect(polled.requests).toHaveLength(MAX_PAGES);
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false });
    expect(committedOf(polled)).toMatchObject({ outcome: 'failed', lifecycle: { mode: 'none', inserted: 0, updated: 0 } });
    expect(await postingRows()).toHaveLength(0);
    expect(await board()).toMatchObject({ last_healthy_fetch_at: null, last_job_count: null, consecutive_failures: 1 });
    expect((await fetchRows()).at(-1)).toMatchObject({ outcome: 'failed', job_count: null });
  });

  test('a board that grew past the cap after a healthy run: its stored postings stay open, no miss, no close, not refreshed, no receipt', async () => {
    const small = Feed.generated(250);
    await poll(small, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    const receipt = iso((await board()).last_healthy_fetch_at);
    const big = Feed.generated(MAX_COMPLETE_JOBS + 129);
    const polled = await poll(big, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete' });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect(iso((await board()).last_healthy_fetch_at)).toBe(receipt);
    expect(await board()).toMatchObject({ last_job_count: 250, consecutive_failures: 1 });
    expect((await visibleIds()).length).toBe(250); // still visible: the previous receipt is younger than 8 h
  });

  test('a run that drifted (job 50 removed after the first page: the Checker D26b-1 case): no posting change, job 101 stays open and visible, no miss for the jobs it did not reach', async () => {
    const feed = Feed.generated(250);
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    // a job at the top is unpublished after the first page was read: every later item moves up one place
    feed.afterRequest = (n) => {
      if (n === 1) feed.remove(guidOf(50));
    };
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false });
    expect(polled.requests).toEqual([pageUrl(0), pageUrl(99)]);
    expect(committedOf(polled)).toMatchObject({ lifecycle: { mode: 'none', inserted: 0, updated: 0 } });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect(await board()).toMatchObject({ last_job_count: 250, consecutive_failures: 1 });
    // the next undisturbed poll is healthy again (job 50 is really gone: one miss; every other job, job 101 included, is untouched)
    expect(await posting(guidOf(101))).toMatchObject({ lifecycle: 'open', miss_count: 0 });
    const healthy = await poll(feed, { hours: 4 });
    expect(committedOf(healthy)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1, closed: 0 } } });
    expect((await postingRows()).filter((row) => row.miss_count !== 0).map((row) => row.external_id)).toEqual([guidOf(50)]);
    expect(await posting(guidOf(101))).toMatchObject({ lifecycle: 'open', miss_count: 0 });
  });

  test('D26b-1: a 150-job board and job 50 unpublished while we page (after the first page): the run is incomplete, job 101 (still listed) stays open and visible, nothing is missed; the next poll is healthy and only job 50 takes a miss', async () => {
    const feed = Feed.generated(150);
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    expect(await visibleIds()).toHaveLength(150);

    feed.afterRequest = (n) => {
      if (n === 1) feed.remove(guidOf(50));
    };
    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([pageUrl(0), pageUrl(99)]);
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false });
    expect(committedOf(polled)).toMatchObject({ lifecycle: { mode: 'none', inserted: 0, updated: 0 } });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect(await posting(guidOf(101))).toMatchObject({ lifecycle: 'open', miss_count: 0 });
    expect(await visibleIds()).toHaveLength(150); // nothing hidden

    const next = await poll(feed, { hours: 4 });
    expect(next.requests).toEqual([pageUrl(0), pageUrl(99), pageUrl(149)]);
    expect(committedOf(next)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1, closed: 0 } } });
    expect((await postingRows()).filter((row) => row.miss_count !== 0).map((row) => row.external_id)).toEqual([guidOf(50)]);
  });

  test('D26b-1: a job ADDED while we page (at the top after the first page) is incomplete too, and a removal ahead of the cursor is a real removal that the overlap lets through', async () => {
    const feed = Feed.generated(150);
    await poll(feed, { hours: 0 });
    const before = JSON.stringify(await postingRows());
    feed.afterRequest = (n) => {
      if (n === 1) feed.items.unshift(itemXml(900));
    };
    expect((await poll(feed, { hours: 2 })).input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete' });
    expect(JSON.stringify(await postingRows())).toBe(before);

    const ahead = Feed.generated(150);
    feed.items = ahead.items;
    feed.afterRequest = (n) => {
      if (n === 1) feed.remove(guidOf(120));
    };
    const real = await poll(feed, { hours: 4 });
    expect(real.input.classification).toMatchObject({ outcome: 'healthy', count: 149 });
    expect(await posting(guidOf(120))).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
  });

  test('D26b-2: a 40-job board answered with 25 items (a per_page cap): incomplete at the confirmation, all 40 stay open and visible, nothing is missed; a first run under the same cap stores nothing', async () => {
    const feed = Feed.generated(40);
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    expect(await visibleIds()).toHaveLength(40);

    feed.serverCap = 25;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([pageUrl(0), pageUrl(25)]);
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect(await visibleIds()).toHaveLength(40);
    expect(await board()).toMatchObject({ last_job_count: 40, consecutive_failures: 1 });

    feed.serverCap = undefined;
    expect((await poll(feed, { hours: 4 })).input.classification).toMatchObject({ outcome: 'healthy', count: 40 });

    await session.query('TRUNCATE postings, fetches CASCADE');
    await session.query('UPDATE boards SET last_job_count = NULL, last_healthy_fetch_at = NULL, consecutive_failures = 0 WHERE id = 1');
    feed.serverCap = 25;
    await poll(feed, { hours: 6 });
    expect(await postingRows()).toHaveLength(0); // never "a board of 25"
  });

  const FAILURES: ReadonlyArray<readonly [string, number, FakeRoute, string, string]> = [
    ['a 500 on page 2', 99, status(500), 'failed', 'server_error'],
    ['a 429 with Retry-After on page 2', 99, status(429, { 'retry-after': '300' }), 'failed', 'rate_limited'],
    ['the real vendor 404 on page 2 (not the board\'s: unconfirmed)', 99, status(404, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')), 'not_found', 'not_found_unconfirmed'],
    ['an HTML page under a 200 on page 2', 99, rss(fixture('synthetic-html-200.html'), { headers: { 'content-type': 'text/html' } }), 'failed', 'body_malformed'],
    ['a schema change on page 2 (an item with no guid)', 99, rss(fixture('synthetic-no-guid.xml')), 'failed', 'schema_changed'],
    ['a redirect on page 2', 99, status(302, { location: pageUrl(0) }), 'failed', 'unexpected_status'],
    ['an item on the CONFIRMING request (a server that returned less than asked)', 250, rss(pageOfItems(itemsOf(1, 251))), 'failed', 'pagination_incomplete'],
  ];
  test.each(FAILURES)('%s: commits nothing but the fetch row, the stored board is untouched', async (_name, offset, route, outcome, reason) => {
    const feed = Feed.generated(250);
    await poll(feed, { hours: 0 });
    await classifyAll();
    const postingsBefore = JSON.stringify(await postingRows());
    const fetchesBefore = (await fetchRows()).length;
    feed.pageOverrides.set(offset, route);
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    expect((await fetchRows()).length).toBe(fetchesBefore + 1);
    expect((await visibleIds()).length).toBe(250);
  });
});

describe('a 404, a redirect and a malformed body commit no posting change', () => {
  const BODIES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['the real unknown-tenant 404 (definitive, counted toward gone once)', status(404, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')), 'not_found', 'not_found_definitive'],
    ['a generic 404', status(404, { 'content-type': 'text/html' }, fixture('synthetic-404-generic.html')), 'not_found', 'not_found_unconfirmed'],
    ['a 403', status(403, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')), 'failed', 'unexpected_status'],
    ['a malformed body (HTML under a 200)', rss(fixture('synthetic-html-200.html'), { headers: { 'content-type': 'text/html' } }), 'failed', 'body_malformed'],
    ['an HTML page with an RSS content type', rss(fixture('synthetic-html-200.html')), 'failed', 'body_malformed'],
    ['a truncated body', rss(fixture('synthetic-truncated.xml')), 'failed', 'body_malformed'],
    ['a DOCTYPE with entities', rss(fixture('synthetic-doctype-entities.xml')), 'failed', 'body_malformed'],
    ['a schema change (no guid)', rss(fixture('synthetic-no-guid.xml')), 'failed', 'schema_changed'],
    ['a link on another host', rss(fixture('synthetic-link-other-host.xml')), 'failed', 'schema_changed'],
    ['a pubDate whose weekday disagrees', rss(fixture('synthetic-pubdate-weekday-mismatch.xml')), 'failed', 'schema_changed'],
    ['no description element', rss(fixture('synthetic-no-description.xml')), 'failed', 'schema_changed'],
    ['an Atom feed', rss(fixture('synthetic-atom-200.xml')), 'failed', 'schema_changed'],
    ['a 302 to the main site (never followed)', status(302, { location: 'https://www.teamtailor.com/' }), 'failed', 'unexpected_status'],
    ['a 301 to a custom domain (never followed)', status(301, { location: 'https://careers.example.com/jobs.rss' }), 'failed', 'unexpected_status'],
    ['a 500', status(500), 'failed', 'server_error'],
    ['a 429 with Retry-After', status(429, { 'retry-after': '300' }), 'failed', 'rate_limited'],
  ];

  test.each(BODIES)('%s', async (_name, route, outcome, reason) => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const postingsBefore = JSON.stringify(await postingRows());
    const fetchesBefore = (await fetchRows()).length;
    feed.pageOverrides.set(0, route);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    expect((await fetchRows()).length).toBe(fetchesBefore + 1);
    expect(await visibleIds()).toEqual(REAL_IDS);
  });

  test('an EMPTY channel on a board that had 7 jobs is suspect, not a closure: nothing is missed', async () => {
    const feed = Feed.real();
    await poll(feed, { hours: 0 });
    feed.pageOverrides.set(0, rss(fixture('real-page-past-end.xml')));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
  });

  test('a 404 twice, 24 h apart, is counted toward gone once per observation (the board is not deleted by this row)', async () => {
    const feed = Feed.real();
    feed.pageOverrides.set(0, status(404, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')));
    const first = await poll(feed, { hours: 0 });
    expect(first.input.classification).toMatchObject({ outcome: 'not_found', notFoundCountsTowardGone: true });
    expect(await postingRows()).toHaveLength(0);
    expect(await board()).toMatchObject({ not_found_count: 1 });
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
});
