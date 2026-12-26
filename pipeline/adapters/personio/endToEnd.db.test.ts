// Row D8d: the Personio adapter (with fakeFetch and a CONTROLLED clock) feeds the REAL loadKnownPostings,
// validatePostings, classifyFetch, normalizePosting and commitObservation on a REAL local PostgreSQL
// (npm run test:db), poll after poll, and the tests look at the rows: the first poll inserts the 2 real positions with their
// department, employment type (type | schedule), office as location and exact creation time; a replay of the same feed changes
// nothing but last_seen_at (AC-P1); an edited section, a changed department, office or schedule changes the input hash; a
// position that disappears takes a miss, closes and returns; a repost under a new id is a new posting; a 404 and a malformed XML
// body commit no posting change (AC-F3); an empty `<workzag-jobs/>` against a stored count is suspect, not a closure; a replayed
// poll_id is already applied. Tables of cases in data; every instant is a fixed value; no wall clock, no timer, no network.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import type { FetchLike, FetchResult } from '../../core/adapter.ts';
import { classifyFetch } from '../../core/classifyFetch.ts';
import type { FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { commitObservation } from '../../commit/commitObservation.ts';
import { loadKnownPostings } from '../../commit/knownPostings.ts';
import type { CommitClient, CommitInput, CommitPool, CommitResult } from '../../commit/types.ts';
import { at, LEASE_OWNER, uuid } from '../../commit/testing/fixtures.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../../scheduling/policy.ts';
import { BOARD_URL, bytesFetch, feedOf, HOST, HTML_404_HEADERS, positionXml, rig, SLUG, xml, XML_HEADERS, type PositionSpec } from './testing/support.ts';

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
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'socialhub', 'socialhub.example')`);
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'personio', $1, $2, 'active', '2026-12-01T00:00:00Z')`, [SLUG, HOST]);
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
// the feed: the 2 real positions, editable as XML text
// ---------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const REAL_XML = fixture('real-feed.xml');
const POSITION_BLOCK = /<position>[\s\S]*?<\/position>/g;
const REAL_BLOCKS = REAL_XML.match(POSITION_BLOCK) as string[];
const IDS = ['2924629', '1467305'];
const [CONTENT, SALES] = IDS;
const ALL_IDS = [...IDS].sort();
const idOfBlock = (block: string): string => (/<id>(\d+)<\/id>/.exec(block) as RegExpExecArray)[1];

/** The mutable feed of one board: change it between polls like the ATS would. The positions are XML text. */
class Feed {
  blocks: string[];
  /** When set, the board URL answers this instead of the positions. */
  override: FakeRoute | null = null;
  /** When set, the request is answered by this `fetch` (for bodies a fake route cannot hold: raw bytes). */
  fetch: FetchLike | null = null;
  constructor(blocks: readonly string[] = REAL_BLOCKS) {
    this.blocks = [...blocks];
  }
  index(id: string): number {
    return this.blocks.findIndex((block) => idOfBlock(block) === id);
  }
  get(id: string): string {
    return this.blocks[this.index(id)];
  }
  /** Rewrites the XML of one position. The edit must change it (a replacement that finds nothing is a broken test). */
  edit(id: string, change: (block: string) => string): void {
    const before = this.get(id);
    const after = change(before);
    expect(after, `the edit of position ${id} changed nothing`).not.toBe(before);
    this.blocks[this.index(id)] = after;
  }
  remove(id: string): string {
    const removed = this.get(id);
    this.blocks = this.blocks.filter((block) => idOfBlock(block) !== id);
    return removed;
  }
  add(block: string): void {
    this.blocks.push(block);
  }
  text(): string {
    return feedOf(this.blocks);
  }
  routes(): Record<string, FakeRoute> {
    return { [BOARD_URL]: this.override ?? xml(this.text()) };
  }
}

/** A feed of generated positions (for the cases the real two cannot express). */
const generated = (...specs: PositionSpec[]): Feed => new Feed(specs.map((spec, i) => positionXml(i + 1, spec)));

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
    ...(feed.fetch === null ? {} : { fetch: feed.fetch }),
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
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['DE'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

/** A row without the one column an unchanged observation may move. */
const stable = (row: Row): Row => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));

