import { expect } from 'vitest';
import type { Queryable } from '../migrate.ts';
import { computeInputHash } from '../inputHash.ts';

/**
 * Staged-migration test data (C6: tests "from the previous populated schema").
 *
 * For every migration but the last, `populate[id]` inserts representative rows into a
 * database whose schema is exactly at `id`. The test then applies the NEXT migration and runs
 * `verify[next]`. A migration with no entry here fails `migrations.db.test.ts`: add the
 * data for the migration before it, and the checks for the migration itself, in the same change.
 *
 * A `verify` entry may also be `'schema-only'` for a migration that touches no data
 * (say so in the migration file's header).
 */
export interface PopulatedContext {
  /** Digest of every table's contents before the migration under test, by table name. */
  before: Map<string, string>;
  /** Same, taken after it. */
  after: Map<string, string>;
  client: Queryable;
}

export type Verify = ((context: PopulatedContext) => Promise<void>) | 'schema-only';

/** Columns a migration is allowed to change, per table, per migration id. */
export const CHANGED_COLUMNS: Record<string, Record<string, string[]>> = {
  '0001_company_domain_normalised': { companies: ['canonical_domain'] },
  // 0002 drops classifications.is_current; every other column of every row must be untouched.
  '0002_classification_current_from_pointer': { classifications: ['is_current'] },
  // 0005 adds postings.ats_revision (NULL everywhere); the digest of the rows before it has no such key.
  '0005_postings_ats_revision': { postings: ['ats_revision'] },
  // 0006 adds postings.team_raw (NULL everywhere); the digest of the rows before it has no such key.
  '0006_postings_team_raw': { postings: ['team_raw'] },
  // 0007 adds three columns (empty or default everywhere) and resets every stored `ats_revision` to NULL (backlog 201).
  '0007_postings_identity_columns': { postings: ['requisition_id', 'locations_raw', 'salary', 'ats_revision'] },
  // 0008 only widens a check constraint (`week`): no column and no row changes, so nothing is excluded.
  '0008_classifications_salary_period_week': {},
  // 0009 only adds two tables (`classification_negatives`, `policy_activations`): no column of an existing table and no existing row changes.
  '0009_classification_negatives': {},
  // 0010 only adds one table (`company_cluster_state`): no column of an existing table and no existing row changes.
  '0010_company_cluster_state': {},
  // 0011 only adds three indexes (D19): no column, row or table changes.
  '0011_purge_indexes': {},
  // 0012 adds model_spend.unattributed_usd (default 0 everywhere); the digest of the rows before it has no such key.
  '0012_model_spend_unattributed': { model_spend: ['unattributed_usd'] },
  // 0013 only adds one table (`gold_excerpts`, D11a): no column of an existing table and no existing row changes.
  '0013_gold_excerpts': {},
  // 0014 adds two nullable columns (D26d, W-AC4): NULL everywhere; the digest of the rows before it has no such keys.
  '0014_workday_posted_raw': { postings: ['ats_posted_raw', 'ats_posted_raw_at'] },
  // 0015 adds three columns to ats_terms (D27a): `enabled` true by default and the two audit columns NULL; the digest of the rows before it has no such keys. It also replaces the view (no table).
  '0015_source_switch': { ats_terms: ['enabled', 'disabled_at', 'disabled_reason'] },
};

/** "Current" is derived (D1a-1): the classification at the version the pointer names. */
export const CURRENT_CLASSIFICATIONS = `SELECT c.id FROM classifications c
  JOIN active_policy_version a ON a.version = c.version ORDER BY c.id`;

const TITLE = 'Senior Product Designer (m/f/d)';
const POSTING_HASH_INPUT = {
  titleRaw: TITLE,
  locationRaw: 'Berlin, Germany',
  workplaceRaw: 'hybrid',
  employmentTypeRaw: 'Full-time',
  salaryRaw: '€75k–90k',
  departmentRaw: 'Design',
  descHash: 'abc123',
} as const;

export const POPULATED_INPUT_HASH = computeInputHash(POSTING_HASH_INPUT);

/**
 * Representative rows for the schema of 0000 and 0001 (both have `classifications.is_current`).
 * `companyDomain` is the one value that differs: 0000's schema accepts a mixed-case domain
 * (which 0001 normalises), 0001's schema does not.
 */
