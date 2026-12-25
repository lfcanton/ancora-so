// Row D1b: the `visible_postings` view, the ONE visibility rule (principle 6), on a REAL local
// PostgreSQL (npm run test:db). Every condition alone hides a posting and restoring it shows the
// posting again; the clock is controlled with `jb.as_of` (GB-12), never by waiting.

import { getViewConfig } from 'drizzle-orm/pg-core';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { computeInputHash } from './inputHash.ts';
import { listMigrations, migrateTo } from './migrate.ts';
import { visiblePostings } from './schema/index.ts';
import { readActual, schemaSignature, tableDigests } from './testing/introspect.ts';
import { populate } from './testing/populated.ts';
import { createTestDatabase, failure, type TestDatabase } from './testing/testDatabase.ts';

let db: TestDatabase;
let client: pg.Client;

/** The controlled clock of every test unless it says otherwise. */
const AS_OF = '2026-03-10T12:00:00.000Z';
const ago = (ms: number) => new Date(Date.parse(AS_OF) - ms).toISOString();
const HOUR = 3_600_000;
const MINUTE = 60_000;
const SECOND = 1_000;

const TITLE = 'Senior Product Designer';
const DEPARTMENT = 'Design';
const HASH = computeInputHash({ titleRaw: TITLE, departmentRaw: DEPARTMENT });

type Row = Record<string, unknown>;

async function insert(table: string, row: Row): Promise<void> {
  const keys = Object.keys(row);
  await client.query(
    `INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`,
    Object.values(row),
  );
}

const setClock = (value: string) => client.query(`SELECT set_config('jb.as_of', $1, false)`, [value]);

/** A company with one board whose last healthy fetch is one hour before AS_OF unless overridden. */
async function addBoard(n: number, o: { company?: Row; board?: Row } = {}): Promise<void> {
  await insert('companies', { id: n, name: `Company ${n}`, canonical_domain: `c${n}.example`, ...o.company });
  await insert('boards', {
    id: n,
    company_id: n,
    ats: 'greenhouse',
    slug: `b${n}`,
    host: 'boards-api.greenhouse.io',
    tier: 'active',
    last_healthy_fetch_at: ago(HOUR),
    ...o.board,
  });
}

/** An open posting on board `boardId` with a current, classified, 0.9-confidence design/product row at v1. */
async function addPosting(id: number, boardId = id, o: { posting?: Row; classification?: Row | null } = {}): Promise<void> {
  await insert('postings', {
    id,
    board_id: boardId,
    external_id: `e${id}`,
    url: `https://c${boardId}.example/jobs/${id}`,
    title_raw: TITLE,
    department_raw: DEPARTMENT,
    input_hash: HASH,
    ...o.posting,
  });
  if (o.classification !== null) await classify(id, o.classification);
}

async function classify(postingId: number, o: Row = {}): Promise<void> {
  await insert('classifications', {
    posting_id: postingId,
    version: 'v1',
    input_hash: HASH,
    status: 'classified',
    role_family: 'design',
    role: 'product',
    role_confidence: '0.900',
    seniority: 'senior',
    work_mode: 'hybrid',
    countries: ['DE'],
    ...o,
  });
}

async function visibleIds(): Promise<number[]> {
  const result = await client.query<{ posting_id: string }>(`SELECT posting_id::text FROM visible_postings ORDER BY posting_id`);
  return result.rows.map((row) => Number(row.posting_id));
}

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  await client.query(`TRUNCATE postings, boards, companies, role_taxonomy, ats_terms RESTART IDENTITY CASCADE`);
  await client.query(
    `INSERT INTO role_taxonomy (family, role, enabled)
     VALUES ('design', 'product', true), ('design', 'research', true), ('design', 'graphic', false), ('marketing', 'growth', false)`,
  );
  await client.query(`UPDATE active_policy_version SET version = 'v1'`);
  await client.query(`UPDATE visibility_settings SET min_role_confidence = 0.800, board_max_age = interval '8 hours'`);
  await setClock(AS_OF);
  await addBoard(1);
  await addPosting(1);
});

