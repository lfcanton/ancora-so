// Row D26d-3 on a REAL local PostgreSQL (npm run test:db): a 727-posting tenant (the size of the seeded one) converges in 3 runs through the REAL
// `commitObservation`. A capped run (`failed` / `details_deferred`) saves what it fetched in `seen_only` mode and nothing else: no receipt, no miss, no close,
// no reopen, no failure count; the postings it saved stay hidden by the view until the board's first healthy receipt (run 3). Every instant is a fixed value.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../../db/testing/testDatabase.ts';
import type { FetchResult } from '../../core/adapter.ts';
import { classifyFetch } from '../../core/classifyFetch.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { commitObservation } from '../../commit/commitObservation.ts';
import { loadKnownPostings } from '../../commit/knownPostings.ts';
import type { CommitClient, CommitInput, CommitPool, CommitResult } from '../../commit/types.ts';
import { at, HOUR, LEASE_OWNER, uuid } from '../../commit/testing/fixtures.ts';
import { DEFAULT_SCHEDULE_POLICY } from '../../scheduling/policy.ts';
import { MAX_DETAILS_PER_RUN } from './adapter.ts';
import { generatedTenant, HOST, rig, SITE } from './testing/support.ts';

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
  // An ACTIVE board with no receipt yet: only the receipt (never the tier) keeps the capped runs' postings hidden.
  await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, created_at) VALUES (1, 1, 'workday', $1, $2, 'active', '2026-12-01T00:00:00Z')`, [SITE, HOST]);
  await session.query(`SELECT set_config('jb.as_of', '', false)`);
  pollCounter = 100;
  tokenCounter = 9000;
});

afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

type Row = Record<string, unknown>;
let pollCounter = 100;
let tokenCounter = 9000;
const nextPoll = () => (pollCounter += 1);
const nextToken = () => uuid((tokenCounter += 1));
const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);

const board = async (): Promise<Row> => (await session.query('SELECT * FROM boards WHERE id = 1')).rows[0];
const postingRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM postings ORDER BY external_id')).rows;
const fetchRows = async (): Promise<Row[]> => (await session.query('SELECT * FROM fetches ORDER BY id')).rows;
const setAsOf = (when: Date) => session.query(`SELECT set_config('jb.as_of', $1, false)`, [when.toISOString()]);

const connection: CommitPool = {
  async connect(): Promise<CommitClient> {
    const client = await pool.connect();
    return { query: async (query, values) => (await client.query(query, values)) as never, release: (destroy) => client.release(destroy) };
  },
};

async function visibleCount(): Promise<number> {
  return (await session.query<{ n: number }>(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n;
}

async function classifyAll(): Promise<void> {
  await session.query('DELETE FROM classifications');
  await session.query(
    `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, seniority, work_mode, countries)
     SELECT id, 'v1', input_hash, 'classified', 'design', 'product', 0.9, 'senior', 'hybrid', ARRAY['NL'] FROM postings WHERE lifecycle <> 'closed'`,
  );
}

interface Polled {
  readonly result: FetchResult;
  readonly input: CommitInput;
  readonly committed: CommitResult;
  readonly lists: number;
  readonly details: number;
}

type Tenant = ReturnType<typeof generatedTenant>;

/** Everything D15a does for one board, on the clock of `hours`. `list` overrides the tenant's pages (a challenge, a smaller board). */
async function poll(tenant: Tenant, hours: number, list: Tenant['list'] = tenant.list): Promise<Polled> {
  const current = await board();
  const known = await loadKnownPostings(pool, 1);
  const r = rig({ now: at(hours), list, details: tenant.details, known: Object.fromEntries(known), board: { id: 1, lastJobCount: current.last_job_count as number | null, consecutiveFailures: current.consecutive_failures as number } });
  const result = await r.adapter.fetchBoard(r.board, r.ctx);
  const observation = { pollId: uuid(nextPoll()), observedAt: at(hours), result };
  const classification = classifyFetch(observation, r.board, DEFAULT_SCHEDULE_POLICY.fetch);
  const body = result.kind === 'ok' && result.body.kind === 'parsed' ? result.body : null;
  const validation = body === null ? null : validatePostings(body.postings, { source: r.board.ats }, body.unchanged);
  const usable = classification.count !== null && validation?.ok === true;
  const token = nextToken();
  await session.query(`UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`, [1, LEASE_OWNER, token]);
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
  return { result, input, committed, lists: r.fetcher.lists().length, details: r.fetcher.details().length };
}

const committedOf = (polled: Polled) => {
  if (polled.committed.status !== 'committed') throw new Error(`expected committed, got ${polled.committed.status}`);
  return polled.committed;
};

/** Nothing was closed, missed, hidden by a lifecycle change or reopened: every stored posting is open with no miss. */
async function expectNothingClosed(): Promise<void> {
  expect((await postingRows()).every((row) => row.lifecycle === 'open' && row.miss_count === 0 && row.closed_at === null)).toBe(true);
}

describe('D26d-3: a 727-posting tenant converges in 3 runs and is hidden until the first healthy receipt', () => {
  test('run 1 and 2 are capped (300 saved each, seen_only, no receipt, no failure count, nothing closed, nothing visible); run 3 is healthy and shows all 727', async () => {
    const tenant = generatedTenant(727);

    const one = await poll(tenant, 0);
    expect(one.lists).toBe(37);
    expect(one.details).toBe(MAX_DETAILS_PER_RUN);
    expect(one.input.classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 300, applyMisses: false, receiptAdvance: false });
    expect(committedOf(one)).toMatchObject({ outcome: 'failed', lifecycle: { mode: 'seen_only', inserted: 300, counts: { opened: 300, missing: 0, closed: 0, reopened: 0 } } });
    expect(await postingRows()).toHaveLength(300);
    expect(await board()).toMatchObject({ last_healthy_fetch_at: null, last_job_count: 727, consecutive_failures: 0, tier: 'active', not_found_count: 0 }); // backlog 257 a: the whole list (300 saved + 427 owed) is the stored count, not a receipt
    expect(iso((await board()).next_due_at)).toBe(at(0.25).toISOString()); // the next slice in 15 minutes, not on the 2 h ladder
    expect((await fetchRows()).at(-1)).toMatchObject({ outcome: 'failed', job_count: 300, reported_total: null });
    await expectNothingClosed();
    await classifyAll(); // the classifier has seen everything the run saved...
    await setAsOf(at(0.1));
    expect(await visibleCount()).toBe(0); // ...and still nothing shows: the board has no healthy receipt

    const two = await poll(tenant, 0.25);
    expect(two.lists).toBe(37);
    expect(two.details).toBe(300);
    expect(two.input.unchanged).toHaveLength(300);
    expect(two.input.classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 600 });
    expect(committedOf(two)).toMatchObject({ lifecycle: { mode: 'seen_only', inserted: 300, counts: { opened: 300, missing: 0, closed: 0, reopened: 0 } } });
    expect(await postingRows()).toHaveLength(600);
    expect(await board()).toMatchObject({ last_healthy_fetch_at: null, consecutive_failures: 0 });
    await expectNothingClosed();
    await classifyAll();
    await setAsOf(at(0.3));
    expect(await visibleCount()).toBe(0);

    const three = await poll(tenant, 0.5);
    expect(three.lists).toBe(37);
    expect(three.details).toBe(127);
    expect(three.input.classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 727, receiptAdvance: true });
    expect(committedOf(three)).toMatchObject({ outcome: 'healthy', lifecycle: { mode: 'full', inserted: 127, counts: { missing: 0, closed: 0 } } });
    expect(await postingRows()).toHaveLength(727);
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(0.5).toISOString());
    expect(await board()).toMatchObject({ last_job_count: 727, consecutive_failures: 0, tier: 'active' });
    await expectNothingClosed();
    await classifyAll();
    await setAsOf(at(0.6));
    expect(await visibleCount()).toBe(727); // the first healthy receipt shows them all
  });

  test('a capped run refreshes what it saw but never misses what it did not: a saved posting that left the list stays open with no miss', async () => {
    const tenant = generatedTenant(727);
    await poll(tenant, 0);
    const sorted = [...(tenant.items as { externalPath: string; bulletFields: string[] }[])].sort((a, b) => (a.externalPath < b.externalPath ? -1 : 1));
    const leaving = sorted[0].bulletFields[0]; // the first saved posting disappears from the feed
    const smaller = generatedTenant(727);
    smaller.items.splice(smaller.items.findIndex((item) => (item.bulletFields as string[])[0] === leaving), 1);
    const list: Tenant['list'] = (offset) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ total: smaller.items.length, jobPostings: smaller.items.slice(offset, offset + 20), facets: [], userAuthenticated: false }) });
    const before = (await postingRows()).find((row) => row.external_id === leaving) as Row;
    const two = await poll({ ...smaller, list }, 0.25, list);
    expect(two.input.classification).toMatchObject({ reason: 'details_deferred' });
    const after = (await postingRows()).find((row) => row.external_id === leaving) as Row;
    expect(after).toMatchObject({ lifecycle: 'open', miss_count: 0, closed_at: null });
    expect(iso(after.last_seen_at)).toBe(iso(before.last_seen_at)); // not refreshed (it was not listed), not missed either
    await expectNothingClosed();
  });

  test('a capped run followed by a challenge leaves the saved postings hidden and unchanged; the next healthy slice resumes where it stopped', async () => {
    const tenant = generatedTenant(727);
    await poll(tenant, 0);
    await classifyAll();
    const saved = JSON.stringify(await postingRows());

    const challenged = await poll(tenant, 0.25, () => ({ status: 429, headers: { 'cf-mitigated': 'challenge', 'content-type': 'text/html' }, body: '<html>Just a moment...</html>' }));
    expect(challenged.result).toMatchObject({ kind: 'challenged' });
    expect(challenged.input.classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged' });
    expect(JSON.stringify(await postingRows())).toBe(saved);
    expect(await board()).toMatchObject({ last_healthy_fetch_at: null, consecutive_failures: 1 });
    await setAsOf(at(0.5));
    expect(await visibleCount()).toBe(0);
    await setAsOf(at(10));
    expect(await visibleCount()).toBe(0);

    const resumed = await poll(tenant, 26);
    expect(resumed.input.unchanged).toHaveLength(300); // the saved slice is known: only the next one is fetched
    expect(resumed.details).toBe(300);
    expect(resumed.input.classification.reason).toBe('details_deferred');
    expect(await postingRows()).toHaveLength(600);
    await expectNothingClosed();
  });

  test('a later healthy run with 5 new postings fetches 5 details (the other 727 are presence only) and writes only those 5', async () => {
    const tenant = generatedTenant(727);
    await poll(tenant, 0);
    await poll(tenant, 0.25);
    await poll(tenant, 0.5);
    await classifyAll();
    const before = await postingRows();
    const bigger = generatedTenant(732);
    const next = await poll(bigger, 3);
    expect(next.details).toBe(5);
    expect(next.input.unchanged).toHaveLength(727);
    expect(next.input.classification).toMatchObject({ outcome: 'healthy', count: 732 });
    expect(committedOf(next)).toMatchObject({ lifecycle: { inserted: 5 } });
    const after = await postingRows();
    expect(after).toHaveLength(732);
    const stable = (row: Row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== 'last_seen_at'));
    for (const row of before) expect(stable(after.find((candidate) => candidate.external_id === row.external_id) as Row)).toEqual(stable(row));
  });

  test('an established board (healthy receipt, 10 postings) hit by a capped run keeps its receipt and its visible postings and loses nothing', async () => {
    const small = generatedTenant(10);
    const first = await poll(small, 0);
    expect(first.input.classification.outcome).toBe('healthy');
    await classifyAll();
    const big = generatedTenant(710);
    const capped = await poll(big, 1);
    expect(capped.input.classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
    expect(iso((await board()).last_healthy_fetch_at)).toBe(at(0).toISOString()); // the receipt did not move
    expect(await board()).toMatchObject({ last_job_count: 710, consecutive_failures: 0 }); // backlog 257 a: the capped run stored the whole list (710), the receipt above did not move
    await expectNothingClosed();
    await setAsOf(new Date(at(0).getTime() + 2 * HOUR));
    expect(await visibleCount()).toBe(10); // the 10 checked ones stay; the new ones are unclassified
    await setAsOf(new Date(at(0).getTime() + 9 * HOUR));
    expect(await visibleCount()).toBe(0); // and past 8 h without a healthy receipt they are hidden, never closed
    await expectNothingClosed();
  });
});
