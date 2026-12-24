// Row D9b: `recomputeCompanyClusters` on a REAL local PostgreSQL (npm run test:db). Fixtures include two boards of one company and
// a second company that shares a requisition id with the first (never merged). A second run writes nothing, two concurrent runs
// serialise and agree, and no other column of any row changes. The controlled clock is `jb.as_of`; nothing waits.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, failure, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { ATS_REVISION_BLANK_PATTERN } from '../../db/schema/postings.ts';
import { hasDescriptionText } from './constraints.ts';
import { cardsOfCompany } from './counts.ts';
import { CLEAR_CLOSED_SQL, COMPANY_LOCK_SQL, LOAD_LIVE_POSTINGS_SQL, recomputeCompanyClusters, WRITE_KEYS_SQL } from './recompute.ts';
import { addBoard, addCompany, addPosting, classify, readKeys, resetDatabase, setClock, AS_OF, HOUR, INPUT_HASH } from './testing/support.ts';

let db: TestDatabase;
let client: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  await resetDatabase(client, [['marketing', 'growth'], ['marketing', 'brand']]);
});

/** Company 1 has boards 1 and 2, company 2 has board 3. */
async function twoCompanies(): Promise<void> {
  await addCompany(client, 1);
  await addCompany(client, 2);
  await addBoard(client, 1, 1);
  await addBoard(client, 2, 1);
  await addBoard(client, 3, 2);
}

/** Every column of every posting except `cluster_key`, as JSON: what "no other column changes" compares. */
async function otherColumns(): Promise<Record<string, unknown>[]> {
  return (await client.query(`SELECT to_jsonb(p) - 'cluster_key' AS row FROM postings p ORDER BY id`)).rows.map((row) => row.row as Record<string, unknown>);
}

describe('decision 1 and 2: keys, merging and the company boundary', () => {
  test('a mixed company: mirrored postings merge, templated siblings stay apart, another company never joins, empty description is alone', async () => {
    await twoCompanies();
    // 1 and 2: the same job in the feeds of two boards (shared requisition id), different text.
    await addPosting(client, 1, 1, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager', workplace_raw: 'remote' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', title_raw: 'Manager, Content Marketing', workplace_raw: 'Remote', desc_excerpt: 'A different text entirely.' });
    // 3 and 4: templated siblings on one board (same title, same text, different apply link, no shared id).
    await addPosting(client, 3, 1, { title_raw: 'Growth Marketer', workplace_raw: 'remote' });
    await addPosting(client, 4, 1, { title_raw: 'Growth Marketer', workplace_raw: 'remote' });
    // 5: another company, the SAME requisition id as 1 and 2.
    await addPosting(client, 5, 3, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager', workplace_raw: 'remote' });
    // 6 and 7: the same apply target (tracking parameters differ) and the same title on two boards.
    await addPosting(client, 6, 1, { apply_url: 'https://www.acme.example/careers/9?utm_source=a', title_raw: 'Brand Lead (m/f/d)' });
    await addPosting(client, 7, 2, { apply_url: 'https://acme.example/careers/9/', title_raw: 'Brand Lead' });
    // 8: shares the requisition id of 1 and 2 on board 2 but has NO description: its key is its own id.
    await addPosting(client, 8, 2, { requisition_id: 'R-1', workplace_raw: 'remote', desc_hash: null, desc_excerpt: null });
    // 9: the same requisition id, another work mode: no edge.
    await addPosting(client, 9, 2, { requisition_id: 'R-1', workplace_raw: 'hybrid' });
    // 10: the same requisition id, one more board-2 posting with another salary: no edge.
    await addPosting(client, 10, 2, { requisition_id: 'R-1', workplace_raw: 'remote', salary: JSON.stringify({ min: 1, max: 2, currency: 'EUR', period: 'year' }) });

    const result = await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1', 3: 'c3', 4: 'c4', 5: null, 6: 'c6', 7: 'c6', 8: 'c8', 9: 'c9', 10: 'c10' });
    expect(result).toEqual({ postings: 9, clusters: 7, merged: 2, changed: 9, deferred: 0 });

    // Company 2 is its own run: its posting is alone.
    expect(await recomputeCompanyClusters(client, 2)).toEqual({ postings: 1, clusters: 1, merged: 0, changed: 1, deferred: 0 });
    expect((await readKeys(client))[5]).toBe('c5');
  });

  test('a company with no boards or no live postings is a no-op that returns zeros', async () => {
    await addCompany(client, 1);
    expect(await recomputeCompanyClusters(client, 1)).toEqual({ postings: 0, clusters: 0, merged: 0, changed: 0, deferred: 0 });
    expect(await recomputeCompanyClusters(client, 999)).toEqual({ postings: 0, clusters: 0, merged: 0, changed: 0, deferred: 0 });
  });

  test('apply_url falls back to url when it is null: two postings with the same url and title merge', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { apply_url: null, url: 'https://acme.example/careers/9', title_raw: 'Brand Lead' });
    await addPosting(client, 2, 2, { apply_url: null, url: 'https://acme.example/careers/9?ref=x', title_raw: 'Brand Lead' });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1' });
  });

  test('a missing posting stays in its cluster (no re-keying for one poll), a closed one has no key', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', lifecycle: 'missing', miss_count: 1 });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    await addPosting(client, 3, 2, { requisition_id: 'R-1', lifecycle: 'closed', closed_at: '2026-03-01T00:00:00Z', desc_excerpt: null, cluster_key: 'c3' });
    const result = await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1', 3: null });
    expect(result).toEqual({ postings: 2, clusters: 1, merged: 1, changed: 3, deferred: 0 });
  });
});