describe('the baseline posting and the shape of the view', () => {
  test('a posting that meets every condition is visible, exactly once', async () => {
    expect(await visibleIds()).toEqual([1]);
    const row = (await client.query(`SELECT * FROM visible_postings`)).rows[0];
    expect(row).toMatchObject({
      posting_id: '1',
      board_id: '1',
      company_id: '1',
      policy_version: 'v1',
      title: TITLE,
      department: DEPARTMENT,
      source: 'greenhouse',
      company_name: 'Company 1',
      role_family: 'design',
      role: 'product',
      seniority: 'senior',
      work_mode: 'hybrid',
      countries: ['DE'],
      allow_summary: false,
    });
  });

  test('its columns are exactly the Drizzle declaration (names, order and types)', async () => {
    const declared = Object.values(getViewConfig(visiblePostings).selectedFields as Record<string, { name: string; getSQLType(): string }>);
    const actual = await client.query<{ column_name: string; type: string }>(
      `SELECT a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS type
         FROM pg_attribute a WHERE a.attrelid = 'visible_postings'::regclass AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    );
    expect(actual.rows.map((row) => row.column_name)).toEqual(declared.map((column) => column.name));
    expect(actual.rows.map((row) => row.type)).toEqual(declared.map((column) => column.getSQLType()));
  });

  test('internal-only columns are never exposed', async () => {
    const columns = (
      await client.query<{ column_name: string }>(
        `SELECT a.attname AS column_name FROM pg_attribute a WHERE a.attrelid = 'visible_postings'::regclass AND a.attnum > 0 AND NOT a.attisdropped`,
      )
    ).rows.map((row) => row.column_name);
    for (const internal of [
      'desc_excerpt', 'desc_hash', 'input_hash', 'external_id', 'location_raw', 'workplace_raw', 'employment_type_raw',
      'salary_raw', 'title_raw', 'last_seen_at', 'miss_count', 'lifecycle', 'closed_at', 'cost_usd', 'status',
      'role_confidence', 'family_facts', 'created_at', 'id', 'lease_owner', 'lease_token', 'blocked', 'logo_blocked', 'is_current',
    ]) {
      expect(columns, internal).not.toContain(internal);
    }
  });

  test('desc_excerpt never leaves the view, even for a posting that has one', async () => {
    await client.query(`UPDATE postings SET desc_excerpt = 'INTERNAL EXCERPT: never shown' WHERE id = 1`);
    expect(await visibleIds()).toEqual([1]);
    const text = JSON.stringify((await client.query(`SELECT * FROM visible_postings`)).rows);
    expect(text).not.toContain('INTERNAL EXCERPT');
    expect(text).not.toContain('desc_excerpt');
    const failed = await failure(client.query(`SELECT desc_excerpt FROM visible_postings`));
    expect(failed.code).toBe('42703');
  });

  test('company display columns: logo hidden when blocked, allow_summary follows ats_terms (missing row = false)', async () => {
    await client.query(`UPDATE companies SET logo_path = 'logos/c1.png', industry = 'Fintech'`);
    let row = (await client.query(`SELECT company_logo_path, company_industry, allow_summary FROM visible_postings`)).rows[0];
    expect(row).toEqual({ company_logo_path: 'logos/c1.png', company_industry: 'Fintech', allow_summary: false });
    await client.query(`UPDATE companies SET logo_blocked = true`);
    await client.query(`INSERT INTO ats_terms (ats, allow_summary) VALUES ('greenhouse', true)`);
    row = (await client.query(`SELECT company_logo_path, company_industry, allow_summary FROM visible_postings`)).rows[0];
    // The logo is hidden without hiding the role (R7).
    expect(row).toEqual({ company_logo_path: null, company_industry: 'Fintech', allow_summary: true });
    expect(await visibleIds()).toEqual([1]);
  });
});

/** Each condition alone: the posting is visible, the breaking change hides it, the restoring one shows it again. */
const CONDITIONS: Array<{ name: string; break: string; restore: string }> = [
  { name: 'lifecycle missing', break: `UPDATE postings SET lifecycle = 'missing'`, restore: `UPDATE postings SET lifecycle = 'open'` },
  {
    name: 'lifecycle closed',
    break: `UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL`,
    restore: `UPDATE postings SET lifecycle = 'open', closed_at = NULL`,
  },
  {
    name: 'classification pending (role uncertain)',
    break: `UPDATE classifications SET status = 'pending', role_family = NULL, role = NULL, role_confidence = NULL`,
    restore: `UPDATE classifications SET status = 'classified', role_family = 'design', role = 'product', role_confidence = 0.9`,
  },
  {
    name: 'classification is for a stale version (row moved off the active version)',
    break: `UPDATE classifications SET version = 'v0'`,
    restore: `UPDATE classifications SET version = 'v1'`,
  },
  {
    name: 'pointer names another version',
    break: `UPDATE active_policy_version SET version = 'v2'`,
    restore: `UPDATE active_policy_version SET version = 'v1'`,
  },
  {
    name: 'classification input_hash no longer matches (title edited)',
    break: `UPDATE postings SET title_raw = 'Lead Product Designer', input_hash = '${computeInputHash({ titleRaw: 'Lead Product Designer', departmentRaw: DEPARTMENT })}'`,
    restore: `UPDATE postings SET title_raw = '${TITLE}', input_hash = '${HASH}'`,
  },
  {
    name: 'classification input_hash no longer matches (department edited)',
    break: `UPDATE postings SET department_raw = 'Marketing', input_hash = '${computeInputHash({ titleRaw: TITLE, departmentRaw: 'Marketing' })}'`,
    restore: `UPDATE postings SET department_raw = '${DEPARTMENT}', input_hash = '${HASH}'`,
  },
  {
    name: 'role family disabled',
    break: `UPDATE role_taxonomy SET enabled = false WHERE family = 'design' AND role = 'product'`,
    restore: `UPDATE role_taxonomy SET enabled = true WHERE family = 'design' AND role = 'product'`,
  },
  { name: 'role confidence just below the threshold', break: `UPDATE classifications SET role_confidence = 0.799`, restore: `UPDATE classifications SET role_confidence = 0.800` },
  {
    name: 'role confidence missing on a classified row',
    break: `UPDATE classifications SET role_confidence = NULL`,
    restore: `UPDATE classifications SET role_confidence = 0.9`,
  },
  {
    name: 'board 8 h and 1 s stale',
    break: `UPDATE boards SET last_healthy_fetch_at = '${ago(8 * HOUR + SECOND)}'`,
    restore: `UPDATE boards SET last_healthy_fetch_at = '${ago(7 * HOUR + 59 * MINUTE)}'`,
  },
  {
    name: 'board exactly 8 h stale (strictly younger is required)',
    break: `UPDATE boards SET last_healthy_fetch_at = '${ago(8 * HOUR)}'`,
    restore: `UPDATE boards SET last_healthy_fetch_at = '${ago(8 * HOUR - SECOND)}'`,
  },
  { name: 'board never fetched healthy', break: `UPDATE boards SET last_healthy_fetch_at = NULL`, restore: `UPDATE boards SET last_healthy_fetch_at = '${ago(HOUR)}'` },
  { name: 'board tier candidate (only active boards are visible)', break: `UPDATE boards SET tier = 'candidate'`, restore: `UPDATE boards SET tier = 'active'` },
  { name: 'board tier watching (only active boards are visible)', break: `UPDATE boards SET tier = 'watching'`, restore: `UPDATE boards SET tier = 'active'` },
  { name: 'board tier dormant (only active boards are visible)', break: `UPDATE boards SET tier = 'dormant'`, restore: `UPDATE boards SET tier = 'active'` },
  { name: 'board tier gone (only active boards are visible)', break: `UPDATE boards SET tier = 'gone'`, restore: `UPDATE boards SET tier = 'active'` },
  { name: 'robots.txt blocks the board (C2)', break: `UPDATE boards SET blocked_by_robots = true`, restore: `UPDATE boards SET blocked_by_robots = false` },
  { name: 'company blocked', break: `UPDATE companies SET blocked = true`, restore: `UPDATE companies SET blocked = false` },
];

describe('each condition alone hides a posting, and restoring it shows it again', () => {
  test.each(CONDITIONS)('$name', async (condition) => {
    expect(await visibleIds()).toEqual([1]);
    await client.query(condition.break);
    expect(await visibleIds()).toEqual([]);
    await client.query(condition.restore);
    expect(await visibleIds()).toEqual([1]);
  });

  test('a posting with no classification at all is not visible (fail closed)', async () => {
    await addPosting(2, 1, { classification: null });
    expect(await visibleIds()).toEqual([1]);
    await classify(2);
    expect(await visibleIds()).toEqual([1, 2]);
  });

  test('exactly at the confidence threshold is visible; one step below is not; one above is', async () => {
    for (const [confidence, visible] of [['0.800', true], ['0.799', false], ['0.801', true], ['1.000', true], ['0.000', false]] as const) {
      await client.query(`UPDATE classifications SET role_confidence = $1`, [confidence]);
      expect(await visibleIds(), `confidence ${confidence}`).toEqual(visible ? [1] : []);
    }
  });

  test('board freshness at the boundary: 7 h 59 min visible, 8 h 1 s not, and moving the clock moves the answer', async () => {
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1`, [ago(7 * HOUR + 59 * MINUTE)]);
    expect(await visibleIds()).toEqual([1]);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1`, [ago(8 * HOUR + SECOND)]);
    expect(await visibleIds()).toEqual([]);
    // The same board is fresh as of an earlier moment: only jb.as_of changed.
    await setClock(ago(2 * HOUR));
    expect(await visibleIds()).toEqual([1]);
  });

  test('the database offers no "suspect" lifecycle: only open postings can be visible', async () => {
    const failed = await failure(client.query(`UPDATE postings SET lifecycle = 'suspect'`));
    expect(failed.constraint).toBe('postings_lifecycle_check');
  });
});

describe('input-hash change and reopen (C6, §4.2)', () => {
  const NEW_TITLE = 'Principal Product Designer';
  const NEW_HASH = computeInputHash({ titleRaw: NEW_TITLE, departmentRaw: DEPARTMENT });

  test('an edited posting hides until a classification with the new hash is current, then shows', async () => {
    await client.query(`UPDATE postings SET title_raw = $1, input_hash = $2 WHERE id = 1`, [NEW_TITLE, NEW_HASH]);
    expect(await visibleIds()).toEqual([]);
    // Reclassification under the same version: the unique (posting, version) row takes the new hash (no second row).
    await client.query(`UPDATE classifications SET input_hash = $1 WHERE posting_id = 1 AND version = 'v1'`, [NEW_HASH]);
    expect(await visibleIds()).toEqual([1]);
    expect(Number((await client.query(`SELECT count(*) FROM classifications`)).rows[0].count)).toBe(1);
  });

  test('an edit followed by an edit back is visible again with no new classification (hash equality is the rule)', async () => {
    await client.query(`UPDATE postings SET title_raw = $1, input_hash = $2`, [NEW_TITLE, NEW_HASH]);
    expect(await visibleIds()).toEqual([]);
    await client.query(`UPDATE postings SET title_raw = $1, input_hash = $2`, [TITLE, HASH]);
    expect(await visibleIds()).toEqual([1]);
  });

  test('a closed posting reopened with the same id shows again only with a classification that matches it', async () => {
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 1`);
    expect(await visibleIds()).toEqual([]);
    // Reopened (same id) but the posting changed while closed: the old classification no longer matches.
    await client.query(
      `UPDATE postings SET lifecycle = 'open', closed_at = NULL, miss_count = 0, title_raw = $1, input_hash = $2 WHERE id = 1`,
      [NEW_TITLE, NEW_HASH],
    );
    expect(await visibleIds()).toEqual([]);
    await client.query(`UPDATE classifications SET input_hash = $1 WHERE posting_id = 1`, [NEW_HASH]);
    expect(await visibleIds()).toEqual([1]);
  });

  test('a posting reopened unchanged is visible at once (its classification still matches the same input)', async () => {
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 1`);
    expect(await visibleIds()).toEqual([]);
    await client.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL, miss_count = 0 WHERE id = 1`);
    expect(await visibleIds()).toEqual([1]);
  });

  test('a reopened posting with no classification at the active version stays hidden', async () => {
    await client.query(`UPDATE classifications SET version = 'v0'`);
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL WHERE id = 1`);
    await client.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL WHERE id = 1`);
    expect(await visibleIds()).toEqual([]);
    await classify(1, { version: 'v1' });
    expect(await visibleIds()).toEqual([1]);
  });
});