const SECTION_TEXT = 'Dreimal im Jahr erscheint'; // the first section of the first real position

// ---------------------------------------------------------------------------------------
// the tests
// ---------------------------------------------------------------------------------------

describe('poll 1: a new board', () => {
  test('1 request, 2 postings inserted with department, employment type, office as location, description and the exact creation time', async () => {
    const polled = await poll(new Feed(), { hours: 0 });
    expect(polled.requests).toEqual([BOARD_URL]);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 2, counts: { opened: 2 } } });

    const rows = await postingRows();
    expect(rows.map((row) => row.external_id)).toEqual(ALL_IDS);
    for (const row of rows) {
      expect(row).toMatchObject({ lifecycle: 'open', miss_count: 0, ats_revision: null, team_raw: null, workplace_raw: null, salary_raw: null, location_raw: 'Ingolstadt (HQ)', employment_type_raw: 'permanent | full-time' });
      expect(row.ats_posted_at).toBeInstanceOf(Date);
      expect(row.desc_hash).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(await posting(CONTENT)).toMatchObject({
      title_raw: 'Content Redakteur*in & Social Media Manager*in',
      department_raw: 'Marketing',
      url: 'https://socialhub.jobs.personio.de/job/2924629',
      apply_url: 'https://socialhub.jobs.personio.de/job/2924629',
    });
    expect(String((await posting(CONTENT)).desc_excerpt).startsWith("Darum geht's\nWir haben ein Luxusproblem")).toBe(true);
    expect(iso((await posting(CONTENT)).ats_posted_at)).toBe('2026-12-07T16:00:37.000Z');
    expect(await posting(SALES)).toMatchObject({ title_raw: 'Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)', department_raw: 'Sales' });
    expect(iso((await posting(SALES)).ats_posted_at)).toBe('2024-03-15T10:38:14.000Z');
    expect(await board()).toMatchObject({ last_job_count: 2, consecutive_failures: 0 });
    // Personio has no change stamp: nothing is "known", so the next poll sends a full body again.
    expect((await loadKnownPostings(pool, 1)).size).toBe(0);
  });
});

describe('poll 2: the same feed again (AC-P1: a replay of the same feed changes nothing)', () => {
  test('a full snapshot of the table: only last_seen_at moves; both stay visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    expect(await visibleIds()).toEqual(ALL_IDS);

    const polled = await poll(feed, { hours: 2 });
    expect(polled.requests).toEqual([BOARD_URL]);
    expect(polled.input.unchanged).toEqual([]);
    expect(polled.input.postings).toHaveLength(2);
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 0, counts: { opened: 0, missing: 0, closed: 0, reopened: 0 } } });

    const after = await postingRows();
    expect(after).toHaveLength(2);
    for (const [index, row] of after.entries()) {
      expect(stable(row)).toEqual(stable(before[index]));
      expect(iso(row.last_seen_at)).toBe(at(2).toISOString());
      expect(iso(before[index].last_seen_at)).toBe(at(0).toISOString());
    }
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 2, consecutive_failures: 0 });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(2).toISOString());
  });

  test('keys the mapping does not read (keywords, seniority, yearsOfExperience, occupation, additionalOffices, subcompany) change nothing', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await postingRows();
    for (const id of IDS) {
      feed.edit(id, (block) => block.replace(/<keywords>[\s\S]*?<\/keywords>/, '<keywords>changed</keywords>').replace('<seniority>experienced</seniority>', '<seniority>entry</seniority>').replace('<yearsOfExperience>2-5</yearsOfExperience>', '<yearsOfExperience>5-10</yearsOfExperience>').replace('</position>', '<subcompany>Other GmbH</subcompany><additionalOffices><office>Hamburg</office></additionalOffices></position>'));
    }
    await poll(feed, { hours: 2 });
    for (const [index, row] of (await postingRows()).entries()) expect(stable(row)).toEqual(stable(before[index]));
  });

  test('a different XML layout of the same feed (CRLF line ends, another indentation, a BOM) changes nothing', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await postingRows();
    feed.fetch = bytesFetch(new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(feed.text().replaceAll('\n', '\r\n').replaceAll('    <', '\t<'))]));
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });
    for (const [index, row] of (await postingRows()).entries()) expect(stable(row)).toEqual(stable(before[index]));
  });
});

