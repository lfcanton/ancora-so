// Row D8b: the Ashby adapter (with fakeFetch) feeds the REAL loadKnownPostings, validatePostings,
// classifyFetch, normalizePosting and commitObservation on a REAL local PostgreSQL (npm run test:db),
// poll after poll, and the tests look at the rows: the first poll inserts the postings with their team,
// department, workplace, employment type and salary text; a replay of the same feed changes nothing but
// last_seen_at (AC-P1); an edited description, a changed team or a changed salary text changes the input
// hash; a posting that disappears takes a miss, closes and returns; a repost under a new id is a new posting;
// an `isListed: false` job is never inserted, never counted, and a stored one that turns unlisted is absent
// (miss, missing, closed); a 404 and a malformed body commit no posting change (AC-F3); a replayed poll_id
// is already applied. Tables of cases in data; every instant is a fixed value; no wall clock, no timer, no network.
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
import { ASHBY_HOST } from './adapter.ts';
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

async function seedBoard(): Promise<void> {
  await session.query('TRUNCATE postings, fetches, boards, companies, role_taxonomy, classifications RESTART IDENTITY CASCADE');
  await session.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('design', 'product', true)`);
  await session.query(`UPDATE active_policy_version SET version = 'v1'`);
  await session.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Ramp', 'ramp.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'ashby', 'ramp', $1, 'active', '2026-12-01T00:00:00Z')`, [ASHBY_HOST]);
  pollCounter = 100;
  tokenCounter = 9000;
}

beforeEach(async () => {
  await seedBoard();
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

// ---------------------------------------------------------------------------------------
// the feed: the 6 real jobs, editable
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const REAL = (JSON.parse(fixture('real-board.json')) as { jobs: Row[] }).jobs;
const IDS = REAL.map((job) => job.id as string);
const [LONDON, NEW_YORK, INTERN, PADDED, PARTNER, TORONTO] = IDS;
const CHANGED = INTERN; // the job the feed edits

/** The mutable feed of one board: change it between polls like the ATS would. */
class Feed {
  jobs: Row[] = structuredClone(REAL);
  /** When set, the board URL answers this instead of the jobs. */
  override: FakeRoute | null = null;
  get(id: string): Row {
    return this.jobs.find((job) => job.id === id) as Row;
  }
  remove(id: string): Row {
    const removed = this.get(id);
    this.jobs = this.jobs.filter((job) => job.id !== id);
    return removed;
  }
  add(job: Row): void {
    this.jobs.push(job);
  }
  routes(): Record<string, FakeRoute> {
    return { [boardUrl()]: this.override ?? text(JSON.stringify({ jobs: this.jobs, apiVersion: '1' })) };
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
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['US'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

const sorted = (ids: readonly string[]) => [...ids].sort();
const ALL_IDS = sorted(IDS);
/** A row without the one column an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));
const BOARD_URL = boardUrl();
const JSON_OK = { 'content-type': 'application/json' };
/** The captured 404 of a missing board: the type and Ashby's own request id (D8b-3). */
const NOT_FOUND_HEADERS = { 'content-type': 'text/plain; charset=utf-8', 'x-ashby-request-id': '01MAFFT62Q1HM72QGB3W9YF1VG' };

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board', () => {
  test('1 request, 6 postings inserted with team, department, workplace, employment type, salary text, location, description and the exact posting time', async () => {
    const polled = await poll(new Feed(), { hours: 0 });
    expect(polled.requests).toEqual([BOARD_URL]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 6, counts: { opened: 6 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(ALL_IDS);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0, ats_revision: null });
      expect(row.ats_posted_at).toBeInstanceOf(Date);
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.team_raw).not.toBeNull();
      expect(row.department_raw).not.toBeNull();
      expect(row.workplace_raw).not.toBeNull();
      expect(row.employment_type_raw).not.toBeNull();
    }
    expect(await posting(LONDON)).toMatchObject({
      title_raw: 'Paid Growth Lead, International',
      team_raw: 'Growth Marketing',
      department_raw: 'Marketing',
      workplace_raw: 'OnSite',
      employment_type_raw: 'FullTime',
      location_raw: 'London, UK',
      salary_raw: '£92K - £126K',
      url: 'https://jobs.ashbyhq.com/ramp/a6f959cb-1076-40d5-bfd1-7293cc77826b',
      apply_url: 'https://jobs.ashbyhq.com/ramp/a6f959cb-1076-40d5-bfd1-7293cc77826b/application',
    });
    expect(String((await posting(LONDON)).desc_excerpt).startsWith('ABOUT RAMP')).toBe(true);
    expect(iso((await posting(LONDON)).ats_posted_at)).toBe('2026-12-19T06:47:34.720Z');
    // The leading space of a real title stays in the row (titleRaw is verbatim; titleClean is not a column).
    expect(await posting(PADDED)).toMatchObject({ title_raw: ' Software Engineer, Security, Cloud', location_raw: 'New York, NY (HQ) | Remote (Canada) | Remote (US) | Miami, FL' });
    // The company-wide isRemote flag is not what is stored: a Hybrid job with isRemote true is Hybrid.
    expect(await posting(INTERN)).toMatchObject({ workplace_raw: 'Hybrid', employment_type_raw: 'Intern', team_raw: 'Emerging Talent - Data', salary_raw: '12500 USD /month' });
    // The feed's own text for it is null (no scrapeable summary), so the core stores its canonical rendering of the structured pay (normalizePosting), never a guess.
    expect(await posting(NEW_YORK)).toMatchObject({ workplace_raw: 'Remote', salary_raw: '$234K - $260K', location_raw: 'New York, NY (HQ) | San Francisco, CA | Remote (US)' });
    expect(await board()).toMatchObject({ last_job_count: 6, consecutive_failures: 0 });
    // Ashby has no stamp: nothing is "known", so the next poll sends a full body again.
    expect((await loadKnownPostings(pool, 1)).size).toBe(0);
  });
});

describe('poll 2: the same feed again (AC-P1: a replay of the same feed changes nothing)', () => {
  test('a full snapshot of the table: only last_seen_at moves; all 6 stay visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    expect(await visibleIds()).toEqual(ALL_IDS);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([BOARD_URL]);
    expect(polled.input.unchanged).toEqual([]);
    expect(polled.input.postings).toHaveLength(6);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(6);
    for (const [index, row] of after.entries()) {
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
      expect(iso(before[index].last_seen_at)).toBe(at(0).toISOString());
    }
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 6, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });
});

