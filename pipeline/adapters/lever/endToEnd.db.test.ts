// Row D8a: the Lever adapter (with fakeFetch) feeds the REAL loadKnownPostings, validatePostings,
// classifyFetch, normalizePosting and commitObservation on a REAL local PostgreSQL (npm run test:db),
// poll after poll, and the tests look at the rows: the first poll inserts the postings with their team,
// department, workplace and employment type; a replay of the same feed changes nothing but
// last_seen_at (AC-P1); an edited description or a changed team changes the input hash; a posting
// that disappears takes a miss, closes and returns; a repost under a new id is a new posting; a 404
// and a malformed body commit no posting change (AC-F3); the EU host works end to end; a replayed
// poll_id is already applied. Tables of cases in data; every instant is a fixed value; no wall clock,
// no timer, no network.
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
import { LEVER_EU_HOST, LEVER_HOST } from './adapter.ts';
import { boardUrl, rig, text } from './testing/support.ts';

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

let boardHost: string = LEVER_HOST;

async function seedBoard(host: string): Promise<void> {
  boardHost = host;
  await session.query('TRUNCATE postings, fetches, boards, companies, role_taxonomy, classifications RESTART IDENTITY CASCADE');
  await session.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('design', 'product', true)`);
  await session.query(`UPDATE active_policy_version SET version = 'v1'`);
  await session.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Palantir', 'palantir.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'lever', 'palantir', $1, 'active', '2026-12-01T00:00:00Z')`, [host]);
  pollCounter = 100;
  tokenCounter = 9000;
}