describe('poll 3: a position edited', () => {
  test('an edited section changes desc_hash and input_hash of that row only, rewrites its excerpt, and hides it until it is classified again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    await poll(feed, { hours: 2 });
    const before = await postingRows();

    feed.edit(CONTENT, (block) => block.replace(SECTION_TEXT, 'Viermal im Jahr erscheint'));
    const polled = await poll(feed, { hours: 4 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });

    const after = await postingRows();
    for (const [index, row] of after.entries()) {
      if (row.external_id === CONTENT) {
        expect(String(row.desc_excerpt)).toContain('Viermal im Jahr erscheint');
        expect(row.desc_hash).not.toBe(before[index].desc_hash);
        expect(row.input_hash).not.toBe(before[index].input_hash);
        expect(row.department_raw).toBe(before[index].department_raw);
      } else {
        expect(stable(row)).toEqual(stable(before[index]));
      }
    }
    expect(await visibleIds()).toEqual([SALES]);
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('an edit of the combined twin only (the sections untouched) changes nothing: the twin is not read when the sections have text', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(CONTENT);
    feed.edit(CONTENT, (block) => {
      const at = block.indexOf('<jobDescriptionCombined>');
      return block.slice(0, at) + block.slice(at).replace('Dreimal im Jahr', 'Zweimal im Jahr');
    });
    await poll(feed, { hours: 2 });
    const after = await posting(CONTENT);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(after.input_hash).toBe(before.input_hash);
  });

  test('a changed department changes input_hash and writes department_raw', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(SALES);
    feed.edit(SALES, (block) => block.replace('<department>Sales</department>', '<department>Revenue</department>'));
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy' });
    const after = await posting(SALES);
    expect(after).toMatchObject({ department_raw: 'Revenue' });
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(after.desc_hash).toBe(before.desc_hash);
    expect(await visibleIds()).toEqual([CONTENT]);
    await classifyAll();
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('a department that goes away (the element removed) writes NULL and changes the hash', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(SALES);
    feed.edit(SALES, (block) => block.replace('<department>Sales</department>', ''));
    await poll(feed, { hours: 2 });
    const after = await posting(SALES);
    expect(after.department_raw).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
  });

  test('a changed office rewrites location_raw and changes the hash; an office that goes away writes NULL', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(CONTENT);
    feed.edit(CONTENT, (block) => block.replace('<office>Ingolstadt (HQ)</office>', '<office>Berlin</office>'));
    await poll(feed, { hours: 2 });
    const moved = await posting(CONTENT);
    expect(moved.location_raw).toBe('Berlin');
    expect(moved.input_hash).not.toBe(before.input_hash);
    feed.edit(CONTENT, (block) => block.replace('<office>Berlin</office>', '<office/>'));
    await poll(feed, { hours: 4 });
    const none = await posting(CONTENT);
    expect(none.location_raw).toBeNull();
    expect(none.input_hash).not.toBe(moved.input_hash);
  });

  test('a changed schedule (or employment type) rewrites employment_type_raw and changes the hash; with both gone it is NULL', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const before = await posting(SALES);
    expect(before.employment_type_raw).toBe('permanent | full-time');
    feed.edit(SALES, (block) => block.replace('<schedule>full-time</schedule>', '<schedule>part-time</schedule>'));
    await poll(feed, { hours: 2 });
    const part = await posting(SALES);
    expect(part.employment_type_raw).toBe('permanent | part-time');
    expect(part.input_hash).not.toBe(before.input_hash);
    feed.edit(SALES, (block) => block.replace('<employmentType>permanent</employmentType>', '').replace('<schedule>part-time</schedule>', ''));
    await poll(feed, { hours: 4 });
    expect((await posting(SALES)).employment_type_raw).toBeNull();
  });

  test('a changed title rewrites title_raw verbatim (a leading and a trailing space stay)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.edit(SALES, (block) => block.replace('<name>Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)</name>', '<name> Sales Manager (m/w/d) </name>'));
    await poll(feed, { hours: 2 });
    expect(await posting(SALES)).toMatchObject({ title_raw: ' Sales Manager (m/w/d) ' });
  });

  test('a literal &amp;lt; inside CDATA is stored as &lt; (htmlToText once: no double decoding reaches Postgres)', async () => {
    const feed = new Feed(readFileSync(new URL('./fixtures/synthetic-cdata-escaped-lt.xml', import.meta.url), 'utf8').match(POSITION_BLOCK) as string[]);
    await poll(feed, { hours: 0 });
    expect((await posting('111')).desc_excerpt).toBe('Code\nUse &lt;b&gt; for bold &amp; more.');
  });
});

