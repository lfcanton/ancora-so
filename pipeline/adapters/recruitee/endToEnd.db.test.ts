// Row D8c: the Recruitee adapter (with fakeFetch and a CONTROLLED clock) feeds the REAL loadKnownPostings,
// validatePostings, classifyFetch, normalizePosting and commitObservation on a REAL local PostgreSQL
// (npm run test:db), poll after poll, and the tests look at the rows: the first poll inserts the postings with their
// department, workplace, employment type, location and canonical salary text; a replay of the same feed changes
// nothing but last_seen_at (AC-P1); an edited description, a changed department, work mode or salary changes the input
// hash; a posting that disappears takes a miss, closes and returns; a repost under a new id is a new posting; an offer
// that is not `published`, or whose `close_at` passes between two polls, is ABSENT (never inserted, never counted; a
// stored one takes a miss, goes missing, closes); a 404 and a malformed body commit no posting change (AC-F3); a replayed
// poll_id is already applied. Tables of cases in data; every instant is a fixed value; no wall clock, no timer, no network.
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
import { HOST, boardUrl, recruiteeOffer, rig, text } from './testing/support.ts';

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
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'aaff', 'aaff.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'recruitee', 'aaff', $1, 'active', '2026-12-01T00:00:00Z')`, [HOST]);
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
// the feed: the 6 real offers, editable
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const REAL = (JSON.parse(fixture('real-board.json')) as { offers: Row[] }).offers;
const IDS = REAL.map((offer) => String(offer.id));
const [JURIST, FACTURATIE, OPEN, STAGE, SUPPORT, KENNISMAKEN] = IDS;
const CHANGED = STAGE; // the offer the feed edits

/** The mutable feed of one board: change it between polls like the ATS would. */
class Feed {
  offers: Row[] = structuredClone(REAL);
  /** When set, the board URL answers this instead of the offers. */
  override: FakeRoute | null = null;
  get(id: string): Row {
    return this.offers.find((offer) => String(offer.id) === id) as Row;
  }
  remove(id: string): Row {
    const removed = this.get(id);
    this.offers = this.offers.filter((offer) => String(offer.id) !== id);
    return removed;
  }
  add(offer: Row): void {
    this.offers.push(offer);
  }
  routes(): Record<string, FakeRoute> {
    return { [boardUrl()]: this.override ?? text(JSON.stringify({ offers: this.offers })) };
  }
}

// ---------------------------------------------------------------------------------------
// the poll, the way D15a will run it (the adapter's clock is the poll's instant)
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

