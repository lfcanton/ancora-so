// Row D1a: the taxonomy is data (J17, J111, research-marketing §5.6) and the per-source
// summary switch is data (J102). Real local PostgreSQL (npm run test:db).

import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { computeInputHash } from './inputHash.ts';
import { migrateTo } from './migrate.ts';
import { seedReferenceData, SEEDED_SOURCES } from './seed.ts';
import { createTestDatabase, type TestDatabase } from './testing/testDatabase.ts';
import { FIELDS, ROLES } from '../lib/taxonomy.ts';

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

describe('seed', () => {
  test('seeds the design family enabled and nothing else, outside the migrations', async () => {
    const result = await seedReferenceData(client);
    expect(result.roles).toBe(ROLES.length);
    const rows = await client.query<{ family: string; role: string; enabled: boolean }>(`SELECT family, role, enabled FROM role_taxonomy ORDER BY role`);
    expect(rows.rows.map((row) => row.role).sort()).toEqual(ROLES.map((role) => role.key).sort());
    expect(new Set(rows.rows.map((row) => row.family))).toEqual(new Set(FIELDS.map((field) => field.key)));
    expect(rows.rows.every((row) => row.enabled)).toBe(true);
  });

  test('seeding again is a no-op and never flips an enabled flag someone changed', async () => {
    await client.query(`UPDATE role_taxonomy SET enabled = false WHERE role = 'product'`);
    expect(await seedReferenceData(client)).toEqual({ roles: 0, sources: 0 });
    const row = await client.query(`SELECT enabled FROM role_taxonomy WHERE role = 'product'`);
    expect(row.rows[0].enabled).toBe(false);
    await client.query(`UPDATE role_taxonomy SET enabled = true WHERE role = 'product'`);
  });

  test('every seeded source has allow_summary = false; nothing is seeded true (J102)', async () => {
    const rows = await client.query<{ ats: string; allow_summary: boolean; terms_checked_at: string | null }>(`SELECT ats, allow_summary, terms_checked_at FROM ats_terms ORDER BY ats`);
    expect(rows.rows.map((row) => row.ats)).toEqual([...SEEDED_SOURCES].sort());
    expect(rows.rows.every((row) => row.allow_summary === false)).toBe(true);
    // the five sources of S3a-e carry no date; Workday (S3i), Workable (D26a, S3f), Teamtailor (D26b, S3g), Pinpoint (D28a, S3j), BambooHR (D28b, S3j) and Breezy (D28c, S3j) carry the day their terms, robots.txt and live check were done
    expect(rows.rows.filter((row) => row.terms_checked_at === null).map((row) => row.ats)).toEqual(SEEDED_SOURCES.filter((ats) => ats !== 'workday' && ats !== 'workable' && ats !== 'teamtailor' && ats !== 'pinpoint' && ats !== 'bamboohr' && ats !== 'breezy').sort());
  });

  test('every seeded source is ON (enabled true, no time, no reason): seeding never switches a source off (D27a)', async () => {
    const rows = await client.query(`SELECT ats, enabled, disabled_at, disabled_reason FROM ats_terms ORDER BY ats`);
    expect(rows.rows.map((row) => row.ats)).toEqual([...SEEDED_SOURCES].sort());
    for (const row of rows.rows) expect(row, row.ats).toMatchObject({ enabled: true, disabled_at: null, disabled_reason: null });
  });

  test('Workday (S3i, J123, J124 O1, D27a): seeded off for summaries and ON as a source, with its terms date, its MEDIUM-risk verdict and the J124 conditions in its note', async () => {
    const row = (await client.query<{ allow_summary: boolean; enabled: boolean; terms_checked_at: Date; notes: string }>(`SELECT allow_summary, enabled, terms_checked_at, notes FROM ats_terms WHERE ats = 'workday'`)).rows[0];
    expect(row.allow_summary).toBe(false);
    expect(row.enabled).toBe(true);
    expect(row.terms_checked_at.toISOString()).toBe('2026-12-24T00:00:00.000Z');
    for (const part of ['J102', 'Unclear, MEDIUM risk', '§2.1c', 'J124 O1', 'curated opt-in tenant list', 'own robots check per tenant', '"not checked" and never zero jobs', 'relative to the check time', 'npm run source -- disable workday']) expect(row.notes, part).toContain(part);
  });

  test('seeding Workday again never overwrites a row someone changed, and never switches a switched-off source back on', async () => {
    await client.query(`UPDATE ats_terms SET enabled = false, disabled_at = '2026-12-25T10:00:00Z', disabled_reason = 'terms question', notes = 'checked again' WHERE ats = 'workday'`);
    expect((await seedReferenceData(client)).sources).toBe(0);
    expect((await client.query(`SELECT enabled, disabled_reason, notes FROM ats_terms WHERE ats = 'workday'`)).rows[0]).toMatchObject({ enabled: false, disabled_reason: 'terms question', notes: 'checked again' });
    await client.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = 'workday'`);
  });

  test('Workable (D26a, S3f, J134): seeded off, with its terms date, its verdict and its robots note; nothing else is guessed', async () => {
    const row = (await client.query<{ allow_summary: boolean; terms_checked_at: Date; notes: string }>(`SELECT allow_summary, terms_checked_at, notes FROM ats_terms WHERE ats = 'workable'`)).rows[0];
    expect(row.allow_summary).toBe(false);
    expect(row.terms_checked_at.toISOString()).toBe('2026-12-24T00:00:00.000Z');
    for (const part of ['J102', 'D26a', 'Unclear, low risk, eligible', '§2.1d', 'J134', 'ai-train=no', 'ai-input=yes', 'companies.blocked']) expect(row.notes, part).toContain(part);
  });

  test('Teamtailor (D26b, S3g, J134): seeded off, with its terms date, its verdict and its robots note; nothing else is guessed', async () => {
    const row = (await client.query<{ allow_summary: boolean; terms_checked_at: Date; notes: string }>(`SELECT allow_summary, terms_checked_at, notes FROM ats_terms WHERE ats = 'teamtailor'`)).rows[0];
    expect(row.allow_summary).toBe(false);
    expect(row.terms_checked_at.toISOString()).toBe('2026-12-24T00:00:00.000Z');
    for (const part of ['J102', 'D26b', 'Unclear, low risk, eligible', '§2.1d', 'Teamtailor (S3g)', 'J134', 'ai-train=no', 'ai-input=yes', 'companies.blocked']) expect(row.notes, part).toContain(part);
  });

  test('seeding Teamtailor again is idempotent and never overwrites a row someone changed', async () => {
    await client.query(`UPDATE ats_terms SET allow_summary = true, notes = 'checked again', terms_checked_at = '2027-01-05T00:00:00Z' WHERE ats = 'teamtailor'`);
    expect((await seedReferenceData(client)).sources).toBe(0);
    expect((await client.query(`SELECT allow_summary, notes FROM ats_terms WHERE ats = 'teamtailor'`)).rows[0]).toMatchObject({ allow_summary: true, notes: 'checked again' });
    await client.query(`UPDATE ats_terms SET allow_summary = false, terms_checked_at = '2026-12-24T00:00:00Z' WHERE ats = 'teamtailor'`);
  });

  test('Pinpoint (D28a, S3j, J139): seeded off for summaries and ON as a source, with its terms date, its verdict, its robots note and the missing posting date; nothing else is guessed', async () => {
    const row = (await client.query<{ allow_summary: boolean; enabled: boolean; terms_checked_at: Date; notes: string }>(`SELECT allow_summary, enabled, terms_checked_at, notes FROM ats_terms WHERE ats = 'pinpoint'`)).rows[0];
    expect(row.allow_summary).toBe(false);
    expect(row.enabled).toBe(true);
    expect(row.terms_checked_at.toISOString()).toBe('2026-12-25T00:00:00.000Z');
    for (const part of ['J102', 'D28a', 'Unclear, low risk, eligible', '§2.1e', 'Pinpoint (S3j-1)', 'J139', '/postings.json not disallowed', 'NO POSTING DATE', 'companies.blocked', 'npm run source -- disable pinpoint']) expect(row.notes, part).toContain(part);
  });

  test('seeding Pinpoint again is idempotent and never overwrites a row someone changed', async () => {
    await client.query(`UPDATE ats_terms SET allow_summary = true, notes = 'checked again', terms_checked_at = '2027-01-05T00:00:00Z' WHERE ats = 'pinpoint'`);
    expect((await seedReferenceData(client)).sources).toBe(0);
    expect((await client.query(`SELECT allow_summary, notes FROM ats_terms WHERE ats = 'pinpoint'`)).rows[0]).toMatchObject({ allow_summary: true, notes: 'checked again' });
    await client.query(`UPDATE ats_terms SET allow_summary = false, terms_checked_at = '2026-12-25T00:00:00Z' WHERE ats = 'pinpoint'`);
  });

  test('BambooHR (D28b, S3j, J145 O3): seeded off for summaries and ON as a source, with its terms date, its MEDIUM-risk verdict, the terms bar it rests on and the J124 conditions in its note', async () => {
    const row = (await client.query<{ allow_summary: boolean; enabled: boolean; terms_checked_at: Date; notes: string }>(`SELECT allow_summary, enabled, terms_checked_at, notes FROM ats_terms WHERE ats = 'bamboohr'`)).rows[0];
    expect(row.allow_summary).toBe(false);
    expect(row.enabled).toBe(true);
    expect(row.terms_checked_at.toISOString()).toBe('2026-12-25T00:00:00.000Z');
    for (const part of ['J102', 'D28b', 'S3j', 'Unclear, MEDIUM risk', '§2.1e', 'BambooHR (S3j-2)', 'J145 O3', 'any robot, spider, other automated device', 'curated opt-in tenant list', 'robots.txt decides every request', '"not checked" and never zero jobs', 'npm run source -- disable bamboohr']) expect(row.notes, part).toContain(part);
  });

  test('seeding BambooHR again is idempotent, never overwrites a row someone changed and never switches a switched-off source back on', async () => {
    await client.query(`UPDATE ats_terms SET allow_summary = true, enabled = false, disabled_at = '2026-12-26T10:00:00Z', disabled_reason = 'terms question', notes = 'checked again', terms_checked_at = '2027-01-05T00:00:00Z' WHERE ats = 'bamboohr'`);
    expect((await seedReferenceData(client)).sources).toBe(0);
    expect((await client.query(`SELECT allow_summary, enabled, disabled_reason, notes FROM ats_terms WHERE ats = 'bamboohr'`)).rows[0]).toMatchObject({ allow_summary: true, enabled: false, disabled_reason: 'terms question', notes: 'checked again' });
    await client.query(`UPDATE ats_terms SET allow_summary = false, enabled = true, disabled_at = NULL, disabled_reason = NULL, terms_checked_at = '2026-12-25T00:00:00Z' WHERE ats = 'bamboohr'`);
  });

  test('Breezy (D28c, S3j-3, J145 O3): seeded off for summaries and ON as a source, with its terms date, its MEDIUM-risk verdict, the terms bar, the undocumented /json, the missing description and the J124 conditions in its note', async () => {
    const row = (await client.query<{ allow_summary: boolean; enabled: boolean; terms_checked_at: Date; notes: string }>(`SELECT allow_summary, enabled, terms_checked_at, notes FROM ats_terms WHERE ats = 'breezy'`)).rows[0];
    expect(row.allow_summary).toBe(false);
    expect(row.enabled).toBe(true);
    expect(row.terms_checked_at.toISOString()).toBe('2026-12-26T00:00:00.000Z');
    for (const part of ['J102', 'D28c', 'S3j-3 Unclear, MEDIUM risk', 'J145 O3', 'terms (2026-08-10)', 'publicly supported interfaces', 'scraping', '/json is undocumented', 'list has no description', '§2.1e', 'Breezy (S3j-3)', 'curated opt-in tenant list', 'robots.txt decides every request', '"not checked" and never zero jobs', 'npm run source -- disable breezy']) {
      expect(row.notes, part).toContain(part);
    }
  });

  test('seeding Breezy again is idempotent, never overwrites a row someone changed and never switches a switched-off source back on', async () => {
    await client.query(`UPDATE ats_terms SET allow_summary = true, enabled = false, disabled_at = '2026-12-26T10:00:00Z', disabled_reason = 'terms question', notes = 'checked again', terms_checked_at = '2027-01-05T00:00:00Z' WHERE ats = 'breezy'`);
    expect((await seedReferenceData(client)).sources).toBe(0);
    expect((await client.query(`SELECT allow_summary, enabled, disabled_reason, notes FROM ats_terms WHERE ats = 'breezy'`)).rows[0]).toMatchObject({ allow_summary: true, enabled: false, disabled_reason: 'terms question', notes: 'checked again' });
    await client.query(`UPDATE ats_terms SET allow_summary = false, enabled = true, disabled_at = NULL, disabled_reason = NULL, terms_checked_at = '2026-12-26T00:00:00Z' WHERE ats = 'breezy'`);
  });

  test('seeding Workable again never overwrites a row someone changed (the same insert-missing rule as the five)', async () => {
    await client.query(`UPDATE ats_terms SET allow_summary = true, notes = 'checked again', terms_checked_at = '2027-01-05T00:00:00Z' WHERE ats = 'workable'`);
    expect((await seedReferenceData(client)).sources).toBe(0);
    expect((await client.query(`SELECT allow_summary, notes, terms_checked_at FROM ats_terms WHERE ats = 'workable'`)).rows[0]).toMatchObject({ allow_summary: true, notes: 'checked again' });
    await client.query(`UPDATE ats_terms SET allow_summary = false, terms_checked_at = '2026-12-24T00:00:00Z' WHERE ats = 'workable'`);
  });

  test('a source defaults to no summary, and switching it off or on never touches its postings', async () => {
    await client.query(`INSERT INTO ats_terms (ats) VALUES ('newsource')`);
    expect((await client.query(`SELECT allow_summary FROM ats_terms WHERE ats = 'newsource'`)).rows[0].allow_summary).toBe(false);

    await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (900, 'W', 'w.example')`);
    await client.query(`INSERT INTO boards (id, company_id, ats, slug, host) VALUES (900, 900, 'lever', 'w', 'api.lever.co')`);
    await client.query(
      `INSERT INTO postings (board_id, external_id, url, title_raw, input_hash) VALUES (900, 'x', 'https://w.example/x', 'Designer', $1)`,
      [computeInputHash({ titleRaw: 'Designer' })],
    );
    const count = async () => (await client.query(`SELECT count(*)::int AS n FROM postings WHERE board_id = 900`)).rows[0].n;
    await client.query(`UPDATE ats_terms SET allow_summary = true, terms_checked_at = now() WHERE ats = 'lever'`);
    expect(await count()).toBe(1);
    await client.query(`UPDATE ats_terms SET allow_summary = false WHERE ats = 'lever'`);
    expect(await count()).toBe(1);
  });
});