describe('a position disappears and comes back', () => {
  test('missing at the first absence, closed with no description at the second, refilled in full when it returns', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(SALES);
    const before = await posting(SALES);

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { counts: { missing: 1 } } });
    expect(await posting(SALES)).toMatchObject({ lifecycle: 'missing', miss_count: 1, closed_at: null });
    expect((await posting(SALES)).desc_excerpt).toBe(before.desc_excerpt);

    const second = await poll(feed, { hours: 4 });
    expect(committedOf(second)).toMatchObject({ lifecycle: { counts: { closed: 1 } } });
    expect(await posting(SALES)).toMatchObject({ lifecycle: 'closed', miss_count: 2, desc_excerpt: null, desc_hash: null });
    expect(iso((await posting(SALES)).closed_at)).toBe(at(4).toISOString());

    feed.add(removed);
    const back = await poll(feed, { hours: 6 });
    expect(committedOf(back)).toMatchObject({ lifecycle: { counts: { reopened: 1 } } });
    const reopened = await posting(SALES);
    expect(reopened).toMatchObject({ id: before.id, lifecycle: 'open', miss_count: 0, closed_at: null, input_hash: before.input_hash, department_raw: before.department_raw });
    expect(reopened.desc_excerpt).toBe(before.desc_excerpt);
    expect(reopened.desc_hash).toBe(before.desc_hash);
  });

  test('a missing (not yet closed) position that returns is reopened with its description intact', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const removed = feed.remove(CONTENT);
    await poll(feed, { hours: 2 });
    expect((await posting(CONTENT)).lifecycle).toBe('missing');
    feed.add(removed);
    await poll(feed, { hours: 4 });
    expect(await posting(CONTENT)).toMatchObject({ lifecycle: 'open', miss_count: 0 });
    expect((await posting(CONTENT)).desc_excerpt).not.toBeNull();
  });
});

describe('AC-P1: a repost under a new id', () => {
  test('the old id takes its misses and closes; the new id is a new posting with its own description', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    const reposted = feed.remove(SALES);
    const newId = '2999999';
    feed.add(reposted.replace(`<id>${SALES}</id>`, `<id>${newId}</id>`).replace(`/job/${SALES}`, `/job/${newId}`));

    const first = await poll(feed, { hours: 2 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 1, counts: { opened: 1, missing: 1 } } });
    expect(await posting(SALES)).toMatchObject({ lifecycle: 'missing', miss_count: 1 });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open', title_raw: 'Sales Manager B2B SaaS (m/w/d) (Remote/Homeoffice)', department_raw: 'Sales', url: `https://socialhub.jobs.personio.de/job/${newId}` });
    expect((await posting(newId)).id).not.toBe((await posting(SALES)).id);
    expect((await posting(newId)).desc_excerpt).not.toBeNull();
    expect(await board()).toMatchObject({ last_job_count: 2 });

    await poll(feed, { hours: 4 });
    expect(await posting(SALES)).toMatchObject({ lifecycle: 'closed', desc_excerpt: null });
    expect(await posting(newId)).toMatchObject({ lifecycle: 'open' });
  });
});

describe('an empty feed against a stored count is suspect, not a closure', () => {
  test.each([
    ['<workzag-jobs/>', 'synthetic-empty-selfclosing.xml'],
    ['<workzag-jobs></workzag-jobs>', 'synthetic-empty-pair.xml'],
  ])('%s right after a board of 2: suspect, nothing is touched, both stay visible and counted', async (_name, file) => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const postingsBefore = JSON.stringify(await postingRows());
    feed.override = xml(fixture(file));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    expect(committedOf(polled)).toMatchObject({ outcome: 'suspect', acceptedSuspect: false });
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 2 });
  });

  test('a board that is empty from its first poll is healthy with count 0 (nothing stored to protect)', async () => {
    const feed = new Feed();
    feed.override = xml(fixture('synthetic-empty-selfclosing.xml'));
    const polled = await poll(feed, { hours: 0 });
    expect(polled.input.classification).toMatchObject({ outcome: 'healthy', count: 0 });
    expect(await postingRows()).toEqual([]);
  });
});