describe('classification versions and the pointer (C6)', () => {
  test('a posting with two versions shows the active one only, once; flipping the pointer flips it with no row rewritten', async () => {
    await classify(1, { version: 'v2', role: 'research', seniority: 'staff', role_confidence: '0.950' });
    await classify(1, { version: 'v3', role: 'product', seniority: 'junior', role_confidence: '0.850' });
    const classificationsBefore = (await tableDigests(client)).get('classifications');

    const current = async () => (await client.query(`SELECT policy_version, role, seniority FROM visible_postings`)).rows;
    expect(await current()).toEqual([{ policy_version: 'v1', role: 'product', seniority: 'senior' }]);

    await client.query(`UPDATE active_policy_version SET version = 'v2'`);
    expect(await current()).toEqual([{ policy_version: 'v2', role: 'research', seniority: 'staff' }]);

    await client.query(`UPDATE active_policy_version SET version = 'v3'`);
    expect(await current()).toEqual([{ policy_version: 'v3', role: 'product', seniority: 'junior' }]);

    // Rolling back is the same one-row update and nothing was ever rewritten.
    await client.query(`UPDATE active_policy_version SET version = 'v1'`);
    expect(await current()).toEqual([{ policy_version: 'v1', role: 'product', seniority: 'senior' }]);
    expect((await tableDigests(client)).get('classifications')).toBe(classificationsBefore);
  });

  test('a pointer version that no classification carries shows nothing', async () => {
    await client.query(`UPDATE active_policy_version SET version = 'v-future'`);
    expect(await visibleIds()).toEqual([]);
  });

  test('a staged version is invisible until activated, and its hidden rows do not change what is visible', async () => {
    await addPosting(2, 1, { classification: null });
    // v2 is written alongside for posting 2 only (a partial rollout): nothing changes until the pointer flips.
    await classify(2, { version: 'v2' });
    expect(await visibleIds()).toEqual([1]);
    await client.query(`UPDATE active_policy_version SET version = 'v2'`);
    expect(await visibleIds()).toEqual([2]);
  });

  test('every posting appears at most once however many versions exist', async () => {
    for (let n = 2; n <= 6; n += 1) await addPosting(n, 1);
    for (const version of ['v2', 'v3', 'v4']) for (let n = 1; n <= 6; n += 1) await classify(n, { version });
    for (const version of ['v1', 'v2', 'v3', 'v4']) {
      await client.query(`UPDATE active_policy_version SET version = $1`, [version]);
      const result = await client.query<{ posting_id: string }>(`SELECT posting_id::text FROM visible_postings ORDER BY posting_id`);
      expect(result.rows.map((row) => row.posting_id), version).toEqual(['1', '2', '3', '4', '5', '6']);
    }
  });
});

