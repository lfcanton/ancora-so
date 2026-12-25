// Row D10c decision 5 (principle 6, ONE visibility rule): `visiblePostingIdsSql` is a parameterised COPY of the WHERE of `visible_postings`
// (migration 0003). With `version = active` it returns exactly the rows of the view on a populated fixture in which each condition of the view
// is violated by one posting; and the view's own definition is pinned below, so a later migration that changes the view fails this test until the
// copy in `candidateSql.ts` follows.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { COMPARISON_SET_SQL, visiblePostingIdsSql } from './candidateSql.ts';
import { addBoard, addCompany, addSynthetic, AS_OF, insertRow, resetRolloutDb } from './testing/db.ts';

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

/** The FROM and WHERE of `pg_get_viewdef('visible_postings')` as migration 0003 created it and 0015 (row D27a) replaced it, whitespace collapsed. */
const VIEW_FROM_AND_WHERE =
  "FROM (((((((visibility_settings s CROSS JOIN active_policy_version a) JOIN classifications c ON ((c.version = a.version))) JOIN postings p ON (((p.id = c.posting_id) AND (p.input_hash = c.input_hash)))) JOIN boards b ON ((b.id = p.board_id))) JOIN companies co ON ((co.id = b.company_id))) JOIN role_taxonomy rt ON (((rt.family = c.role_family) AND (rt.role = c.role)))) LEFT JOIN ats_terms t ON ((t.ats = b.ats))) WHERE ((p.lifecycle = 'open'::text) AND (c.status = 'classified'::text) AND rt.enabled AND (c.role_confidence >= s.min_role_confidence) AND (b.last_healthy_fetch_at > (jb_as_of() - s.board_max_age)) AND (b.tier = 'active'::text) AND (NOT b.blocked_by_robots) AND (NOT co.blocked) AND COALESCE(t.enabled, true));";

const HASH_OTHER = 'e'.repeat(64);

/** Boards 1 (fine), 2 (stale fetch), 3 (watching), 4 (blocked by robots), 5 (company blocked: company 2). One posting per violated condition. */
async function fixture(): Promise<void> {
  await resetRolloutDb(client);
  await addCompany(client, 1);
  await addCompany(client, 2, { blocked: true });
  await addBoard(client, 1, 1);
  await addBoard(client, 2, 1, { stale: true });
  await addBoard(client, 3, 1, { tier: 'watching' });
  await addBoard(client, 4, 1, { blocked_by_robots: true });
  await addBoard(client, 5, 2);
  const plan: { id: number; board: number; extra?: Record<string, unknown>; classification?: Record<string, unknown> | null; hash?: string; version?: string }[] = [
    { id: 1, board: 1 }, // visible
    { id: 2, board: 1 }, // visible, second role
    { id: 3, board: 1, extra: { lifecycle: 'closed', closed_at: AS_OF, desc_excerpt: null } }, // closed
    { id: 4, board: 1, extra: { lifecycle: 'missing' } }, // missing
    { id: 5, board: 1, classification: { status: 'pending', role_family: null, role: null, role_confidence: null } }, // pending
    { id: 6, board: 1, classification: { role: 'ops' } }, // role disabled (below)
    { id: 7, board: 1, classification: { role_confidence: '0.700' } }, // below the threshold
    { id: 8, board: 2 }, // stale board
    { id: 9, board: 3 }, // board not active
    { id: 10, board: 4 }, // blocked by robots
    { id: 11, board: 5 }, // company blocked
    { id: 12, board: 1, hash: HASH_OTHER }, // classification of an older hash
    { id: 13, board: 1, version: 'other' }, // only another version has a row
    { id: 14, board: 1, classification: { role_confidence: '0.800' } }, // exactly the threshold: visible
    { id: 15, board: 1, classification: null }, // no row at all
  ];
  for (const item of plan) {
    const normalized = await addSynthetic(client, item.id, item.board, { titleRaw: `Role ${item.id}` }, item.extra ?? {});
    if (item.classification === null) continue;
    await insertRow(client, 'classifications', {
      posting_id: item.id,
      version: item.version ?? 'v1',
      input_hash: item.hash ?? normalized.inputHash,
      status: 'classified',
      role_family: 'design',
      role: item.id === 2 ? 'research' : 'product',
      role_confidence: '0.950',
      ...(item.classification ?? {}),
    });
  }
  await client.query(`UPDATE role_taxonomy SET enabled = false WHERE role = 'ops'`);
  // a v2 answer for postings that v1 hides or shows differently, so a second version is not a copy of the first
  for (const id of [5, 7, 9, 13]) {
    const hash = (await client.query(`SELECT input_hash FROM postings WHERE id = $1`, [id])).rows[0].input_hash;
    await insertRow(client, 'classifications', { posting_id: id, version: 'v2', input_hash: hash, status: 'classified', role_family: 'design', role: 'product', role_confidence: '0.900' });
  }
}

const viewIds = async (): Promise<number[]> => (await client.query(`SELECT posting_id::int AS id FROM visible_postings ORDER BY 1`)).rows.map((row) => row.id as number);
const copyIds = async (version: string): Promise<number[]> => (await client.query(`SELECT posting_id::int AS id FROM (${visiblePostingIdsSql('$1')}) v ORDER BY 1`, [version])).rows.map((row) => row.id as number);

