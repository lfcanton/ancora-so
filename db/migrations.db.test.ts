// Row D1a: the migrations on a REAL local PostgreSQL (npm run test:db).
// (a) empty database to the latest migration, (b) latest down to zero and up again,
// (c) from a prior populated schema, (d) see constraints.db.test.ts.

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { appliedIds, listMigrations, migrateTo } from './migrate.ts';
import {
  expectedFromDrizzle,
  readActual,
  schemaSignature,
  tableDigests,
} from './testing/introspect.ts';
import { CHANGED_COLUMNS, CURRENT_CLASSIFICATIONS, populate, verify } from './testing/populated.ts';
import { createTestDatabase, failure, type TestDatabase } from './testing/testDatabase.ts';
import { LIMITS, rawPostingSchema, salarySchema, SALARY_PERIODS } from '../pipeline/core/rawPosting.ts';
import { loadKnownPostings } from '../pipeline/commit/knownPostings.ts';
import { ATS_POSTED_RAW_MAX, ATS_REVISION_BLANK_PATTERN, LOCATIONS_RAW_MAX, REQUISITION_ID_MAX, TEAM_RAW_MAX } from './schema/postings.ts';
import { SALARY_PERIODS as SCHEMA_SALARY_PERIODS } from './schema/classifications.ts';
import { readFileSync } from 'node:fs';

const migrations = listMigrations();
const ids = migrations.map((migration) => migration.id);
const databases: TestDatabase[] = [];

async function freshDatabase(): Promise<{ db: TestDatabase; client: pg.Client }> {
  const db = await createTestDatabase();
  databases.push(db);
  return { db, client: await db.connect() };
}

afterAll(async () => {
  await Promise.all(databases.map((db) => db.drop()));
});

/** Every table architecture.md §3 names (the (R2) alerts tables are deferred) and its named columns. */
const ARCHITECTURE_SECTION_3: Record<string, string[]> = {
  companies: [
    'id', 'name', 'canonical_domain', 'country', 'blocked', 'logo_blocked', 'industry', 'logo_path',
    'logo_fetched_at', 'wikidata_id', 'founded', 'hq', 'size_band', 'website',
  ],
  boards: [
    'id', 'company_id', 'ats', 'slug', 'host', 'tier', 'next_due_at', 'last_fetch_at', 'last_healthy_fetch_at',
    'last_job_count', 'consecutive_failures', 'not_found_count', 'first_not_found_at', 'last_in_scope_seen_at',
    'suspect_since', 'suspect_streak', 'lease_owner', 'lease_until', 'discovered_via',
  ],
  fetches: ['id', 'board_id', 'run_id', 'started_at', 'outcome', 'http_status', 'job_count', 'error'],
  postings: [
    'id', 'board_id', 'external_id', 'url', 'apply_url', 'title_raw', 'location_raw', 'workplace_raw',
    'employment_type_raw', 'salary_raw', 'department_raw', 'desc_excerpt', 'desc_hash', 'ats_posted_at',
    'first_seen_at', 'last_seen_at', 'lifecycle', 'miss_count', 'closed_at', 'input_hash', 'cluster_key',
  ],
  role_taxonomy: ['family', 'role', 'enabled'],
  classifications: [
    'posting_id', 'version', 'input_hash', 'status', 'role_family', 'role', 'track', 'experience_min',
    'experience_max', 'languages', 'visa', 'relocation', 'tools', 'remote_hours', 'key_skills', 'reports_to',
    'portfolio', 'interview_process', 'equity', 'apply_by', 'summary', 'focus_tags', 'seniority',
    'employment_type', 'work_mode', 'remote_regions', 'remote_countries', 'countries', 'city_ids',
    'salary_min', 'salary_max', 'salary_currency', 'salary_period', 'field_meta', 'cost_usd',
  ],
  recheck_requests: ['id', 'ip_hash'],
  suggestions: ['id', 'ip_hash'],
  counters: ['day', 'kind', 'key', 'n'],
  model_spend: ['billed_usd', 'reserved_usd', 'calls'],
  geo_cities: ['geoname_id'],
  ats_terms: ['ats', 'allow_summary', 'terms_checked_at', 'notes', 'enabled', 'disabled_at', 'disabled_reason'],
};

/** Tables the contracts imply beyond §3 (C1, C2, C3, C5, C6). */
const CONTRACT_TABLES = [
  'scheduled_polls', 'drained_batches', 'snapshot_pointer', 'active_policy_version', 'host_permits',
  'attempts', 'reservations',
];

describe('(a) empty database to the latest migration', () => {
  let client: pg.Client;

  beforeAll(async () => {
    ({ client } = await freshDatabase());
    const result = await migrateTo(client, 'latest');
    expect(result.up).toEqual(ids);
  });

  test('the ledger lists every migration, in order', async () => {
    expect(await appliedIds(client)).toEqual(ids);
  });

  test('extensions unaccent and pg_trgm are enabled and usable', async () => {
    const actual = await readActual(client);
    expect(actual.extensions.has('unaccent')).toBe(true);
    expect(actual.extensions.has('pg_trgm')).toBe(true);
    const probe = await client.query<{ plain: string; score: number }>(
      `SELECT unaccent('Zürich Málaga') AS plain, similarity('designer', 'designers') AS score`,
    );
    expect(probe.rows[0].plain).toBe('Zurich Malaga');
    expect(probe.rows[0].score).toBeGreaterThan(0.5);
  });

  test('tables, columns, indexes, constraints and sequences are exactly what db/schema says', async () => {
    const expected = expectedFromDrizzle();
    const actual = await readActual(client);

    expect([...actual.tables.keys()].sort()).toEqual([...expected.tables.keys()].sort());
    expect([...actual.sequences].sort()).toEqual([...expected.sequences].sort());

    for (const [name, table] of expected.tables) {
      const found = actual.tables.get(name);
      expect(found, `table ${name} is missing`).toBeDefined();
      if (!found) continue;
      expect(Object.fromEntries(found.columns), `columns of ${name}`).toEqual(Object.fromEntries(table.columns));
      expect(Object.fromEntries(found.indexes), `indexes of ${name}`).toEqual(Object.fromEntries(table.indexes));
      expect([...found.checks].sort(), `checks of ${name}`).toEqual([...table.checks].sort());
      expect([...found.foreignKeys].sort(), `foreign keys of ${name}`).toEqual([...table.foreignKeys].sort());
      expect([...found.uniqueConstraints].sort(), `unique constraints of ${name}`).toEqual([...table.uniqueConstraints].sort());
      expect(found.primaryKey, `primary key of ${name}`).toEqual(table.primaryKey);
    }
  });

  test('every table and column named in architecture §3 exists (independent of the Drizzle schema)', async () => {
    const actual = await readActual(client);
    for (const [table, columns] of Object.entries(ARCHITECTURE_SECTION_3)) {
      const found = actual.tables.get(table);
      expect(found, `table ${table}`).toBeDefined();
      for (const column of columns) {
        expect(found?.columns.has(column), `${table}.${column}`).toBe(true);
      }
    }
    for (const table of CONTRACT_TABLES) expect(actual.tables.has(table), table).toBe(true);
  });

  test('the four indexes of §3 and the contract indexes have the documented shape', async () => {
    const actual = await readActual(client);
    const index = (table: string, name: string) => actual.tables.get(table)?.indexes.get(name);
    expect(index('postings', 'postings_board_id_lifecycle_idx')).toEqual({ unique: false, columns: ['board_id', 'lifecycle'], partial: false });
    expect(index('boards', 'boards_tier_next_due_at_idx')).toEqual({ unique: false, columns: ['tier', 'next_due_at'], partial: false });
    // "Current" is derived from the pointer (D1a-1): one candidate per posting and version, no stored flag.
    expect(index('classifications', 'classifications_posting_version_uq')).toEqual({ unique: true, columns: ['posting_id', 'version'], partial: false });
    expect(index('classifications', 'classifications_current_posting_uq')).toBeUndefined();
    expect(actual.tables.get('classifications')?.columns.has('is_current')).toBe(false);
    expect(index('fetches', 'fetches_started_at_idx')).toEqual({ unique: false, columns: ['started_at'], partial: false });
    expect(index('fetches', 'fetches_poll_id_uq')).toEqual({ unique: true, columns: ['poll_id'], partial: false });
    expect(index('drained_batches', 'drained_batches_pkey')).toEqual({ unique: true, columns: ['batch_id'], partial: false });
    expect(index('postings', 'postings_board_id_external_id_uq')).toEqual({ unique: true, columns: ['board_id', 'external_id'], partial: false });
    expect(index('companies', 'companies_canonical_domain_uq')).toEqual({ unique: true, columns: ['canonical_domain'], partial: false });
  });

  test('the two single-row tables hold their initial row', async () => {
    const pointer = await client.query(`SELECT id, g::text, cut_at::text FROM snapshot_pointer`);
    expect(pointer.rows).toEqual([{ id: true, g: '0', cut_at: '-infinity' }]);
    const policy = await client.query(`SELECT id, version, field_policy FROM active_policy_version`);
    expect(policy.rows).toEqual([{ id: true, version: '0', field_policy: {} }]);
    // The generation sequence is usable.
    const next = await client.query(`SELECT nextval('snapshot_generation_seq')::text AS g`);
    expect(next.rows[0].g).toBe('1');
  });

  test('the migrations create no seed data (role_taxonomy and ats_terms are empty)', async () => {
    const counts = await client.query(`SELECT (SELECT count(*) FROM role_taxonomy)::int AS roles, (SELECT count(*) FROM ats_terms)::int AS ats`);
    expect(counts.rows[0]).toEqual({ roles: 0, ats: 0 });
  });
});