describe('role families are data (J17): a second family is visible by inserts alone', () => {
  test('marketing: hidden while its role is disabled, visible once a role row is inserted or enabled, no schema change', async () => {
    await addPosting(2, 1, { classification: { role_family: 'marketing', role: 'growth' } });
    expect(await visibleIds()).toEqual([1]);

    await client.query(`UPDATE role_taxonomy SET enabled = true WHERE family = 'marketing' AND role = 'growth'`);
    expect(await visibleIds()).toEqual([1, 2]);

    // A brand-new family and role: nothing in the schema names them.
    await client.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('marketing', 'brand', true)`);
    await addPosting(3, 1, { classification: { role_family: 'marketing', role: 'brand', role_confidence: '0.820' } });
    expect(await visibleIds()).toEqual([1, 2, 3]);
    expect((await client.query(`SELECT role_family, role FROM visible_postings WHERE posting_id = 3`)).rows).toEqual([
      { role_family: 'marketing', role: 'brand' },
    ]);

    await client.query(`UPDATE role_taxonomy SET enabled = false WHERE family = 'marketing'`);
    expect(await visibleIds()).toEqual([1]);
  });
});

describe('the thresholds live in one place (visibility_settings)', () => {
  test('defaults after the migration: confidence 0.8, board age 8 hours', async () => {
    const fresh = await createTestDatabase();
    try {
      const other = await fresh.connect();
      await migrateTo(other, 'latest');
      const rows = await other.query(`SELECT id, min_role_confidence::text, board_max_age::text FROM visibility_settings`);
      expect(rows.rows).toEqual([{ id: true, min_role_confidence: '0.800', board_max_age: '08:00:00' }]);
    } finally {
      await fresh.drop();
    }
  });

  test('changing the confidence threshold changes visibility, in both directions, with no other change', async () => {
    await client.query(`UPDATE classifications SET role_confidence = 0.850`);
    expect(await visibleIds()).toEqual([1]);
    await client.query(`UPDATE visibility_settings SET min_role_confidence = 0.900`);
    expect(await visibleIds()).toEqual([]);
    await client.query(`UPDATE visibility_settings SET min_role_confidence = 0.850`);
    expect(await visibleIds()).toEqual([1]);
    await client.query(`UPDATE visibility_settings SET min_role_confidence = 0.500`);
    await client.query(`UPDATE classifications SET role_confidence = 0.600`);
    expect(await visibleIds()).toEqual([1]);
  });

  test('changing the board age changes visibility and expires_at together', async () => {
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1`, [ago(10 * HOUR)]);
    expect(await visibleIds()).toEqual([]);
    await client.query(`UPDATE visibility_settings SET board_max_age = interval '12 hours'`);
    expect(await visibleIds()).toEqual([1]);
    const row = (await client.query(`SELECT (expires_at - verified_at)::text AS window FROM visible_postings`)).rows[0];
    expect(row.window).toBe('12:00:00');
    await client.query(`UPDATE visibility_settings SET board_max_age = interval '2 hours'`);
    expect(await visibleIds()).toEqual([]);
  });

  test('the settings row is a single row that cannot go, and its values are checked', async () => {
    expect((await failure(client.query(`DELETE FROM visibility_settings`))).code).toBe('23514');
    expect((await failure(client.query(`INSERT INTO visibility_settings (id) VALUES (false)`))).constraint).toBe('visibility_settings_single_row_check');
    expect((await failure(client.query(`INSERT INTO visibility_settings (id) VALUES (true)`))).code).toBe('23505');
    expect((await failure(client.query(`UPDATE visibility_settings SET min_role_confidence = 1.5`))).constraint).toBe('visibility_settings_confidence_check');
    expect((await failure(client.query(`UPDATE visibility_settings SET min_role_confidence = -0.1`))).constraint).toBe('visibility_settings_confidence_check');
    expect((await failure(client.query(`UPDATE visibility_settings SET board_max_age = interval '0'`))).constraint).toBe('visibility_settings_max_age_check');
    expect((await failure(client.query(`UPDATE visibility_settings SET board_max_age = interval '-1 hour'`))).constraint).toBe('visibility_settings_max_age_check');
  });

  test('without the settings row the view shows nothing (fail closed)', async () => {
    await client.query('BEGIN');
    try {
      await client.query(`TRUNCATE visibility_settings`);
      expect(await visibleIds()).toEqual([]);
    } finally {
      await client.query('ROLLBACK');
    }
    expect(await visibleIds()).toEqual([1]);
  });
});