describe('poll 3: a job edited', () => {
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
    expect(before.team_raw).toBe('Emerging Talent - Data');

    feed.get(CHANGED).team = 'Growth';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });

    const after = await posting(CHANGED);
    expect(after.team_raw).toBe('Growth');
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.department_raw).toBe(before.department_raw);
    expect(after.title_raw).toBe(before.title_raw);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== CHANGED)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a changed department changes input_hash and writes department_raw; team stays', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(LONDON);
    feed.get(LONDON).department = 'Brand';
    await poll(feed, { hours: 2 });
    const after = await posting(LONDON);
    expect(after).toMatchObject({ department_raw: 'Brand', team_raw: before.team_raw });
    expect(after.input_hash).not.toBe(before.input_hash);
  });

  test('a changed salary text changes input_hash and writes salary_raw (the structured salary is validated, not stored)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(LONDON);
    expect(before.salary_raw).toBe('£92K - £126K');

    const compensation = feed.get(LONDON).compensation as Row;
    compensation.scrapeableCompensationSalarySummary = '£95K - £130K';
    const salary = (compensation.summaryComponents as Row[])[0];
    salary.minValue = 95_000;
    salary.maxValue = 130_000;
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });

    const after = await posting(LONDON);
    expect(after.salary_raw).toBe('£95K - £130K');
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.team_raw).toBe(before.team_raw);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== LONDON)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a salary that goes away (compensation null) writes NULL and changes the hash', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(NEW_YORK);
    feed.get(NEW_YORK).compensation = null;
    await poll(feed, { hours: 2 });
    const after = await posting(NEW_YORK);
    expect(after.salary_raw).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
  });

  test('a team that goes away (null) writes NULL and also changes the hash', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(PARTNER);
    feed.get(PARTNER).team = null;
    await poll(feed, { hours: 2 });
    const noTeam = await posting(PARTNER);
    expect(noTeam.team_raw).toBeNull();
    expect(noTeam.input_hash).not.toBe(before.input_hash);
    expect(noTeam.department_raw).toBe('Sales');
  });

  test('a changed workplaceType changes the hash (the work mode is workplaceType; isRemote moving alone changes nothing)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(TORONTO);
    feed.get(TORONTO).isRemote = false;
    await poll(feed, { hours: 2 });
    const sameMode = await posting(TORONTO);
    expect(stable(sameMode)).toEqual(stable(before));
    feed.get(TORONTO).workplaceType = 'Remote';
    await poll(feed, { hours: 4 });
    const newMode = await posting(TORONTO);
    expect(newMode.workplace_raw).toBe('Remote');
    expect(newMode.input_hash).not.toBe(before.input_hash);
  });
});