describe('(b) rollback: latest down to zero and back up', () => {
  test('down to zero leaves nothing but the ledger, and up again restores an equivalent schema', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const first = await schemaSignature(client);

    const down = await migrateTo(client, 'zero');
    expect(down.down).toEqual([...ids].reverse());
    const actual = await readActual(client);
    expect([...actual.tables.keys()]).toEqual([]);
    expect([...actual.sequences]).toEqual([]);
    expect(actual.extensions.has('unaccent')).toBe(false);
    expect(actual.extensions.has('pg_trgm')).toBe(false);
    expect(await appliedIds(client)).toEqual([]);

    await migrateTo(client, 'latest');
    expect(await schemaSignature(client)).toBe(first);
  });

  test('every migration rolls back to the schema it started from, one step at a time', async () => {
    const { client } = await freshDatabase();
    const signatures: string[] = [];
    for (const id of ids) {
      await migrateTo(client, id);
      signatures.push(await schemaSignature(client));
    }
    for (let index = ids.length - 1; index > 0; index -= 1) {
      await migrateTo(client, ids[index - 1]);
      expect(await schemaSignature(client), `after rolling back ${ids[index]}`).toBe(signatures[index - 1]);
    }
  });

  test('a failing migration rolls back whole and leaves the ledger alone', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, ids[0]);
    // Two companies that differ only by case: 0001 cannot normalise them.
    await client.query(`INSERT INTO companies (name, canonical_domain) VALUES ('A', 'Dup.com'), ('B', 'dup.com')`);
    const failed = await failure(migrateTo(client, 'latest'));
    expect(failed.code).toBe('23505');
    expect(await appliedIds(client)).toEqual([ids[0]]);
    const rows = await client.query(`SELECT canonical_domain FROM companies ORDER BY id`);
    expect(rows.rows.map((row) => row.canonical_domain)).toEqual(['Dup.com', 'dup.com']);
    const actual = await readActual(client);
    expect(actual.tables.get('companies')?.checks.has('companies_canonical_domain_check')).toBe(false);
  });
});

describe('extensions: a rollback removes only what 0000_init installed (D1a-4)', () => {
  async function extensionMarker(client: pg.Client) {
    const rows = await client.query(`SELECT extension, installed_by_init FROM migration_extensions ORDER BY extension`);
    return rows.rows;
  }

  test('preinstalled and populated: up to latest and down to zero keeps both extensions', async () => {
    const { client } = await freshDatabase();
    await client.query('CREATE EXTENSION unaccent');
    await client.query('CREATE EXTENSION pg_trgm');
    await migrateTo(client, ids[0]);
    expect(await extensionMarker(client)).toEqual([
      { extension: 'pg_trgm', installed_by_init: false },
      { extension: 'unaccent', installed_by_init: false },
    ]);
    await populate[ids[0]](client);
    await migrateTo(client, 'latest');
    expect(Number((await client.query(`SELECT count(*) FROM postings`)).rows[0].count)).toBeGreaterThan(0);

    await migrateTo(client, 'zero');
    const actual = await readActual(client);
    expect(actual.extensions.has('unaccent')).toBe(true);
    expect(actual.extensions.has('pg_trgm')).toBe(true);
    expect([...actual.tables.keys()]).toEqual([]);
    // The marker went with the rollback; the extensions still work.
    expect((await client.query(`SELECT to_regclass('migration_extensions') AS marker`)).rows[0].marker).toBeNull();
    expect((await client.query(`SELECT unaccent('Málaga') AS plain`)).rows[0].plain).toBe('Malaga');
  });

  test('installed by 0000: down to zero removes both, and a second up records them again', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, ids[0]);
    expect(await extensionMarker(client)).toEqual([
      { extension: 'pg_trgm', installed_by_init: true },
      { extension: 'unaccent', installed_by_init: true },
    ]);
    await migrateTo(client, 'latest');
    await migrateTo(client, 'zero');
    const actual = await readActual(client);
    expect(actual.extensions.has('unaccent')).toBe(false);
    expect(actual.extensions.has('pg_trgm')).toBe(false);
    await migrateTo(client, ids[0]);
    expect((await extensionMarker(client)).map((row) => row.installed_by_init)).toEqual([true, true]);
  });

  test('one preinstalled, one installed by 0000: only the second is removed', async () => {
    const { client } = await freshDatabase();
    await client.query('CREATE EXTENSION unaccent');
    await migrateTo(client, 'latest');
    expect(await extensionMarker(client)).toEqual([
      { extension: 'pg_trgm', installed_by_init: true },
      { extension: 'unaccent', installed_by_init: false },
    ]);
    await migrateTo(client, 'zero');
    const actual = await readActual(client);
    expect(actual.extensions.has('unaccent')).toBe(true);
    expect(actual.extensions.has('pg_trgm')).toBe(false);
  });

  test('no CASCADE: an object outside this schema that uses an extension makes the rollback fail whole', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    await client.query(`CREATE TABLE outside_use (x text DEFAULT unaccent('Á'))`);
    const failed = await failure(migrateTo(client, 'zero'));
    expect(failed.code).toBe('2BP01');
    // The failed step rolled back: the ledger still lists 0000 and its tables are intact.
    expect(await appliedIds(client)).toContain(ids[0]);
    const actual = await readActual(client);
    expect(actual.tables.has('classifications')).toBe(true);
    expect(actual.extensions.has('unaccent')).toBe(true);
  });
});

describe('(c) from a prior populated schema', () => {
  test('every migration has populated data for the schema before it, and checks for itself', () => {
    for (const [index, id] of ids.entries()) {
      if (index < ids.length - 1) {
        expect(populate[id], `db/testing/populated.ts needs populate["${id}"] (data at the schema before ${ids[index + 1]})`).toBeDefined();
      }
      if (index > 0) {
        expect(verify[id], `db/testing/populated.ts needs verify["${id}"] (or 'schema-only')`).toBeDefined();
      }
    }
  });

  test.each(ids.slice(1).map((id, index) => ({ id, previous: ids[index] })))(
    'rows inserted at $previous survive $id with correct values',
    async ({ id, previous }) => {
      const { client } = await freshDatabase();
      await migrateTo(client, previous);
      await populate[previous](client);

      const exclude = CHANGED_COLUMNS[id] ?? {};
      const before = await tableDigests(client, exclude);
      const rowsBefore = await client.query(`SELECT (SELECT count(*) FROM postings) AS postings, (SELECT count(*) FROM companies) AS companies`);
      expect(Number(rowsBefore.rows[0].postings)).toBeGreaterThan(0);

      await migrateTo(client, id);
      const after = await tableDigests(client, exclude);

      const check = verify[id];
      expect(check).toBeDefined();
      if (check === 'schema-only') {
        expect(after).toEqual(before);
      } else {
        await check({ client, before, after });
      }

      // The populated database still reaches the latest schema and its signature matches an empty one.
      await migrateTo(client, 'latest');
      const reference = await freshDatabase();
      await migrateTo(reference.client, 'latest');
      expect(await schemaSignature(client, { singletons: false })).toBe(await schemaSignature(reference.client, { singletons: false }));
    },
  );
});