beforeEach(async () => {
  await seedBoard(LEVER_HOST);
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// the feed: the 4 real postings, editable
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const REAL = JSON.parse(fixture('real-postings.json')) as Row[];
const IDS = REAL.map((posting) => posting.id as string);
const [SINGAPORE, LONDON, PARIS, WASHINGTON] = IDS;
const CHANGED = PARIS; // the posting the feed edits

/** The mutable feed of one board: change it between polls like the ATS would. */
class Feed {
  postings: Row[] = structuredClone(REAL);
  /** When set, the board URL answers this instead of the postings. */
  override: FakeRoute | null = null;
  get(id: string): Row {
    return this.postings.find((posting) => posting.id === id) as Row;
  }
  remove(id: string): Row {
    const removed = this.get(id);
    this.postings = this.postings.filter((posting) => posting.id !== id);
    return removed;
  }
  add(posting: Row): void {
    this.postings.push(posting);
  }
  routes(): Record<string, FakeRoute> {
    return { [boardUrl(boardHost)]: this.override ?? text(JSON.stringify(this.postings)) };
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
    board: { id: 1, host: boardHost, lastJobCount: current.last_job_count as number | null, consecutiveFailures: current.consecutive_failures as number },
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

const sorted = (ids: readonly string[]) => [...ids].sort();
const ALL_IDS = sorted(IDS);
/** A row without the one column an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));
const BOARD_URL = (): string => boardUrl(boardHost);

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board', () => {
  test('1 request, 4 postings inserted with team, department, workplace, employment type, location, description and the exact posting time', async () => {
    const polled = await poll(new Feed(), { hours: 0 });
    expect(polled.requests).toEqual([BOARD_URL()]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 4, counts: { opened: 4 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(ALL_IDS);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0, ats_revision: null, department_raw: null });
      expect(row.ats_posted_at).toBeInstanceOf(Date);
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.team_raw).not.toBeNull();
      expect(row.workplace_raw).not.toBeNull();
      expect(row.employment_type_raw).not.toBeNull();
    }
    expect(await posting(SINGAPORE)).toMatchObject({
      title_raw: 'Administrative Business Partner',
      team_raw: 'Administrative',
      department_raw: null,
      workplace_raw: 'hybrid',
      employment_type_raw: 'Full-time',
      location_raw: 'Singapore, Singapore',
      url: 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd',
      apply_url: 'https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply',
    });
    expect(String((await posting(SINGAPORE)).desc_excerpt).startsWith('A World-Changing Company')).toBe(true);
    expect(iso((await posting(SINGAPORE)).ats_posted_at)).toBe('2026-08-11T17:38:11.368Z');
    expect(await posting(PARIS)).toMatchObject({ team_raw: 'Echo', employment_type_raw: 'Internship', workplace_raw: 'onsite' });
    expect(await board()).toMatchObject({ last_job_count: 4, consecutive_failures: 0 });
    // Lever has no stamp: nothing is "known", so the next poll sends a full body again.
    expect((await loadKnownPostings(pool, 1)).size).toBe(0);
  });

  test('a posting with a department and several locations stores them (department apart from team)', async () => {
    const feed = new Feed();
    const posting0 = feed.get(SINGAPORE);
    posting0.categories = { commitment: 'Contract', location: 'Berlin, Germany', team: 'Brand', department: 'Marketing', allLocations: ['Berlin, Germany', 'Lisbon, Portugal'] };
    posting0.workplaceType = 'unspecified';
    await poll(feed, { hours: 0 });
    expect(await posting(SINGAPORE)).toMatchObject({
      team_raw: 'Brand',
      department_raw: 'Marketing',
      location_raw: 'Berlin, Germany | Lisbon, Portugal',
      workplace_raw: 'unspecified',
      employment_type_raw: 'Contract',
    });
  });
});

describe('poll 2: the same feed again (AC-P1: a replay of the same feed changes nothing)', () => {
  test('a full snapshot of the table: only last_seen_at moves; all 4 stay visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    expect(await visibleIds()).toEqual(ALL_IDS);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([BOARD_URL()]);
    expect(polled.input.unchanged).toEqual([]);
    expect(polled.input.postings).toHaveLength(4);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(4);
    for (const [index, row] of after.entries()) {
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
      expect(iso(before[index].last_seen_at)).toBe(at(0).toISOString());
    }
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 4, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });
});

describe('poll 3: a posting edited', () => {
  test('an edited description changes desc_hash and input_hash of that row only, rewrites its excerpt, and hides it until it is classified again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    const before = await postingRows();

    feed.get(CHANGED).descriptionPlain = 'A brand new description for the edited role.';
    const polled = await poll(feed, { hours: 4 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });

    const after = await postingRows();
    for (const [index, row] of after.entries()) {
      if (row.external_id === CHANGED) {
        expect(String(row.desc_excerpt).startsWith('A brand new description for the edited role.')).toBe(true);
        expect(row.desc_hash).not.toBe(before[index].desc_hash);
        expect(row.input_hash).not.toBe(before[index].input_hash);
        expect(row.team_raw).toBe(before[index].team_raw);
      } else {
        expect(stable(row)).toEqual(stable(before[index]));
      }
    }
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== CHANGED)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a changed team changes input_hash and writes team_raw, so the posting is reclassified; the description and every other column stay', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(CHANGED);
    expect(before.team_raw).toBe('Echo');

    (feed.get(CHANGED).categories as Row).team = 'Growth';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });

    const after = await posting(CHANGED);
    expect(after.team_raw).toBe('Growth');
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.department_raw).toBeNull();
    expect(after.title_raw).toBe(before.title_raw);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== CHANGED)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a team that goes away (null) writes NULL and also changes the hash; a department that appears does too', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(LONDON);
    delete (feed.get(LONDON).categories as Row).team;
    await poll(feed, { hours: 2 });
    const noTeam = await posting(LONDON);
    expect(noTeam.team_raw).toBeNull();
    expect(noTeam.input_hash).not.toBe(before.input_hash);
    (feed.get(LONDON).categories as Row).department = 'Operations';
    await poll(feed, { hours: 4 });
    const withDepartment = await posting(LONDON);
    expect(withDepartment.department_raw).toBe('Operations');
    expect(withDepartment.team_raw).toBeNull();
    expect(withDepartment.input_hash).not.toBe(noTeam.input_hash);
  });
});

describe('a posting disappears and comes back', () => {
  test('missing at the first absence, closed with no description at the second, refilled in full when it returns', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(WASHINGTON);
    const before = await posting(WASHINGTON);

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(WASHINGTON)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(WASHINGTON)).desc_excerpt).toBe(before.desc_excerpt);

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(WASHINGTON)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect(iso((await posting(WASHINGTON)).closed_at)).toBe(at(4).toISOString());

    feed.add(removed);
    const back = await poll(feed, { hours: 6 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(WASHINGTON);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash, team_raw: before.team_raw });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
    expect(reopened.desc_hash).toBe(before.desc_hash);
  });

  test('a missing (not yet closed) posting that returns is reopened with its description intact', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(LONDON);
    await poll(feed, { hours: 2 });
    expect((await posting(LONDON)).lifecycle).toBe('missing');
    feed.add(removed);
    await poll(feed, { hours: 4 });
    expect(await posting(LONDON)).toMatchObject({ lifecycle: 'open', miss_count: 0 });
    expect((await posting(LONDON)).desc_excerpt).not.toBeNull();
  });
});

describe('AC-P1: a repost under a new id', () => {
  test('the old id takes its misses and closes; the new id is a new posting with its own description', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const reposted = feed.remove(SINGAPORE);
    const newId = 'ffffffff-4156-4b60-b120-403538bd66cd';
    feed.add({ ...reposted, id: newId, hostedUrl: `https://jobs.lever.co/palantir/${newId}`, applyUrl: `https://jobs.lever.co/palantir/${newId}/apply` });

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 1, counts: { opened: 1, missing: 1 } } });
    expect(await posting(SINGAPORE)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open', title_raw: 'Administrative Business Partner', team_raw: 'Administrative' });
    expect((await posting(newId)).id).not.toBe((await posting(SINGAPORE)).id);
    expect((await posting(newId)).desc_excerpt).not.toBeNull();
    expect(await board()).toMatchObject({ last_job_count: 4 });

    await poll(feed, { hours: 4 });
    expect(await posting(SINGAPORE)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open' });
  });
});

describe('AC-F3: a failing board commits nothing but the fetch row', () => {
  const FAILURES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['the real 404 (definitive, but one fetch is not a closure)', { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' }, body: fixture('real-board-404.json') }, 'not_found', 'not_found_definitive'],
    ['a proxy 404 (HTML)', { status: 404, headers: { 'content-type': 'text/html' }, body: fixture('synthetic-generic-404.html') }, 'not_found', 'not_found_unconfirmed'],
    ['a 500', { status: 500 }, 'failed', 'server_error'],
    ['a 429 with Retry-After', { status: 429, headers: { 'retry-after': '300' } }, 'failed', 'rate_limited'],
    ['a malformed body (HTML under a 200)', { status: 200, body: fixture('synthetic-html-200.html') }, 'failed', 'body_malformed'],
    ['a truncated body', { status: 200, body: fixture('synthetic-truncated.json') }, 'failed', 'body_malformed'],
    ['{"ok":false,...} under a 200 (a schema change)', { status: 200, body: fixture('synthetic-schema-ok-false-200.json') }, 'failed', 'schema_changed'],
    ['a posting without id', { status: 200, body: fixture('synthetic-schema-posting-without-id.json') }, 'failed', 'schema_changed'],
    // D8a-3: a partial body is no body. A valid 3-element array under a stored board of 4 would otherwise miss the fourth.
    ['206 Partial Content with a Content-Range and a valid 3-posting array', { status: 206, headers: { 'content-type': 'application/json', 'content-range': 'items 0-2/4' }, body: JSON.stringify(REAL.slice(0, 3)) }, 'failed', 'unexpected_status'],
    ['203 Non-Authoritative with the whole array', { status: 203, headers: { 'content-type': 'application/json' }, body: JSON.stringify(REAL) }, 'failed', 'unexpected_status'],
    // D8a-2: `lists: null` is a feed change, never an erased description.
    ['the same feed with `lists: null` on one posting', { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(REAL.map((row, index) => (index === 0 ? { ...row, lists: null } : row))) }, 'failed', 'schema_changed'],
    ['the same feed with `categories.allLocations: null` on one posting', { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(REAL.map((row, index) => (index === 1 ? { ...row, categories: { ...(row.categories as Row), allLocations: null } } : row))) }, 'failed', 'schema_changed'],
    // D8a-4: the first instant of year 10000 never reaches Postgres (no SQLSTATE 22009 rollback): it fails in parse.
    ['createdAt at the first millisecond of year 10000', { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(REAL.map((row, index) => (index === 0 ? { ...row, createdAt: 253_402_300_800_000 } : row))) }, 'failed', 'schema_changed'],
    ['createdAt at the largest JavaScript date', { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(REAL.map((row, index) => (index === 0 ? { ...row, createdAt: 8_640_000_000_000_000 } : row))) }, 'failed', 'schema_changed'],
    // D8a-5: a 1 MB title is not scanned and fails validation, the whole board.
    ['a posting with a 1,000,000-character title of separators', { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(REAL.map((row, index) => (index === 3 ? { ...row, text: `A${'-'.repeat(1_000_000)}B` } : row))) }, 'failed', 'validation_failed'],
  ];

  test.each(FAILURES)('%s', async (_name, route, outcome, reason) => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const postingsBefore = JSON.stringify(await postingRows());
    const fetchesBefore = (await fetchRows()).length;
    const healthyBefore = iso((await board()).last_healthy_fetch_at);
    feed.override = route;

    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(committedOf(polled)).toMatchObject({ outcome, lifecycle: { inserted: 0, updated: 0 } });
    // Not a single posting column moved, last_seen_at included: no misses, no closure, nothing rewritten.
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    const fetches = await fetchRows();
    expect(fetches).toHaveLength(fetchesBefore + 1);
    expect(fetches.at(-1)).toMatchObject({ outcome, job_count: null });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(healthyBefore);
    expect(await board()).toMatchObject({ last_job_count: 4 });
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8a-3: the same 206 twice in a row never moves the fourth posting to missing, then closed (no miss applied)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.override = { status: 206, headers: { 'content-type': 'application/json', 'content-range': 'items 0-2/4' }, body: JSON.stringify(REAL.slice(0, 3)) };
    const before = JSON.stringify(await postingRows());
    for (const hours of [2, 4]) {
      const polled = await poll(feed, { hours });
      expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false });
      expect(polled.input.postings).toEqual([]);
    }
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
  });

  test('D8a-2: a healthy poll, then the same feed with `lists: null` leaves the stored description, hash and visibility untouched and is schema_changed', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(SINGAPORE);
    expect(String(before.desc_excerpt)).toContain('Administrative Business Partner (Foundry)');
    feed.get(SINGAPORE).lists = null;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^postings\[\d+\]\.lists is not an array$/) } });
    const after = await posting(SINGAPORE);
    expect(after.desc_excerpt).toBe(before.desc_excerpt);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.input_hash).toBe(before.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  const DESCRIPTION_PARTS = ['description', 'descriptionPlain', 'opening', 'openingPlain', 'additional', 'additionalPlain', 'descriptionBody', 'descriptionBodyPlain'] as const;

  test('D8b-1: a healthy poll, then the same feed with every description part and the lists absent: schema_changed, nothing committed, description, hashes and visibility untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    const beforeRow = await posting(SINGAPORE);
    expect(beforeRow.desc_excerpt).not.toBeNull();
    for (const key of DESCRIPTION_PARTS) delete feed.get(SINGAPORE)[key];
    delete feed.get(SINGAPORE).lists;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^postings\[\d+\] has no description/) } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before));
    const afterRow = await posting(SINGAPORE);
    expect(afterRow.desc_excerpt).toBe(beforeRow.desc_excerpt);
    expect(afterRow.desc_hash).toBe(beforeRow.desc_hash);
    expect(afterRow.input_hash).toBe(beforeRow.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 4 });
  });

  test('D8b-1: every description part null and empty lists is just as untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    for (const key of DESCRIPTION_PARTS) feed.get(SINGAPORE)[key] = null;
    feed.get(SINGAPORE).lists = [];
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8b-1: EXPLICIT empty description parts (every part "" and no list entries) are confirmed empty: the excerpt and hash are cleared and the row waits to be classified again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(SINGAPORE);
    expect(before.desc_excerpt).not.toBeNull();
    for (const key of DESCRIPTION_PARTS) feed.get(SINGAPORE)[key] = '';
    feed.get(SINGAPORE).lists = [{ text: '', content: '' }];
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });
    const after = await posting(SINGAPORE);
    expect(after.desc_excerpt).toBeNull();
    expect(after.desc_hash).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== SINGAPORE)));
  });

  test('D8b-1: a NUL-only plain text with an HTML twin stores the HTML text, never an erased description', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(PARIS);
    feed.get(PARIS).descriptionPlain = '\u0000';
    feed.get(PARIS).description = '<p>Text that only the HTML carries.</p>';
    feed.get(PARIS).lists = [];
    feed.get(PARIS).additionalPlain = '';
    feed.get(PARIS).additional = '';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });
    const after = await posting(PARIS);
    expect(after.desc_excerpt).toBe('Text that only the HTML carries.');
    expect(after.desc_hash).not.toBe(before.desc_hash);
  });

  test('D8b-1: a surrogate-only plain text with an HTML twin stores the HTML text and the row stays visible', async () => {
    const feed = new Feed();
    feed.get(PARIS).descriptionPlain = null;
    feed.get(PARIS).description = '<p>Text that only the HTML carries.</p>';
    feed.get(PARIS).lists = [];
    feed.get(PARIS).additionalPlain = '';
    feed.get(PARIS).additional = '';
    await poll(feed, { hours: 0 });
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
    const before = await posting(PARIS);
    expect(before.desc_excerpt).toBe('Text that only the HTML carries.');

    feed.get(PARIS).descriptionPlain = '\ud800';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });
    const after = await posting(PARIS);
    expect(after.desc_excerpt).toBe('Text that only the HTML carries.');
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.input_hash).toBe(before.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('an empty board right after a board of 4 is suspect, not a mass closure', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const postingsBefore = JSON.stringify(await postingRows());
    feed.override = text('[]');
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
  });

  test('after a failure the next healthy poll is a normal one', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.override = { status: 500 };
    await poll(feed, { hours: 2 });
    feed.override = null;
    const retry = await poll(feed, { hours: 4 });
    expect(committedOf(retry)).toMatchObject({ outcome: 'healthy' });
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
  });
});

describe('D8a-4: the dates Postgres stores', () => {
  const CASES: ReadonlyArray<readonly [string, number, string | null]> = [
    ['the epoch (0)', 0, '1970-01-01T00:00:00.000Z'],
    ['the last millisecond of year 9999 (more than one day ahead of the observation clock: no date, backlog 255 e)', 253_402_300_799_999, null],
  ];

  test.each(CASES)('%s commits at its exact instant, and the replay changes nothing', async (_name, createdAt, expected) => {
    const feed = new Feed();
    feed.get(SINGAPORE).createdAt = createdAt;
    const first = await poll(feed, { hours: 0 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 4 } });
    expect(iso((await posting(SINGAPORE)).ats_posted_at)).toBe(expected);
    const before = await postingRows();
    await poll(feed, { hours: 2 });
    for (const [index, row] of (await postingRows()).entries()) expect(stable(row)).toEqual(stable(before[index]));
  });

  test('a board whose first poll holds the first extended year fails in parse and writes no posting at all', async () => {
    const feed = new Feed();
    feed.get(SINGAPORE).createdAt = 253_402_300_800_000;
    const polled = await poll(feed, { hours: 0 });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'postings[0].createdAt is not a date up to the end of year 9999' } });
    expect(committedOf(polled)).toMatchObject({ outcome: 'failed' });
    expect(await postingRows()).toEqual([]);
  });
});

describe('the EU host, end to end', () => {
  test('a board on api.eu.lever.co: the request goes to the EU host and the postings are stored like any other', async () => {
    await seedBoard(LEVER_EU_HOST);
    const feed = new Feed();
    const first = await poll(feed, { hours: 0 });
    expect(first.requests).toEqual(['https://api.eu.lever.co/v0/postings/palantir?mode=json']);
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 4 } });
    const before = await postingRows();
    await poll(feed, { hours: 2 });
    const after = await postingRows();
    for (const [index, row] of after.entries()) expect(stable(row)).toEqual(stable(before[index]));
    expect((await board()).host).toBe(LEVER_EU_HOST);
  });

  test('a 404 on the EU host is definitive and commits no posting change', async () => {
    await seedBoard(LEVER_EU_HOST);
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const postingsBefore = JSON.stringify(await postingRows());
    feed.override = { status: 404, headers: { 'content-type': 'application/json' }, body: fixture('real-board-404.json') };
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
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