describe('expiry columns (C1)', () => {
  test('expires_at equals verified_at plus 8 h for every row, and verified_at is the board last_healthy_fetch_at', async () => {
    await addBoard(2, { board: { last_healthy_fetch_at: ago(7 * HOUR + 59 * MINUTE) } });
    await addPosting(2);
    await addBoard(3, { board: { last_healthy_fetch_at: ago(30 * SECOND) } });
    await addPosting(3);
    const rows = (
      await client.query<{ posting_id: string; verified_at: Date; expires_at: Date; fresh: boolean; exact: boolean }>(
        `SELECT v.posting_id::text, v.verified_at, v.expires_at, v.verified_at = b.last_healthy_fetch_at AS fresh,
                v.expires_at = v.verified_at + interval '8 hours' AS exact
           FROM visible_postings v JOIN boards b ON b.id = v.board_id ORDER BY v.posting_id`,
      )
    ).rows;
    expect(rows.map((row) => row.posting_id)).toEqual(['1', '2', '3']);
    for (const row of rows) {
      expect(row.fresh).toBe(true);
      expect(row.exact).toBe(true);
      expect(row.expires_at.getTime() - row.verified_at.getTime()).toBe(8 * HOUR);
    }
    expect(rows[2].verified_at.toISOString()).toBe(ago(30 * SECOND));
    expect(rows[2].expires_at.toISOString()).toBe(new Date(Date.parse(ago(30 * SECOND)) + 8 * HOUR).toISOString());
  });
});