/** Everything D15a does for one board: known map, adapter (clock = the poll's instant), classifier, validation, normalisation, commit. */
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
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['NL'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

const sorted = (ids: readonly string[]) => [...ids].sort();
const ALL_IDS = sorted(IDS);
/** A row without the one column an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));
const BOARD_URL = boardUrl();
const JSON_OK = { 'content-type': 'application/json' };
/** The captured 404 of a missing board: the type, the server and a request id (D8c-9). */
const NOT_FOUND_HEADERS = { 'content-type': 'application/json; charset=utf-8', server: 'Cowboy', 'x-request-id': 'GPOmiye9_oqRx_gCQ4rE' };

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board', () => {
  test('1 request, 6 postings inserted with department, work mode, employment type, location, canonical salary text, description and the exact posting time', async () => {
    const polled = await poll(new Feed(), { hours: 0 });
    expect(polled.requests).toEqual([BOARD_URL]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 6, counts: { opened: 6 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(ALL_IDS);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0, ats_revision: null, team_raw: null });
      expect(row.ats_posted_at).toBeInstanceOf(Date);
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(row.employment_type_raw).not.toBeNull();
    }
    expect(await posting(JURIST)).toMatchObject({
      title_raw: 'Jurist Corporate Finance / Familiebedrijfsoverdrachten',
      department_raw: 'Corporate Finance',
      workplace_raw: 'hybrid',
      employment_type_raw: 'fulltime_permanent',
      // Four places: the stored location is their names joined by " | " (the shared rule), not the feed's single text.
      location_raw: 'Eindhoven | Breda | Tilburg | Den Bosch',
      // min 5086 and max 8476 with a NULL period: not a salary, so nothing is stored (never presented as monthly or yearly).
      salary_raw: null,
      url: 'https://aaff.recruitee.com/o/jurist-corporate-finance-familiebedrijfsoverdrachten',
      apply_url: 'https://aaff.recruitee.com/o/jurist-corporate-finance-familiebedrijfsoverdrachten/c/new',
    });
    expect(String((await posting(JURIST)).desc_excerpt).startsWith('Werken bij aaff betekent werken bij')).toBe(true);
    expect(iso((await posting(JURIST)).ats_posted_at)).toBe('2026-03-31T12:18:45.000Z');
    // A monthly range: the core renders its canonical text from the structured pay (the feed has no text of its own).
    expect(await posting(FACTURATIE)).toMatchObject({ salary_raw: '2655-4140 EUR /month', location_raw: 'Nijverdal | Groningen', workplace_raw: 'hybrid' });
    // The three work-mode flags disagree for the internship (hybrid AND on_site): not stated, never a pick.
    expect(await posting(STAGE)).toMatchObject({ workplace_raw: null, employment_type_raw: 'internship', salary_raw: '900 EUR /month', location_raw: 'Boxmeer, Noord-Brabant, Nederland' });
    // An open application: no department, no salary, on site, one place whose city is "Nederland" (the feed's own quirk, kept).
    expect(await posting(OPEN)).toMatchObject({ title_raw: 'Open sollicitatie algemeen', department_raw: null, salary_raw: null, workplace_raw: 'on_site', location_raw: 'Nederland, Gelderland, Nederland' });
    expect(await board()).toMatchObject({ last_job_count: 6, consecutive_failures: 0 });
    // Recruitee's `updated_at` is not used: nothing is "known", so the next poll sends a full body again.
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

  test('a moving updated_at (or any key the mapping does not read) changes nothing: the stamp is not used', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await postingRows();
    for (const offer of feed.offers) Object.assign(offer, { updated_at: '2026-12-22 09:00:00 UTC', position: 1, tags: ['changed'], city: 'Elsewhere' });
    await poll(feed, { hours: 2 });
    for (const [index, row] of (await postingRows()).entries()) expect(stable(row)).toEqual(stable(before[index]));
  });
});

