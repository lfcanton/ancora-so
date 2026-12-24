// Row D26d: the Workday adapter on a REAL local PostgreSQL (npm run test:db). The adapter (with a fake fetch) feeds the REAL loadKnownPostings,
// validatePostings, classifyFetch, normalizePosting and commitObservation, poll after poll, and the tests look at the rows:
// - poll 1 inserts the postings with the relative posted-date phrase stored RAW and the instant it was read (`ats_posted_at` stays NULL: W-AC4);
// - poll 2, unchanged, rewrites nothing but `last_seen_at` (AC-P1);
// - a PARTIAL run closes and hides nothing;
// - W-AC3: a healthy poll, then a CHALLENGED poll, then the clock past 8 h: the postings are hidden (not closed) through `visible_postings`, and a later healthy poll shows them again.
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
import { at, HOUR, LEASE_OWNER, uuid } from '../../commit/testing/fixtures.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../../scheduling/policy.ts';
import { describeListedAs } from './relativeDate.ts';
import { challenge429, detailUrl, HOST, json, LIST_URL, listPage, rig, SITE, status, text } from './testing/support.ts';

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
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Philips', 'philips.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'workday', $1, $2, 'active', '2026-12-01T00:00:00Z')`, [SITE, HOST]);
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// the feed: the 3 fixture postings (pages of 2), editable
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const IDS = ['R-100001', 'R-100002', 'R-100003'] as const;
const PATHS: Record<string, string> = {
  'R-100001': '/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001',
  'R-100002': '/job/Amsterdam-Netherlands/UX-Researcher_R-100002',
  'R-100003': '/job/Pune-India/Content-Designer_R-100003',
};
const PAGE_SIZE = 2;

interface FeedPosting {
  item: Row;
  detail: Row;
}

/** The mutable feed of one tenant: change it between polls like Workday would. */
class Feed {
  readonly postings = new Map<string, FeedPosting>();
  detailOverrides = new Map<string, FakeRoute>();
  /** When set, every list answer is this (a challenge, an error) instead of the pages. */
  listOverride: FakeRoute | null = null;
  constructor() {
    const items = [...(JSON.parse(fixture('list-page-1.json')) as { jobPostings: Row[] }).jobPostings, ...(JSON.parse(fixture('list-page-2.json')) as { jobPostings: Row[] }).jobPostings];
    for (const item of items) {
      const id = (item.bulletFields as string[])[0];
      this.postings.set(id, { item, detail: JSON.parse(fixture(`detail-${id}.json`)) as Row });
    }
  }
  /** Edits a posting the way an editor does: a new title in the list and the detail. */
  retitle(id: string, title: string): void {
    const posting = this.postings.get(id) as FeedPosting;
    posting.item.title = title;
    (posting.detail.jobPostingInfo as Row).title = title;
  }
  setPostedOn(id: string, phrase: string): void {
    (this.postings.get(id) as FeedPosting).item.postedOn = phrase;
  }
  remove(id: string): FeedPosting {
    const posting = this.postings.get(id) as FeedPosting;
    this.postings.delete(id);
    return posting;
  }
  add(id: string, posting: FeedPosting): void {
    this.postings.set(id, posting);
  }
  list(offset: number): FakeRoute {
    if (this.listOverride !== null) return this.listOverride;
    const items = [...this.postings.values()].map((posting) => posting.item);
    return json(listPage(items.slice(offset, offset + PAGE_SIZE), items.length));
  }
  details(): Record<string, FakeRoute> {
    const routes: Record<string, FakeRoute> = {};
    for (const [id, posting] of this.postings) routes[detailUrl(PATHS[id])] = this.detailOverrides.get(id) ?? text(JSON.stringify(posting.detail));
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

/** Everything D15a does for one board: known map, adapter, classifier, validation, normalisation, commit. The injected clock IS the observation instant. */
async function poll(feed: Feed, { hours, poll: pollNumber }: PollOptions): Promise<Polled> {
  const current = await board();
  const known = await loadKnownPostings(pool, 1);
  const r = rig({
    pageSize: PAGE_SIZE,
    now: at(hours),
    list: (offset) => feed.list(offset),
    details: feed.details(),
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
  return { result, requests: r.fetcher.calls.map((call) => (call.method === 'POST' ? `POST ${call.url} offset=${call.offset}` : call.url)), input, committed };
}

const committedOf = (polled: Polled) => {
  if (polled.committed.status !== 'committed') throw new Error(`expected committed, got ${polled.committed.status}`);
  return polled.committed;
};

/** The controlled clock of the view (`jb_as_of()`), as the snapshot builder's tests set it. */
const setAsOf = (when: Date) => session.query(`SELECT set_config('jb.as_of', $1, false)`, [when.toISOString()]);

/** What the page would read: the ids visible through `visible_postings` (the one visibility rule) at the controlled clock. */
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

const ALL = [...IDS] as string[];
const LIST_REQUESTS = [`POST ${LIST_URL} offset=0`, `POST ${LIST_URL} offset=2`];
const DETAILS = IDS.map((id) => detailUrl(PATHS[id]));
/** A row without the columns an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board (W-AC4: the relative date is stored raw, posted_at stays NULL)', () => {
  test('2 list pages and 3 details; 3 postings inserted with their description, location, employment type and the phrase the feed gave', async () => {
    const polled = await poll(new Feed(), { hours: 0 });
    expect(polled.requests).toEqual([...LIST_REQUESTS, ...DETAILS]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 3, counts: { opened: 3 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(ALL);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0, workplace_raw: null, department_raw: null, team_raw: null, salary_raw: null, salary: null, requisition_id: null });
      expect(row.ats_posted_at).toBeNull(); // the phrase is never turned into a date
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.ats_revision).toMatch(/^w1:[0-9a-z]+:[0-9a-f]{16}$/);
    }
    expect(await posting('R-100001')).toMatchObject({
      title_raw: 'Senior Product Designer',
      location_raw: 'Eindhoven, Netherlands | Netherlands',
      locations_raw: ['Eindhoven, Netherlands', 'Netherlands'],
      employment_type_raw: 'Full time',
      url: 'https://philips.wd3.myworkdayjobs.com/en-US/jobs-and-careers/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001',
      ats_posted_raw: 'Posted Today',
    });
    expect(await posting('R-100003')).toMatchObject({ employment_type_raw: 'Part time', ats_posted_raw: 'Posted 30+ Days Ago' });
    expect(await posting('R-100002')).toMatchObject({ ats_posted_raw: 'Posted Yesterday' });
    for (const row of rows) expect(iso(row.ats_posted_raw_at)).toBe(at(0).toISOString()); // read at the poll's clock
    expect(await board()).toMatchObject({ last_job_count: 3, consecutive_failures: 0 });
  });

  test('the stored phrase and its read time say only what a reader may say: anchored to the check, never a date', async () => {
    await poll(new Feed(), { hours: 0 });
    const row = await posting('R-100001');
    const said = describeListedAs(row.ats_posted_raw as string, row.ats_posted_raw_at as Date, at(2));
    expect(said).toBe('Listed as "Posted today" when read 2 h ago');
    expect(describeListedAs((await posting('R-100003')).ats_posted_raw as string, (await posting('R-100003')).ats_posted_raw_at as Date, at(5))).toBe('Listed as "Posted 30+ days ago" when read 5 h ago');
  });

  test('a phrase the feed leaves out is NULL in both columns (the pair is set together or not at all)', async () => {
    const feed = new Feed();
    feed.setPostedOn('R-100001', '');
    await poll(feed, { hours: 0 });
    expect(await posting('R-100001')).toMatchObject({ ats_posted_raw: null, ats_posted_raw_at: null });
    expect(await posting('R-100002')).toMatchObject({ ats_posted_raw: 'Posted Yesterday' });
  });

  test('a phrase in a language the code does not know is stored as the feed typed it and is not shown (describeListedAs says nothing)', async () => {
    const feed = new Feed();
    feed.setPostedOn('R-100001', 'Publicado hace 3 días');
    await poll(feed, { hours: 0 });
    const row = await posting('R-100001');
    expect(row.ats_posted_raw).toBe('Publicado hace 3 días');
    expect(describeListedAs(row.ats_posted_raw as string, row.ats_posted_raw_at as Date, at(1))).toBeNull();
  });
});

describe('poll 2: the same feed again (AC-P1)', () => {
  test('the 2 list pages only; every row is byte-identical except last_seen_at (the phrase and its read time stay as first read); all 3 stay visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    await setAsOf(at(1));
    expect(await visibleIds()).toEqual(ALL);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual(LIST_REQUESTS);
    expect(polled.input.unchanged).toHaveLength(3);
    expect(polled.input.postings).toHaveLength(0);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(3);
    for (const [index, row] of after.entries()) {
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
      expect(iso(row.ats_posted_raw_at)).toBe(at(0).toISOString()); // the phrase is still "as read at poll 1"
    }
    await setAsOf(at(2.5));
    expect(await visibleIds()).toEqual(ALL);
    expect(await board()).toMatchObject({ last_job_count: 3, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });

  test('the phrase changing from Today to Yesterday overnight rewrites NOTHING (it is not in the stamp, the hash or the content comparison)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    feed.setPostedOn('R-100001', 'Posted Yesterday');
    feed.setPostedOn('R-100002', 'Posted 2 Days Ago');
    const polled = await poll(feed, { hours: 24 });
    expect(polled.requests).toEqual(LIST_REQUESTS);
    const after = await postingRows();
    for (const [index, row] of after.entries()) expect(stable(row)).toEqual(stable(before[index]));
  });
});

describe('poll 3: one posting edited', () => {
  test('the 2 list pages and that one detail; only that row changes (its phrase and read time are refreshed WITH its content); the others stay byte-identical and visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    const before = await postingRows();

    feed.retitle('R-100002', 'UX Researcher (m/f/d) - Lead');
    feed.setPostedOn('R-100002', 'Posted 2 Days Ago');
    const polled = await poll(feed, { hours: 4 });
    expect(polled.requests).toEqual([...LIST_REQUESTS, detailUrl(PATHS['R-100002'])]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });

    const after = await postingRows();
    for (const [index, row] of after.entries()) {
      if (row.external_id === 'R-100002') {
        expect(row.title_raw).toBe('UX Researcher (m/f/d) - Lead');
        expect(row.input_hash).not.toBe(before[index].input_hash);
        expect(row.ats_revision).not.toBe(before[index].ats_revision);
        expect(row).toMatchObject({ ats_posted_raw: 'Posted 2 Days Ago', ats_posted_at: null });
        expect(iso(row.ats_posted_raw_at)).toBe(at(4).toISOString());
      } else {
        expect(stable(row)).toEqual(stable(before[index]));
      }
    }
    await setAsOf(at(4.5));
    expect(await visibleIds()).toEqual(['R-100001', 'R-100003']); // the classifier has not seen the new title yet
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL);
  });
});

describe('a posting disappears and comes back', () => {
  test('missing at the first absence, closed with no description at the second, refilled by a full detail when it returns', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove('R-100003');
    const before = await posting('R-100003');

    const first = await poll(feed, { hours: 2 });
    expect(first.requests).toEqual([`POST ${LIST_URL} offset=0`]);
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting('R-100003')).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting('R-100003')).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect((await loadKnownPostings(pool, 1)).has('R-100003')).toBe(false);

    feed.add('R-100003', removed);
    const back = await poll(feed, { hours: 6 });
    expect(back.requests).toEqual([...LIST_REQUESTS, detailUrl(PATHS['R-100003'])]);
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting('R-100003');
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
    expect(iso(reopened.ats_posted_raw_at)).toBe(at(6).toISOString()); // read again at the return
  });
});

describe('a PARTIAL run closes and hides nothing (the D7a/D8c rule: "gone" needs complete runs)', () => {
  /** Page 2 repeats a posting of page 1 in BOTH walks: 2 unique of 3, inside the drift allowance, so the list is walked twice and is still short. */
  function driftingFeed(feed: Feed): void {
    feed.list = (offset: number) => {
      const items = [...feed.postings.values()].map((entry) => entry.item);
      return json(listPage(offset === 0 ? items.slice(0, 2) : [items[1]], items.length));
    };
  }

  test('failed / pagination_incomplete: the fetch row is the only write; no miss, no close, no stamp, no receipt; the 8 h limit still governs visibility', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const postingsBefore = JSON.stringify(await postingRows());
    const boardBefore = await board();
    driftingFeed(feed);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([...LIST_REQUESTS, ...LIST_REQUESTS]); // walked twice, no detail
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false });
    expect(committedOf(polled)).toMatchObject({ outcome: 'failed', lifecycle: { inserted: 0, updated: 0 } });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    expect(iso((await board()).last_healthy_fetch_at)).toBe(iso(boardBefore.last_healthy_fetch_at));
    expect(await board()).toMatchObject({ last_job_count: 3, consecutive_failures: 1, not_found_count: 0 });
    expect((await fetchRows()).at(-1)).toMatchObject({ outcome: 'failed', job_count: null });

    await setAsOf(at(3));
    expect(await visibleIds()).toEqual(ALL); // still inside the 8 h of the last healthy fetch
    await setAsOf(new Date(at(0).getTime() + 8 * HOUR + 60_000));
    expect(await visibleIds()).toEqual([]); // hidden by the view, by age...
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.closed_at === null && row.miss_count === 0)).toBe(true); // ...never closed
  });

  test('a total above the cap is partial: nothing changes', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const postingsBefore = JSON.stringify(await postingRows());
    feed.list = () => json(listPage([], 2001));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete' });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
  });

  test('an empty board against a stored count is suspect, never a closure (total 0)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.listOverride = json(listPage([], 0));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero' });
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
  });

  test('a missing jobPostings (a schema change, never an empty board) closes and hides nothing', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const postingsBefore = JSON.stringify(await postingRows());
    feed.listOverride = text(fixture('list-missing-jobpostings.json'));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
  });
});

describe('W-AC3: a challenged host reads "not checked": hidden after the freshness limit, never closed, shown again by a later healthy poll', () => {
  test('a healthy poll, then a challenged poll, then the clock past 8 h: the postings are hidden, not closed; a later healthy poll shows them again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await setAsOf(at(1));
    expect(await visibleIds()).toEqual(ALL);
    const before = await postingRows();

    // The challenged poll (2 h): a failure, not an empty board and not a not-found.
    feed.listOverride = challenge429(fixture('challenge-429.html'));
    const challenged = await poll(feed, { hours: 2 });
    expect(challenged.result).toMatchObject({ kind: 'challenged', status: 429 });
    expect(challenged.requests).toEqual([`POST ${LIST_URL} offset=0`]); // stopped at the first challenged request
    expect(challenged.input.classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged', applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: false });
    expect(committedOf(challenged)).toMatchObject({ outcome: 'failed', lifecycle: { inserted: 0, updated: 0 } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before)); // not even last_seen_at moved
    expect(await board()).toMatchObject({ last_job_count: 3, consecutive_failures: 1, not_found_count: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(0).toISOString()); // the receipt did not advance: the board is never "healthy"
    expect(iso((await board()).next_due_at)).toBe(at(2 + 24).toISOString()); // the board waits the 24 h hold
    const fetches = await fetchRows();
    expect(fetches.at(-1)).toMatchObject({ outcome: 'failed', job_count: null });
    expect(String(fetches.at(-1)?.error)).toContain('not checked');

    // Inside the freshness limit of the last healthy fetch the postings are still shown (they were checked 2.5 h ago)...
    await setAsOf(at(2.5));
    expect(await visibleIds()).toEqual(ALL);
    // ...and exactly at the limit they are not (the view: last healthy fetch younger than 8 h).
    await setAsOf(new Date(at(0).getTime() + 8 * HOUR));
    expect(await visibleIds()).toEqual([]);
    await setAsOf(new Date(at(0).getTime() + 8 * HOUR + 60_000));
    expect(await visibleIds()).toEqual([]);
    // HIDDEN, not closed: every posting is still open, nothing missed, nothing deleted.
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.closed_at === null && row.miss_count === 0 && row.desc_excerpt !== null)).toBe(true);

    // A later healthy poll (past the 24 h hold) shows them again, with no detail request: nothing changed.
    feed.listOverride = null;
    const healthy = await poll(feed, { hours: 27 });
    expect(healthy.requests).toEqual(LIST_REQUESTS);
    expect(committedOf(healthy)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 0, closed: 0 } } });
    await setAsOf(at(27.5));
    expect(await visibleIds()).toEqual(ALL);
    expect(await board()).toMatchObject({ consecutive_failures: 0, last_job_count: 3 });
  });

  test.each([
    { name: 'a 403', route: status(403) },
    { name: 'HTML under 200', route: { status: 200, headers: { 'content-type': 'text/html' }, body: fixture('challenge-429.html') } as FakeRoute },
    { name: '429 with cf-mitigated and no body', route: { status: 429, headers: { 'cf-mitigated': 'challenge' } } as FakeRoute },
  ])('$name reads "not checked" the same way: failed / host_challenged, no posting touched, no receipt', async ({ route }) => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const postingsBefore = JSON.stringify(await postingRows());
    feed.listOverride = route;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged' });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(0).toISOString());
  });

  test('a challenge on a DETAIL (the third) stops the poll and commits nothing but the fetch row: the postings of the poll are not half-written', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    feed.retitle('R-100001', 'Senior Product Designer (edited)');
    feed.retitle('R-100002', 'UX Researcher (edited)');
    feed.detailOverrides.set('R-100002', challenge429());
    const postingsBefore = JSON.stringify(await postingRows());
    const polled = await poll(feed, { hours: 2 });
    expect(polled.result).toMatchObject({ kind: 'challenged' });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged' });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
  });
});

describe('AC-F3: a failing detail or a bad answer commits nothing but the fetch row', () => {
  const FAILURES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['a detail 500', { status: 500 }, 'failed', 'details_failed'],
    ['a detail 404 (the posting vanished between list and detail)', { status: 404, headers: { 'content-type': 'application/json' }, body: '{}' }, 'failed', 'details_failed'],
    ['a detail that is not JSON', { status: 200, headers: { 'content-type': 'application/json' }, body: 'oops' }, 'failed', 'body_malformed'],
    ['a detail with no jobDescription (never an erased description)', { status: 200, headers: { 'content-type': 'application/json' }, body: fixture('detail-no-description.json') }, 'failed', 'schema_changed'],
  ];

  test.each(FAILURES)('%s', async (_name, route, outcome, reason) => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    feed.retitle('R-100002', 'UX Researcher (edited)');
    const postingsBefore = JSON.stringify(await postingRows());
    const fetchesBefore = (await fetchRows()).length;
    feed.detailOverrides.set('R-100002', route);

    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome, lifecycle: { inserted: 0, updated: 0 } });
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    expect(await fetchRows()).toHaveLength(fetchesBefore + 1);
    expect(await board()).toMatchObject({ last_job_count: 3, consecutive_failures: 1 });
    await setAsOf(at(2.5));
    expect(await visibleIds()).toEqual(ALL);
  });

  test('after the failure the next healthy poll still fetches the detail: the stored stamp never moved', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.retitle('R-100002', 'UX Researcher (edited)');
    feed.detailOverrides.set('R-100002', status(500));
    await poll(feed, { hours: 2 });
    feed.detailOverrides.delete('R-100002');
    const retry = await poll(feed, { hours: 4 });
    expect(retry.requests).toEqual([...LIST_REQUESTS, detailUrl(PATHS['R-100002'])]);
    expect(committedOf(retry)).toMatchObject({ outcome: 'healthy' });
    expect((await posting('R-100002')).title_raw).toBe('UX Researcher (edited)');
  });

  test('D26d-4: a JSON 404 is never definitive: not_found_unconfirmed, nothing toward gone, nothing closed, the board is NOT gone after any number of them', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const postingsBefore = JSON.stringify(await postingRows());
    feed.listOverride = status(404, { 'content-type': 'application/json' }, fixture('json-404.json'));
    for (const hours of [2, 30, 60]) {
      const polled = await poll(feed, { hours });
      expect(polled.input.classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
      expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    }
    expect(await board()).toMatchObject({ not_found_count: 0, tier: 'active' });
    expect(await board()).not.toMatchObject({ tier: 'gone' });
    expect((await board()).next_due_at).not.toBeNull();
  });

  test('D26d-4: a JSON 422 (even a generic validation error) is a failure, never a not-found and never gone; the postings are hidden by the 8 h rule, not closed', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    feed.listOverride = status(422, { 'content-type': 'application/json' }, '{"errorCode":"HTTP_422","message":"Invalid request"}');
    for (const hours of [2, 30]) {
      const polled = await poll(feed, { hours });
      expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', notFoundCountsTowardGone: false });
    }
    expect(await board()).toMatchObject({ tier: 'active', not_found_count: 0, consecutive_failures: 2 });
    await setAsOf(new Date(at(0).getTime() + 9 * HOUR));
    expect(await visibleIds()).toEqual([]);
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.closed_at === null)).toBe(true);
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
});