describe('the per-source off switch (row D27a, J134 c): `ats_terms.enabled` and `visible_postings`', () => {
  /** A second source, `lever`, with one board and one posting, so "other sources are untouched" is a fact the tests read. */
  async function addLeverBoard(n: number): Promise<void> {
    await addBoard(n, { board: { ats: 'lever', host: 'api.lever.co', slug: `lever${n}` } });
    await addPosting(n);
  }
  const switchOff = (ats: string, reason = 'a terms question is open') =>
    client.query(`INSERT INTO ats_terms (ats, allow_summary, enabled, disabled_at, disabled_reason) VALUES ($1, false, false, $2, $3) ON CONFLICT (ats) DO UPDATE SET enabled = false, disabled_at = EXCLUDED.disabled_at, disabled_reason = EXCLUDED.disabled_reason`, [ats, ago(MINUTE), reason]);
  const switchOn = (ats: string) => client.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = $1`, [ats]);

  test('a source with NO ats_terms row is ENABLED (the opposite default of allow_summary): the baseline posting is visible with allow_summary false', async () => {
    expect((await client.query(`SELECT count(*)::int AS n FROM ats_terms`)).rows[0].n).toBe(0);
    expect(await visibleIds()).toEqual([1]);
    expect((await client.query(`SELECT allow_summary FROM visible_postings`)).rows).toEqual([{ allow_summary: false }]);
  });

  test('a row with the default (enabled = true) changes nothing', async () => {
    await client.query(`INSERT INTO ats_terms (ats, allow_summary) VALUES ('greenhouse', true)`);
    expect(await visibleIds()).toEqual([1]);
    expect((await client.query(`SELECT enabled, disabled_at, disabled_reason FROM ats_terms`)).rows).toEqual([{ enabled: true, disabled_at: null, disabled_reason: null }]);
  });

  test('switching a source off hides ALL its postings at once (every board, every posting) and leaves the other source untouched; switching it on shows them again with no refetch', async () => {
    await addBoard(2); // a second greenhouse board
    await addPosting(2);
    await addPosting(3, 2);
    await addLeverBoard(4);
    expect(await visibleIds()).toEqual([1, 2, 3, 4]);
    const before = await tableDigests(client);

    await switchOff('greenhouse');
    expect(await visibleIds()).toEqual([4]); // every greenhouse posting is gone from the view, the lever one stays
    const off = new Map(await tableDigests(client));
    for (const table of ['postings', 'boards', 'classifications', 'companies']) expect(off.get(table), `${table} is untouched by the switch`).toBe(before.get(table));

    await switchOn('greenhouse');
    expect(await visibleIds()).toEqual([1, 2, 3, 4]); // back, from the same rows: nothing was fetched or rewritten
    expect(new Map(await tableDigests(client)).get('postings')).toBe(before.get('postings'));
    expect(new Map(await tableDigests(client)).get('boards')).toBe(before.get('boards'));
  });

  test('the view reads the switch live, in the same statement: a disabled source never leaks into a query, and the other conditions still decide for the enabled ones', async () => {
    await addLeverBoard(2);
    await switchOff('lever');
    expect(await visibleIds()).toEqual([1]);
    await client.query(`UPDATE boards SET tier = 'watching' WHERE id = 1`); // an enabled source still needs its own conditions
    expect(await visibleIds()).toEqual([]);
    await client.query(`UPDATE boards SET tier = 'active' WHERE id = 1`);
    await switchOn('lever');
    expect(await visibleIds()).toEqual([1, 2]);
  });

  test('the 8 h freshness rule still applies after switching on: a board that was not healthy within 8 h stays hidden, a fresh one shows', async () => {
    await addBoard(2);
    await addPosting(2);
    await switchOff('greenhouse');
    expect(await visibleIds()).toEqual([]);
    // while the source was off board 2 went stale (no fetch ran: the claim never took it); board 1 got a fetch by hand (as if another path wrote it)
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 2`, [ago(9 * HOUR)]);
    await switchOn('greenhouse');
    expect(await visibleIds()).toEqual([1]);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 2`, [ago(8 * HOUR - SECOND)]);
    expect(await visibleIds()).toEqual([1, 2]);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 2`, [ago(8 * HOUR)]); // strictly younger than 8 h
    expect(await visibleIds()).toEqual([1]);
  });

  test('jb_as_of() still controls the clock: a source switched on is hidden again when the clock moves past 8 h, with the switch untouched', async () => {
    await switchOff('greenhouse');
    await switchOn('greenhouse');
    expect(await visibleIds()).toEqual([1]);
    await setClock(new Date(Date.parse(AS_OF) + 7 * HOUR + 30 * MINUTE).toISOString()); // the board was healthy 1 h before AS_OF: 8 h 30 min old now
    expect(await visibleIds()).toEqual([]);
    await setClock(AS_OF);
    await switchOff('greenhouse');
    expect(await visibleIds()).toEqual([]);
  });

  test('the columns and their order are unchanged by the switch (the snapshot builder, the report and the freshness sample read them): the Drizzle declaration still equals the view', async () => {
    const declared = Object.values(getViewConfig(visiblePostings).selectedFields as Record<string, { name: string }>).map((field) => field.name);
    const actual = (await client.query<{ column_name: string }>(`SELECT column_name FROM information_schema.columns WHERE table_name = 'visible_postings' ORDER BY ordinal_position`)).rows.map((row) => row.column_name);
    expect(actual).toEqual(declared);
    expect(actual).not.toContain('enabled');
  });

  test('the check of the table refuses a half-written switch: off needs a time and a reason of 1 to 500 characters that is not blank; on needs both NULL', async () => {
    const write = (set: string, values: unknown[] = []) => failure(client.query(`INSERT INTO ats_terms (ats, allow_summary, enabled, disabled_at, disabled_reason) VALUES ('probe', false, ${set})`, values));
    expect((await write(`false, NULL, NULL`)).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`false, now(), NULL`)).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`false, NULL, 'why'`)).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`false, now(), ''`)).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`false, now(), $1`, ['  \t\n'])).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`false, now(), $1`, ['x'.repeat(501)])).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`true, now(), NULL`)).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`true, NULL, 'still a reason'`)).constraint).toBe('ats_terms_enabled_check');
    expect((await write(`NULL, NULL, NULL`)).code).toBe('23502'); // NOT NULL
    await client.query(`INSERT INTO ats_terms (ats, allow_summary, enabled, disabled_at, disabled_reason) VALUES ('ok500', false, false, now(), $1), ('ok1', false, false, now(), 'x'), ('on', false, true, NULL, NULL)`, ['\u{1d11e}'.repeat(500)]); // characters, not bytes
  });
});