describe('a job disappears and comes back', () => {
  test('missing at the first absence, closed with no description at the second, refilled in full when it returns', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(TORONTO);
    const before = await posting(TORONTO);

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(TORONTO)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(TORONTO)).desc_excerpt).toBe(before.desc_excerpt);

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(TORONTO)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect(iso((await posting(TORONTO)).closed_at)).toBe(at(4).toISOString());

    feed.add(removed);
    const back = await poll(feed, { hours: 6 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(TORONTO);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash, team_raw: before.team_raw, salary_raw: before.salary_raw });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
    expect(reopened.desc_hash).toBe(before.desc_hash);
  });

  test('a missing (not yet closed) job that returns is reopened with its description intact', async () => {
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
    const reposted = feed.remove(LONDON);
    const newId = 'ffffffff-1076-40d5-bfd1-7293cc77826b';
    feed.add({ ...reposted, id: newId, jobUrl: `https://jobs.ashbyhq.com/ramp/${newId}`, applyUrl: `https://jobs.ashbyhq.com/ramp/${newId}/application` });

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 1, counts: { opened: 1, missing: 1 } } });
    expect(await posting(LONDON)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open', title_raw: 'Paid Growth Lead, International', team_raw: 'Growth Marketing' });
    expect((await posting(newId)).id).not.toBe((await posting(LONDON)).id);
    expect((await posting(newId)).desc_excerpt).not.toBeNull();
    expect(await board()).toMatchObject({ last_job_count: 6 });

    await poll(feed, { hours: 4 });
    expect(await posting(LONDON)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open' });
  });
});

describe('isListed: false (J103): the job is ABSENT, never inserted, never counted, never visible', () => {
  test('a new unlisted job in the feed is not inserted and not counted: the board keeps 6, the rows keep 6, the classifier counts 6', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const extra = { ...structuredClone(REAL[0]), id: 'eeeeeeee-1076-40d5-bfd1-7293cc77826b', isListed: false, title: 'Hidden role' };
    feed.add(extra);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.postings).toHaveLength(7);
    expect(polled.input.postings.filter((candidate) => !candidate.listed).map((candidate) => candidate.externalId)).toEqual([extra.id]);
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', count: 6 });
    expect(committedOf(polled)).toMatchObject({ lifecycle: { inserted: 0, counts: { opened: 0 } } });
    expect(await posting(extra.id as string)).toBeUndefined();
    expect(await postingRows()).toHaveLength(6);
    expect(await board()).toMatchObject({ last_job_count: 6 });
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a first poll with an unlisted job among the listed ones inserts only the listed ones', async () => {
    const feed = new Feed();
    feed.get(PARTNER).isListed = false;
    const polled = await poll(feed, { hours: 0 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 5, counts: { opened: 5 } } });
    expect((await postingRows()).map((row) => row.external_id)).toEqual(sorted(IDS.filter((id) => id !== PARTNER)));
    expect(await board()).toMatchObject({ last_job_count: 5 });
  });

  test('a stored open job that turns unlisted is absent like a removed one: missing, then closed with no description; its edited text is never written; it returns when listed again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(PARTNER);

    feed.get(PARTNER).isListed = false;
    feed.get(PARTNER).title = 'Edited while unlisted';
    feed.get(PARTNER).descriptionPlain = 'Edited text that must never be stored.';
    const first = await poll(feed, { hours: 2 });
    expect(first.input.classification).toMatchObject({ outcome: 'healthy', count: 5 });
    expect(committedOf(first)).toMatchObject({ lifecycle: { counts: { missing: 1 } } });
    const missing = await posting(PARTNER);
    expect(missing).toMatchObject({ lifecycle: 'missing', miss_count: 1, title_raw: before.title_raw, desc_hash: before.desc_hash, input_hash: before.input_hash });
    expect(await board()).toMatchObject({ last_job_count: 5 });

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(PARTNER)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null, desc_hash: null, title_raw: before.title_raw });
    await classifyAll();
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== PARTNER)));

    feed.get(PARTNER).isListed = true;
    feed.get(PARTNER).title = before.title_raw as string;
    feed.get(PARTNER).descriptionPlain = (REAL[4] as Row).descriptionPlain;
    const back = await poll(feed, { hours: 6 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    expect(await posting(PARTNER)).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, input_hash: before.input_hash, desc_hash: before.desc_hash });
    expect(await board()).toMatchObject({ last_job_count: 6 });
  });

  test('every job turning unlisted at once is a board of count 0 right after a board of 6: suspect, nothing closes', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = JSON.stringify(await postingRows());
    for (const job of feed.jobs) job.isListed = false;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false });
    expect(JSON.stringify(await postingRows())).toBe(before);
  });
});