describe('AC-F3: a failing board commits nothing but the fetch row', () => {
  const withReal = (change: (blocks: string[]) => void): string => {
    const blocks = [...REAL_BLOCKS];
    change(blocks);
    return feedOf(blocks);
  };
  const withFirst = (change: (block: string) => string): string => withReal((blocks) => (blocks[0] = change(blocks[0])));
  const html404 = (headers: Record<string, string>, body = fixture('real-board-404.html')): FakeRoute => ({ status: 404, headers, body });

  interface Failure {
    readonly name: string;
    readonly route?: FakeRoute;
    readonly fetch?: FetchLike;
    readonly outcome: string;
    readonly reason: string;
  }
  const FAILURES: readonly Failure[] = [
    { name: 'the real 404 (definitive, but one fetch is not a closure)', route: html404(HTML_404_HEADERS), outcome: 'not_found', reason: 'not_found_definitive' },
    // The same type and page from something that is not Personio (no CSP naming personio.de) is not a gone board.
    { name: 'a generic proxy 404 with the real type and page but no origin header', route: html404({ 'content-type': 'text/html; charset=utf-8' }), outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a proxy 404 (another HTML page)', route: html404(HTML_404_HEADERS, fixture('synthetic-generic-404.html')), outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 as JSON', route: { status: 404, headers: { 'content-type': 'application/json' }, body: fixture('synthetic-404.json') }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 403 with the real page (a switched-off feed: UNVERIFIED, an ordinary failure for now)', route: { ...html404(HTML_404_HEADERS), status: 403 }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 500', route: { status: 500 }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 429 with Retry-After', route: { status: 429, headers: { 'retry-after': '300' } }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a malformed body (HTML under a 200)', route: { status: 200, headers: { 'content-type': 'text/html' }, body: fixture('synthetic-html-200.html') }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as text/html', route: { status: 200, headers: { 'content-type': 'text/html' }, body: REAL_XML }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a truncated XML body', route: xml(fixture('synthetic-truncated.xml')), outcome: 'failed', reason: 'body_malformed' },
    { name: 'a DOCTYPE with internal entities', route: xml(fixture('synthetic-doctype-entities.xml')), outcome: 'failed', reason: 'body_malformed' },
    { name: 'an undefined entity (&nbsp;)', route: xml(fixture('synthetic-nbsp.xml')), outcome: 'failed', reason: 'body_malformed' },
    { name: 'bytes that are not valid UTF-8', fetch: bytesFetch(new Uint8Array([...new TextEncoder().encode('<workzag-jobs><position><name>K'), 0xf6, ...new TextEncoder().encode('</name></position></workzag-jobs>')])), outcome: 'failed', reason: 'body_malformed' },
    { name: 'a well-formed XML document with another root', route: xml(fixture('synthetic-wrong-root.xml')), outcome: 'failed', reason: 'schema_changed' },
    { name: 'a position without id', route: xml(withFirst((block) => block.replace(/<id>\d+<\/id>/, ''))), outcome: 'failed', reason: 'schema_changed' },
    { name: 'an id that is not digits', route: xml(withFirst((block) => block.replace(/<id>\d+<\/id>/, '<id>12x</id>'))), outcome: 'failed', reason: 'schema_changed' },
    { name: 'a repeated id', route: xml(withReal((blocks) => (blocks[1] = blocks[1].replace(/<id>\d+<\/id>/, `<id>${CONTENT}</id>`)))), outcome: 'failed', reason: 'schema_changed' },
    { name: 'a repeated office', route: xml(withFirst((block) => block.replace('</position>', '<office>Other</office></position>'))), outcome: 'failed', reason: 'schema_changed' },
    { name: 'createdAt without an offset', route: xml(withFirst((block) => block.replace('2026-12-07T16:00:37+00:00', '2026-12-07T16:00:37'))), outcome: 'failed', reason: 'schema_changed' },
    { name: 'createdAt an impossible date', route: xml(withFirst((block) => block.replace('2026-12-07T16:00:37+00:00', '2026-02-30T16:00:37+00:00'))), outcome: 'failed', reason: 'schema_changed' },
    // D8a-4: the first instant of year 10000 never reaches Postgres (no SQLSTATE 22009 rollback): it fails in parse.
    { name: 'createdAt at the first second of year 10000', route: xml(withFirst((block) => block.replace('2026-12-07T16:00:37+00:00', '10000-01-01T00:00:00+00:00'))), outcome: 'failed', reason: 'schema_changed' },
    { name: 'createdAt before the epoch', route: xml(withFirst((block) => block.replace('2026-12-07T16:00:37+00:00', '1969-12-31T23:59:59+00:00'))), outcome: 'failed', reason: 'schema_changed' },
    // D8b-1: no description source at all is a feed fault, never an erased description.
    { name: 'a position with neither jobDescriptions nor jobDescriptionCombined', route: xml(withFirst((block) => block.replace(/<jobDescriptions>[\s\S]*<\/jobDescriptions>/, '').replace(/<jobDescriptionCombined>[\s\S]*<\/jobDescriptionCombined>/, ''))), outcome: 'failed', reason: 'schema_changed' },
    { name: 'a position whose only source is a U+FFFD-only combined block', route: xml(withFirst((block) => block.replace(/<jobDescriptions>[\s\S]*<\/jobDescriptions>/, '').replace(/<jobDescriptionCombined>[\s\S]*<\/jobDescriptionCombined>/, '<jobDescriptionCombined><![CDATA[<p>\uFFFD</p>]]></jobDescriptionCombined>'))), outcome: 'failed', reason: 'schema_changed' },
    // D8d-5: only markup in the description (nothing a reader could read) is a feed fault, never an erased description.
    { name: 'a position whose only source is a markup-only combined block (<p></p>)', route: xml(withFirst((block) => block.replace(/<jobDescriptions>[\s\S]*<\/jobDescriptions>/, '').replace(/<jobDescriptionCombined>[\s\S]*<\/jobDescriptionCombined>/, '<jobDescriptionCombined><![CDATA[<p></p>]]></jobDescriptionCombined>'))), outcome: 'failed', reason: 'schema_changed' },
    // D8d-4: a position under an unknown element of another position is not a closed or hidden position: the whole poll fails.
    { name: 'the second position moved inside an unknown child of the first', route: xml(withReal((blocks) => { const wrapped = blocks.pop() as string; blocks[0] = blocks[0].replace('</position>', `<wrap>${wrapped}</wrap></position>`); })), outcome: 'failed', reason: 'schema_changed' },
    { name: 'both positions inside an unknown wrapper at the root level', route: xml(`<?xml version="1.0" encoding="UTF-8"?>\n<workzag-jobs><holder>${REAL_BLOCKS.join('')}</holder></workzag-jobs>`), outcome: 'failed', reason: 'schema_changed' },
    { name: 'an XHTML error page (root html) under a 200', route: xml('<?xml version="1.0"?><html xmlns="http://www.w3.org/1999/xhtml"><body>Error</body></html>'), outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed with an XML 1.1 declaration', route: xml(REAL_XML.replace('version="1.0"', 'version="1.1"')), outcome: 'failed', reason: 'body_malformed' },
    { name: 'a title with a numeric reference to U+0001', route: xml(withFirst((block) => block.replace(/<name>Content/, '<name>Content&#1;'))), outcome: 'failed', reason: 'body_malformed' },
    // D8a-3: a partial body is no body. A valid 1-position board under a stored board of 2 would otherwise miss the second.
    { name: '206 Partial Content with a Content-Range and a valid 1-position board', route: { status: 206, headers: { 'content-type': 'text/xml', 'content-range': 'items 0-0/2' }, body: feedOf([REAL_BLOCKS[0]]) }, outcome: 'failed', reason: 'unexpected_status' },
    { name: '203 Non-Authoritative with the whole board', route: { status: 203, headers: XML_HEADERS, body: REAL_XML }, outcome: 'failed', reason: 'unexpected_status' },
    // D8a-5: a 1 MB title is not scanned and fails validation, the whole board.
    { name: 'a position with a 1,000,000-character title of separators', route: xml(withFirst((block) => block.replace(/<name>Content[^<]*<\/name>/, `<name>A${'-'.repeat(1_000_000)}B</name>`))), outcome: 'failed', reason: 'validation_failed' },
  ];

  test.each(FAILURES)('$name', async ({ route, fetch, outcome, reason }) => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const postingsBefore = JSON.stringify(await postingRows());
    const fetchesBefore = (await fetchRows()).length;
    const healthyBefore = iso((await board()).last_healthy_fetch_at);
    if (route !== undefined) feed.override = route;
    if (fetch !== undefined) feed.fetch = fetch;

    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false });
    expect(committedOf(polled)).toMatchObject({ outcome, lifecycle: { inserted: 0, updated: 0 } });
    // Not a single posting column moved, last_seen_at included: no misses, no closure, nothing rewritten.
    expect(JSON.stringify(await postingRows())).toBe(postingsBefore);
    const fetches = await fetchRows();
    expect(fetches).toHaveLength(fetchesBefore + 1);
    expect(fetches.at(-1)).toMatchObject({ outcome, job_count: null });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(healthyBefore);
    expect(await board()).toMatchObject({ last_job_count: 2 });
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8a-3: the same 206 twice in a row never moves the second position to missing, then closed (no miss applied)', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    feed.override = { status: 206, headers: { 'content-type': 'text/xml', 'content-range': 'items 0-0/2' }, body: feedOf([REAL_BLOCKS[0]]) };
    const before = JSON.stringify(await postingRows());
    for (const hours of [2, 4]) {
      const polled = await poll(feed, { hours });
      expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false });
      expect(polled.input.postings).toEqual([]);
    }
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
  });

  test('D8b-1: a healthy poll, then the same feed with both description sources absent on one position: schema_changed, nothing committed, description, hashes and visibility untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    const beforeRow = await posting(CONTENT);
    expect(beforeRow.desc_excerpt).not.toBeNull();
    feed.edit(CONTENT, (block) => block.replace(/<jobDescriptions>[\s\S]*<\/jobDescriptions>/, '').replace(/<jobDescriptionCombined>[\s\S]*<\/jobDescriptionCombined>/, ''));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'position[0].jobDescriptions and position[0].jobDescriptionCombined carry no description' } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before));
    const afterRow = await posting(CONTENT);
    expect(afterRow.desc_excerpt).toBe(beforeRow.desc_excerpt);
    expect(afterRow.desc_hash).toBe(beforeRow.desc_hash);
    expect(afterRow.input_hash).toBe(beforeRow.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 2 });
  });

  test('D8c-3: a healthy poll, then a U+FFFD-only description (no usable twin): schema_changed, nothing committed, description, hashes and visibility untouched', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    const beforeRow = await posting(CONTENT);
    feed.edit(CONTENT, (block) => block.replace(/<jobDescriptions>[\s\S]*<\/jobDescriptions>/, '').replace(/<jobDescriptionCombined>[\s\S]*<\/jobDescriptionCombined>/, '<jobDescriptionCombined><![CDATA[\uFFFD]]></jobDescriptionCombined>'));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^position\[0\]\.jobDescriptionCombined has text but none of it is usable/) } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before));
    const afterRow = await posting(CONTENT);
    expect(afterRow.desc_excerpt).toBe(beforeRow.desc_excerpt);
    expect(afterRow.desc_hash).toBe(beforeRow.desc_hash);
    expect(afterRow.input_hash).toBe(beforeRow.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8d-5: a healthy poll, then a markup-only description (<p></p> and no usable twin): failed, the stored excerpt and hashes stay and the posting stays visible', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await postingRows();
    const beforeRow = await posting(CONTENT);
    expect(beforeRow.desc_excerpt).not.toBeNull();
    feed.edit(CONTENT, (block) => block.replace(/<jobDescriptions>[\s\S]*<\/jobDescriptions>/, '').replace(/<jobDescriptionCombined>[\s\S]*<\/jobDescriptionCombined>/, '<jobDescriptionCombined><![CDATA[<p></p><br>&nbsp;]]></jobDescriptionCombined>'));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^position\[0\]\.jobDescriptionCombined has text but none of it is usable/) } });
    expect(committedOf(polled)).toMatchObject({ outcome: 'failed', lifecycle: { inserted: 0, updated: 0 } });
    expect(JSON.stringify(await postingRows())).toBe(JSON.stringify(before));
    const afterRow = await posting(CONTENT);
    expect(afterRow.desc_excerpt).toBe(beforeRow.desc_excerpt);
    expect(afterRow.desc_hash).toBe(beforeRow.desc_hash);
    expect(afterRow.input_hash).toBe(beforeRow.input_hash);
    expect(await visibleIds()).toEqual(ALL_IDS);
  });

  test('D8d-4: a healthy poll, then the second position moved inside an unknown child of the first: failed, no miss, the posting stays visible and every row is byte-identical', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = JSON.stringify(await postingRows());
    const wrapped = feed.remove(SALES);
    feed.edit(CONTENT, (block) => block.replace('</position>', `<wrap>${wrapped}</wrap></position>`));
    const polled = await poll(feed, { hours: 2 });
    expect(polled.input.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
    expect(polled.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'position[0] contains a position element' } });
    expect(committedOf(polled)).toMatchObject({ outcome: 'failed', lifecycle: { inserted: 0, updated: 0 } });
    expect(JSON.stringify(await postingRows())).toBe(before);
    expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
    expect(await visibleIds()).toEqual(ALL_IDS);
    expect(await board()).toMatchObject({ last_job_count: 2 });
  });

  test('D8b-1: an EXPLICIT empty description is confirmed empty: the excerpt and hash are cleared and the row waits to be classified again', async () => {
    const feed = new Feed();
    await poll(feed, { hours: 0 });
    await classifyAll();
    const before = await posting(CONTENT);
    expect(before.desc_excerpt).not.toBeNull();
    feed.edit(CONTENT, (block) => block.replace(/<jobDescriptions>[\s\S]*<\/jobDescriptions>/, '').replace(/<jobDescriptionCombined>[\s\S]*<\/jobDescriptionCombined>/, '<jobDescriptionCombined></jobDescriptionCombined>'));
    const polled = await poll(feed, { hours: 2 });
    expect(committedOf(polled)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 0 } });
    const after = await posting(CONTENT);
    expect(after.desc_excerpt).toBeNull();
    expect(after.desc_hash).toBeNull();
    expect(after.input_hash).not.toBe(before.input_hash);
    expect(await visibleIds()).toEqual([SALES]);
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
    ['the epoch (0)', '1970-01-01T00:00:00+00:00', '1970-01-01T00:00:00.000Z'],
    ['the last second of year 9999 (more than one day ahead of the observation clock: no date, backlog 255 e)', '9999-12-31T23:59:59+00:00', null],
    ['an offset converted to UTC', '2026-12-07T18:00:37+02:00', '2026-12-07T16:00:37.000Z'],
    ['milliseconds', '2026-12-07T16:00:37.123Z', '2026-12-07T16:00:37.123Z'],
    ['29 February of a past leap year', '2024-02-29T12:00:00Z', '2024-02-29T12:00:00.000Z'],
  ];

  test.each(CASES)('%s commits at its exact instant, and the replay changes nothing', async (_name, createdAt, expected) => {
    const feed = generated({ createdAt }, { id: '77', createdAt: '2026-12-07T16:00:37Z' });
    const first = await poll(feed, { hours: 0 });
    expect(committedOf(first)).toMatchObject({ outcome: 'healthy', lifecycle: { inserted: 2 } });
    expect(iso((await posting('2000001')).ats_posted_at)).toBe(expected);
    const before = await postingRows();
    await poll(feed, { hours: 2 });
    for (const [index, row] of (await postingRows()).entries()) expect(stable(row)).toEqual(stable(before[index]));
  });

  test('a board whose first poll holds the first extended year fails in parse and writes no posting at all', async () => {
    const feed = generated({ createdAt: '10000-01-01T00:00:00+00:00' });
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