describe('poll 3: an offer edited', () => {
  test('an edited description changes desc_hash and input_hash of that row only, rewrites its excerpt, and hides it until it is classified again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    const before = await postingRows();

    feed.get(CHANGED).description = '<p>A brand new description for the edited role.</p>';
    const polled = await poll(feed, { hours: 4 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });

    const after = await postingRows();
    for (const [index, row] of after.entries()) {
      if (row.external_id === CHANGED) {
        expect(String(row.desc_excerpt).startsWith('A brand new description for the edited role.')).toBe(true);
        expect(row.desc_hash).not.toBe(before[index].desc_hash);
        expect(row.input_hash).not.toBe(before[index].input_hash);
        expect(row.department_raw).toBe(before[index].department_raw);
      } else {
        expect(stable(row)).toEqual(stable(before[index]));
      }
    }
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== CHANGED)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('requirements that appear are added to the description (a blank line between the parts): desc_hash changes', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(CHANGED);
    feed.get(CHANGED).requirements = '<ul><li>MBO</li></ul>';
    await poll(feed, { hours: 2 });
    const after = await posting(CHANGED);
    expect(after.desc_hash).not.toBe(before.desc_hash);
    expect(String(after.desc_excerpt)).toContain('\n\n- MBO');
    expect(String(after.desc_excerpt).startsWith(String(before.desc_excerpt).slice(0, 40))).toBe(true);
  });

  test('a changed department changes input_hash and writes department_raw', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(FACTURATIE);
    feed.get(FACTURATIE).department = 'Support';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });
    const after = await posting(FACTURATIE);
    expect(after).toMatchObject({ department_raw: 'Support' });
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== FACTURATIE)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a department that goes away (null) writes NULL and changes the hash', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(KENNISMAKEN);
    feed.get(KENNISMAKEN).department = null;
    await poll(feed, { hours: 2 });
    const after = await posting(KENNISMAKEN);
    expect(after.department_raw).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
  });

  test('a changed salary changes the canonical salary text, so it changes input_hash (the structured salary is validated, not stored)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(FACTURATIE);
    expect(before.salary_raw).toBe('2655-4140 EUR /month');

    Object.assign(feed.get(FACTURATIE).salary as Row, { min: '2800', max: '4300' });
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });

    const after = await posting(FACTURATIE);
    expect(after.salary_raw).toBe('2800-4300 EUR /month');
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== FACTURATIE)));
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a salary whose period is filled in (null to month) starts to exist; one whose period goes away stops existing: both change the hash', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(JURIST);
    expect(before.salary_raw).toBeNull();
    (feed.get(JURIST).salary as Row).period = 'month';
    await poll(feed, { hours: 2 });
    const monthly = await posting(JURIST);
    expect(monthly.salary_raw).toBe('5086-8476 EUR /month');
    expect(monthly.input_hash).not.toBe(before.input_hash);
    (feed.get(JURIST).salary as Row).period = null;
    await poll(feed, { hours: 4 });
    const again = await posting(JURIST);
    expect(again.salary_raw).toBeNull();
    expect(again.input_hash).toBe(before.input_hash);
  });

  test('a salary that goes away (salary null) writes NULL and changes the hash', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(SUPPORT);
    feed.get(SUPPORT).salary = null;
    await poll(feed, { hours: 2 });
    const after = await posting(SUPPORT);
    expect(after.salary_raw).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
  });

  test('the work mode is read from the three flags together: one true is a mode, two true is NULL, and the hash follows', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(SUPPORT);
    expect(before.workplace_raw).toBe('hybrid');
    Object.assign(feed.get(SUPPORT), { remote: true, hybrid: false, on_site: false });
    await poll(feed, { hours: 2 });
    const remote = await posting(SUPPORT);
    expect(remote.workplace_raw).toBe('remote');
    expect(remote.input_hash).not.toBe(before.input_hash);
    Object.assign(feed.get(SUPPORT), { remote: true, hybrid: true });
    await poll(feed, { hours: 4 });
    const several = await posting(SUPPORT);
    expect(several.workplace_raw).toBeNull();
    expect(several.input_hash).not.toBe(remote.input_hash);
  });

  test('a new place on a one-place offer rewrites location_raw to the joined names and changes the hash', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(SUPPORT);
    expect(before.location_raw).toBe('Wageningen, Gelderland, Nederland');
    (feed.get(SUPPORT).locations as Row[]).push({ id: 7, name: 'Ede' });
    await poll(feed, { hours: 2 });
    const after = await posting(SUPPORT);
    expect(after.location_raw).toBe('Wageningen | Ede');
    expect(after.input_hash).not.toBe(before.input_hash);
  });
});

describe('an offer disappears and comes back', () => {
  test('missing at the first absence, closed with no description at the second, refilled in full when it returns', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(KENNISMAKEN);
    const before = await posting(KENNISMAKEN);

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(KENNISMAKEN)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(KENNISMAKEN)).desc_excerpt).toBe(before.desc_excerpt);

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(KENNISMAKEN)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect(iso((await posting(KENNISMAKEN)).closed_at)).toBe(at(4).toISOString());

    feed.add(removed);
    const back = await poll(feed, { hours: 6 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(KENNISMAKEN);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash, department_raw: before.department_raw });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
    expect(reopened.desc_hash).toBe(before.desc_hash);
  });

  test('a missing (not yet closed) offer that returns is reopened with its description intact', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(JURIST);
    await poll(feed, { hours: 2 });
    expect((await posting(JURIST)).lifecycle).toBe('missing');
    feed.add(removed);
    await poll(feed, { hours: 4 });
    expect(await posting(JURIST)).toMatchObject({ lifecycle: 'open', miss_count: 0 });
    expect((await posting(JURIST)).desc_excerpt).not.toBeNull();
  });
});