describe('the controlled clock (GB-12)', () => {
  test('jb_as_of() returns the setting when set, and real time when it is empty or never set', async () => {
    const asOf = async (c: pg.Client) => (await c.query<{ at: Date; real: Date }>(`SELECT jb_as_of() AS at, now() AS real`)).rows[0];

    let value = await asOf(client);
    expect(value.at.toISOString()).toBe(AS_OF);

    await setClock('');
    value = await asOf(client);
    expect(value.at.getTime()).toBe(value.real.getTime());

    // A session that never touched the setting.
    const untouched = await db.connect();
    value = await asOf(untouched);
    expect(value.at.getTime()).toBe(value.real.getTime());
  });

  test('without the setting the view uses real time', async () => {
    await setClock('');
    // The baseline board was fetched 1 h before the fixed AS_OF (in the past); real time is long after that + 8 h.
    expect(await visibleIds()).toEqual([]);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = now() - interval '7 hours 59 minutes'`);
    expect(await visibleIds()).toEqual([1]);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = now() - interval '8 hours 1 second'`);
    expect(await visibleIds()).toEqual([]);

    // A session that never set the variable behaves the same.
    const untouched = await db.connect();
    const count = await untouched.query(`SELECT count(*)::int AS n FROM visible_postings`);
    expect(count.rows[0].n).toBe(0);
    await client.query(`UPDATE boards SET last_healthy_fetch_at = now()`);
    expect((await untouched.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows[0].n).toBe(1);
  });

  test('SET LOCAL scopes the clock to one transaction, and now() inside it is the transaction start', async () => {
    await setClock('');
    await client.query(`UPDATE boards SET last_healthy_fetch_at = $1`, [ago(HOUR)]);
    expect(await visibleIds()).toEqual([]);
    await client.query('BEGIN');
    try {
      await client.query(`SELECT set_config('jb.as_of', $1, true)`, [AS_OF]);
      expect(await visibleIds()).toEqual([1]);
    } finally {
      await client.query('ROLLBACK');
    }
    expect(await visibleIds()).toEqual([]);
  });

  test('a malformed as_of fails loudly instead of being ignored', async () => {
    await setClock('not a time');
    expect((await failure(client.query(`SELECT * FROM visible_postings`))).code).toBe('22007');
  });
});