describe('0002 classification currentness on a populated database (D1a-1)', () => {
  const id2 = '0002_classification_current_from_pointer';

  test('up: every row survives; current is exactly the rows at the active version', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, ids[1]);
    await populate[ids[1]](client);
    // Before: the old flag marks rows 1 and 3 current; the pointer says 'rules-1'.
    const flagged = await client.query(`SELECT id FROM classifications WHERE is_current ORDER BY id`);
    expect(flagged.rows).toEqual([{ id: '1' }, { id: '3' }]);
    const versions = await client.query(`SELECT id, version FROM classifications ORDER BY id`);

    await migrateTo(client, id2);
    // Row 2 (older version, never current) and row 3 (flagged current at a version the pointer
    // does not name) are kept unchanged and read as not current; only the row at 'rules-1' is current.
    expect((await client.query(`SELECT id, version FROM classifications ORDER BY id`)).rows).toEqual(versions.rows);
    expect((await client.query(CURRENT_CLASSIFICATIONS)).rows).toEqual([{ id: '1' }]);
  });

  test('up fails whole when a posting has two rows for one version (the old key allowed it)', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, ids[1]);
    await populate[ids[1]](client);
    await client.query(
      `INSERT INTO classifications (id, posting_id, version, input_hash, status) VALUES (900, 1, 'rules-1', $1, 'pending')`,
      ['b'.repeat(64)],
    );
    const failed = await failure(migrateTo(client, id2));
    expect(failed.code).toBe('23505');
    expect(await appliedIds(client)).toEqual([ids[0], ids[1]]);
    expect((await readActual(client)).tables.get('classifications')?.columns.has('is_current')).toBe(true);
  });

  test('down: the flag returns as (version = active version) and the old keys come back', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, ids[1]);
    await populate[ids[1]](client);
    await migrateTo(client, id2);
    // Roll the pointer to another version first: the restored flag follows the pointer as it is.
    await client.query(`UPDATE active_policy_version SET version = 'rules-2'`);
    await migrateTo(client, ids[1]);
    const flagged = await client.query(`SELECT id FROM classifications WHERE is_current ORDER BY id`);
    expect(flagged.rows).toEqual([{ id: '3' }]);
    const actual = await readActual(client);
    expect(actual.tables.get('classifications')?.indexes.get('classifications_current_posting_uq')).toEqual({
      unique: true,
      columns: ['posting_id'],
      partial: true,
    });
    expect(actual.tables.get('classifications')?.uniqueConstraints.has('classifications_posting_version_input_uq')).toBe(true);
    expect(actual.tables.get('classifications')?.uniqueConstraints.has('classifications_posting_version_uq')).toBe(false);
    // And up again is clean.
    await migrateTo(client, id2);
    expect((await client.query(CURRENT_CLASSIFICATIONS)).rows).toEqual([{ id: '3' }]);
  });
});

describe('0005 ats_revision on a populated database (D7a, backlog 185)', () => {
  const id5 = '0005_postings_ats_revision';
  const previous = '0004_robots_cache';

  test('down: the column and its check go, every other column of every row is untouched, and up again reads NULL', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id5);
    await client.query(`UPDATE postings SET ats_revision = '2026-12-20T09:00:00.000Z' WHERE id = 1`);
    const withStamp = await tableDigests(client, { postings: ['ats_revision'] });

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id5]);
    const actual = await readActual(client);
    expect(actual.tables.get('postings')?.columns.has('ats_revision')).toBe(false);
    expect(actual.tables.get('postings')?.checks.has('postings_ats_revision_check')).toBe(false);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    // The rows (and so the descriptions the stamps protected) survived the rollback byte for byte.
    expect(await tableDigests(client)).toEqual(withStamp);
    expect(Number((await client.query(`SELECT count(*) FROM postings`)).rows[0].count)).toBe(2);

    // A stamp does not come back (the column is re-added as NULL): "fetch in full", never a wrong "unchanged".
    await migrateTo(client, id5);
    expect((await client.query(`SELECT ats_revision FROM postings ORDER BY id`)).rows).toEqual([{ ats_revision: null }, { ats_revision: null }]);
  });

  test('up from empty: the column is nullable text without a default, and the check is validated', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const column = await client.query(
      `SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'postings' AND column_name = 'ats_revision'`,
    );
    expect(column.rows).toEqual([{ data_type: 'text', is_nullable: 'YES', column_default: null }]);
    const check = await client.query(`SELECT convalidated, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'postings_ats_revision_check'`);
    expect(check.rows).toHaveLength(1);
    expect(check.rows[0].convalidated).toBe(true);
  });
});

describe('0006 team_raw on a populated database (D8a, backlog 167)', () => {
  const id6 = '0006_postings_team_raw';
  const previous = '0005_postings_ats_revision';

  test('down: the column and its check go, every other column of every row is untouched, and up again reads NULL', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id6);
    await client.query(`UPDATE postings SET team_raw = 'Brand' WHERE id = 1`);
    const withTeam = await tableDigests(client, { postings: ['team_raw'] });

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id6]);
    const actual = await readActual(client);
    expect(actual.tables.get('postings')?.columns.has('team_raw')).toBe(false);
    expect(actual.tables.get('postings')?.checks.has('postings_team_raw_check')).toBe(false);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    // The rows survived the rollback byte for byte (the 0005 stamp and the hashes included).
    expect(await tableDigests(client)).toEqual(withTeam);
    expect(Number((await client.query(`SELECT count(*) FROM postings`)).rows[0].count)).toBe(2);
    expect((await client.query(`SELECT ats_revision FROM postings ORDER BY id`)).rows).toEqual([{ ats_revision: '2026-12-20T09:00:00.000Z' }, { ats_revision: null }]);

    // A team does not come back (the column is re-added as NULL).
    await migrateTo(client, id6);
    expect((await client.query(`SELECT team_raw FROM postings ORDER BY id`)).rows).toEqual([{ team_raw: null }, { team_raw: null }]);
  });

  test('up from empty: the column is nullable text without a default, and the check is validated and says 500 characters', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const column = await client.query(
      `SELECT data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'postings' AND column_name = 'team_raw'`,
    );
    expect(column.rows).toEqual([{ data_type: 'text', is_nullable: 'YES', column_default: null }]);
    const check = await client.query(`SELECT convalidated, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'postings_team_raw_check'`);
    expect(check.rows).toHaveLength(1);
    expect(check.rows[0].convalidated).toBe(true);
    expect(check.rows[0].def).toContain('char_length(team_raw) <= 500');
    expect(TEAM_RAW_MAX).toBe(500);
  });

  test('the core and the database agree on the limit: a 500-character team is stored, 501 is refused by both', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
    await client.query(`INSERT INTO boards (id, company_id, ats, slug, host) VALUES (1, 1, 'lever', 'acme', 'api.lever.co')`);
    const insert = (value: string) =>
      client.query(
        `INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, team_raw) VALUES (1, $1, 'https://jobs.lever.co/acme/1', 'T', $2, $3)`,
        [`ext-${value.length}`, 'a'.repeat(64), value],
      );
    await insert('t'.repeat(500));
    await expect(insert('t'.repeat(501))).rejects.toMatchObject({ code: '23514', constraint: 'postings_team_raw_check' });
    expect(rawPostingSchema.shape.teamRaw.safeParse('t'.repeat(500)).success).toBe(true);
    expect(rawPostingSchema.shape.teamRaw.safeParse('t'.repeat(501)).success).toBe(false);
  });
});