describe('AC-P1: a repost under a new id', () => {
  test('the old id takes its misses and closes; the new id is a new posting with its own description', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const reposted = feed.remove(JURIST);
    const newId = 2_999_999;
    feed.add({ ...reposted, id: newId, careers_url: `https://aaff.recruitee.com/o/jurist-${newId}`, careers_apply_url: `https://aaff.recruitee.com/o/jurist-${newId}/c/new` });

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 1, counts: { opened: 1, missing: 1 } } });
    expect(await posting(JURIST)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await posting(String(newId))).toMatchObject({ lifecycle: 'open', title_raw: 'Jurist Corporate Finance / Familiebedrijfsoverdrachten', department_raw: 'Corporate Finance' });
    expect((await posting(String(newId))).id).not.toBe((await posting(JURIST)).id);
    expect((await posting(String(newId))).desc_excerpt).not.toBeNull();
    expect(await board()).toMatchObject({ last_job_count: 6 });

    await poll(feed, { hours: 4 });
    expect(await posting(JURIST)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
    expect(await posting(String(newId))).toMatchObject({ lifecycle: 'open' });
  });
});

describe('listed: false (status not published): the offer is ABSENT, never inserted, never counted, never visible', () => {
  test('a new archived offer in the feed is not inserted and not counted: the board keeps 6, the rows keep 6, the classifier counts 6', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const extra = { ...structuredClone(REAL[0]), id: 2_999_998, status: 'archived', title: 'Hidden role' };
    feed.add(extra);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.postings).toHaveLength(7);
    expect(polled.input.postings.filter((candidate) => !candidate.listed).map((candidate) => candidate.externalId)).toEqual([String(extra.id)]);
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', count: 6 });
    expect(committedOf(polled)).toMatchObject({ lifecycle: { inserted: 0, counts: { opened: 0 } } });
    expect(await posting(String(extra.id))).toBeUndefined();
    expect(await postingRows()).toHaveLength(6);
    expect(await board()).toMatchObject({ last_job_count: 6 });
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a first poll with an archived offer among the published ones inserts only the published ones', async () => {
    const feed = new Feed();
    feed.get(SUPPORT).status = 'archived';
    const polled = await poll(feed, { hours: 0 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 5, counts: { opened: 5 } } });
    expect((await postingRows()).map((row) => row.external_id)).toEqual(sorted(IDS.filter((id) => id !== SUPPORT)));
    expect(await board()).toMatchObject({ last_job_count: 5 });
  });

  test('a stored open offer that turns archived is absent like a removed one: missing, then closed with no description; its edited text is never written; it returns when published again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(SUPPORT);

    feed.get(SUPPORT).status = 'archived';
    feed.get(SUPPORT).title = 'Edited while archived';
    feed.get(SUPPORT).description = '<p>Edited text that must never be stored.</p>';
    const first = await poll(feed, { hours: 2 });
    expect(first.input.classification).toMatchObject({ outcome: 'healthy', count: 5 });
    expect(committedOf(first)).toMatchObject({ lifecycle: { counts: { missing: 1 } } });
    const missing = await posting(SUPPORT);
    expect(missing).toMatchObject({ lifecycle: 'missing', miss_count: 1, title_raw: before.title_raw, desc_hash: before.desc_hash, input_hash: before.input_hash });
    expect(await board()).toMatchObject({ last_job_count: 5 });

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(SUPPORT)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null, desc_hash: null, title_raw: before.title_raw });
    await classifyAll();
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== SUPPORT)));

    feed.get(SUPPORT).status = 'published';
    feed.get(SUPPORT).title = before.title_raw as string;
    feed.get(SUPPORT).description = (REAL[4] as Row).description;
    const back = await poll(feed, { hours: 6 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    expect(await posting(SUPPORT)).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, input_hash: before.input_hash, desc_hash: before.desc_hash });
    expect(await board()).toMatchObject({ last_job_count: 6 });
  });

  test('every offer turning archived at once is a board of count 0 right after a board of 6: suspect, nothing closes', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = JSON.stringify(await postingRows());
    for (const offer of feed.offers) offer.status = 'archived';
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false });
    expect(JSON.stringify(await postingRows())).toBe(before);
  });
});