describe('decision 1: the key follows the smallest live member; closing and reopening', () => {
  test('when the smallest member closes the key moves to the next smallest, and a same-id reopening restores it', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1' });

    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = '2026-03-02T00:00:00Z', desc_excerpt = NULL WHERE id = 1`);
    const closed = await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: null, 2: 'c2' });
    expect(closed).toEqual({ postings: 1, clusters: 1, merged: 0, changed: 2, deferred: 0 });

    // AC-F4: the same posting row returns to open with the same id (its excerpt is back with the next full write).
    await client.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL, desc_excerpt = 'We are hiring a marketing manager.' WHERE id = 1`);
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1' });
  });

  test('a repost under a NEW external id is its own card while the old posting is live, and replaces it once the old one closes', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-9', external_id: 'old' });
    await addPosting(client, 2, 1, { requisition_id: 'R-9', external_id: 'new' });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c2' });
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = '2026-03-02T00:00:00Z', desc_excerpt = NULL WHERE id = 1`);
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: null, 2: 'c2' });
  });
});

describe('decision 5: idempotence, no other column, no change of visibility', () => {
  async function populated(): Promise<void> {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', salary: JSON.stringify({ min: 1, max: 2, currency: 'EUR', period: 'year' }), locations_raw: ['Paris', 'Berlin'], location_raw: 'Paris | Berlin' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', salary: JSON.stringify({ min: 1, max: 2, currency: 'EUR', period: 'year' }) });
    await addPosting(client, 3, 1);
    await addPosting(client, 4, 1, { lifecycle: 'closed', closed_at: '2026-03-01T00:00:00Z', desc_excerpt: null, cluster_key: 'c4' });
    await addPosting(client, 5, 3, { requisition_id: 'R-1' });
    for (const id of [1, 2, 3, 5]) await classify(client, id);
  }

  test('a second run changes nothing: changed 0, no row version written (xmin), no other column touched', async () => {
    await populated();
    const first = await recomputeCompanyClusters(client, 1);
    expect(first.changed).toBeGreaterThan(0);
    const versions = (await client.query(`SELECT id, xmin::text FROM postings ORDER BY id`)).rows;
    const columns = await otherColumns();
    const second = await recomputeCompanyClusters(client, 1);
    expect(second).toEqual({ postings: first.postings, clusters: first.clusters, merged: first.merged, changed: 0, deferred: 0 });
    expect((await client.query(`SELECT id, xmin::text FROM postings ORDER BY id`)).rows).toEqual(versions);
    expect(await otherColumns()).toEqual(columns);
  });

  test('no other column of any posting changes, input_hash included, and other companies are untouched', async () => {
    await populated();
    const before = await otherColumns();
    await recomputeCompanyClusters(client, 1);
    expect(await otherColumns()).toEqual(before);
    expect((await client.query(`SELECT DISTINCT input_hash FROM postings`)).rows).toEqual([{ input_hash: INPUT_HASH }]);
    // Company 2's posting was not part of this run.
    expect((await readKeys(client))[5]).toBeNull();
  });

  test('visible_postings rows are identical before and after, except cluster_key; the view exposes cluster_key and no other clustering column', async () => {
    await populated();
    const snapshot = async () =>
      (await client.query(`SELECT to_jsonb(v) AS row FROM visible_postings v ORDER BY posting_id`)).rows.map((row) => row.row as Record<string, unknown>);
    const before = await snapshot();
    expect(before.map((row) => row.posting_id)).toEqual([1, 2, 3, 5]);
    expect(before.every((row) => row.cluster_key === null)).toBe(true);
    await recomputeCompanyClusters(client, 1);
    await recomputeCompanyClusters(client, 2);
    const after = await snapshot();
    expect(after.map((row) => row.posting_id)).toEqual([1, 2, 3, 5]);
    const withoutKey = (rows: Record<string, unknown>[]) => rows.map((row) => Object.fromEntries(Object.entries(row).filter(([name]) => name !== 'cluster_key')));
    expect(withoutKey(after)).toEqual(withoutKey(before));
    expect(after.map((row) => row.cluster_key)).toEqual(['c1', 'c1', 'c3', 'c5']);
    const columns = (await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'visible_postings' AND column_name ~ 'cluster|member|requisition|locations'`)).rows;
    expect(columns).toEqual([{ column_name: 'cluster_key' }]);
  });

  test('a stale board does not change a key: expiry is applied at request time, never here', async () => {
    await populated();
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 2`, [new Date(Date.parse(AS_OF) - 20 * HOUR).toISOString()]);
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toMatchObject({ 1: 'c1', 2: 'c1' });
  });

  test('a clean run after a manual change to a key puts it right (derived from the rows, not from the old key)', async () => {
    await populated();
    await recomputeCompanyClusters(client, 1);
    await client.query(`UPDATE postings SET cluster_key = 'cWRONG' WHERE id IN (1, 4)`);
    const result = await recomputeCompanyClusters(client, 1);
    expect(result.changed).toBe(2);
    expect(await readKeys(client)).toMatchObject({ 1: 'c1', 2: 'c1', 3: 'c3', 4: null });
  });
});

describe('decision 5: the company lock', () => {
  const keyOfCompany = (id: number) => `SELECT pg_advisory_xact_lock(hashtextextended('ancora.clusters:' || ${id}::text, 0))`;

  test('the lock the function takes is the one of the company: a held lock blocks it (55P03 under lock_timeout), another company is not blocked', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    await addPosting(client, 5, 3);
    const holder = await db.connect();
    const worker = await db.connect();
    try {
      await holder.query('BEGIN');
      await holder.query(keyOfCompany(1));
      await worker.query(`SET lock_timeout = '300ms'`);
      const blocked = await failure(recomputeCompanyClusters(worker, 1));
      expect(blocked.code).toBe('55P03');
      // The failed run rolled back: nothing was written, and the client is usable (no transaction left open).
      expect(await readKeys(client)).toEqual({ 1: null, 2: null, 5: null });
      expect((await worker.query(`SELECT xact_start = query_start AS fresh FROM pg_stat_activity WHERE pid = pg_backend_pid()`)).rows[0].fresh).toBe(true);
      // Another company has another lock.
      expect(await recomputeCompanyClusters(worker, 2)).toMatchObject({ postings: 1, changed: 1 });
      await holder.query('COMMIT');
      expect(await recomputeCompanyClusters(worker, 1)).toMatchObject({ postings: 2, clusters: 1, changed: 2 });
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
    }
    expect(COMPANY_LOCK_SQL).toMatch(/ancora\.clusters:/);
  });

  test('two recomputes of one company in parallel on two connections both finish and agree; the keys are those of a single run', async () => {
    await twoCompanies();
    for (let id = 1; id <= 60; id += 1) {
      await addPosting(client, id, 1 + (id % 2), { requisition_id: `R-${Math.floor((id - 1) / 2)}`, workplace_raw: 'remote' });
    }
    const [one, two] = await Promise.all([db.connect(), db.connect()]);
    const [a, b] = await Promise.all([recomputeCompanyClusters(one, 1), recomputeCompanyClusters(two, 1)]);
    const keys = await readKeys(client);
    expect(Object.values(keys).filter((key) => key !== null)).toHaveLength(60);
    expect(new Set(Object.values(keys)).size).toBe(30);
    expect(keys[1]).toBe('c1');
    expect(keys[2]).toBe('c1');
    // The run that came second saw the first run's work: between them the 60 keys were written once.
    expect(a.postings).toBe(60);
    expect(b.postings).toBe(60);
    expect(a.changed + b.changed).toBe(60);
    // A third run finds nothing to do.
    expect((await recomputeCompanyClusters(client, 1)).changed).toBe(0);
  });

  test('a run that fails after its lock is rolled back and releases it (the next run succeeds)', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    // An aborting client: the write statement fails.
    const failing = {
      async query(text: string, values?: unknown[]) {
        if (/UPDATE postings p SET cluster_key = v\.key/.test(text)) throw new Error('boom');
        return client.query(text, values);
      },
    };
    await expect(recomputeCompanyClusters(failing, 1)).rejects.toThrow('boom');
    expect(await readKeys(client)).toEqual({ 1: null, 2: null });
    expect(await recomputeCompanyClusters(client, 1)).toMatchObject({ changed: 2 });
  });
});

describe('the view and the clock are untouched by clustering', () => {
  test('visibility is still decided by the clock: the clock set in the session is not reset by a recompute', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1);
    await classify(client, 1);
    await setClock(client, AS_OF);
    await recomputeCompanyClusters(client, 1);
    expect((await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n).toBe(1);
    await setClock(client, new Date(Date.parse(AS_OF) + 20 * HOUR).toISOString());
    expect((await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n).toBe(0);
    // And the key is still there: clustering does not know about expiry.
    expect((await readKeys(client))[1]).toBe('c1');
    await setClock(client, AS_OF);
  });
});

// ---------------------------------------------------------------------------------------
// D9b-1 and D9b-9: a posting-specific target, on stored rows (the cleaner and the URL check are the real ones)
// ---------------------------------------------------------------------------------------

describe('D9b-1 and D9b-9 on stored rows: a landing page or a malformed link is no evidence', () => {
  test('two listings for Paris and Berlin behind one /careers link, titles that clean to one: separate cards', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { apply_url: 'https://acme.example/careers', title_raw: 'Marketing Manager - Paris', location_raw: 'Paris', locations_raw: ['Paris'] });
    await addPosting(client, 2, 2, { apply_url: 'https://acme.example/careers', title_raw: 'Marketing Manager - Berlin', location_raw: 'Berlin', locations_raw: ['Berlin'] });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c2' });
  });

  const CASES: [string, string, string, boolean][] = [
    ['a numeric last segment is posting-specific', 'https://acme.example/jobs/12345', 'https://www.acme.example/jobs/12345/?utm_source=x', true],
    ['a uuid last segment is posting-specific', 'https://acme.example/o/3f2a9c1e-7b4d-4e21-9a55-0c1d2e3f4a5b', 'https://acme.example/o/3f2a9c1e-7b4d-4e21-9a55-0c1d2e3f4a5b/', true],
    ['gh_jid on a one-segment path is posting-specific', 'https://acme.example/careers?gh_jid=123', 'https://acme.example/careers?utm_source=a&gh_jid=123', true],
    ['/jobs is not', 'https://acme.example/jobs', 'https://acme.example/jobs', false],
    ['/jobs/index.html is not', 'https://acme.example/jobs/index.html', 'https://acme.example/jobs/index.html', false],
    ['two gh_jid values are ambiguous', 'https://acme.example/careers/9?gh_jid=1&gh_jid=2', 'https://acme.example/careers/9?gh_jid=2&gh_jid=1', false],
    ['an unknown query key may select the posting', 'https://acme.example/careers/9?postingId=1', 'https://acme.example/careers/9?postingId=2', false],
    ['an invalid percent sequence is no value', 'https://acme.example/careers/9?job=%FF', 'https://acme.example/careers/9?job=%FE', false],
    ['shorthand https:host is rejected by the core URL check', 'https:acme.example/careers/9', 'https:acme.example/careers/9', false],
  ];
  test.each(CASES)('same title on two boards, %s', async (_name, a, b, merged) => {
    await twoCompanies();
    await addPosting(client, 1, 1, { apply_url: a, title_raw: 'Brand Lead' });
    await addPosting(client, 2, 2, { apply_url: b, title_raw: 'Brand Lead' });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual(merged ? { 1: 'c1', 2: 'c1' } : { 1: 'c1', 2: 'c2' });
  });
});

// ---------------------------------------------------------------------------------------
// D9b-3: ids are bigint
// ---------------------------------------------------------------------------------------

describe('D9b-3: ids are bigint, never numbers', () => {
  const BIG = '9007199254740993';
  const LOW = '9007199254740992';

  test("the Checker's probe: 2^53+1 in company 1 and 2^53 in company 2: nothing leaks to company 2, the key is c9007199254740993", async () => {
    await twoCompanies();
    await addPosting(client, BIG, 1);
    await addPosting(client, LOW, 3);
    const result = await recomputeCompanyClusters(client, 1);
    expect(result).toEqual({ postings: 1, clusters: 1, merged: 0, changed: 1, deferred: 0 });
    expect(await readKeys(client)).toEqual({ [LOW]: null, [BIG]: `c${BIG}` });
    expect(await recomputeCompanyClusters(client, 2)).toMatchObject({ changed: 1 });
    expect(await readKeys(client)).toEqual({ [LOW]: `c${LOW}`, [BIG]: `c${BIG}` });
  });

  test('both ids in ONE company, mirrored across boards: one cluster keyed by the smaller, exactly', async () => {
    await twoCompanies();
    await addPosting(client, BIG, 1, { requisition_id: 'R-1' });
    await addPosting(client, LOW, 2, { requisition_id: 'R-1' });
    expect(await recomputeCompanyClusters(client, 1)).toMatchObject({ postings: 2, clusters: 1, merged: 1, changed: 2 });
    expect(await readKeys(client)).toEqual({ [LOW]: `c${LOW}`, [BIG]: `c${LOW}` });
  });

  test('the smallest of 9 and 10 is 9', async () => {
    await twoCompanies();
    await addPosting(client, 10, 1, { requisition_id: 'R-1' });
    await addPosting(client, 9, 2, { requisition_id: 'R-1' });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 9: 'c9', 10: 'c9' });
  });

  test('the card reads return the member ids as text', async () => {
    await twoCompanies();
    await addPosting(client, BIG, 1, { requisition_id: 'R-1' });
    await addPosting(client, LOW, 2, { requisition_id: 'R-1' });
    await classify(client, BIG);
    await classify(client, LOW);
    await recomputeCompanyClusters(client, 1);
    expect(await cardsOfCompany(client, 1)).toEqual([{ cardId: `c${LOW}`, memberIds: [LOW, BIG] }]);
  });

  test('an id above 2^63-1 cannot exist: the database refuses it, so no id the core sees can be out of range', async () => {
    await twoCompanies();
    const error = await failure(addPosting(client, '9223372036854775808', 1));
    expect(error.code).toBe('22003');
    await addPosting(client, '9223372036854775807', 1);
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ '9223372036854775807': 'c9223372036854775807' });
  });

  test('every UPDATE carries the company: a wrong id (another company) is never written, whatever the statement', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1);
    await addPosting(client, 5, 3, { cluster_key: 'c5' });
    await addPosting(client, 6, 3, { lifecycle: 'closed', closed_at: '2026-03-01T00:00:00Z', desc_excerpt: null, cluster_key: 'c6' });
    // company 1 is asked to write posting 5 (company 2) and to clear posting 6 (company 2): neither row is touched.
    expect((await client.query(WRITE_KEYS_SQL, [['1', '5'], ['c1', 'cX'], 1])).rowCount).toBe(1);
    expect((await client.query(CLEAR_CLOSED_SQL, [['6'], 1])).rowCount).toBe(0);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 5: 'c5', 6: 'c6' });
    // and the right company can
    expect((await client.query(CLEAR_CLOSED_SQL, [['6'], 2])).rowCount).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------
// D9b-4: recompute never waits on a row lock (the real commit race is in recompute.concurrency.db.test.ts)
// ---------------------------------------------------------------------------------------

describe('D9b-4: a row another transaction holds is skipped, never waited for', () => {
  /** Runs `statement` (a row lock) in an open transaction on its own connection while `during` runs on another. */
  async function whileHeld<T>(statement: string, during: (worker: pg.Client) => Promise<T>): Promise<T> {
    const holder = await db.connect();
    const worker = await db.connect();
    try {
      await worker.query(`SET lock_timeout = '3s'`);
      await holder.query('BEGIN');
      await holder.query(statement);
      return await during(worker);
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      await holder.end();
      await worker.end();
    }
  }

  async function seedThree(): Promise<void> {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1' });
    await addPosting(client, 3, 1);
  }

  test('a locked row reports deferred 1 and keeps its old key; the rest is written; a second run after the release fixes it', async () => {
    await seedThree();
    const first = await whileHeld(`UPDATE postings SET title_raw = title_raw WHERE id = 2`, (worker) => recomputeCompanyClusters(worker, 1));
    expect(first).toEqual({ postings: 3, clusters: 2, merged: 1, changed: 2, deferred: 1 });
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: null, 3: 'c3' });
    const second = await recomputeCompanyClusters(client, 1);
    expect(second).toEqual({ postings: 3, clusters: 2, merged: 1, changed: 1, deferred: 0 });
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1', 3: 'c3' });
  });

  test('every row locked: nothing is written, nothing waits, deferred counts them all', async () => {
    await seedThree();
    const result = await whileHeld(`SELECT id FROM postings WHERE id IN (1, 2, 3) FOR UPDATE`, (worker) => recomputeCompanyClusters(worker, 1));
    expect(result).toEqual({ postings: 3, clusters: 2, merged: 1, changed: 0, deferred: 3 });
    expect(await recomputeCompanyClusters(client, 1)).toMatchObject({ changed: 3, deferred: 0 });
  });

  test('a locked CLOSED row with a stale key is deferred the same way, and cleared by the next run', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1);
    await addPosting(client, 2, 2, { lifecycle: 'closed', closed_at: '2026-03-01T00:00:00Z', desc_excerpt: null, cluster_key: 'c2' });
    const first = await whileHeld(`SELECT id FROM postings WHERE id = 2 FOR UPDATE`, (worker) => recomputeCompanyClusters(worker, 1));
    expect(first).toEqual({ postings: 1, clusters: 1, merged: 0, changed: 1, deferred: 1 });
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c2' });
    expect(await recomputeCompanyClusters(client, 1)).toEqual({ postings: 1, clusters: 1, merged: 0, changed: 1, deferred: 0 });
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: null });
  });

  test('a foreign-key check holds only a key-share lock on the posting: it does NOT defer a recompute', async () => {
    await seedThree();
    const result = await whileHeld(`SELECT id FROM postings WHERE id = 2 FOR KEY SHARE`, (worker) => recomputeCompanyClusters(worker, 1));
    expect(result).toEqual({ postings: 3, clusters: 2, merged: 1, changed: 3, deferred: 0 });
  });

  test('a clean run has deferred 0, and a repeat changes nothing', async () => {
    await seedThree();
    expect(await recomputeCompanyClusters(client, 1)).toEqual({ postings: 3, clusters: 2, merged: 1, changed: 3, deferred: 0 });
    expect(await recomputeCompanyClusters(client, 1)).toEqual({ postings: 3, clusters: 2, merged: 1, changed: 0, deferred: 0 });
  });

  test('a row of ANOTHER company that is locked never defers this company', async () => {
    await seedThree();
    await addPosting(client, 5, 3);
    const result = await whileHeld(`SELECT id FROM postings WHERE id = 5 FOR UPDATE`, (worker) => recomputeCompanyClusters(worker, 1));
    expect(result).toMatchObject({ changed: 3, deferred: 0 });
  });
});

// ---------------------------------------------------------------------------------------
// D9b-6: one blank rule
// ---------------------------------------------------------------------------------------

describe('D9b-6: the blank description rule is the schema pattern, in SQL and in JavaScript', () => {
  const BLANKS: [string, string][] = [
    ['only NBSP', '\u00a0'],
    ['several NBSP', '\u00a0\u00a0\u00a0'],
    ['only U+2003 (em space)', '\u2003'],
    ['only a vertical tab and a form feed', '\u000b\u000c'],
    ['only U+FEFF', '\ufeff'],
    ['only U+3000, U+2028 and U+2029', '\u3000\u2028\u2029'],
    ['spaces, tab and newlines', ' \t\r\n '],
    ['the empty string', ''],
  ];
  test.each(BLANKS)('an excerpt of %s (with a hash) merges with nobody', async (_name, excerpt) => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', desc_excerpt: excerpt });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c2' });
    expect(hasDescriptionText('h', excerpt)).toBe(false);
  });

  test('a null excerpt and a null hash merge with nobody either', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', desc_excerpt: null });
    await addPosting(client, 3, 2, { requisition_id: 'R-1', desc_hash: null });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c2', 3: 'c3' });
  });

  test('a visible character next to blanks is a description', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', desc_excerpt: ' . ' });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1' });
  });

  test('SQL and JavaScript agree on every BMP character: blank exactly where trim() leaves nothing', async () => {
    const sqlBlank = (
      await client.query(`SELECT n FROM generate_series(1, 65535) AS n WHERE n NOT BETWEEN 55296 AND 57343 AND chr(n) ~ $1::text ORDER BY n`, [ATS_REVISION_BLANK_PATTERN])
    ).rows.map((row) => Number(row.n));
    const jsBlank: number[] = [];
    const jsNoDescription: number[] = [];
    for (let code = 1; code <= 0xffff; code += 1) {
      if (code >= 0xd800 && code <= 0xdfff) continue;
      const character = String.fromCharCode(code);
      if (character.trim() === '') jsBlank.push(code);
      if (!hasDescriptionText('h', character)) jsNoDescription.push(code);
    }
    expect(sqlBlank).toEqual(jsBlank);
    expect(jsNoDescription).toEqual(jsBlank);
    expect(jsBlank).toContain(0xa0);
    expect(jsBlank).toContain(0x2003);
    expect(jsBlank).toContain(0xfeff);
  });

  test('the load computes the flag with the exported pattern as a parameter, not a copy', () => {
    expect(LOAD_LIVE_POSTINGS_SQL).toMatch(/desc_excerpt !~ \$2::text/);
    expect(LOAD_LIVE_POSTINGS_SQL).not.toMatch(/u00a0|btrim/i);
  });
});

// ---------------------------------------------------------------------------------------
// D9b-7: pay and work mode compared exactly
// ---------------------------------------------------------------------------------------

describe('D9b-7: pay is compared exactly, in SQL', () => {
  const pay = (min: string, max = 'null', currency = '"EUR"', period = '"year"') => `{"min":${min},"max":${max},"currency":${currency},"period":${period}}`;
  /** `[name, salary A (jsonb text or null), salary_raw A, salary B, salary_raw B, merged]` */
  const CASES: [string, string | null, string | null, string | null, string | null, boolean][] = [
    ["the Checker's probe: minima 2^53 and 2^53+1 do not merge", pay('9007199254740992'), null, pay('9007199254740993'), null, false],
    ['maxima 2^53 and 2^53+1 do not merge', pay('1', '9007199254740992'), null, pay('1', '9007199254740993'), null, false],
    ['1000 and 1000.00 are one number', pay('1000'), null, pay('1000.00'), null, true],
    ['1000 and 1e3 are one number', pay('1000'), null, pay('1e3'), null, true],
    ['1000.00 and 1e3 are one number', pay('1000.00'), null, pay('1e3'), null, true],
    ['a fraction is exact: 0.1 and 0.10 merge', pay('0.1'), null, pay('0.10'), null, true],
    ['a fraction is exact: 0.1 and 0.2 do not', pay('0.1'), null, pay('0.2'), null, false],
    ['the maximum differs', pay('1', '2'), null, pay('1', '3'), null, false],
    ['open-ended versus bounded', pay('1'), null, pay('1', '2'), null, false],
    ['currency differs', pay('1', 'null', '"EUR"'), null, pay('1', 'null', '"GBP"'), null, false],
    ['currency null versus set', pay('1', 'null', 'null'), null, pay('1', 'null', '"EUR"'), null, false],
    ['period differs only by case: no case folding', pay('1', 'null', '"EUR"', '"year"'), null, pay('1', 'null', '"EUR"', '"Year"'), null, false],
    ['period differs by padding: as stored', pay('1', 'null', '"EUR"', '"year"'), null, pay('1', 'null', '"EUR"', '" year"'), null, false],
    ['a period that looks like a delimiter cannot collide with a neighbour', pay('1', 'null', '"EUR"', '"year\\",\\"x"'), null, pay('1', 'null', '"EUR"', '"year"'), null, false],
    ['equal structured pay, different texts: the structure decides', pay('1', '2'), 'one to two', pay('1', '2'), '1-2', true],
    ['an object with null bounds, equal currency and period: merge', pay('null'), null, pay('null'), null, true],
    ['an object with null bounds and another period: no merge', pay('null', 'null', '"EUR"', '"year"'), null, pay('null', 'null', '"EUR"', '"month"'), null, false],
    ['an object with null bounds and another currency: no merge', pay('null', 'null', '"EUR"', '"year"'), null, pay('null', 'null', '"GBP"', '"year"'), null, false],
    ['an object with null bounds versus no salary at all: no merge (structured is not none)', pay('null'), null, null, null, false],
    ['an object with null bounds versus a text-only pay: no merge', pay('null'), 'competitive', null, 'competitive', false],
    ['structured versus text-only with the same text: no merge', pay('1', '2'), '1-2', null, '1-2', false],
    ['text-only pay equal after normalisation: merge', null, '€60-80K per year', null, '  €60-80k  PER YEAR ', true],
    ['text-only pay differs: no merge', null, '€60-80k', null, '€60-90k', false],
    ['one with text pay, one with none: no merge', null, '€60k', null, null, false],
    ['no pay at all: merge', null, null, null, null, true],
    ['a blank text is no pay: merge with none', null, '   ', null, null, true],
  ];
  test.each(CASES)('%s', async (_name, salaryA, rawA, salaryB, rawB, merged) => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', salary: salaryA, salary_raw: rawA });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', salary: salaryB, salary_raw: rawB });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual(merged ? { 1: 'c1', 2: 'c1' } : { 1: 'c1', 2: 'c2' });
  });

  test('the key is built in SQL from the stored numbers: no JavaScript number ever sees one', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { salary: pay('1000.00', '9007199254740993') });
    await addPosting(client, 2, 1, { salary: pay('null', 'null', 'null', 'null') });
    await addPosting(client, 3, 1);
    const rows = (await client.query(LOAD_LIVE_POSTINGS_SQL, [1, ATS_REVISION_BLANK_PATTERN])).rows;
    const keys = Object.fromEntries(rows.map((row) => [row.id as string, row.salary_key as string | null]));
    expect(keys).toEqual({ 1: 'S["1000", "9007199254740993", "EUR", "year"]', 2: 'S[null, null, null, null]', 3: null });
  });
});

describe('D9b-7: work mode "not stated" equals only "not stated"', () => {
  const CASES: [string, string | null, string | null, boolean][] = [
    ['null and null', null, null, true],
    ['null and an empty text', null, '', true],
    ['null and blank spaces', null, '   ', true],
    ['an empty text and blank spaces', '', ' \t ', true],
    ['null and a no-break space', null, '\u00a0', true],
    ['a stated value and null', 'remote', null, false],
    ['a stated value and blank text', 'remote', '  ', false],
    ['two stated values, equal after case and padding', 'Remote', ' remote ', true],
    ['two different stated values', 'remote', 'hybrid', false],
    // Row D10b: the classified work mode. The feed vocabulary is one value in every spelling, `unspecified` is not stated.
    ['an Ashby Remote and a Recruitee-style remote flag name', 'Remote', 'remote', true],
    ['OnSite and on_site', 'OnSite', 'on_site', true],
    ['unspecified and null', 'unspecified', null, true],
    ['unspecified and a stated value', 'unspecified', 'remote', false],
    ['an unknown word and null', 'flexible', null, true],
  ];
  test.each(CASES)('%s', async (_name, a, b, merged) => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', workplace_raw: a });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', workplace_raw: b });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual(merged ? { 1: 'c1', 2: 'c1' } : { 1: 'c1', 2: 'c2' });
  });
});

describe('row D10b: the cluster key reads the CLASSIFIED work mode (title segment and location list as well as the feed field)', () => {
  test('a null workplace with a (Remote) title segment equals an Ashby Remote: the two postings of one requisition merge', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager', workplace_raw: 'Remote' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager (Remote)', workplace_raw: null });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1' });
  });

  test('the structured value wins over a contradicting title on both sides: the two postings still merge', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager (Hybrid)', workplace_raw: 'Remote' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager', workplace_raw: 'Remote' });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1' });
  });

  test('the location list stands in when nothing else says the mode: two all-remote lists merge, a remote list and a hybrid title do not', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager', location_raw: 'Remote (US)', locations_raw: ['Remote (US)', 'Remote (Canada)'] });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager', location_raw: 'Remote', locations_raw: [] });
    await addPosting(client, 3, 2, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager (Hybrid)', location_raw: 'Remote', locations_raw: [] });
    await recomputeCompanyClusters(client, 1);
    expect(await readKeys(client)).toEqual({ 1: 'c1', 2: 'c1', 3: 'c3' });
  });

  test('a second recompute over the same rows writes nothing (the classified work mode is deterministic)', async () => {
    await twoCompanies();
    await addPosting(client, 1, 1, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager (Remote)' });
    await addPosting(client, 2, 2, { requisition_id: 'R-1', title_raw: 'Content Marketing Manager', workplace_raw: 'remote' });
    await recomputeCompanyClusters(client, 1);
    expect((await recomputeCompanyClusters(client, 1)).changed).toBe(0);
  });
});