describe('rollback of 0003', () => {
  test('the .down.sql drops the view, the clock function and the settings table, and nothing else', async () => {
    const other = await createTestDatabase();
    try {
      const c = await other.connect();
      const ids = listMigrations().map((migration) => migration.id);
      // Not the last migration any more (0004 came after it): 0003 and the one before it, by name.
      const id0003 = '0003_visible_postings';
      expect(ids).toContain(id0003);
      const previous = ids[ids.indexOf(id0003) - 1];

      await migrateTo(c, previous);
      await populate[previous](c);
      const signatureBefore = await schemaSignature(c);
      const digestsBefore = await tableDigests(c);

      await migrateTo(c, id0003);
      expect((await c.query(`SELECT to_regclass('visible_postings') AS v, to_regclass('visibility_settings') AS t`)).rows[0]).toEqual({
        v: 'visible_postings',
        t: 'visibility_settings',
      });
      expect((await c.query(`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'jb_as_of'`)).rows[0].n).toBe(1);

      await migrateTo(c, previous);
      expect((await c.query(`SELECT to_regclass('visible_postings') AS v, to_regclass('visibility_settings') AS t`)).rows[0]).toEqual({
        v: null,
        t: null,
      });
      expect((await c.query(`SELECT count(*)::int AS n FROM pg_proc WHERE proname = 'jb_as_of'`)).rows[0].n).toBe(0);
      expect((await readActual(c)).tables.has('visibility_settings')).toBe(false);
      // The previous schema is back, byte for byte, and no row changed.
      expect(await schemaSignature(c)).toBe(signatureBefore);
      expect(await tableDigests(c)).toEqual(digestsBefore);

      // And up again restores the identical 0003 schema.
      await migrateTo(c, id0003);
      const signatureUp = await schemaSignature(c, { singletons: false });
      const reference = await createTestDatabase();
      try {
        const r = await reference.connect();
        await migrateTo(r, id0003);
        expect(signatureUp).toBe(await schemaSignature(r, { singletons: false }));
      } finally {
        await reference.drop();
      }
    } finally {
      await other.drop();
    }
  });

  test('the up-to-down signature includes the view definition (a changed view would be caught)', async () => {
    const signature = await schemaSignature(client);
    expect(signature).toContain('visible_postings');
    expect(signature).toContain('jb_as_of');
    expect(signature).toContain('visibility_settings');
  });
});