describe('the copy is the view', () => {
  beforeEach(fixture);

  test('with version = active it returns exactly the rows of visible_postings, and the fixture violates every condition once', async () => {
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    const view = await viewIds();
    expect(view).toEqual([1, 2, 14]);
    expect(await copyIds('v1')).toEqual(view);
  });

  test('the same for the second version, after the pointer moves to it: the copy answers for a version that is not active yet', async () => {
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    const v2Before = await copyIds('v2'); // asked while v1 is active
    await client.query(`UPDATE active_policy_version SET version = 'v2'`);
    expect(await viewIds()).toEqual(v2Before);
    // v2 answers for 5, 7, 9 and 13: 9 is on a board that is not active, so v2 shows 5, 7 and 13 and none of v1's rows.
    expect(v2Before).toEqual([5, 7, 13]);
  });

  test('a threshold change moves the copy and the view together; so does enabling the disabled role, a fresh board and an unblocked company', async () => {
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    const steps: string[] = [
      `UPDATE visibility_settings SET min_role_confidence = 0.96`,
      `UPDATE visibility_settings SET min_role_confidence = 0.65`,
      `UPDATE role_taxonomy SET enabled = true WHERE role = 'ops'`,
      `UPDATE boards SET last_healthy_fetch_at = last_healthy_fetch_at + interval '2 hours' WHERE id = 2`,
      `UPDATE visibility_settings SET board_max_age = interval '30 minutes'`,
      `UPDATE companies SET blocked = false WHERE id = 2`,
      `UPDATE boards SET tier = 'active', blocked_by_robots = false WHERE id IN (3, 4)`,
    ];
    for (const step of steps) {
      await client.query(step);
      expect(await copyIds('v1'), step).toEqual(await viewIds());
    }
    // the controlled clock moves too (jb_as_of is the one clock)
    await client.query(`SELECT set_config('jb.as_of', '2026-03-11T12:00:00Z', false)`);
    expect(await viewIds()).toEqual([]);
    expect(await copyIds('v1')).toEqual([]);
  });

  test('a version with no rows is empty, and a version label is a parameter (never concatenated): an injection string is just a label', async () => {
    expect(await copyIds('nothing')).toEqual([]);
    expect(await copyIds(`v1'; DROP TABLE postings; --`)).toEqual([]);
    expect((await client.query(`SELECT count(*)::int AS n FROM postings`)).rows[0].n).toBe(15);
  });

  test('the comparison set is exactly the open postings on boards and companies that pass the board conditions: a superset of every version\'s visible set', async () => {
    const set = (await client.query(`SELECT posting_id::int AS id FROM (${COMPARISON_SET_SQL}) v ORDER BY 1`)).rows.map((row) => row.id as number);
    // open postings (not 3 closed, not 4 missing) on board 1 only (2 stale, 3 watching, 4 robots, 5 blocked company)
    expect(set).toEqual([1, 2, 5, 6, 7, 12, 13, 14, 15]);
    for (const version of ['v1', 'v2', 'other']) for (const id of await copyIds(version)) expect(set).toContain(id);
  });
});

describe('the per-source off switch (row D27a): the copy follows the view', () => {
  beforeEach(fixture);

  test('a source switched off is hidden by the view, by the copy and by the comparison set together; switching it on shows it in all three; a source with no row is on', async () => {
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    await addBoard(client, 6, 1, { ats: 'lever', host: 'api.lever.co', slug: 'lever6' });
    await addSynthetic(client, 16, 6, { titleRaw: 'Role 16' });
    const hash = (await client.query(`SELECT input_hash FROM postings WHERE id = 16`)).rows[0].input_hash;
    await insertRow(client, 'classifications', { posting_id: 16, version: 'v1', input_hash: hash, status: 'classified', role_family: 'design', role: 'product', role_confidence: '0.950' });
    const comparison = async (): Promise<number[]> => (await client.query(`SELECT posting_id::int AS id FROM (${COMPARISON_SET_SQL}) v ORDER BY 1`)).rows.map((row) => row.id as number);
    await client.query(`DELETE FROM ats_terms WHERE ats = 'lever'`); // no row: on
    expect(await viewIds()).toEqual([1, 2, 14, 16]);
    expect(await copyIds('v1')).toEqual([1, 2, 14, 16]);
    expect(await comparison()).toContain(16);
    await client.query(`INSERT INTO ats_terms (ats, allow_summary, enabled, disabled_at, disabled_reason) VALUES ('lever', false, false, '2026-03-10T11:00:00Z', 'terms question')`);
    expect(await viewIds()).toEqual([1, 2, 14]);
    expect(await copyIds('v1')).toEqual([1, 2, 14]);
    expect(await comparison()).not.toContain(16);
    expect(await comparison()).toContain(1); // greenhouse is untouched
    await client.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = 'lever'`);
    expect(await viewIds()).toEqual([1, 2, 14, 16]);
    expect(await copyIds('v1')).toEqual([1, 2, 14, 16]);
    expect(await comparison()).toContain(16);
  });
});

describe('the view as migration 0015 left it is pinned', () => {
  test('pg_get_viewdef of visible_postings has the FROM and WHERE this copy was made from (a later migration that changes the view fails here: update candidateSql.ts, then this constant)', async () => {
    const definition = (await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`)).rows[0].def as string;
    const tail = definition.slice(definition.indexOf('FROM (((')).replace(/\s+/g, ' ').trim();
    expect(tail).toBe(VIEW_FROM_AND_WHERE);
  });
});