describe('close_at (the freshness rule): an offer whose closing time has come is ABSENT, and a closing time we cannot read hides it', () => {
  // The poll's instant is `at(hours)`: 2026-12-22 10:00:00 UTC + hours. An offer closing at 13:00:00 is listed at 12:00 and not at 14:00.
  const CLOSES = '2026-12-22 13:00:00 UTC';

  test('a stored offer whose close_at passes between two polls: listed (counted, visible) before, then absent: missing (already off the page), then closed with no description; the text of its last poll stays until it closes', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(OPEN);
    feed.get(OPEN).close_at = CLOSES;

    // 12:00 UTC: the closing time is in the future. Listed, counted, nothing but last_seen_at moves; the hash is the same (close_at is not part of the row).
    const early = await poll(feed, { hours: 2 });
    expect(early.input.classification).toMatchObject({ outcome: 'healthy', count: 6 });
    expect(early.input.postings.every((candidate) => candidate.listed)).toBe(true);
    expect(stable(await posting(OPEN))).toEqual(stable(before));
    expect(await visibleIds()).toEqual(ALL_IDS);

    // 13:00:00 UTC exactly: "at or before now" is over. Absent: the first miss, the board count drops to 5.
    const first = await poll(feed, { hours: 3 });
    expect(first.input.postings.filter((candidate) => !candidate.listed).map((candidate) => candidate.externalId)).toEqual([OPEN]);
    expect(first.input.classification).toMatchObject({ outcome: 'healthy', count: 5 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0, counts: { missing: 1 } } });
    expect(await posting(OPEN)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null, desc_hash: before.desc_hash, input_hash: before.input_hash });
    expect(await board()).toMatchObject({ last_job_count: 5 });
    expect(iso((await posting(OPEN)).last_seen_at)).toBe(at(2).toISOString());
    // `missing` is not `open`: the one visibility rule shows only open postings, so the offer is off the page at its FIRST absent poll.
    await classifyAll();
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== OPEN)));

    // The next poll: the second miss closes it and the description goes.
    const second = await poll(feed, { hours: 5 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(OPEN)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    await classifyAll();
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== OPEN)));

    // The feed takes the closing time away again (the employer re-opened the offer): the posting returns as itself.
    feed.get(OPEN).close_at = null;
    const back = await poll(feed, { hours: 7 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    expect(await posting(OPEN)).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, input_hash: before.input_hash });
  });

  test('a new offer that arrives already closed, or with a closing time we cannot read, is never inserted and never counted', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.add(recruiteeOffer(1, { close_at: '2026-12-22 09:00:00 UTC' }));
    feed.add(recruiteeOffer(2, { close_at: '31/01/2027' }));
    feed.add(recruiteeOffer(3, { close_at: '2027-02-30 09:00:00 UTC' }));
    feed.add(recruiteeOffer(4, { close_at: '' }));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.postings).toHaveLength(10);
    expect(polled.input.postings.filter((candidate) => !candidate.listed)).toHaveLength(4);
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', count: 6, issues: [] });
    expect(committedOf(polled)).toMatchObject({ lifecycle: { inserted: 0 } });
    expect(await postingRows()).toHaveLength(6);
    expect(await board()).toMatchObject({ last_job_count: 6 });
  });

  test('a stored offer whose close_at turns unreadable is hidden like a closed one (missing, then closed), never kept on a guess', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.get(KENNISMAKEN).close_at = 'soon';
    const first = await poll(feed, { hours: 2 });
    expect(first.input.classification).toMatchObject({ outcome: 'healthy', count: 5 });
    expect(await posting(KENNISMAKEN)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    await poll(feed, { hours: 4 });
    expect(await posting(KENNISMAKEN)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
  });

  test('a close_at in the future does not hide anything however far (year 9999): the offer stays, as every real offer (close_at null) does', async () => {
    const feed = new Feed();
    feed.get(OPEN).close_at = '9999-12-31 23:59:59 UTC';
    const polled = await poll(feed, { hours: 0 });
    expect(committedOf(polled)).toMatchObject({ lifecycle: { inserted: 6 } });
    expect(await postingRows()).toHaveLength(6);
  });

  test('every offer closing at once is a board of count 0 right after a board of 6: suspect, nothing closes (the same rule as an emptied feed)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = JSON.stringify(await postingRows());
    for (const offer of feed.offers) offer.close_at = '2026-12-22 11:00:00 UTC';
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false });
    expect(JSON.stringify(await postingRows())).toBe(before);
  });
});