// D7a-2: the stamp's CHECK and the core's zod rule (`trim()` is not blank, at most 256 code points) say the
// same thing, for the characters JS treats as whitespace and for those it does not.
describe('0005 ats_revision: the CHECK agrees with the core (D7a-2)', () => {
  const stampRule = rawPostingSchema.shape.revision;
  const cases: { name: string; value: string }[] = [
    { name: 'empty', value: '' },
    { name: 'a space', value: ' ' },
    { name: 'a tab', value: '\t' },
    { name: 'a newline', value: '\n' },
    { name: 'a carriage return and a form feed', value: '\r\f' },
    { name: 'a vertical tab', value: '\v' },
    { name: 'a no-break space (U+00A0)', value: '\u00a0' },
    { name: 'an ogham space mark (U+1680)', value: '\u1680' },
    { name: 'an em space (U+2003)', value: '\u2003' },
    { name: 'a line separator (U+2028)', value: '\u2028' },
    { name: 'a paragraph separator (U+2029)', value: '\u2029' },
    { name: 'a narrow no-break space (U+202F)', value: '\u202f' },
    { name: 'a medium mathematical space (U+205F)', value: '\u205f' },
    { name: 'an ideographic space (U+3000)', value: '\u3000' },
    { name: 'a byte order mark (U+FEFF)', value: '\ufeff' },
    { name: 'every kind of whitespace together', value: ' \t\r\n\u00a0\u2003\u3000\ufeff ' },
    { name: 'a zero-width space (U+200B, not whitespace to JS)', value: '\u200b' },
    { name: 'a next line (U+0085, not whitespace to JS)', value: '\u0085' },
    { name: 'a mongolian vowel separator (U+180E, not whitespace to JS)', value: '\u180e' },
    { name: 'a real stamp', value: '2026-12-20T09:15:00.000Z' },
    { name: 'a stamp with spaces around it', value: ' r1 ' },
    { name: 'a stamp that ends in a newline', value: 'r1\n' },
    { name: 'a stamp that starts with a no-break space', value: '\u00a0r1' },
    { name: '256 ASCII characters', value: 'r'.repeat(256) },
    { name: '257 ASCII characters', value: 'r'.repeat(257) },
    { name: '256 astral code points', value: '\u{1d11e}'.repeat(256) },
    { name: '257 astral code points', value: '\u{1d11e}'.repeat(257) },
  ];

  test('every case: the zod rule and the database CHECK accept and refuse the same values', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, '0004_robots_cache');
    await populate['0004_robots_cache'](client);
    await migrateTo(client, 'latest');
    for (const { name, value } of cases) {
      const core = stampRule.safeParse(value).success;
      let database: boolean;
      try {
        await client.query(`UPDATE postings SET ats_revision = $1 WHERE id = 1`, [value]);
        database = true;
      } catch (error) {
        expect((error as { constraint?: string }).constraint, name).toBe('postings_ats_revision_check');
        database = false;
      }
      expect(database, `${name}: core ${core}, database ${database}`).toBe(core);
    }
  });

  test('the blank pattern covers exactly the characters JS trim() removes (all of the BMP, one query)', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const inDatabase = await client.query<{ cp: number }>(
      `SELECT cp FROM generate_series(1, 65535) AS cp WHERE NOT (cp BETWEEN 55296 AND 57343) AND chr(cp) ~ $1 ORDER BY cp`,
      [ATS_REVISION_BLANK_PATTERN],
    );
    const inJs: number[] = [];
    for (let cp = 1; cp <= 65535; cp += 1) {
      if (cp >= 0xd800 && cp <= 0xdfff) continue;
      if (String.fromCodePoint(cp).trim() === '') inJs.push(cp);
    }
    expect(inDatabase.rows.map((row) => row.cp)).toEqual(inJs);
    // Beyond the BMP there is no whitespace in JS, so the pattern (which lists none) agrees there too.
    expect(inJs.every((cp) => cp <= 0xffff)).toBe(true);
  });

  test('the migration file carries the same pattern as the schema, so the two cannot drift', () => {
    const migration = readFileSync(new URL('./migrations/0005_postings_ats_revision.sql', import.meta.url), 'utf8');
    expect(migration).toContain(`!~ '${ATS_REVISION_BLANK_PATTERN}'`);
    const snapshot = readFileSync(new URL('./migrations/meta/0005_snapshot.json', import.meta.url), 'utf8');
    expect(JSON.parse(snapshot).tables['public.postings'].checkConstraints.postings_ats_revision_check.value).toContain(`!~ '${ATS_REVISION_BLANK_PATTERN}'`);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D9a: 0007 postings.requisition_id, locations_raw, salary (backlog 166, 201, 214, 217; contracts C4 and C6)
// ---------------------------------------------------------------------------------------------------------------
describe('0007 identity columns on a populated database (D9a)', () => {
  const id7 = '0007_postings_identity_columns';
  const previous = '0006_postings_team_raw';

  test('up: the Greenhouse-style stamp is reset (backlog 201), the row without a stamp is untouched, and loadKnownPostings stops offering the row', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    await populate[previous](client);
    // Before: the row with a stamp is in the adapter's `known` map, so it would be reported "unchanged" and never refilled.
    expect(await loadKnownPostings(client, 1)).toEqual(new Map([['ext-1', '2026-12-20T09:00:00.000Z']]));
    await migrateTo(client, id7);
    expect((await client.query(`SELECT id::text, ats_revision FROM postings ORDER BY id`)).rows).toEqual([
      { id: '1', ats_revision: null },
      { id: '2', ats_revision: null },
    ]);
    expect(await loadKnownPostings(client, 1)).toEqual(new Map());
  });

  test('down: the columns and the three checks go, every other column of every row is untouched, the stamps are NOT restored, and up again reads empty', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id7);
    await client.query(
      `UPDATE postings SET requisition_id = 'REQ-1', locations_raw = ARRAY['Paris', 'Berlin'], salary = '{"min": 1, "max": 2, "currency": "EUR", "period": "year"}', ats_revision = 'r9' WHERE id = 1`,
    );
    const withValues = await tableDigests(client, { postings: ['requisition_id', 'locations_raw', 'salary'] });

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id7]);
    const actual = await readActual(client);
    for (const column of ['requisition_id', 'locations_raw', 'salary']) expect(actual.tables.get('postings')?.columns.has(column), column).toBe(false);
    for (const check of ['postings_requisition_id_check', 'postings_locations_raw_check', 'postings_salary_check']) expect(actual.tables.get('postings')?.checks.has(check), check).toBe(false);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    // The rows survived the rollback byte for byte (the stamp 'r9' written after the up included).
    expect(await tableDigests(client)).toEqual(withValues);
    expect(Number((await client.query(`SELECT count(*) FROM postings`)).rows[0].count)).toBe(2);

    // The values do not come back (the columns are re-added empty), and the stamp that 0007 reset is not restored: up again resets it again.
    await migrateTo(client, id7);
    expect((await client.query(`SELECT requisition_id, locations_raw, salary, ats_revision FROM postings ORDER BY id`)).rows).toEqual([
      { requisition_id: null, locations_raw: [], salary: null, ats_revision: null },
      { requisition_id: null, locations_raw: [], salary: null, ats_revision: null },
    ]);
  });

  test('up from empty: the column types, the NOT NULL default and the three validated checks are what the schema says', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const columns = await client.query(
      `SELECT column_name, data_type, udt_name, is_nullable, column_default FROM information_schema.columns
        WHERE table_name = 'postings' AND column_name IN ('requisition_id', 'locations_raw', 'salary') ORDER BY column_name`,
    );
    expect(columns.rows).toEqual([
      { column_name: 'locations_raw', data_type: 'ARRAY', udt_name: '_text', is_nullable: 'NO', column_default: "'{}'::text[]" },
      { column_name: 'requisition_id', data_type: 'text', udt_name: 'text', is_nullable: 'YES', column_default: null },
      { column_name: 'salary', data_type: 'jsonb', udt_name: 'jsonb', is_nullable: 'YES', column_default: null },
    ]);
    const checks = await client.query(
      `SELECT conname, convalidated FROM pg_constraint WHERE conname IN ('postings_requisition_id_check', 'postings_locations_raw_check', 'postings_salary_check') ORDER BY conname`,
    );
    expect(checks.rows).toEqual([
      { conname: 'postings_locations_raw_check', convalidated: true },
      { conname: 'postings_requisition_id_check', convalidated: true },
      { conname: 'postings_salary_check', convalidated: true },
    ]);
  });

  test('the database limits are the core limits (the table is never stricter than the core), and the salary members are the core\'s four', () => {
    expect(REQUISITION_ID_MAX).toBe(LIMITS.requisitionId);
    expect(LOCATIONS_RAW_MAX).toBe(LIMITS.locations);
    expect(Object.keys(salarySchema.shape)).toEqual(['min', 'max', 'currency', 'period']);
    const migration = readFileSync(new URL('./migrations/0007_postings_identity_columns.sql', import.meta.url), 'utf8');
    expect(migration).toContain(`BETWEEN 1 AND ${REQUISITION_ID_MAX}`);
    expect(migration).toContain(`cardinality("postings"."locations_raw") <= ${LOCATIONS_RAW_MAX}`);
    expect(migration).toContain(`!~ '${ATS_REVISION_BLANK_PATTERN}'`);
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0007_snapshot.json', import.meta.url), 'utf8'));
    expect(snapshot.tables['public.postings'].checkConstraints.postings_requisition_id_check.value).toContain(`!~ '${ATS_REVISION_BLANK_PATTERN}'`);
    // The allowed periods are the core's business: the migration does not list `week` (or any period).
    expect(migration.replace(/^--.*$/gm, '')).not.toMatch(/\b(year|month|week|day|hour)\b/);
  });

  describe('the checks refuse the bad shapes and accept the good ones (a table of cases)', () => {
    let client: pg.Client;
    beforeAll(async () => {
      ({ client } = await freshDatabase());
      await migrateTo(client, 'latest');
      await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
      await client.query(`INSERT INTO boards (id, company_id, ats, slug, host) VALUES (1, 1, 'lever', 'acme', 'api.lever.co')`);
      await client.query(`INSERT INTO postings (id, board_id, external_id, url, title_raw, input_hash) VALUES (1, 1, 'e1', 'https://jobs.lever.co/acme/1', 'T', $1)`, ['a'.repeat(64)]);
    });

    const set = (column: string, cast: string, value: unknown) => client.query(`UPDATE postings SET ${column} = $1::${cast} WHERE id = 1`, [value]);

    type Case = { name: string; value: unknown; ok: boolean };
    const requisition: Case[] = [
      { name: 'null', value: null, ok: true },
      { name: 'a plain id', value: 'REQ-1234', ok: true },
      { name: 'one character', value: 'R', ok: true },
      { name: '256 characters (the core limit)', value: 'r'.repeat(256), ok: true },
      { name: '257 characters', value: 'r'.repeat(257), ok: false },
      { name: '256 astral characters (characters, not bytes)', value: '\u{1d11e}'.repeat(256), ok: true },
      { name: '257 astral characters', value: '\u{1d11e}'.repeat(257), ok: false },
      { name: 'empty', value: '', ok: false },
      { name: 'spaces', value: '   ', ok: false },
      { name: 'a tab and a newline', value: '\t\n', ok: false },
      { name: 'a no-break space', value: '\u00a0', ok: false },
      { name: 'an ideographic space and a byte order mark', value: '\u3000\ufeff', ok: false },
      { name: 'a zero-width space (not whitespace to JS)', value: '\u200b', ok: true },
      { name: 'padding around a real id (trimming is the core\'s job, the table keeps what it is given)', value: ' REQ-1 ', ok: true },
    ];
    test.each(requisition)('requisition_id: $name', async ({ value, ok }) => {
      if (ok) await set('requisition_id', 'text', value);
      else await expect(set('requisition_id', 'text', value)).rejects.toMatchObject({ code: '23514', constraint: 'postings_requisition_id_check' });
    });

    test('requisition_id: the zod rule and the CHECK say the same for every case above that the core can express', async () => {
      const rule = rawPostingSchema.shape.requisitionId;
      for (const { name, value, ok } of requisition) {
        // The core refuses blank and too-long; it does not trim, so a padded id is a valid id for both.
        expect(rule.safeParse(value).success, name).toBe(ok);
      }
    });

    const locations: { name: string; value: string[] | null; ok: boolean; code?: string; constraint?: string }[] = [
      { name: 'empty list (the default)', value: [], ok: true },
      { name: 'one entry', value: ['Berlin, Germany'], ok: true },
      { name: 'two entries in the feed order', value: ['Paris', 'Berlin'], ok: true },
      { name: '100 entries (the core limit)', value: Array.from({ length: LIMITS.locations }, (_, i) => `City ${i}`), ok: true },
      { name: '101 entries', value: Array.from({ length: LIMITS.locations + 1 }, (_, i) => `City ${i}`), ok: false },
      { name: 'an empty-string entry', value: ['Berlin', ''], ok: false },
      { name: 'a NULL entry', value: ['Berlin', null as unknown as string], ok: false },
      { name: 'a whitespace-only entry (a CHECK cannot see it without a subquery: normalizePosting and the validator refuse it, the table does not)', value: ['Berlin', '  '], ok: true },
      { name: 'an exact repeat (also the core\'s business)', value: ['Berlin', 'Berlin'], ok: true },
      { name: 'the whole column NULL', value: null, ok: false, code: '23502' },
    ];
    test.each(locations)('locations_raw: $name', async ({ value, ok, code, constraint }) => {
      const run = () => set('locations_raw', 'text[]', value);
      if (ok) await run();
      else await expect(run()).rejects.toMatchObject({ code: code ?? '23514', ...(code === undefined ? { constraint: constraint ?? 'postings_locations_raw_check' } : {}) });
    });

    test('locations_raw: what is stored comes back in the order it went in', async () => {
      await set('locations_raw', 'text[]', ['Paris', 'Berlin', 'Amsterdam']);
      expect((await client.query(`SELECT locations_raw FROM postings WHERE id = 1`)).rows[0].locations_raw).toEqual(['Paris', 'Berlin', 'Amsterdam']);
    });

    const pay = { min: 60000, max: 80000, currency: 'EUR', period: 'year' };
    const salaries: { name: string; value: unknown; ok: boolean }[] = [
      { name: 'SQL NULL (no pay)', value: null, ok: true },
      { name: 'a range', value: pay, ok: true },
      { name: 'a decimal number', value: { ...pay, min: 12.5 }, ok: true },
      { name: 'every member JSON null', value: { min: null, max: null, currency: null, period: null }, ok: true },
      { name: 'a minimum only', value: { min: 50000, max: null, currency: 'GBP', period: 'year' }, ok: true },
      { name: 'period week (the allowed periods are the core\'s, not the column\'s)', value: { ...pay, period: 'week' }, ok: true },
      { name: 'period hour', value: { ...pay, period: 'hour' }, ok: true },
      { name: 'an array', value: [pay], ok: false },
      { name: 'an empty array', value: [], ok: false },
      { name: 'a string', value: 'EUR 60000', ok: false },
      { name: 'a number', value: 60000, ok: false },
      { name: 'a boolean', value: true, ok: false },
      { name: 'JSON null (not SQL NULL)', value: 'null', ok: false },
      { name: 'an empty object (members missing)', value: {}, ok: false },
      { name: 'a member missing', value: { min: 1, max: 2, currency: 'EUR' }, ok: false },
      { name: 'an unknown key', value: { ...pay, bonus: 1 }, ok: false },
      { name: 'a 2-letter currency', value: { ...pay, currency: 'EU' }, ok: false },
      { name: 'a 4-letter currency', value: { ...pay, currency: 'EURO' }, ok: false },
      { name: 'a lower-case currency', value: { ...pay, currency: 'eur' }, ok: false },
      { name: 'a numeric currency', value: { ...pay, currency: 978 }, ok: false },
      { name: 'min as a string', value: { ...pay, min: '60000' }, ok: false },
      { name: 'max as an object', value: { ...pay, max: {} }, ok: false },
      { name: 'period as a number', value: { ...pay, period: 1 }, ok: false },
    ];
    test.each(salaries)('salary: $name', async ({ value, ok }) => {
      const json = value === null ? null : typeof value === 'string' && value === 'null' ? 'null' : JSON.stringify(value);
      if (ok) await set('salary', 'jsonb', json);
      else await expect(set('salary', 'jsonb', json)).rejects.toMatchObject({ code: '23514', constraint: 'postings_salary_check' });
    });

    test('salary: every value the core\'s salarySchema accepts is accepted by the CHECK (the table is never stricter than the core)', async () => {
      const candidates = [
        { min: 0, max: 0, currency: 'EUR', period: 'year' },
        { min: 1e21, max: 1e21, currency: 'USD', period: 'month' },
        { min: 0.01, max: null, currency: null, period: null },
        ...SALARY_PERIODS.map((period) => ({ min: 10, max: 20, currency: 'GBP', period })),
      ];
      for (const candidate of candidates) {
        expect(salarySchema.safeParse(candidate).success, JSON.stringify(candidate)).toBe(true);
        await set('salary', 'jsonb', JSON.stringify(candidate));
      }
      // And a value the CHECK refuses is one the core refuses too (a sample of the structural cases).
      for (const bad of [{ ...pay, currency: 'EU' }, { ...pay, extra: 1 }, { ...pay, min: '1' }]) expect(salarySchema.safeParse(bad).success).toBe(false);
    });

    test('salary: the jsonb comes back as the object that went in', async () => {
      await set('salary', 'jsonb', JSON.stringify(pay));
      expect((await client.query(`SELECT salary FROM postings WHERE id = 1`)).rows[0].salary).toEqual(pay);
    });
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D10b: 0008 classifications_salary_period_check holds `week` (backlog 217; contract C6)
// ---------------------------------------------------------------------------------------------------------------
describe('0008 salary period week on a populated database (D10b)', () => {
  const id8 = '0008_classifications_salary_period_week';
  const previous = '0007_postings_identity_columns';

  test('up: every stored pay survives, the check is validated and holds week', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    await populate[previous](client);
    // Before: week is refused by the old check.
    await expect(client.query(`UPDATE classifications SET salary_period = 'week' WHERE id = 1`)).rejects.toMatchObject({ code: '23514', constraint: 'classifications_salary_period_check' });
    await migrateTo(client, id8);
    await client.query(`UPDATE classifications SET salary_period = 'week', salary_min = 800, salary_max = 1000 WHERE id = 1`);
    expect((await client.query(`SELECT salary_period FROM classifications WHERE id = 1`)).rows).toEqual([{ salary_period: 'week' }]);
  });

  test('down: a row without a weekly pay is untouched, the old check is back and refuses week', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id8);
    const before = await tableDigests(client);
    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id8]);
    expect(await tableDigests(client)).toEqual(before);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    await expect(client.query(`UPDATE classifications SET salary_period = 'week' WHERE id = 1`)).rejects.toMatchObject({ code: '23514', constraint: 'classifications_salary_period_check' });
    const validated = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'classifications_salary_period_check'`);
    expect(validated.rows).toEqual([{ convalidated: true }]);
  });

  test('down: the whole structured pay of a weekly row is cleared (no conversion), no other row or column is touched, and up again restores the check', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    await populate[previous](client);
    await migrateTo(client, id8);
    await client.query(`UPDATE classifications SET salary_period = 'week', salary_min = 800, salary_max = 1000, salary_currency = 'EUR' WHERE id = 1`);
    const others = await client.query(`SELECT id::text, salary_min, salary_max, salary_currency, salary_period, seniority, work_mode, role FROM classifications WHERE id <> 1 ORDER BY id`);
    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id8]);
    const row = await client.query(`SELECT salary_min, salary_max, salary_currency, salary_period, seniority, work_mode, role, field_meta FROM classifications WHERE id = 1`);
    expect(row.rows[0]).toMatchObject({ salary_min: null, salary_max: null, salary_currency: null, salary_period: null, seniority: 'senior', work_mode: 'hybrid', role: 'product' });
    expect((await client.query(`SELECT id::text, salary_min, salary_max, salary_currency, salary_period, seniority, work_mode, role FROM classifications WHERE id <> 1 ORDER BY id`)).rows).toEqual(others.rows);
    await migrateTo(client, id8);
    await client.query(`UPDATE classifications SET salary_period = 'week' WHERE id = 1`);
  });

  test('the schema and the migration say the same: SALARY_PERIODS holds week, the SQL lists the five periods, the snapshot check matches, the check is staged', () => {
    expect([...SCHEMA_SALARY_PERIODS]).toEqual(['year', 'month', 'week', 'day', 'hour']);
    expect([...SCHEMA_SALARY_PERIODS]).toEqual([...SALARY_PERIODS]);
    const up = readFileSync(new URL('./migrations/0008_classifications_salary_period_week.sql', import.meta.url), 'utf8');
    expect(up).toContain("IN ('year', 'month', 'week', 'day', 'hour')) NOT VALID");
    expect(up).toContain('VALIDATE CONSTRAINT "classifications_salary_period_check"');
    const down = readFileSync(new URL('./migrations/0008_classifications_salary_period_week.down.sql', import.meta.url), 'utf8');
    expect(down).toContain("IN ('year', 'month', 'day', 'hour')) NOT VALID");
    expect(down).toContain('VALIDATE CONSTRAINT "classifications_salary_period_check"');
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0008_snapshot.json', import.meta.url), 'utf8'));
    expect(snapshot.tables['public.classifications'].checkConstraints.classifications_salary_period_check.value).toContain("'year', 'month', 'week', 'day', 'hour'");
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D10c: 0009 classification_negatives and policy_activations (contract C6: the marker of an out_of_scope answer, the audit trail of the pointer)
// ---------------------------------------------------------------------------------------------------------------
describe('0009 classification_negatives and policy_activations on a populated database (D10c)', () => {
  const id9 = '0009_classification_negatives';
  const previous = '0008_classifications_salary_period_week';

  test('down: both tables, the trigger and its function go and every other table is byte for byte what it was; up again creates them empty', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id9);
    await client.query(`INSERT INTO classification_negatives (posting_id, version, input_hash) VALUES (1, 'rules-role-1+fields-1', $1)`, ['a'.repeat(64)]);
    await client.query(`INSERT INTO policy_activations (version, previous_version, kind) VALUES ('rules-1', '0', 'bootstrap')`);
    const withMarker = await tableDigests(client);
    const withoutNewTables = new Map(withMarker);
    withoutNewTables.delete('classification_negatives');
    withoutNewTables.delete('policy_activations');

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id9]);
    const actual = await readActual(client);
    expect(actual.tables.has('classification_negatives')).toBe(false);
    expect(actual.tables.has('policy_activations')).toBe(false);
    expect((await client.query(`SELECT 1 FROM pg_proc WHERE proname = 'policy_activations_guard'`)).rows).toEqual([]);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    expect(await tableDigests(client)).toEqual(withoutNewTables);

    await migrateTo(client, id9);
    expect((await client.query(`SELECT count(*)::int AS n FROM classification_negatives`)).rows).toEqual([{ n: 0 }]);
    expect((await client.query(`SELECT count(*)::int AS n FROM policy_activations`)).rows).toEqual([{ n: 0 }]);
  });

  test('up from empty: the tables are exactly the schema (columns, keys, checks, cascade, trigger) and nothing reads the marker table in the view', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const columns = await client.query(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'classification_negatives' ORDER BY ordinal_position`);
    expect(columns.rows).toEqual([
      { column_name: 'posting_id', data_type: 'bigint', is_nullable: 'NO' },
      { column_name: 'version', data_type: 'text', is_nullable: 'NO' },
      { column_name: 'input_hash', data_type: 'text', is_nullable: 'NO' },
      { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ]);
    const audit = await client.query(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'policy_activations' ORDER BY ordinal_position`);
    expect(audit.rows.map((row) => [row.column_name, row.data_type, row.is_nullable])).toEqual([
      ['id', 'bigint', 'NO'],
      ['version', 'text', 'NO'],
      ['previous_version', 'text', 'NO'],
      ['kind', 'text', 'NO'],
      ['evidence', 'jsonb', 'YES'],
      ['report', 'jsonb', 'YES'],
      ['activated_at', 'timestamp with time zone', 'NO'],
    ]);
    expect(audit.rows[6]?.column_default).toBe('clock_timestamp()');
    const trigger = await client.query(`SELECT tgname, pg_get_triggerdef(oid) AS def FROM pg_trigger WHERE tgrelid = 'policy_activations'::regclass AND NOT tgisinternal`);
    expect(trigger.rows).toHaveLength(1);
    expect(trigger.rows[0]?.def).toContain('BEFORE DELETE OR UPDATE ON public.policy_activations FOR EACH ROW');
    const pk = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'classification_negatives_pk'`);
    expect(pk.rows[0].def).toBe('PRIMARY KEY (posting_id, version)');
    const fk = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'classification_negatives_posting_id_postings_id_fk'`);
    expect(fk.rows[0].def).toContain('ON DELETE CASCADE');
    // principle 6: the view's definition never names either table.
    const view = await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`);
    expect(view.rows[0].def).not.toContain('classification_negatives');
    expect(view.rows[0].def).not.toContain('policy_activations');
  });

  test('the migration file and the snapshot carry the tables the schema declares', () => {
    const up = readFileSync(new URL('./migrations/0009_classification_negatives.sql', import.meta.url), 'utf8');
    expect(up).toContain('CREATE TABLE "classification_negatives"');
    expect(up).toContain('CREATE TABLE "policy_activations"');
    expect(up).toContain('PRIMARY KEY("posting_id","version")');
    expect(up).toContain('CREATE TRIGGER policy_activations_append_only BEFORE UPDATE OR DELETE');
    const down = readFileSync(new URL('./migrations/0009_classification_negatives.down.sql', import.meta.url), 'utf8');
    expect(down).toContain('DROP TABLE "classification_negatives"');
    expect(down).toContain('DROP TABLE "policy_activations"');
    expect(down).toContain('DROP FUNCTION policy_activations_guard()');
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0009_snapshot.json', import.meta.url), 'utf8'));
    expect(Object.keys(snapshot.tables['public.classification_negatives'].columns)).toEqual(['posting_id', 'version', 'input_hash', 'created_at']);
    expect(Object.keys(snapshot.tables['public.policy_activations'].columns)).toEqual(['id', 'version', 'previous_version', 'kind', 'evidence', 'report', 'activated_at']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D15a: 0010 company_cluster_state (the durable retry marker of the cluster recompute and the fields label of the last complete one)
// ---------------------------------------------------------------------------------------------------------------
describe('0010 company_cluster_state on a populated database (D15a)', () => {
  const id10 = '0010_company_cluster_state';
  const previous = '0009_classification_negatives';

  test('down: the table goes and every other table is byte for byte what it was; up again creates it empty', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id10);
    await client.query(`INSERT INTO company_cluster_state (company_id, computed_under) SELECT id, 'fields-1' FROM companies LIMIT 1`);
    const withRow = await tableDigests(client);
    const without = new Map(withRow);
    without.delete('company_cluster_state');

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id10]);
    expect((await readActual(client)).tables.has('company_cluster_state')).toBe(false);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    expect(await tableDigests(client)).toEqual(without);

    await migrateTo(client, id10);
    expect((await client.query(`SELECT count(*)::int AS n FROM company_cluster_state`)).rows).toEqual([{ n: 0 }]);
    await client.end(); // the local server allows 60 connections, shared by two test files
  });

  test('up from empty: the table is exactly the schema (columns, key, checks, cascade) and a company delete takes its row; the view never names it', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const columns = await client.query(`SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = 'company_cluster_state' ORDER BY ordinal_position`);
    expect(columns.rows).toEqual([
      { column_name: 'company_id', data_type: 'bigint', is_nullable: 'NO' },
      { column_name: 'computed_under', data_type: 'text', is_nullable: 'YES' },
      { column_name: 'retry_marked_at', data_type: 'timestamp with time zone', is_nullable: 'YES' },
      { column_name: 'retry_reason', data_type: 'text', is_nullable: 'YES' },
      { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ]);
    const fk = await client.query(`SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'company_cluster_state_company_id_companies_id_fk'`);
    expect(fk.rows[0].def).toContain('ON DELETE CASCADE');
    await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
    await client.query(`INSERT INTO company_cluster_state (company_id, retry_marked_at, retry_reason) VALUES (1, now(), 'pending')`);
    await client.query(`DELETE FROM companies WHERE id = 1`);
    expect((await client.query(`SELECT count(*)::int AS n FROM company_cluster_state`)).rows).toEqual([{ n: 0 }]);
    const view = await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`);
    expect(view.rows[0].def).not.toContain('company_cluster_state');
    await client.end();
  });

  test('the migration file and the snapshot carry the table the schema declares', () => {
    const up = readFileSync(new URL('./migrations/0010_company_cluster_state.sql', import.meta.url), 'utf8');
    expect(up).toContain('CREATE TABLE "company_cluster_state"');
    expect(up).toContain('"company_cluster_state_retry_check"');
    const down = readFileSync(new URL('./migrations/0010_company_cluster_state.down.sql', import.meta.url), 'utf8');
    expect(down).toContain('DROP TABLE "company_cluster_state"');
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0010_snapshot.json', import.meta.url), 'utf8'));
    expect(Object.keys(snapshot.tables['public.company_cluster_state'].columns)).toEqual(['company_id', 'computed_under', 'retry_marked_at', 'retry_reason', 'updated_at']);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D19: 0011 purge_indexes (three indexes the retention purge needs; no table, column or row changes)
// ---------------------------------------------------------------------------------------------------------------
describe('0011 purge_indexes on a populated database (D19)', () => {
  const id11 = '0011_purge_indexes';
  const previous = '0010_company_cluster_state';
  const INDEXES = ['postings_closed_at_idx', 'recheck_requests_concluded_fetch_id_idx', 'scheduled_polls_created_at_idx'];
  const present = async (client: pg.Client): Promise<string[]> =>
    (await client.query<{ indexname: string }>(`SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY($1::text[]) ORDER BY indexname`, [INDEXES])).rows.map((row) => row.indexname);

  test('down: the three indexes go and every table is byte for byte what it was; up again creates them', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id11);
    expect(await present(client)).toEqual(INDEXES);
    const withIndexes = await tableDigests(client);

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id11]);
    expect(await present(client)).toEqual([]);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    expect(await tableDigests(client)).toEqual(withIndexes);

    await migrateTo(client, id11);
    expect(await present(client)).toEqual(INDEXES);
    await client.end();
  });

  test('the migration file and the snapshot carry the indexes the schema declares', () => {
    const up = readFileSync(new URL('./migrations/0011_purge_indexes.sql', import.meta.url), 'utf8');
    for (const name of INDEXES) expect(up).toContain(`CREATE INDEX "${name}"`);
    const down = readFileSync(new URL('./migrations/0011_purge_indexes.down.sql', import.meta.url), 'utf8');
    for (const name of INDEXES) expect(down).toContain(`DROP INDEX "${name}"`);
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0011_snapshot.json', import.meta.url), 'utf8'));
    expect(Object.keys(snapshot.tables['public.postings'].indexes)).toContain('postings_closed_at_idx');
    expect(Object.keys(snapshot.tables['public.scheduled_polls'].indexes)).toContain('scheduled_polls_created_at_idx');
    expect(Object.keys(snapshot.tables['public.recheck_requests'].indexes)).toContain('recheck_requests_concluded_fetch_id_idx');
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D12 fix round: 0012 model_spend_unattributed (one NOT NULL column with a default 0 and a check; J122 d)
// ---------------------------------------------------------------------------------------------------------------
describe('0012 model_spend_unattributed on a populated database (D12 fix round)', () => {
  const id12 = '0012_model_spend_unattributed';
  const previous = '0011_purge_indexes';

  test('down: the column and its check go, every other column of every row is untouched, and up again reads 0', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id12);
    await client.query(`UPDATE model_spend SET unattributed_usd = 1.5 WHERE provider_period = '2026-12'`);
    const withColumn = await tableDigests(client, { model_spend: ['unattributed_usd'] });

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id12]);
    const actual = await readActual(client);
    expect(actual.tables.get('model_spend')?.columns.has('unattributed_usd')).toBe(false);
    expect(actual.tables.get('model_spend')?.checks.has('model_spend_unattributed_check')).toBe(false);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    expect(await tableDigests(client)).toEqual(withColumn);
    expect((await client.query(`SELECT billed_usd::text AS b, reserved_usd::text AS r, calls FROM model_spend`)).rows).toEqual([{ b: '0.250000', r: '0.050000', calls: 3 }]);

    // The booked amount does not come back (the column is re-added as 0).
    await migrateTo(client, id12);
    expect((await client.query(`SELECT unattributed_usd::text AS u FROM model_spend`)).rows).toEqual([{ u: '0.000000' }]);
    await client.end();
  });

  test('up from empty: numeric(12,6) NOT NULL default 0, with a validated non-negative check; the files and the snapshot carry it', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const column = await client.query(`SELECT data_type, numeric_precision, numeric_scale, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'model_spend' AND column_name = 'unattributed_usd'`);
    expect(column.rows).toEqual([{ data_type: 'numeric', numeric_precision: 12, numeric_scale: 6, is_nullable: 'NO', column_default: "'0'::numeric" }]);
    const check = await client.query(`SELECT convalidated, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'model_spend_unattributed_check'`);
    expect(check.rows).toHaveLength(1);
    expect(check.rows[0].convalidated).toBe(true);
    expect(check.rows[0].def).toContain('unattributed_usd >= (0)::numeric');
    const up = readFileSync(new URL('./migrations/0012_model_spend_unattributed.sql', import.meta.url), 'utf8');
    expect(up).toContain('ADD COLUMN "unattributed_usd"');
    const down = readFileSync(new URL('./migrations/0012_model_spend_unattributed.down.sql', import.meta.url), 'utf8');
    expect(down).toContain('DROP COLUMN "unattributed_usd"');
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0012_snapshot.json', import.meta.url), 'utf8'));
    expect(Object.keys(snapshot.tables['public.model_spend'].columns)).toContain('unattributed_usd');
    await client.end();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D11a: 0013 gold_excerpts (one new, empty, PRIVATE table; no existing table or row changes)
// ---------------------------------------------------------------------------------------------------------------
describe('0013 gold_excerpts on an empty and a populated database (D11a)', () => {
  const id13 = '0013_gold_excerpts';
  const previous = '0012_model_spend_unattributed';

  test('down: the table goes and every other table is byte for byte what it was; up again creates it empty', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id13);
    await client.query(`INSERT INTO gold_excerpts (id, excerpt) VALUES ('g0001', 'a private excerpt')`);
    const withRow = await tableDigests(client);
    const without = new Map(withRow);
    without.delete('gold_excerpts');

    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id13]);
    expect((await readActual(client)).tables.has('gold_excerpts')).toBe(false);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    expect(await tableDigests(client)).toEqual(without);

    await migrateTo(client, id13);
    expect((await client.query(`SELECT count(*)::int AS n FROM gold_excerpts`)).rows).toEqual([{ n: 0 }]);
    await client.end();
  });

  test('up from empty: the table is exactly the schema (text key with an id shape check, a 2,000 character check) and references no table', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const columns = await client.query(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'gold_excerpts' ORDER BY ordinal_position`);
    expect(columns.rows).toEqual([
      { column_name: 'id', data_type: 'text', is_nullable: 'NO', column_default: null },
      { column_name: 'excerpt', data_type: 'text', is_nullable: 'NO', column_default: null },
      { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO', column_default: 'now()' },
    ]);
    const constraints = await client.query(`SELECT contype, conname FROM pg_constraint WHERE conrelid = 'gold_excerpts'::regclass ORDER BY conname`);
    expect(constraints.rows).toEqual([
      { contype: 'c', conname: 'gold_excerpts_excerpt_check' },
      { contype: 'c', conname: 'gold_excerpts_id_check' },
      { contype: 'p', conname: 'gold_excerpts_pkey' },
    ]); // no foreign key: the posting may be purged and the excerpt outlives it
    const view = await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`);
    expect(view.rows[0].def).not.toContain('gold_excerpts');
    const up = readFileSync(new URL('./migrations/0013_gold_excerpts.sql', import.meta.url), 'utf8');
    expect(up).toContain('CREATE TABLE "gold_excerpts"');
    expect(up).toContain('PRIVATE BY DESIGN');
    const down = readFileSync(new URL('./migrations/0013_gold_excerpts.down.sql', import.meta.url), 'utf8');
    expect(down).toContain('DROP TABLE "gold_excerpts"');
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0013_snapshot.json', import.meta.url), 'utf8'));
    expect(Object.keys(snapshot.tables['public.gold_excerpts'].columns)).toEqual(['id', 'excerpt', 'created_at']);
    await client.end();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D26d: 0014 workday_posted_raw (two nullable columns and one check on postings; no row changes)
// ---------------------------------------------------------------------------------------------------------------
describe('0014 workday_posted_raw on an empty and a populated database (D26d, W-AC4)', () => {
  const id14 = '0014_workday_posted_raw';
  const previous = '0013_gold_excerpts';

  test('down: both columns and the check go and every table is byte for byte what it was; up again leaves them NULL', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    await populate[previous](client);
    await migrateTo(client, id14);
    await client.query(`UPDATE postings SET ats_posted_raw = 'Posted Today', ats_posted_raw_at = '2026-12-24T10:00:00Z' WHERE id = 1`);
    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id14]);
    const columns = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'postings' AND column_name LIKE 'ats_posted_raw%'`);
    expect(columns.rows).toEqual([]);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    await migrateTo(client, id14);
    expect((await client.query(`SELECT count(*)::int AS n FROM postings WHERE ats_posted_raw IS NOT NULL OR ats_posted_raw_at IS NOT NULL`)).rows).toEqual([{ n: 0 }]);
    await client.end();
  });

  test('up from empty: the two columns are nullable text and timestamptz, the check is the schema\'s, and the limit is the core\'s', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const columns = await client.query(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'postings' AND column_name LIKE 'ats_posted_raw%' ORDER BY column_name`);
    expect(columns.rows).toEqual([
      { column_name: 'ats_posted_raw', data_type: 'text', is_nullable: 'YES', column_default: null },
      { column_name: 'ats_posted_raw_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
    ]);
    const constraint = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'postings_ats_posted_raw_check'`);
    expect(constraint.rows).toEqual([{ convalidated: true }]);
    expect(ATS_POSTED_RAW_MAX).toBe(LIMITS.postedRaw); // the table is never stricter than the core
    const view = await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`);
    expect(view.rows[0].def).not.toContain('ats_posted_raw');
    const up = readFileSync(new URL('./migrations/0014_workday_posted_raw.sql', import.meta.url), 'utf8');
    expect(up).toContain('ADD COLUMN "ats_posted_raw"');
    const down = readFileSync(new URL('./migrations/0014_workday_posted_raw.down.sql', import.meta.url), 'utf8');
    expect(down).toContain('DROP COLUMN "ats_posted_raw_at"');
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0014_snapshot.json', import.meta.url), 'utf8'));
    expect(Object.keys(snapshot.tables['public.postings'].columns)).toEqual(expect.arrayContaining(['ats_posted_raw', 'ats_posted_raw_at']));
    await client.end();
  });
});

// ---------------------------------------------------------------------------------------------------------------
// D27a: 0015 source_switch (three columns and one check on ats_terms, and the view replaced with one more condition; no row changes)
// ---------------------------------------------------------------------------------------------------------------
describe('0015 source_switch on an empty and a populated database (D27a, J134 c)', () => {
  const id15 = '0015_source_switch';
  const previous = '0014_workday_posted_raw';

  test('down: the three columns, the check and the new view condition go and every table and the view are byte for byte what they were; up again leaves every source ON', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, previous);
    const signature = await schemaSignature(client, { singletons: false });
    const viewBefore = (await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`)).rows[0].def as string;
    await populate[previous](client);
    const digests = await tableDigests(client);
    await migrateTo(client, id15);
    await client.query(`UPDATE ats_terms SET enabled = false, disabled_at = '2026-12-25T10:00:00Z', disabled_reason = 'terms question' WHERE ats = 'lever'`);
    expect((await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`)).rows[0].def).toContain('COALESCE(t.enabled, true)');
    const down = await migrateTo(client, previous);
    expect(down.down).toEqual([id15]);
    const columns = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_name = 'ats_terms' AND column_name IN ('enabled', 'disabled_at', 'disabled_reason')`);
    expect(columns.rows).toEqual([]);
    expect((await client.query(`SELECT 1 FROM pg_constraint WHERE conname = 'ats_terms_enabled_check'`)).rows).toEqual([]);
    expect(await schemaSignature(client, { singletons: false })).toBe(signature);
    expect((await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`)).rows[0].def).toBe(viewBefore); // the 0003 text again
    expect(await tableDigests(client)).toEqual(digests); // the terms rows are what they were (the switch state is the one thing the rollback loses)
    await migrateTo(client, id15);
    expect((await client.query(`SELECT ats, enabled, disabled_at, disabled_reason FROM ats_terms ORDER BY ats`)).rows).toEqual([
      { ats: 'greenhouse', enabled: true, disabled_at: null, disabled_reason: null },
      { ats: 'lever', enabled: true, disabled_at: null, disabled_reason: null },
    ]);
    await client.end();
  });

  test('up from empty: enabled is boolean NOT NULL default true, the two audit columns are nullable, the check is validated, the view has the same columns and one more condition, and the files and the snapshot carry it', async () => {
    const { client } = await freshDatabase();
    await migrateTo(client, 'latest');
    const columns = await client.query(`SELECT column_name, data_type, is_nullable, column_default FROM information_schema.columns WHERE table_name = 'ats_terms' AND column_name IN ('enabled', 'disabled_at', 'disabled_reason') ORDER BY ordinal_position`);
    expect(columns.rows).toEqual([
      { column_name: 'enabled', data_type: 'boolean', is_nullable: 'NO', column_default: 'true' },
      { column_name: 'disabled_at', data_type: 'timestamp with time zone', is_nullable: 'YES', column_default: null },
      { column_name: 'disabled_reason', data_type: 'text', is_nullable: 'YES', column_default: null },
    ]);
    const constraint = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'ats_terms_enabled_check'`);
    expect(constraint.rows).toEqual([{ convalidated: true }]);
    const view = (await client.query(`SELECT pg_get_viewdef('visible_postings'::regclass) AS def`)).rows[0].def as string;
    expect(view).toContain('AND COALESCE(t.enabled, true)');
    expect(view.match(/enabled/g)?.length).toBe(2); // role_taxonomy's `rt.enabled` and the new condition: nothing else
    const up = readFileSync(new URL('./migrations/0015_source_switch.sql', import.meta.url), 'utf8');
    expect(up).toContain('ADD COLUMN "enabled" boolean DEFAULT true NOT NULL');
    expect(up).toContain('CREATE OR REPLACE VIEW visible_postings');
    expect(up).toContain('NO `ats_terms` row reads as ENABLED');
    const down = readFileSync(new URL('./migrations/0015_source_switch.down.sql', import.meta.url), 'utf8');
    expect(down).toContain('DROP COLUMN "enabled"');
    expect(down.indexOf('CREATE OR REPLACE VIEW')).toBeLessThan(down.indexOf('DROP COLUMN')); // the view stops reading the column before the column goes
    const snapshot = JSON.parse(readFileSync(new URL('./migrations/meta/0015_snapshot.json', import.meta.url), 'utf8'));
    expect(Object.keys(snapshot.tables['public.ats_terms'].columns)).toEqual(['ats', 'allow_summary', 'terms_checked_at', 'notes', 'enabled', 'disabled_at', 'disabled_reason']);
    expect(Object.keys(snapshot.tables['public.ats_terms'].checkConstraints)).toEqual(['ats_terms_enabled_check']);
    const journal = JSON.parse(readFileSync(new URL('./migrations/meta/_journal.json', import.meta.url), 'utf8')) as { entries: { idx: number; tag: string }[] };
    expect(journal.entries.at(-1)).toMatchObject({ idx: 15, tag: id15 });
    await client.end();
  });
});