describe('role-agnostic schema (research-marketing §5.6, D1a checks)', () => {
  test('a second family is enabled by data alone, with no migration', async () => {
    const before = (await client.query(`SELECT count(*)::int AS n FROM schema_migrations`)).rows[0].n;
    await client.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('marketing', 'growth', true), ('marketing', 'brand', false)`);
    await client.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (901, 'M', 'm.example')`);
    await client.query(`INSERT INTO boards (id, company_id, ats, slug, host) VALUES (901, 901, 'greenhouse', 'm', 'boards-api.greenhouse.io')`);
    const hash = computeInputHash({ titleRaw: 'Growth Marketing Manager', departmentRaw: 'Marketing' });
    await client.query(`INSERT INTO postings (id, board_id, external_id, url, title_raw, department_raw, input_hash) VALUES (901, 901, 'm1', 'https://m.example/1', 'Growth Marketing Manager', 'Marketing', $1)`, [hash]);
    // role_family and role are text with a foreign key to role_taxonomy; a family-specific fact fits the JSON column.
    await client.query(
      `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, family_facts)
       VALUES (901, 'rules-1', $1, 'classified', 'marketing', 'growth', 0.95, '{"marketing": {"channels": ["paid", "lifecycle"]}}')`,
      [hash],
    );
    const enabled = await client.query<{ family: string; role: string }>(`SELECT family, role FROM role_taxonomy WHERE enabled AND family = 'marketing'`);
    expect(enabled.rows).toEqual([{ family: 'marketing', role: 'growth' }]);
    // Enabling and disabling a family is an update, nothing else.
    await client.query(`UPDATE role_taxonomy SET enabled = true WHERE family = 'marketing'`);
    await client.query(`UPDATE role_taxonomy SET enabled = false WHERE family = 'marketing'`);
    expect((await client.query(`SELECT count(*)::int AS n FROM schema_migrations`)).rows[0].n).toBe(before);
  });

  test('no table, column, index, constraint, function or trigger name or definition says "design"', async () => {
    const hits = await client.query<{ kind: string; name: string }>(
      `SELECT 'relation' AS kind, c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = 'public' AND c.relname ILIKE '%design%'
       UNION ALL SELECT 'column', a.attname FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND a.attnum > 0 AND a.attname ILIKE '%design%'
       UNION ALL SELECT 'constraint', k.conname || ' ' || pg_get_constraintdef(k.oid) FROM pg_constraint k JOIN pg_namespace n ON n.oid = k.connamespace
         WHERE n.nspname = 'public' AND (k.conname || pg_get_constraintdef(k.oid)) ILIKE '%design%'
       UNION ALL SELECT 'index', indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexdef ILIKE '%design%'
       UNION ALL SELECT 'function', p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND (p.proname || p.prosrc) ILIKE '%design%'
       UNION ALL SELECT 'trigger', t.tgname FROM pg_trigger t WHERE NOT t.tgisinternal AND t.tgname ILIKE '%design%'
       UNION ALL SELECT 'type', t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace WHERE n.nspname = 'public' AND t.typtype = 'e'`,
    );
    expect(hits.rows).toEqual([]);
  });

  test('there is no Postgres enum anywhere in the schema (taxonomy values are data)', async () => {
    const enums = await client.query(`SELECT typname FROM pg_type WHERE typtype = 'e'`);
    expect(enums.rows).toEqual([]);
  });

  test('the migrations insert no taxonomy rows: a migrated database starts with an empty role_taxonomy', async () => {
    const fresh = await createTestDatabase();
    try {
      const other = await fresh.connect();
      await migrateTo(other, 'latest');
      expect((await other.query(`SELECT count(*)::int AS n FROM role_taxonomy`)).rows[0].n).toBe(0);
    } finally {
      await fresh.drop();
    }
  });
});