describe('every offer unlisted at once follows the suspect rule (the same behaviour as Ashby, backlog 211)', () => {
  test('six visible offers all archived: they stay visible and counted through two suspect polls, take no miss, and the third poll (past the 8 h window) confirms', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    for (const offer of feed.offers) offer.status = 'archived';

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
  const withOne = (change: (offer: Row) => void): string => {
    const offers = structuredClone(REAL);
    change(offers[0]);
    return JSON.stringify({ offers });
  };
  const FAILURES: ReadonlyArray<readonly [string, FakeRoute, string, string]> = [
    ['the real 404 (definitive, but one fetch is not a closure)', { status: 404, headers: NOT_FOUND_HEADERS, body: fixture('real-board-404.json') }, 'not_found', 'not_found_definitive'],
    // D8c-9: the same type and body from something that is not the API (no `server: Cowboy`, no request id) is not a gone board.
    ['a generic proxy 404 with the real type and body but no origin headers', { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' }, body: fixture('real-board-404.json') }, 'not_found', 'not_found_unconfirmed'],
    ['a proxy 404 (HTML)', { status: 404, headers: { 'content-type': 'text/html' }, body: fixture('synthetic-generic-404.html') }, 'not_found', 'not_found_unconfirmed'],
    ['a 404 with other JSON', { status: 404, headers: NOT_FOUND_HEADERS, body: fixture('synthetic-404-other-json.json') }, 'not_found', 'not_found_unconfirmed'],
    ['a 403 with the real body (a switched-off API: UNVERIFIED, an ordinary failure for now)', { status: 403, headers: NOT_FOUND_HEADERS, body: fixture('real-board-404.json') }, 'failed', 'unexpected_status'],
    ['a 500', { status: 500 }, 'failed', 'server_error'],
    ['a 429 with Retry-After', { status: 429, headers: { 'retry-after': '300' } }, 'failed', 'rate_limited'],
    ['a malformed body (HTML under a 200)', { status: 200, body: fixture('synthetic-html-200.html') }, 'failed', 'body_malformed'],
    ['a truncated body', { status: 200, body: fixture('synthetic-truncated.json') }, 'failed', 'body_malformed'],
    ['an error object under a 200 (a schema change)', { status: 200, body: fixture('synthetic-schema-error-object-200.json') }, 'failed', 'schema_changed'],
    ['an offer without id', { status: 200, body: fixture('synthetic-schema-offer-without-id.json') }, 'failed', 'schema_changed'],
    ['an id that is a string', { status: 200, body: fixture('synthetic-schema-id-string.json') }, 'failed', 'schema_changed'],
    // D8a-3: a partial body is no body. A valid 5-offer board under a stored board of 6 would otherwise miss the sixth.
    ['206 Partial Content with a Content-Range and a valid 5-offer board', { status: 206, headers: { 'content-type': 'application/json', 'content-range': 'items 0-4/6' }, body: JSON.stringify({ offers: REAL.slice(0, 5) }) }, 'failed', 'unexpected_status'],
    ['203 Non-Authoritative with the whole board', { status: 203, headers: JSON_OK, body: JSON.stringify({ offers: REAL }) }, 'failed', 'unexpected_status'],
    // D8a-2: `null` for a list member is a feed change, never an erased list.
    ['the same feed with a null place on one offer', { status: 200, headers: JSON_OK, body: withOne((offer) => (offer.locations = [null])) }, 'failed', 'schema_changed'],
    // D8b-1: both description sources omitted is a feed fault, never an erased description.
    ['the same feed with BOTH description sources absent on one offer', { status: 200, headers: JSON_OK, body: withOne((offer) => (delete offer.description, delete offer.requirements)) }, 'failed', 'schema_changed'],
    ['the same feed with BOTH description sources null on one offer', { status: 200, headers: JSON_OK, body: withOne((offer) => ((offer.description = null), (offer.requirements = null))) }, 'failed', 'schema_changed'],
    ['published_at in ISO form', { status: 200, headers: JSON_OK, body: withOne((offer) => (offer.published_at = '2026-12-19T06:47:34Z')) }, 'failed', 'schema_changed'],
    ['published_at an impossible date', { status: 200, headers: JSON_OK, body: withOne((offer) => (offer.published_at = '2026-02-30 06:47:34 UTC')) }, 'failed', 'schema_changed'],
    // D8a-4: the first instant of year 10000 never reaches Postgres (no SQLSTATE 22009 rollback): it fails in parse.
    ['published_at at the first second of year 10000', { status: 200, headers: JSON_OK, body: withOne((offer) => (offer.published_at = '10000-01-01 00:00:00 UTC')) }, 'failed', 'schema_changed'],
    ['published_at before the epoch', { status: 200, headers: JSON_OK, body: withOne((offer) => (offer.published_at = '1969-12-31 23:59:59 UTC')) }, 'failed', 'schema_changed'],
    // D8a-5: a 1 MB title is not scanned and fails validation, the whole board.
    ['an offer with a 1,000,000-character title of separators', { status: 200, headers: JSON_OK, body: withOne((offer) => (offer.title = `A${'-'.repeat(1_000_000)}B`)) }, 'failed', 'validation_failed'],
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

  test('D8a-3: the same 206 twice in a row never moves the sixth offer to missing, then closed (no miss applied)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.override = { status: 206, headers: { 'content-type': 'application/json', 'content-range': 'items 0-4/6' }, body: JSON.stringify({ offers: REAL.slice(0, 5) }) };
    const before = JSON.stringify(await postingRows());
    for (const hours of [2, 4]) {
      const polled = await poll(feed, { hours });
      expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false });
      expect(polled.input.postings).toEqual([]);
    }
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
  });

  test('a healthy poll, then the same feed with `locations: null` is healthy: null means no places listed (decision 2), the single location text is stored again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(JURIST);
    expect(before.location_raw).toBe('Eindhoven | Breda | Tilburg | Den Bosch');
    feed.get(JURIST).locations = null;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', count: 6, issues: [] });
    const after = await posting(JURIST);
    expect(after.location_raw).toBe('Eindhoven, Noord-Brabant, Nederland');
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.desc_excerpt).toBe(before.desc_excerpt);
  });

  test('D8b-1: a healthy poll, then the same feed with both description sources absent: schema_changed, nothing committed, description, hashes and visibility untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    const beforeRow = await posting(CHANGED);
    expect(beforeRow.desc_excerpt).not.toBeNull();
    delete feed.get(CHANGED).description;
    delete feed.get(CHANGED).requirements;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^offers\[\d+\]\.description and offers\[\d+\]\.requirements are both absent or null$/) } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before));
    const afterRow = await posting(CHANGED);
    expect(afterRow.desc_excerpt).toBe(beforeRow.desc_excerpt);
    expect(afterRow.desc_hash).toBe(beforeRow.desc_hash);
    expect(afterRow.input_hash).toBe(beforeRow.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 6 });
  });

  test('D8b-1: the same feed with both description sources null is just as untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    feed.get(CHANGED).description = null;
    feed.get(CHANGED).requirements = null;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8b-1: an EXPLICIT empty description ("") is confirmed empty: the excerpt and hash are cleared and the row waits to be classified again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(CHANGED);
    expect(before.desc_excerpt).not.toBeNull();
    feed.get(CHANGED).description = '';
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });
    const after = await posting(CHANGED);
    expect(after.desc_excerpt).toBeNull();
    expect(after.desc_hash).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(await visibleIds()).toEqual(sorted(IDS.filter((id) => id !== CHANGED)));
  });

  test('D8c-8: a NUL inside the description is dropped and the row stays healthy and visible (no twin to fall back to: the text without the NUL is the text)', async () => {
    const feed = new Feed();
    feed.get(CHANGED).description = '<p>Text with a\u0000 NUL.</p>';
    await poll(feed, { hours: 0 });
    await classifyAll();
    expect((await posting(CHANGED)).desc_excerpt).toBe('Text with a NUL.');
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8c-3: a healthy poll, then a surrogate-only description with requirements null: schema_changed, nothing committed, description, hashes and visibility untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    const beforeRow = await posting(CHANGED);
    expect(beforeRow.desc_excerpt).not.toBeNull();
    feed.get(CHANGED).description = '\ud800';
    feed.get(CHANGED).requirements = null;
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^offers\[\d+\]\.description has text but none of it is usable/) } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before));
    const afterRow = await posting(CHANGED);
    expect(afterRow.desc_excerpt).toBe(beforeRow.desc_excerpt);
    expect(afterRow.desc_hash).toBe(beforeRow.desc_hash);
    expect(afterRow.input_hash).toBe(beforeRow.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 6 });
  });

  test('D8c-3: a surrogate-only description with valid requirements stores the requirements text only (no U+FFFD anywhere)', async () => {
    const feed = new Feed();
    feed.get(CHANGED).description = '\ud800';
    feed.get(CHANGED).requirements = '<p>Five years of design work.</p>';
    await poll(feed, { hours: 0 });
    await classifyAll();
    const row = await posting(CHANGED);
    expect(row.desc_excerpt).toBe('Five years of design work.');
    expect(String(row.desc_excerpt)).not.toContain('\uFFFD');
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8c-3: an identical description and requirements are stored once (the hash is the hash of the one text)', async () => {
    const once = new Feed();
    once.get(CHANGED).description = '<p>The same text.</p>';
    once.get(CHANGED).requirements = null;
    await poll(once, { hours: 0 });
    const single = await posting(CHANGED);

    await seedBoard();
    const twice = new Feed();
    twice.get(CHANGED).description = '<p>The same text.</p>';
    twice.get(CHANGED).requirements = '<div>The same text.</div>';
    await poll(twice, { hours: 0 });
    const doubled = await posting(CHANGED);
    expect(doubled.desc_excerpt).toBe('The same text.');
    expect(doubled.desc_hash).toBe(single.desc_hash);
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
    ['the epoch (0)', '1970-01-01 00:00:00 UTC', '1970-01-01T00:00:00.000Z'],
    ['the last second of year 9999 (more than one day ahead of the observation clock: no date, backlog 255 e)', '9999-12-31 23:59:59 UTC', null],
    ['a real value', '2026-12-21 13:20:28 UTC', '2026-12-21T13:20:28.000Z'],
    ['29 February of a past leap year', '2024-02-29 12:00:00 UTC', '2024-02-29T12:00:00.000Z'],
  ];

  test.each(CASES)('%s commits at its exact instant, and the replay changes nothing', async (_name, publishedAt, expected) => {
    const feed = new Feed();
    feed.get(JURIST).published_at = publishedAt;
    const first = await poll(feed, { hours: 0 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 6 } });
    expect(iso((await posting(JURIST)).ats_posted_at)).toBe(expected);
    const before = await postingRows();
    await poll(feed, { hours: 2 });
    for (const [index, row] of (await postingRows()).entries()) expect(stable(row)).toEqual(stable(before[index]));
  });

  test('an offer with no published_at is stored with a null posting time (never a made-up one)', async () => {
    const feed = new Feed();
    feed.get(JURIST).published_at = null;
    await poll(feed, { hours: 0 });
    expect((await posting(JURIST)).ats_posted_at).toBeNull();
  });

  test('a board whose first poll holds the first extended year fails in parse and writes no posting at all', async () => {
    const feed = new Feed();
    feed.get(JURIST).published_at = '10000-01-01 00:00:00 UTC';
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