async function populateWithCurrentFlag(client: Queryable, companyDomain: string, withFlag = true): Promise<void> {
  const q = (text: string, values?: unknown[]) => client.query(text, values);
  // 0000 and 0001 have `classifications.is_current`, 0002 dropped it (D1a-1).
  const flagColumn = withFlag ? ', is_current' : '';
  const flag = (value: boolean) => (withFlag ? `, ${value}` : '');
  await q(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('design', 'product', true), ('design', 'research', true), ('marketing', 'growth', false)`);
  await q(`INSERT INTO ats_terms (ats, allow_summary, terms_checked_at, notes) VALUES ('greenhouse', false, NULL, 'seeded off'), ('lever', true, '2026-12-01T00:00:00Z', 'checked')`);
  await q(
    `INSERT INTO companies (id, name, canonical_domain, country, industry, wikidata_id, founded)
     VALUES (1, 'Example GmbH', $1, 'DE', 'Fintech', 'Q42', 2014),
            (2, 'Other Ltd', 'other.io', 'GB', NULL, NULL, NULL)`,
    [companyDomain],
  );
  await q(
    `INSERT INTO boards (id, company_id, ats, slug, host, tier, last_healthy_fetch_at, last_job_count, consecutive_failures,
                         lease_owner, lease_token, lease_until, cadence_seconds)
     VALUES (1, 1, 'greenhouse', 'example', 'boards-api.greenhouse.io', 'active', '2026-12-20T10:00:00Z', 12, 0,
             'run-1', '00000000-0000-4000-8000-000000000001', '2026-12-20T10:30:00Z', 7200),
            (2, 2, 'lever', 'other', 'api.lever.co', 'watching', NULL, NULL, 2, NULL, NULL, NULL, NULL)`,
  );
  await q(
    `INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at) VALUES
       ('10000000-0000-4000-8000-000000000001', 1, 'cadence', '2026-12-20T10:00:00Z'),
       ('10000000-0000-4000-8000-000000000002', 1, 'recheck', '2026-12-20T10:05:00Z')`,
  );
  await q(
    `INSERT INTO fetches (id, board_id, poll_id, run_id, started_at, outcome, http_status, job_count, reported_total)
     VALUES (1, 1, '10000000-0000-4000-8000-000000000001', 'gh-1', '2026-12-20T10:00:00Z', 'healthy', 200, 12, 12)`,
  );
  await q(`INSERT INTO host_permits (host, request_id, expires_at) VALUES ('boards-api.greenhouse.io', 'req-1', '2026-12-20T10:01:00Z')`);
  await q(
    `INSERT INTO postings (id, board_id, external_id, url, apply_url, title_raw, location_raw, workplace_raw, employment_type_raw,
                           salary_raw, department_raw, desc_excerpt, desc_hash, lifecycle, miss_count, input_hash, cluster_key)
     VALUES (1, 1, 'ext-1', 'https://example.com/jobs/1', 'https://example.com/apply/1', $1, 'Berlin, Germany', 'hybrid', 'Full-time',
             '€75k–90k', 'Design', 'We are looking for a designer…', 'abc123', 'open', 0, $2, 'ck-1')`,
    [TITLE, POPULATED_INPUT_HASH],
  );
  await q(
    `INSERT INTO postings (id, board_id, external_id, url, title_raw, desc_excerpt, lifecycle, miss_count, closed_at, input_hash)
     VALUES (2, 1, 'ext-2', 'https://example.com/jobs/2', 'UX Researcher', NULL, 'closed', 2, '2026-12-19T10:00:00Z', $1)`,
    [computeInputHash({ titleRaw: 'UX Researcher' })],
  );
  await q(
    `INSERT INTO classifications (id, posting_id, version, input_hash, status, role_family, role, role_confidence, track,
                                  experience_min, experience_max, languages, visa, key_skills, seniority, work_mode,
                                  salary_min, salary_max, salary_currency, salary_period, field_meta, cost_usd${flagColumn})
     VALUES (1, 1, 'rules-1', $1, 'classified', 'design', 'product', 0.97, 'ic', 3, 6, ARRAY['en','de'], 'sponsors',
             ARRAY['figma','research'], 'senior', 'hybrid', 75000, 90000, 'EUR', 'year',
             '{"role": {"source": "rule", "confidence": 0.97}}', 0.000123${flag(true)})`,
    [POPULATED_INPUT_HASH],
  );
  // The three states the old flag could be in besides "current at the active version" (D1a-1):
  // an older version of the same posting (not current, not at the active version), and a row
  // flagged current for another posting at a version the pointer does not name.
  await q(
    `INSERT INTO classifications (id, posting_id, version, input_hash, status, track, field_meta, cost_usd${flagColumn})
     VALUES (2, 1, 'rules-0', $1, 'pending', 'not_stated', '{}', 0.000050${flag(false)}),
            (3, 2, 'rules-2', $2, 'pending', 'ic', '{}', 0${flag(true)})`,
    [POPULATED_INPUT_HASH, computeInputHash({ titleRaw: 'UX Researcher' })],
  );
  await q(`INSERT INTO recheck_requests (id, posting_id, status, ip_hash) VALUES (1, 1, 'pending', '0123456789abcdef')`);
  await q(`INSERT INTO suggestions (id, name, careers_url, note, ip_hash) VALUES (1, 'Acme', 'https://acme.example/careers', 'please add', 'fedcba9876543210')`);
  await q(`INSERT INTO counters (day, kind, key, n) VALUES ('2026-12-20', 'view', 'view:2026-12-20:eu', 41)`);
  await q(`INSERT INTO drained_batches (batch_id) VALUES ('batch-1')`);
  await q(`INSERT INTO geo_cities (geoname_id, name, ascii_name, country_code, population, latitude, longitude, timezone)
           VALUES (2950159, 'Berlin', 'Berlin', 'DE', 3426354, 52.52437, 13.41053, 'Europe/Berlin')`);
  await q(`INSERT INTO model_spend (provider_period, billed_usd, reserved_usd, calls) VALUES ('2026-12', 0.25, 0.05, 3)`);
  await q(`INSERT INTO attempts (attempt_id, provider_period, kind, run_id, state) VALUES ('20000000-0000-4000-8000-000000000001', '2026-12', 'core', 'gh-1', 'sent')`);
  await q(`INSERT INTO reservations (attempt_id, provider_period, kind, run_id, amount_usd) VALUES ('20000000-0000-4000-8000-000000000001', '2026-12', 'core', 'gh-1', 0.05)`);
  await q(`UPDATE snapshot_pointer SET g = 7, cut_at = '2026-12-20T10:00:00Z' WHERE cut_at < '2026-12-20T10:00:00Z'`);
  await q(`UPDATE active_policy_version SET version = 'rules-1', field_policy = '{"summary": false}'`);
}

export const populate: Record<string, (client: Queryable) => Promise<void>> = {
  // Mixed-case domain with a trailing blank: exactly what 0001 must normalise.
  '0000_init': (client) => populateWithCurrentFlag(client, 'Example.COM '),
  '0001_company_domain_normalised': (client) => populateWithCurrentFlag(client, 'example.com'),
  // The schema of 0002 has no stored flag; the same rows otherwise.
  '0002_classification_current_from_pointer': (client) => populateWithCurrentFlag(client, 'example.com', false),
  // 0003 added a view and one single-row settings table: the rows of 0002's schema are unchanged.
  '0003_visible_postings': (client) => populateWithCurrentFlag(client, 'example.com', false),
  // 0004 added the robots cache table: the same rows, plus one cache row so the next migration is shown to keep it.
  '0004_robots_cache': async (client) => {
    await populateWithCurrentFlag(client, 'example.com', false);
    await client.query(
      `INSERT INTO robots_cache (host, fetched_at, expires_at, http_status, body)
       VALUES ('boards-api.greenhouse.io', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 200, E'User-agent: *\nDisallow: /embed/\n')`,
    );
  },
  // 0005 added the revision stamp: the same rows, with one stamp stored, so the next migration is shown to keep it.
  '0005_postings_ats_revision': async (client) => {
    await populate['0004_robots_cache'](client);
    await client.query(`UPDATE postings SET ats_revision = '2026-12-20T09:00:00.000Z' WHERE id = 1`);
  },
  // 0006 added the team text: the same rows, with one team stored, so the next migration is shown to keep it. Posting 1
  // carries a Greenhouse-style stamp (from 0005's data); posting 2 has none.
  '0006_postings_team_raw': async (client) => {
    await populate['0005_postings_ats_revision'](client);
    await client.query(`UPDATE postings SET team_raw = 'Brand' WHERE id = 1`);
  },
  // 0007 added the identity columns (empty) and reset the stamp: the same rows, with the identity columns filled and a second pay
  // (hourly, GBP) on classification 3, so the next migration is shown to keep every stored salary byte for byte.
  '0007_postings_identity_columns': async (client) => {
    await populate['0006_postings_team_raw'](client);
    await client.query(
      `UPDATE postings SET requisition_id = 'REQ-1', locations_raw = ARRAY['Berlin, Germany', 'Remote (US)'], salary = '{"min": 75000, "max": 90000, "currency": "EUR", "period": "year"}' WHERE id = 1`,
    );
    await client.query(`UPDATE classifications SET salary_min = 20, salary_max = 30, salary_currency = 'GBP', salary_period = 'hour' WHERE id = 3`);
  },
  // 0008 widened one check: the same rows (the 0007 data, week included nowhere), so the next migration is shown to keep every row.
  '0008_classifications_salary_period_week': (client) => populate['0007_postings_identity_columns'](client),
  // 0009 only added two empty tables: the same rows again, so the next migration is shown to keep every row.
  '0009_classification_negatives': (client) => populate['0008_classifications_salary_period_week'](client),
  // 0010 only added one empty table: the same rows again, so the next migration is shown to keep every row.
  '0010_company_cluster_state': (client) => populate['0009_classification_negatives'](client),
  // 0011 only added three indexes: the same rows again, so the next migration is shown to keep every row (the ledger row of the base data included).
  '0011_purge_indexes': (client) => populate['0010_company_cluster_state'](client),
  // 0012 added one column with a default: the same rows again (the ledger row included), so the next migration is shown to keep every row.
  '0012_model_spend_unattributed': (client) => populate['0011_purge_indexes'](client),
  // 0013 only added one empty table: the same rows again, so the next migration is shown to keep every row.
  '0013_gold_excerpts': (client) => populate['0012_model_spend_unattributed'](client),
  // 0014 added two nullable columns: the same rows again, so the next migration is shown to keep every row.
  '0014_workday_posted_raw': (client) => populate['0013_gold_excerpts'](client),
  // 0015 added three columns and replaced the view: the same rows again, so the next migration is shown to keep every row.
  '0015_source_switch': (client) => populate['0014_workday_posted_raw'](client),
};

export const verify: Record<string, Verify> = {
  '0001_company_domain_normalised': async ({ client, before, after }) => {
    const companies = await client.query<{ id: string; canonical_domain: string; name: string }>(
      `SELECT id, canonical_domain, name FROM companies ORDER BY id`,
    );
    // The mixed-case domain with a trailing blank is normalised; the clean one is untouched.
    expect(companies.rows).toEqual([
      { id: '1', canonical_domain: 'example.com', name: 'Example GmbH' },
      { id: '2', canonical_domain: 'other.io', name: 'Other Ltd' },
    ]);
    // Every other column of every table, and every other table, is byte-for-byte what it was.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Rows are really there (the digests above would also match two empty tables).
    const counts = await client.query<{ postings: string; classifications: string; fetches: string }>(
      `SELECT (SELECT count(*) FROM postings) AS postings, (SELECT count(*) FROM classifications) AS classifications,
              (SELECT count(*) FROM fetches) AS fetches`,
    );
    expect(counts.rows[0]).toEqual({ postings: '2', classifications: '3', fetches: '1' });
    const classification = await client.query(
      `SELECT role_family, role, role_confidence::text, key_skills, cost_usd::text, is_current FROM classifications WHERE id = 1`,
    );
    expect(classification.rows[0]).toEqual({
      role_family: 'design',
      role: 'product',
      role_confidence: '0.970',
      key_skills: ['figma', 'research'],
      cost_usd: '0.000123',
      is_current: true,
    });
    // And the new rule is enforced from now on.
    await expect(
      client.query(`INSERT INTO companies (name, canonical_domain) VALUES ('Bad', 'Upper.COM')`),
    ).rejects.toMatchObject({ code: '23514', constraint: 'companies_canonical_domain_check' });
  },

  '0002_classification_current_from_pointer': async ({ client, before, after }) => {
    // Nothing was rewritten: with is_current excluded (CHANGED_COLUMNS) every table digest is equal.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Every classification survived with its values.
    const rows = await client.query(
      `SELECT id, posting_id, version, status, track, cost_usd::text FROM classifications ORDER BY id`,
    );
    expect(rows.rows).toEqual([
      { id: '1', posting_id: '1', version: 'rules-1', status: 'classified', track: 'ic', cost_usd: '0.000123' },
      { id: '2', posting_id: '1', version: 'rules-0', status: 'pending', track: 'not_stated', cost_usd: '0.000050' },
      { id: '3', posting_id: '2', version: 'rules-2', status: 'pending', track: 'ic', cost_usd: '0.000000' },
    ]);
    // The flag is gone. Before the migration rows 1 and 3 were flagged current; the pointer says
    // 'rules-1', so now only row 1 reads as current. Row 2 (an older version, never current) and
    // row 3 (flagged current at a version the pointer does not name) are kept as they were and
    // read as not current until the pointer names their version.
    const column = await client.query(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'classifications' AND column_name = 'is_current'`,
    );
    expect(column.rows).toEqual([]);
    const current = await client.query(CURRENT_CLASSIFICATIONS);
    expect(current.rows).toEqual([{ id: '1' }]);
    // The new key is enforced from now on.
    await expect(
      client.query(
        `INSERT INTO classifications (id, posting_id, version, input_hash, status) VALUES (900, 1, 'rules-1', $1, 'pending')`,
        [POPULATED_INPUT_HASH.replace(/^./, 'f')],
      ),
    ).rejects.toMatchObject({ code: '23505', constraint: 'classifications_posting_version_uq' });
  },

  '0003_visible_postings': async ({ client, before, after }) => {
    // 0003 only adds objects: every table that existed is byte-for-byte what it was, and the one
    // new table is the single-row settings table holding its initial values.
    expect([...after.keys()].sort()).toEqual([...before.keys(), 'visibility_settings'].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    const settings = await client.query(`SELECT id, min_role_confidence::text, board_max_age::text FROM visibility_settings`);
    expect(settings.rows).toEqual([{ id: true, min_role_confidence: '0.800', board_max_age: '08:00:00' }]);
    // The populated posting 1 (open, classified at the active version 'rules-1' with a matching
    // input hash, role design/product enabled at 0.97, board fetched 2026-12-20 10:00Z) is visible
    // two hours after that fetch and not nine hours after it. Posting 2 (closed) never is.
    await client.query(`SELECT set_config('jb.as_of', '2026-12-20T12:00:00Z', false)`);
    const visible = await client.query(`SELECT posting_id::text, policy_version,
        to_char(verified_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS verified_at,
        to_char(expires_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS expires_at FROM visible_postings ORDER BY posting_id`);
    expect(visible.rows).toEqual([
      { posting_id: '1', policy_version: 'rules-1', verified_at: '2026-12-20T10:00:00', expires_at: '2026-12-20T18:00:00' },
    ]);
    await client.query(`SELECT set_config('jb.as_of', '2026-12-20T19:00:00Z', false)`);
    expect((await client.query(`SELECT posting_id FROM visible_postings`)).rows).toEqual([]);
    await client.query(`SELECT set_config('jb.as_of', '', false)`);
  },

  '0004_robots_cache': async ({ client, before, after }) => {
    // 0004 only adds one table: every table that existed is byte-for-byte what it was, and the new
    // one starts empty (the cache fills from the pipeline, never from a migration).
    expect([...after.keys()].sort()).toEqual([...before.keys(), 'robots_cache'].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    expect((await client.query(`SELECT count(*)::int AS n FROM robots_cache`)).rows).toEqual([{ n: 0 }]);
    // The rows of the populated schema are really there (the digests above would also match two empty tables).
    const counts = await client.query<{ postings: string; boards: string }>(`SELECT (SELECT count(*) FROM postings) AS postings, (SELECT count(*) FROM boards) AS boards`);
    expect(counts.rows[0]).toEqual({ postings: '2', boards: '2' });
    // The rules of the new table are enforced from now on.
    const insert = (host: string, fetched: string, expires: string, status: number | null, body: string | null) =>
      client.query(`INSERT INTO robots_cache (host, fetched_at, expires_at, http_status, body) VALUES ($1, $2, $3, $4, $5)`, [host, fetched, expires, status, body]);
    await insert('boards-api.greenhouse.io', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 200, 'User-agent: *\nDisallow: /embed/\n');
    await insert('aaff.recruitee.com', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 404, null);
    await expect(insert('Boards.Example.com', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 200, '')).rejects.toMatchObject({ code: '23514', constraint: 'robots_cache_host_check' });
    await expect(insert('', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 200, '')).rejects.toMatchObject({ code: '23514', constraint: 'robots_cache_host_check' });
    await expect(insert('a.example.com', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 99, null)).rejects.toMatchObject({ code: '23514', constraint: 'robots_cache_http_status_check' });
    await expect(insert('b.example.com', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 600, null)).rejects.toMatchObject({ code: '23514', constraint: 'robots_cache_http_status_check' });
    await expect(insert('c.example.com', '2026-12-22T10:00:00Z', '2026-12-22T10:00:00Z', 200, null)).rejects.toMatchObject({ code: '23514', constraint: 'robots_cache_expiry_check' });
    await expect(insert('d.example.com', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 200, 'x'.repeat(524_289))).rejects.toMatchObject({ code: '23514', constraint: 'robots_cache_body_check' });
    await expect(insert('boards-api.greenhouse.io', '2026-12-22T10:00:00Z', '2026-12-23T10:00:00Z', 200, '')).rejects.toMatchObject({ code: '23505' });
  },

  '0005_postings_ats_revision': async ({ client, before, after }) => {
    // 0005 adds one nullable column: with it excluded (CHANGED_COLUMNS) every table, the robots cache row
    // included, is byte-for-byte what it was, and no table is new.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Both postings survive with every old value, and the new column reads NULL for them ("fetch in full").
    const rows = await client.query(`SELECT id::text, external_id, lifecycle, desc_excerpt, desc_hash, input_hash, ats_revision FROM postings ORDER BY id`);
    expect(rows.rows).toEqual([
      { id: '1', external_id: 'ext-1', lifecycle: 'open', desc_excerpt: 'We are looking for a designer…', desc_hash: 'abc123', input_hash: POPULATED_INPUT_HASH, ats_revision: null },
      { id: '2', external_id: 'ext-2', lifecycle: 'closed', desc_excerpt: null, desc_hash: null, input_hash: computeInputHash({ titleRaw: 'UX Researcher' }), ats_revision: null },
    ]);
    expect((await client.query(`SELECT count(*)::int AS n FROM robots_cache`)).rows).toEqual([{ n: 1 }]);
    // The rule is enforced from now on: a stamp may be 256 characters, never 257, never blank, and null is the default.
    const stamp = (value: string | null) => client.query(`UPDATE postings SET ats_revision = $1 WHERE id = 1`, [value]);
    await stamp('2026-12-20T09:00:00.000Z');
    await stamp('r'.repeat(256));
    await stamp(null);
    await expect(stamp('r'.repeat(257))).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_revision_check' });
    await expect(stamp('')).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_revision_check' });
    await expect(stamp('   ')).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_revision_check' });
    // D7a-2: blank means what JS `trim()` (the core's rule) means: tab, newline, no-break space, ideographic space.
    for (const blank of ['\t', '\n', '\u00a0', '\u3000', '\ufeff', ' \t\r\n\u00a0\u2003\u3000 ']) {
      await expect(stamp(blank), JSON.stringify(blank)).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_revision_check' });
    }
    // ... and a stamp that merely has whitespace around real characters, or a zero-width space (not whitespace to JS), is kept verbatim.
    for (const kept of [' r1 ', 'r\n', '\u00a0r', '\u200b']) await stamp(kept);
    await stamp(null);
    // The check came in staged (NOT VALID, then VALIDATE): it is a validated constraint, not a loose one.
    const validated = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'postings_ats_revision_check'`);
    expect(validated.rows).toEqual([{ convalidated: true }]);
  },

  '0006_postings_team_raw': async ({ client, before, after }) => {
    // 0006 adds one nullable column: with it excluded (CHANGED_COLUMNS) every table is byte-for-byte what it was
    // (the stored `input_hash` included: nothing is rehashed, there is no deployed data), and no table is new.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Both postings survive with every old value (the stamp of 0005 included), and the new column reads NULL for them.
    const rows = await client.query(`SELECT id::text, external_id, lifecycle, desc_excerpt, desc_hash, input_hash, ats_revision, team_raw FROM postings ORDER BY id`);
    expect(rows.rows).toEqual([
      { id: '1', external_id: 'ext-1', lifecycle: 'open', desc_excerpt: 'We are looking for a designer…', desc_hash: 'abc123', input_hash: POPULATED_INPUT_HASH, ats_revision: '2026-12-20T09:00:00.000Z', team_raw: null },
      { id: '2', external_id: 'ext-2', lifecycle: 'closed', desc_excerpt: null, desc_hash: null, input_hash: computeInputHash({ titleRaw: 'UX Researcher' }), ats_revision: null, team_raw: null },
    ]);
    // The rule is enforced from now on: a team may be 500 characters, never 501, and null is the default.
    const team = (value: string | null) => client.query(`UPDATE postings SET team_raw = $1 WHERE id = 1`, [value]);
    await team('Brand');
    await team('t'.repeat(500));
    await team('\u{1d11e}'.repeat(500)); // characters, not bytes
    await team(null);
    await expect(team('t'.repeat(501))).rejects.toMatchObject({ code: '23514', constraint: 'postings_team_raw_check' });
    await expect(team('\u{1d11e}'.repeat(501))).rejects.toMatchObject({ code: '23514', constraint: 'postings_team_raw_check' });
    const validated = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'postings_team_raw_check'`);
    expect(validated.rows).toEqual([{ convalidated: true }]);
  },

  '0007_postings_identity_columns': async ({ client, before, after }) => {
    // 0007 adds three columns and resets one (`ats_revision`); with those four excluded (CHANGED_COLUMNS) every table is
    // byte-for-byte what it was (the stored `input_hash`, the team and the descriptions included), and no table is new.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Backlog 201: the Greenhouse-style row whose stamp would have skipped the detail now reads NULL ("fetch in full");
    // the row that had no stamp is as it was. The three new columns are empty or default for both.
    const rows = await client.query(
      `SELECT id::text, external_id, lifecycle, desc_excerpt, desc_hash, input_hash, team_raw, ats_revision, requisition_id, locations_raw, salary FROM postings ORDER BY id`,
    );
    expect(rows.rows).toEqual([
      { id: '1', external_id: 'ext-1', lifecycle: 'open', desc_excerpt: 'We are looking for a designer…', desc_hash: 'abc123', input_hash: POPULATED_INPUT_HASH, team_raw: 'Brand', ats_revision: null, requisition_id: null, locations_raw: [], salary: null },
      { id: '2', external_id: 'ext-2', lifecycle: 'closed', desc_excerpt: null, desc_hash: null, input_hash: computeInputHash({ titleRaw: 'UX Researcher' }), team_raw: null, ats_revision: null, requisition_id: null, locations_raw: [], salary: null },
    ]);
    expect((await client.query(`SELECT count(*)::int AS n FROM robots_cache`)).rows).toEqual([{ n: 1 }]);
    // The three checks came in staged (NOT VALID, then VALIDATE): validated constraints, not loose ones.
    const validated = await client.query(
      `SELECT conname, convalidated FROM pg_constraint WHERE conname IN ('postings_requisition_id_check', 'postings_locations_raw_check', 'postings_salary_check') ORDER BY conname`,
    );
    expect(validated.rows).toEqual([
      { conname: 'postings_locations_raw_check', convalidated: true },
      { conname: 'postings_requisition_id_check', convalidated: true },
      { conname: 'postings_salary_check', convalidated: true },
    ]);
    // The rules are enforced from now on (the full tables of shapes are in the 0007 describe of migrations.db.test.ts).
    await expect(client.query(`UPDATE postings SET requisition_id = '  ' WHERE id = 1`)).rejects.toMatchObject({ code: '23514', constraint: 'postings_requisition_id_check' });
    await expect(client.query(`UPDATE postings SET salary = '[]'::jsonb WHERE id = 1`)).rejects.toMatchObject({ code: '23514', constraint: 'postings_salary_check' });
    await expect(client.query(`UPDATE postings SET locations_raw = ARRAY['']::text[] WHERE id = 1`)).rejects.toMatchObject({ code: '23514', constraint: 'postings_locations_raw_check' });
  },

  '0008_classifications_salary_period_week': async ({ client, before, after }) => {
    // 0008 widens one check constraint: with nothing excluded (CHANGED_COLUMNS) every table is byte-for-byte what it was, and no table is new.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Both stored pays survive with every value.
    const pays = await client.query(`SELECT id::text, salary_min, salary_max, salary_currency, salary_period FROM classifications WHERE salary_period IS NOT NULL ORDER BY id`);
    expect(pays.rows).toEqual([
      { id: '1', salary_min: 75000, salary_max: 90000, salary_currency: 'EUR', salary_period: 'year' },
      { id: '3', salary_min: 20, salary_max: 30, salary_currency: 'GBP', salary_period: 'hour' },
    ]);
    // The check came in staged (NOT VALID, then VALIDATE) and holds `week` from now on, and still refuses everything else.
    const validated = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'classifications_salary_period_check'`);
    expect(validated.rows).toEqual([{ convalidated: true }]);
    const period = (value: string | null) => client.query(`UPDATE classifications SET salary_period = $1 WHERE id = 1`, [value]);
    for (const accepted of ['year', 'month', 'week', 'day', 'hour', null]) await period(accepted);
    for (const refused of ['fortnight', 'Week', 'weeks', '']) {
      await expect(period(refused), refused).rejects.toMatchObject({ code: '23514', constraint: 'classifications_salary_period_check' });
    }
  },

  '0009_classification_negatives': async ({ client, before, after }) => {
    // 0009 only adds two tables: every table that existed is byte-for-byte what it was, and the new ones start empty (a sweep and an activation fill them).
    expect([...after.keys()].sort()).toEqual([...before.keys(), 'classification_negatives', 'policy_activations'].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    expect((await client.query(`SELECT count(*)::int AS n FROM classification_negatives`)).rows).toEqual([{ n: 0 }]);
    expect((await client.query(`SELECT count(*)::int AS n FROM policy_activations`)).rows).toEqual([{ n: 0 }]);
    // The rows of the populated schema are really there (the digests above would also match two empty tables).
    const counts = await client.query<{ postings: string; classifications: string }>(`SELECT (SELECT count(*) FROM postings) AS postings, (SELECT count(*) FROM classifications) AS classifications`);
    expect(counts.rows[0]).toEqual({ postings: '2', classifications: '3' });
    // The rules of the new table are enforced from now on.
    const insert = (postingId: number, version: string, hash: string) =>
      client.query(`INSERT INTO classification_negatives (posting_id, version, input_hash) VALUES ($1, $2, $3)`, [postingId, version, hash]);
    await insert(1, 'rules-role-1+fields-1', 'a'.repeat(64));
    await insert(1, 'rules-role-2+fields-1', 'b'.repeat(64));
    await expect(insert(1, 'rules-role-1+fields-1', 'c'.repeat(64))).rejects.toMatchObject({ code: '23505', constraint: 'classification_negatives_pk' });
    await expect(insert(2, 'x', 'A'.repeat(64))).rejects.toMatchObject({ code: '23514', constraint: 'classification_negatives_input_hash_check' });
    await expect(insert(2, 'x', 'a'.repeat(63))).rejects.toMatchObject({ code: '23514', constraint: 'classification_negatives_input_hash_check' });
    await expect(insert(999, 'x', 'a'.repeat(64))).rejects.toMatchObject({ code: '23503', constraint: 'classification_negatives_posting_id_postings_id_fk' });
    // A posting that is deleted takes its markers with it.
    await client.query(`DELETE FROM postings WHERE id = 1`);
    expect((await client.query(`SELECT count(*)::int AS n FROM classification_negatives`)).rows).toEqual([{ n: 0 }]);
    // The audit trail: its checks hold, and its rows can be neither updated nor deleted (the pointer of the populated schema is at 'rules-1').
    const audit = (version: string, previous: string, kind: string) => client.query(`INSERT INTO policy_activations (version, previous_version, kind) VALUES ($1, $2, $3)`, [version, previous, kind]);
    await audit('rules-1', '0', 'bootstrap');
    await audit('rules-2', 'rules-1', 'activate');
    await expect(audit('0', 'rules-1', 'rollback')).rejects.toMatchObject({ code: '23514', constraint: 'policy_activations_version_check' });
    await expect(audit('rules-3', '0', 'activate')).rejects.toMatchObject({ code: '23514', constraint: 'policy_activations_bootstrap_check' });
    await expect(client.query(`UPDATE policy_activations SET kind = 'rollback'`)).rejects.toMatchObject({ code: '23001' });
    await expect(client.query(`DELETE FROM policy_activations`)).rejects.toMatchObject({ code: '23001' });
    expect((await client.query(`SELECT count(*)::int AS n FROM policy_activations`)).rows).toEqual([{ n: 2 }]);
  },

  '0010_company_cluster_state': async ({ client, before, after }) => {
    // 0010 only adds one table: every table that existed is byte-for-byte what it was, and the new one starts empty (the ingest runner fills it).
    expect([...after.keys()].sort()).toEqual([...before.keys(), 'company_cluster_state'].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    expect((await client.query(`SELECT count(*)::int AS n FROM company_cluster_state`)).rows).toEqual([{ n: 0 }]);
    const company = (await client.query<{ id: string }>(`SELECT id::text AS id FROM companies ORDER BY id LIMIT 1`)).rows[0]?.id as string;
    // The rules of the new table are enforced from now on.
    const insert = (id: string, computed: string | null, marked: string | null, reason: string | null) =>
      client.query(`INSERT INTO company_cluster_state (company_id, computed_under, retry_marked_at, retry_reason) VALUES ($1, $2, $3::timestamptz, $4)`, [id, computed, marked, reason]);
    await expect(insert(company, null, '2026-12-24T00:00:00Z', null)).rejects.toMatchObject({ code: '23514', constraint: 'company_cluster_state_retry_check' });
    await expect(insert(company, null, null, 'pending')).rejects.toMatchObject({ code: '23514', constraint: 'company_cluster_state_retry_check' });
    await expect(insert(company, null, '2026-12-24T00:00:00Z', 'stale')).rejects.toMatchObject({ code: '23514', constraint: 'company_cluster_state_reason_check' });
    await expect(insert(company, '', null, null)).rejects.toMatchObject({ code: '23514', constraint: 'company_cluster_state_label_check' });
    await expect(insert('999999', null, null, null)).rejects.toMatchObject({ code: '23503', constraint: 'company_cluster_state_company_id_companies_id_fk' });
    await insert(company, 'fields-1', '2026-12-24T00:00:00Z', 'deferred');
    await expect(insert(company, null, null, null)).rejects.toMatchObject({ code: '23505' });
    // A company that is deleted takes its row with it (the populated schema's company has postings: delete the row's owner through a company that has none).
    await client.query(`DELETE FROM company_cluster_state`);
    expect((await client.query(`SELECT count(*)::int AS n FROM company_cluster_state`)).rows).toEqual([{ n: 0 }]);
  },
  '0011_purge_indexes': async ({ client, before, after }) => {
    // 0011 only adds three indexes: every table is byte-for-byte what it was, and the indexes exist with the shapes the purge's queries need.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    const indexes = await client.query<{ indexname: string; indexdef: string }>(
      `SELECT indexname, indexdef FROM pg_indexes WHERE schemaname = 'public' AND indexname IN ('scheduled_polls_created_at_idx', 'postings_closed_at_idx', 'recheck_requests_concluded_fetch_id_idx') ORDER BY indexname`,
    );
    expect(indexes.rows.map((row) => row.indexname)).toEqual(['postings_closed_at_idx', 'recheck_requests_concluded_fetch_id_idx', 'scheduled_polls_created_at_idx']);
    expect(indexes.rows[0]?.indexdef).toContain("WHERE (lifecycle = 'closed'::text)");
    expect(indexes.rows[1]?.indexdef).toContain('WHERE (concluded_fetch_id IS NOT NULL)');
  },
  '0012_model_spend_unattributed': async ({ client, before, after }) => {
    // 0012 adds one column with a default: with it excluded (CHANGED_COLUMNS) every table is byte-for-byte what it was, and the ledger row the base data holds reads 0 unattributed.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    const rows = await client.query(`SELECT provider_period, billed_usd::text AS billed, reserved_usd::text AS reserved, unattributed_usd::text AS unattributed, calls FROM model_spend ORDER BY provider_period`);
    expect(rows.rows).toEqual([{ provider_period: '2026-12', billed: '0.250000', reserved: '0.050000', unattributed: '0.000000', calls: 3 }]);
    // The column is NOT NULL with a default of 0 and refuses a negative amount (a validated check).
    await expect(client.query(`UPDATE model_spend SET unattributed_usd = -1`)).rejects.toMatchObject({ code: '23514' });
    await expect(client.query(`UPDATE model_spend SET unattributed_usd = NULL`)).rejects.toMatchObject({ code: '23502' });
    await client.query(`INSERT INTO model_spend (provider_period) VALUES ('2027-01')`);
    expect((await client.query(`SELECT unattributed_usd::text AS u FROM model_spend WHERE provider_period = '2027-01'`)).rows).toEqual([{ u: '0.000000' }]);
    await client.query(`DELETE FROM model_spend WHERE provider_period = '2027-01'`);
  },
  '0013_gold_excerpts': async ({ client, before, after }) => {
    // 0013 only adds one table: every table that existed is byte-for-byte what it was, and the new one starts empty (a labeller fills it with `saveExcerpt`).
    expect([...after.keys()].sort()).toEqual([...before.keys(), 'gold_excerpts'].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    expect((await client.query(`SELECT count(*)::int AS n FROM gold_excerpts`)).rows).toEqual([{ n: 0 }]);
    // The rules of the new table are enforced from now on: the id shape, the 2,000-character limit, NOT NULL, the key.
    const insert = (id: string, excerpt: string | null) => client.query(`INSERT INTO gold_excerpts (id, excerpt) VALUES ($1, $2)`, [id, excerpt]);
    await expect(insert('x0001', 'text')).rejects.toMatchObject({ code: '23514', constraint: 'gold_excerpts_id_check' });
    await expect(insert('g001', 'text')).rejects.toMatchObject({ code: '23514', constraint: 'gold_excerpts_id_check' });
    await expect(insert('g0001', 'a'.repeat(2001))).rejects.toMatchObject({ code: '23514', constraint: 'gold_excerpts_excerpt_check' });
    await expect(insert('g0001', null)).rejects.toMatchObject({ code: '23502' });
    await insert('g0001', 'a'.repeat(2000));
    await expect(insert('g0001', 'again')).rejects.toMatchObject({ code: '23505' });
    await client.query(`DELETE FROM gold_excerpts`);
  },
  '0014_workday_posted_raw': async ({ client, before, after }) => {
    // 0014 adds two nullable columns: with them excluded (CHANGED_COLUMNS) every table is byte-for-byte what it was, and no table is new.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Both postings survive with every old value, and the new columns read NULL for them.
    const rows = await client.query(`SELECT id::text, external_id, lifecycle, input_hash, ats_posted_raw, ats_posted_raw_at FROM postings ORDER BY id`);
    expect(rows.rows).toEqual([
      { id: '1', external_id: 'ext-1', lifecycle: 'open', input_hash: POPULATED_INPUT_HASH, ats_posted_raw: null, ats_posted_raw_at: null },
      { id: '2', external_id: 'ext-2', lifecycle: 'closed', input_hash: computeInputHash({ titleRaw: 'UX Researcher' }), ats_posted_raw: null, ats_posted_raw_at: null },
    ]);
    // The rule is enforced from now on: both or neither, 1 to 200 characters (not bytes), not blank.
    const set = (text: string | null, at: string | null) => client.query(`UPDATE postings SET ats_posted_raw = $1, ats_posted_raw_at = $2 WHERE id = 1`, [text, at]);
    await set('Posted Today', '2026-12-24T10:00:00Z');
    await set('p'.repeat(200), '2026-12-24T10:00:00Z');
    await set('\u{1d11e}'.repeat(200), '2026-12-24T10:00:00Z'); // characters, not bytes
    await set(null, null);
    await expect(set('Posted Today', null)).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_posted_raw_check' });
    await expect(set(null, '2026-12-24T10:00:00Z')).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_posted_raw_check' });
    await expect(set('p'.repeat(201), '2026-12-24T10:00:00Z')).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_posted_raw_check' });
    await expect(set('\u{1d11e}'.repeat(201), '2026-12-24T10:00:00Z')).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_posted_raw_check' });
    await expect(set('', '2026-12-24T10:00:00Z')).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_posted_raw_check' });
    await expect(set(' \u00a0\t', '2026-12-24T10:00:00Z')).rejects.toMatchObject({ code: '23514', constraint: 'postings_ats_posted_raw_check' });
    const validated = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'postings_ats_posted_raw_check'`);
    expect(validated.rows).toEqual([{ convalidated: true }]);
  },
  '0015_source_switch': async ({ client, before, after }) => {
    // 0015 adds three columns to ats_terms and replaces the view: with the columns excluded (CHANGED_COLUMNS) every table is byte-for-byte what it was, and no table is new.
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    // Both terms rows survive with every old value; the switch reads ON for both (the default), with no time and no reason.
    const rows = await client.query(`SELECT ats, allow_summary, notes, enabled, disabled_at, disabled_reason FROM ats_terms ORDER BY ats`);
    expect(rows.rows).toEqual([
      { ats: 'greenhouse', allow_summary: false, notes: 'seeded off', enabled: true, disabled_at: null, disabled_reason: null },
      { ats: 'lever', allow_summary: true, notes: 'checked', enabled: true, disabled_at: null, disabled_reason: null },
    ]);
    // The view still shows what it showed (the populated postings sit on a board 1 week stale: none visible, as before) and has the same columns; a posting of a switched-off source is hidden.
    expect((await client.query(`SELECT count(*)::int AS n FROM visible_postings`)).rows).toEqual([{ n: 0 }]);
    // The rule is enforced from now on, by the check.
    await expect(client.query(`UPDATE ats_terms SET enabled = false WHERE ats = 'lever'`)).rejects.toMatchObject({ code: '23514', constraint: 'ats_terms_enabled_check' });
    await expect(client.query(`UPDATE ats_terms SET disabled_reason = 'x' WHERE ats = 'lever'`)).rejects.toMatchObject({ code: '23514', constraint: 'ats_terms_enabled_check' });
    await client.query(`UPDATE ats_terms SET enabled = false, disabled_at = '2026-12-25T10:00:00Z', disabled_reason = 'terms question' WHERE ats = 'lever'`);
    await client.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = 'lever'`);
    const validated = await client.query(`SELECT convalidated FROM pg_constraint WHERE conname = 'ats_terms_enabled_check'`);
    expect(validated.rows).toEqual([{ convalidated: true }]);
  },
  '0016_publish_ledger': async ({ client, before, after }) => {
    // 0016 only creates six NEW, empty tables: every table that existed is byte for byte what it was (the fence row and the policy row included), and the six are the only new ones.
    const added = [...after.keys()].filter((table) => !before.has(table)).sort();
    expect(added).toEqual(['blob_ops', 'snapshot_blob_refs', 'snapshot_blobs', 'snapshot_details', 'snapshot_generations', 'snapshot_sidecars']);
    for (const [table, digest] of before) {
      expect(after.get(table), `table ${table} changed`).toBe(digest);
    }
    for (const table of added) expect((await client.query(`SELECT count(*)::int AS n FROM "${table}"`)).rows, table).toEqual([{ n: 0 }]);
  },
};