describe('D8b-2 (the Lead keeps the behaviour): every job flipping to unlisted is an empty body against a stored count, and follows the suspect rule', () => {
  test('six visible jobs all turn isListed false: they stay visible and counted through two suspect polls, take no miss, and the third poll (past the 8 h window) confirms', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    for (const job of feed.jobs) job.isListed = false;

    for (const hours of [2, 5]) {
      const polled = await poll(feed, { hours });
      expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
      expect(committedOf(polled)).toMatchObject({ outcome: 'suspect', acceptedSuspect: false });
      expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
      expect(await visibleIds()).toEqual(ALL_IDS);
      expect(await board()).toMatchObject({ last_job_count: 6 });
    }

    const third = await poll(feed, { hours: 8 });
    expect(third.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false });
    expect(committedOf(third)).toMatchObject({ outcome: 'suspect', acceptedSuspect: true, lifecycle: { counts: { missing: 6 } } });
    expect((await postingRows()).every((row) => row.lifecycle === 'missing' && row.miss_count === 1)).toBe(true);
    expect(await visibleIds()).toEqual([]);
    expect(await board()).toMatchObject({ last_job_count: 0 });
  });
});

describe('AC-F3: a failing board commits nothing but the fetch row', () => {
  const withOne = (change: (job: Row) => void): string => {
    const jobs = structuredClone(REAL);
    change(jobs[0]);
    return JSON.stringify({ jobs, apiVersion: '1' });
  };
  const FAILURES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['the real 404 (definitive, but one fetch is not a closure)', { status: 404, headers: NOT_FOUND_HEADERS, body: fixture('real-board-404.txt') }, 'not_found', 'not_found_definitive'],
    // D8b-3: the same type and body from something that is not Ashby (no `x-ashby-request-id`) is not a gone board.
    ['a generic proxy 404 with the real type and body but no x-ashby-request-id', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' }, body: fixture('real-board-404.txt') }, 'not_found', 'not_found_unconfirmed'],
    ['a proxy 404 (HTML)', { status: 404, headers: { 'content-type': 'text/html' }, body: fixture('synthetic-generic-404.html') }, 'not_found', 'not_found_unconfirmed'],
    ['a 500', { status: 500 }, 'failed', 'server_error'],
    ['a 429 with Retry-After', { status: 429, headers: { 'retry-after': '300' } }, 'failed', 'rate_limited'],
    ['a malformed body (HTML under a 200)', { status: 200, body: fixture('synthetic-html-200.html') }, 'failed', 'body_malformed'],
    ['a truncated body', { status: 200, body: fixture('synthetic-truncated.json') }, 'failed', 'body_malformed'],
    ['an error object under a 200 (a schema change)', { status: 200, body: fixture('synthetic-schema-error-object-200.json') }, 'failed', 'schema_changed'],
    ['a job without id', { status: 200, body: fixture('synthetic-schema-job-without-id.json') }, 'failed', 'schema_changed'],
    // D8a-3: a partial body is no body. A valid 5-job board under a stored board of 6 would otherwise miss the sixth.
    ['206 Partial Content with a Content-Range and a valid 5-job board', { status: 206, headers: { 'content-type': 'application/json', 'content-range': 'items 0-4/6' }, body: JSON.stringify({ jobs: REAL.slice(0, 5), apiVersion: '1' }) }, 'failed', 'unexpected_status'],
    ['203 Non-Authoritative with the whole board', { status: 203, headers: JSON_OK, body: JSON.stringify({ jobs: REAL, apiVersion: '1' }) }, 'failed', 'unexpected_status'],
    // D8a-2: `null` for an array is a feed change, never an erased list.
    ['the same feed with a null secondary location on one job', { status: 200, headers: JSON_OK, body: withOne((job) => (job.secondaryLocations = [null])) }, 'failed', 'schema_changed'],
    ['the same feed with `compensationTiers: null` on one job', { status: 200, headers: JSON_OK, body: withOne((job) => ((job.compensation as Row).compensationTiers = null)) }, 'failed', 'schema_changed'],
    // D8b-1: both description keys omitted is a feed fault, never an erased description.
    ['the same feed with BOTH description keys absent on one job', { status: 200, headers: JSON_OK, body: withOne((job) => (delete job.descriptionPlain, delete job.descriptionHtml)) }, 'failed', 'schema_changed'],
    ['the same feed with BOTH description keys null on one job', { status: 200, headers: JSON_OK, body: withOne((job) => ((job.descriptionPlain = null), (job.descriptionHtml = null))) }, 'failed', 'schema_changed'],
    ['the same feed with `summaryComponents: null` on one job', { status: 200, headers: JSON_OK, body: withOne((job) => ((job.compensation as Row).summaryComponents = null)) }, 'failed', 'schema_changed'],
    ['publishedAt without an offset', { status: 200, headers: JSON_OK, body: withOne((job) => (job.publishedAt = '2026-12-19T06:47:34.720')) }, 'failed', 'schema_changed'],
    // D8a-4: the first instant of year 10000 never reaches Postgres (no SQLSTATE 22009 rollback): it fails in parse.
    ['publishedAt at the first millisecond of year 10000', { status: 200, headers: JSON_OK, body: withOne((job) => (job.publishedAt = '10000-01-01T00:00:00.000+00:00')) }, 'failed', 'schema_changed'],
    ['publishedAt a millisecond past year 9999 through an offset', { status: 200, headers: JSON_OK, body: withOne((job) => (job.publishedAt = '9999-12-31T23:59:59.999-00:01')) }, 'failed', 'schema_changed'],
    // D8a-5: a 1 MB title is not scanned and fails validation, the whole board.
    ['a job with a 1,000,000-character title of separators', { status: 200, headers: JSON_OK, body: withOne((job) => (job.title = `A${'-'.repeat(1_000_000)}B`)) }, 'failed', 'validation_failed'],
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
    expect(await board()).toMatchObject({ last_job_count: 6 });
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8a-3: the same 206 twice in a row never moves the sixth job to missing, then closed (no miss applied)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.override = { status: 206, headers: { 'content-type': 'application/json', 'content-range': 'items 0-4/6' }, body: JSON.stringify({ jobs: REAL.slice(0, 5), apiVersion: '1' }) };
    const before = JSON.stringify(await postingRows());
    for (const hours of [2, 4]) {
      const polled = await poll(feed, { hours });
      expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false });
      expect(polled.input.postings).toEqual([]);
    }
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
  });

  test('D8b-4: a healthy poll, then the same feed with `secondaryLocations: null` is healthy: null means no secondary places, like an empty list', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(PADDED);
    expect(before.location_raw).toBe('New York, NY (HQ) | Remote (Canada) | Remote (US) | Miami, FL');
    feed.get(PADDED).secondaryLocations = null;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', count: 6, issues: [] });
    const after = await posting(PADDED);
    expect(after.location_raw).toBe('New York, NY (HQ)');
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.desc_excerpt).toBe(before.desc_excerpt);
    // The same feed with an EMPTY list stores the same row: null and [] are one thing.
    const sameWithEmpty = new Feed();
    sameWithEmpty.get(PADDED).secondaryLocations = [];
    await poll(sameWithEmpty, { hours: 4 });
    expect((await posting(PADDED)).location_raw).toBe(after.location_raw);
    expect((await posting(PADDED)).input_hash).toBe(after.input_hash);
  });

  test('D8b-1: a healthy poll, then the same feed with both description keys absent: schema_changed, nothing committed, description, hashes and visibility untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    const beforeRow = await posting(CHANGED);
    expect(beforeRow.desc_excerpt).not.toBeNull();
    delete feed.get(CHANGED).descriptionPlain;
    delete feed.get(CHANGED).descriptionHtml;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^jobs\[\d+\]\.descriptionPlain and jobs\[\d+\]\.descriptionHtml are both absent or null$/) } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before));
    const afterRow = await posting(CHANGED);
    expect(afterRow.desc_excerpt).toBe(beforeRow.desc_excerpt);
    expect(afterRow.desc_hash).toBe(beforeRow.desc_hash);
    expect(afterRow.input_hash).toBe(beforeRow.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 6 });
  });

  test('D8b-1: the same feed with both description keys null is just as untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    feed.get(CHANGED).descriptionPlain = null;
    feed.get(CHANGED).descriptionHtml = null;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8b-1: an EXPLICIT empty description (both keys "") is confirmed empty: the excerpt and hash are cleared and the row waits to be classified again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(CHANGED);
    expect(before.desc_excerpt).not.toBeNull();
    feed.get(CHANGED).descriptionPlain = '';
    feed.get(CHANGED).descriptionHtml = '';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });
    const after = await posting(CHANGED);
    expect(after.desc_excerpt).toBeNull();
    expect(after.desc_hash).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== CHANGED)));
  });

  test('D8b-1: a NUL-only plain text with an HTML twin stores the HTML text, never an erased description', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(CHANGED);
    feed.get(CHANGED).descriptionPlain = '\u0000';
    feed.get(CHANGED).descriptionHtml = '<p>Text that only the HTML carries.</p>';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });
    const after = await posting(CHANGED);
    expect(after.desc_excerpt).toBe('Text that only the HTML carries.');
    expect(after.desc_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(after.desc_hash).not.toBe(before.desc_hash);
  });

  test('D8b-1: a surrogate-only plain text with an HTML twin stores the HTML text and the row stays visible', async () => {
    const feed = new Feed();
    feed.get(CHANGED).descriptionPlain = null;
    feed.get(CHANGED).descriptionHtml = '<p>Text that only the HTML carries.</p>';
    await poll(feed, { hours: 0 });
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
    const before = await posting(CHANGED);
    expect(before.desc_excerpt).toBe('Text that only the HTML carries.');

    feed.get(CHANGED).descriptionPlain = '\ud800';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });
    const after = await posting(CHANGED);
    expect(after.desc_excerpt).toBe('Text that only the HTML carries.');
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.input_hash).toBe(before.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('an empty board right after a board of 6 is suspect, not a mass closure', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const postingsBefore = JSON.stringify(await postingRows());
    feed.override = text(fixture('synthetic-empty.json'));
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
  const CASES: ReadonlyArray<readonly [string, string, string | null]> = [
    ['the epoch (0)', '1970-01-01T00:00:00.000+00:00', '1970-01-01T00:00:00.000Z'],
    ['the last millisecond of year 9999 (more than one day ahead of the observation clock: no date, backlog 255 e)', '9999-12-31T23:59:59.999+00:00', null],
    ['an offset: 08:47+02:00 is 06:47Z', '2026-12-19T08:47:34.000+02:00', '2026-12-19T06:47:34.000Z'],
    ['an offset into 1970 from the evening before', '1969-12-31T23:30:00.000-00:30', '1970-01-01T00:00:00.000Z'],
  ];

  test.each(CASES)('%s commits at its exact instant, and the replay changes nothing', async (_name, publishedAt, expected) => {
    const feed = new Feed();
    feed.get(LONDON).publishedAt = publishedAt;
    const first = await poll(feed, { hours: 0 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 6 } });
    expect(iso((await posting(LONDON)).ats_posted_at)).toBe(expected);
    const before = await postingRows();
    await poll(feed, { hours: 2 });
    for (const [index, row] of (await postingRows()).entries()) expect(stable(row)).toEqual(stable(before[index]));
  });

  test('a board whose first poll holds the first extended year fails in parse and writes no posting at all', async () => {
    const feed = new Feed();
    feed.get(LONDON).publishedAt = '10000-01-01T00:00:00.000+00:00';
    const polled = await poll(feed, { hours: 0 });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(committedOf(polled)).toMatchObject({ outcome: 'failed' });
    expect(await postingRows()).toEqual([]);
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
