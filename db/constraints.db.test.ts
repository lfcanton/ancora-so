// Row D1a (d): the database itself rejects bad data. Real local PostgreSQL (npm run test:db).

import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { computeInputHash } from './inputHash.ts';
import { migrateTo } from './migrate.ts';
import { createTestDatabase, failure, type TestDatabase } from './testing/testDatabase.ts';

let db: TestDatabase;
let client: pg.Client;

const HASH = computeInputHash({ titleRaw: 'Product Designer' });
const HASH_2 = computeInputHash({ titleRaw: 'Product Designer', departmentRaw: 'Design' });

const check = (constraint: string) => ({ code: '23514', constraint });
const unique = (constraint: string) => ({ code: '23505', constraint });

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
});

afterAll(async () => {
  await db?.drop();
});

beforeEach(async () => {
  // Rows the tests share (company 1, board 1, posting 1); identities restart so ids are predictable.
  await client.query(`TRUNCATE postings, boards, companies, role_taxonomy, drained_batches, model_spend, suggestions, counters RESTART IDENTITY CASCADE`);
  await client.query(`INSERT INTO role_taxonomy (family, role, enabled) VALUES ('fam', 'role_a', true), ('fam', 'role_b', false)`);
  await client.query(`INSERT INTO companies (name, canonical_domain) VALUES ('Co', 'co.example')`);
  await client.query(`INSERT INTO boards (company_id, ats, slug, host) VALUES (1, 'greenhouse', 'co', 'boards-api.greenhouse.io')`);
  await client.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash) VALUES (1, 'e1', 'https://co.example/1', 'Product Designer', $1)`, [HASH]);
});

const classification = (columns: string, values: string) =>
  client.query(`INSERT INTO classifications (posting_id, version, input_hash, ${columns}) VALUES (1, 'v1', $1, ${values})`, [HASH]);

describe('enumerations are enforced by the database', () => {
  test('lifecycle', async () => {
    expect(await failure(client.query(`UPDATE postings SET lifecycle = 'deleted'`))).toMatchObject(check('postings_lifecycle_check'));
    for (const state of ['open', 'missing']) {
      await client.query(`UPDATE postings SET lifecycle = $1`, [state]);
    }
  });

  test('fetch outcome', async () => {
    const insert = (outcome: string, poll: string) =>
      client.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome) VALUES (1, $1, now(), $2)`, [poll, outcome]);
    expect(await failure(insert('ok', '30000000-0000-4000-8000-000000000001'))).toMatchObject(check('fetches_outcome_check'));
    const outcomes = ['healthy', 'suspect', 'failed', 'not_found'];
    for (const [index, outcome] of outcomes.entries()) await insert(outcome, `30000000-0000-4000-8000-00000000001${index}`);
  });

  test('board tier', async () => {
    expect(await failure(client.query(`UPDATE boards SET tier = 'hot'`))).toMatchObject(check('boards_tier_check'));
    for (const tier of ['candidate', 'watching', 'active', 'dormant', 'gone']) await client.query(`UPDATE boards SET tier = $1`, [tier]);
  });

  test('classification status, and its link to the role', async () => {
    expect(await failure(classification('status', `'done'`))).toMatchObject(check('classifications_status_check'));
    // classified needs a role; pending must not have one (role uncertain, §4.2).
    expect(await failure(classification('status', `'classified'`))).toMatchObject(check('classifications_status_role_check'));
    expect(await failure(classification('status, role_family, role', `'pending', 'fam', 'role_a'`))).toMatchObject(
      check('classifications_status_role_check'),
    );
    // family and role come as a pair.
    expect(await failure(classification('status, role_family', `'classified', 'fam'`))).toMatchObject(check('classifications_role_pair_check'));
    await classification('status', `'pending'`);
  });

  test('classified facts: track, visa, relocation, portfolio, equity, seniority, work mode', async () => {
    const bad: Array<[string, string]> = [
      ['track', 'classifications_track_check'],
      ['visa', 'classifications_visa_check'],
      ['relocation', 'classifications_relocation_check'],
      ['portfolio', 'classifications_portfolio_check'],
      ['equity', 'classifications_equity_check'],
      ['seniority', 'classifications_seniority_check'],
      ['work_mode', 'classifications_work_mode_check'],
    ];
    for (const [column, constraint] of bad) {
      expect(await failure(classification(`status, ${column}`, `'pending', 'nonsense'`)), column).toMatchObject(check(constraint));
    }
    expect(await failure(classification('status, key_skills', `'pending', ARRAY['a','b','c','d','e','f']`))).toMatchObject(
      check('classifications_key_skills_check'),
    );
    expect(await failure(classification('status, role_confidence', `'pending', 1.5`))).toMatchObject(check('classifications_role_confidence_check'));
  });

  test('company industry is the frozen list', async () => {
    expect(await failure(client.query(`UPDATE companies SET industry = 'Crypto'`))).toMatchObject(check('companies_industry_check'));
    await client.query(`UPDATE companies SET industry = 'Software & SaaS'`);
  });
});

describe('uniqueness and idempotency keys', () => {
  test('fetches.poll_id is unique: a replayed commit conflicts (C3)', async () => {
    const insert = () =>
      client.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome) VALUES (1, '40000000-0000-4000-8000-000000000001', now(), 'healthy')`);
    await insert();
    expect(await failure(insert())).toMatchObject(unique('fetches_poll_id_uq'));
    // The documented replay path: ON CONFLICT DO NOTHING reports zero rows.
    const replay = await client.query(
      `INSERT INTO fetches (board_id, poll_id, started_at, outcome) VALUES (1, '40000000-0000-4000-8000-000000000001', now(), 'healthy')
       ON CONFLICT (poll_id) DO NOTHING`,
    );
    expect(replay.rowCount).toBe(0);
  });

  test('a poll id is issued once (scheduled_polls.poll_id)', async () => {
    const insert = () =>
      client.query(`INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at) VALUES ('50000000-0000-4000-8000-000000000001', 1, 'cadence', now())`);
    await insert();
    expect((await failure(insert())).code).toBe('23505');
    expect(
      await failure(client.query(`INSERT INTO scheduled_polls (poll_id, board_id, reason, due_at) VALUES (gen_random_uuid(), 1, 'manual', now())`)),
    ).toMatchObject(check('scheduled_polls_reason_check'));
  });

  test('one candidate per (posting, version): a second row with the same pair is refused (C6, D1a-1)', async () => {
    await classification('status', `'pending'`);
    // Same posting and version is refused whatever the input hash...
    expect(
      await failure(client.query(`INSERT INTO classifications (posting_id, version, input_hash, status) VALUES (1, 'v1', $1, 'pending')`, [HASH_2])),
    ).toMatchObject(unique('classifications_posting_version_uq'));
    // ...and a replay of the same inputs conflicts too: ON CONFLICT reports zero rows (§4.4).
    const replay = await client.query(
      `INSERT INTO classifications (posting_id, version, input_hash, status) VALUES (1, 'v1', $1, 'pending') ON CONFLICT (posting_id, version) DO NOTHING`,
      [HASH],
    );
    expect(replay.rowCount).toBe(0);
    // Another version of the same posting, and the same version of another posting, are fine.
    await client.query(`INSERT INTO classifications (posting_id, version, input_hash, status) VALUES (1, 'v2', $1, 'pending')`, [HASH_2]);
    await client.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash) VALUES (1, 'e2', 'https://co.example/2', 'UX Designer', $1)`, [HASH_2]);
    await client.query(`INSERT INTO classifications (posting_id, version, input_hash, status) VALUES (2, 'v1', $1, 'pending')`, [HASH_2]);
    // There is no stored "current" flag to disagree with the pointer.
    const flag = await client.query(`SELECT 1 FROM information_schema.columns WHERE table_name = 'classifications' AND column_name = 'is_current'`);
    expect(flag.rows).toEqual([]);
  });

  test('drained_batches(batch_id) is unique (C3)', async () => {
    await client.query(`INSERT INTO drained_batches (batch_id) VALUES ('b-1')`);
    expect(await failure(client.query(`INSERT INTO drained_batches (batch_id) VALUES ('b-1')`))).toMatchObject(unique('drained_batches_pkey'));
    const replay = await client.query(`INSERT INTO drained_batches (batch_id) VALUES ('b-1') ON CONFLICT DO NOTHING`);
    expect(replay.rowCount).toBe(0);
  });

  test('postings are unique per (board, external_id); domains and suggestions are unique', async () => {
    expect(
      await failure(client.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash) VALUES (1, 'e1', 'u', 't', $1)`, [HASH])),
    ).toMatchObject(unique('postings_board_id_external_id_uq'));
    expect(await failure(client.query(`INSERT INTO companies (name, canonical_domain) VALUES ('Dup', 'co.example')`))).toMatchObject(
      unique('companies_canonical_domain_uq'),
    );
    await client.query(`INSERT INTO suggestions (name, careers_url) VALUES ('Acme', 'https://acme.example/jobs')`);
    expect(await failure(client.query(`INSERT INTO suggestions (name, careers_url) VALUES ('Acme 2', 'https://acme.example/jobs')`))).toMatchObject(
      unique('suggestions_careers_url_uq'),
    );
  });

  test('a role key belongs to exactly one family', async () => {
    expect((await failure(client.query(`INSERT INTO role_taxonomy (family, role) VALUES ('other', 'role_a')`))).constraint).toBe('role_taxonomy_role_uq');
  });
});

describe('posting state is consistent', () => {
  test('closed_at is set exactly while the posting is closed, and a closed posting keeps no excerpt', async () => {
    expect(await failure(client.query(`UPDATE postings SET lifecycle = 'closed'`))).toMatchObject(check('postings_closed_at_check'));
    expect(await failure(client.query(`UPDATE postings SET closed_at = now()`))).toMatchObject(check('postings_closed_at_check'));
    await client.query(`UPDATE postings SET desc_excerpt = 'text'`);
    expect(await failure(client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now()`))).toMatchObject(check('postings_closed_excerpt_check'));
    await client.query(`UPDATE postings SET lifecycle = 'closed', closed_at = now(), desc_excerpt = NULL`);
    // Reopened with the same id (AC-F4).
    await client.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL, desc_excerpt = 'again'`);
  });

  test('the excerpt is at most 8,000 characters and the input hash has the helper format', async () => {
    expect(await failure(client.query(`UPDATE postings SET desc_excerpt = repeat('x', 8001)`))).toMatchObject(check('postings_desc_excerpt_length_check'));
    await client.query(`UPDATE postings SET desc_excerpt = repeat('é', 8000)`);
    expect(await failure(client.query(`UPDATE postings SET input_hash = 'abc'`))).toMatchObject(check('postings_input_hash_check'));
  });

  test('a board lease is all or nothing (C3)', async () => {
    expect(await failure(client.query(`UPDATE boards SET lease_owner = 'run-1'`))).toMatchObject(check('boards_lease_check'));
    await client.query(`UPDATE boards SET lease_owner = 'run-1', lease_token = gen_random_uuid(), lease_until = now() + interval '30 minutes'`);
    await client.query(`UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL`);
  });

  test('a classification cannot point at a role that is not in role_taxonomy', async () => {
    expect(await failure(classification('status, role_family, role', `'classified', 'fam', 'unknown'`))).toMatchObject({ code: '23503' });
    await classification('status, role_family, role', `'classified', 'fam', 'role_b'`);
    // A role in use cannot be removed from the taxonomy.
    expect((await failure(client.query(`DELETE FROM role_taxonomy WHERE role = 'role_b'`))).code).toBe('23503');
  });

  test('deleting a posting removes its classifications and recheck requests; a board with a company cannot lose the company', async () => {
    await classification('status', `'pending'`);
    await client.query(`INSERT INTO recheck_requests (posting_id) VALUES (1)`);
    await client.query(`DELETE FROM postings WHERE id = 1`);
    expect((await client.query(`SELECT count(*)::int AS n FROM classifications`)).rows[0].n).toBe(0);
    expect((await client.query(`SELECT count(*)::int AS n FROM recheck_requests`)).rows[0].n).toBe(0);
    expect((await failure(client.query(`DELETE FROM companies WHERE id = 1`))).code).toBe('23503');
  });
});

describe('the fence and the single-row tables (C1, C6)', () => {
  beforeEach(async () => {
    await client.query(`ALTER TABLE snapshot_pointer DISABLE TRIGGER snapshot_pointer_monotonic`);
    await client.query(`UPDATE snapshot_pointer SET g = 0, cut_at = '-infinity'`);
    await client.query(`ALTER TABLE snapshot_pointer ENABLE TRIGGER snapshot_pointer_monotonic`);
  });

  test('the publication fence only moves forward', async () => {
    const fence = (g: number, cut: string) =>
      client.query(`UPDATE snapshot_pointer SET g = $1, cut_at = $2 WHERE cut_at < $2`, [g, cut]);
    expect((await fence(1, '2026-12-20T10:00:00Z')).rowCount).toBe(1);
    expect((await fence(2, '2026-12-20T11:00:00Z')).rowCount).toBe(1);
    // An older or equal cut finds no row to update: a newer generation already won.
    expect((await fence(3, '2026-12-20T10:30:00Z')).rowCount).toBe(0);
    expect((await fence(3, '2026-12-20T11:00:00Z')).rowCount).toBe(0);
    // A writer that forgets the WHERE is stopped by the trigger.
    expect(await failure(client.query(`UPDATE snapshot_pointer SET g = 9, cut_at = '2026-12-20T09:00:00Z'`))).toMatchObject({ code: '23514' });
    const state = await client.query(`SELECT g::text, cut_at FROM snapshot_pointer`);
    expect(state.rows[0].g).toBe('2');
    expect(new Date(state.rows[0].cut_at).toISOString()).toBe('2026-12-20T11:00:00.000Z');
  });

  test('snapshot_pointer and active_policy_version keep exactly their one row', async () => {
    expect((await failure(client.query(`INSERT INTO snapshot_pointer (id, g, cut_at) VALUES (false, 1, now())`))).constraint).toBe('snapshot_pointer_single_row_check');
    expect((await failure(client.query(`INSERT INTO snapshot_pointer (g, cut_at) VALUES (1, now())`))).constraint).toBe('snapshot_pointer_pkey');
    expect((await failure(client.query(`DELETE FROM snapshot_pointer`))).code).toBe('23514');
    expect((await failure(client.query(`INSERT INTO active_policy_version (id, version) VALUES (false, 'x')`))).constraint).toBe('active_policy_version_single_row_check');
    expect((await failure(client.query(`INSERT INTO active_policy_version (version) VALUES ('x')`))).constraint).toBe('active_policy_version_pkey');
    expect((await failure(client.query(`DELETE FROM active_policy_version`))).code).toBe('23514');
  });

  test('activating a version is one atomic update of the single row', async () => {
    await client.query(`UPDATE active_policy_version SET version = 'rules-2', field_policy = '{"summary": false}', activated_at = now()`);
    const row = await client.query(`SELECT version, field_policy FROM active_policy_version`);
    expect(row.rows).toEqual([{ version: 'rules-2', field_policy: { summary: false } }]);
    await client.query(`UPDATE active_policy_version SET version = '0', field_policy = '{}'`);
  });

  test('currentness is derived from the pointer: activation and rollback rewrite no classification row (C6, D1a-1)', async () => {
    const insert = (version: string, hash: string) =>
      client.query(`INSERT INTO classifications (posting_id, version, input_hash, status) VALUES (1, $1, $2, 'pending')`, [version, hash]);
    // The derived read: the classification at the version the pointer names, which is what D1b's view joins.
    const current = async () =>
      (await client.query(`SELECT c.version FROM classifications c JOIN active_policy_version a ON a.version = c.version WHERE c.posting_id = 1`)).rows;
    // Row identity and contents: xmin changes whenever a row is rewritten.
    const rowState = async () =>
      (await client.query(`SELECT id, xmin::text AS xmin, md5(c::text) AS contents FROM classifications c ORDER BY id`)).rows;
    const pointer = (version: string) => client.query(`UPDATE active_policy_version SET version = $1, activated_at = now()`, [version]);

    try {
      await insert('v1', HASH);
      await pointer('v1');
      // Version 2 is written alongside version 1; until the flip the read still returns v1.
      await insert('v2', HASH_2);
      expect(await current()).toEqual([{ version: 'v1' }]);
      const written = await rowState();
      expect(written).toHaveLength(2);

      // The flip is one UPDATE of the single pointer row...
      await pointer('v2');
      expect(await current()).toEqual([{ version: 'v2' }]);
      // ...and a rollback is the same single UPDATE back.
      await pointer('v1');
      expect(await current()).toEqual([{ version: 'v1' }]);
      await pointer('v2');
      await pointer('v1');
      expect(await current()).toEqual([{ version: 'v1' }]);

      // No classification row was touched by activation or rollback (same xmin, same contents).
      expect(await rowState()).toEqual(written);
      // A pointer at a version nobody wrote reads as nothing current: the posting is hidden, never guessed.
      await pointer('rules-unknown');
      expect(await current()).toEqual([]);

      // A second row for the same (posting, version) cannot exist, so two rows can never both be current.
      expect(await failure(insert('v2', HASH))).toMatchObject(unique('classifications_posting_version_uq'));
    } finally {
      await client.query(`UPDATE active_policy_version SET version = '0', field_policy = '{}'`);
    }
  });
});

describe('the spend ledger and the request tables', () => {
  test('model_spend periods are YYYY-MM; attempts and reservations follow C5', async () => {
    expect(await failure(client.query(`INSERT INTO model_spend (provider_period) VALUES ('2026-13')`))).toMatchObject(check('model_spend_period_check'));
    expect(await failure(client.query(`INSERT INTO model_spend (provider_period, billed_usd) VALUES ('2026-12', -1)`))).toMatchObject(check('model_spend_amounts_check'));
    await client.query(`INSERT INTO model_spend (provider_period) VALUES ('2026-12')`);
    expect(
      await failure(client.query(`INSERT INTO attempts (attempt_id, provider_period, kind) VALUES (gen_random_uuid(), '2026-12', 'extra')`)),
    ).toMatchObject(check('attempts_kind_check'));
    expect(
      await failure(client.query(`INSERT INTO attempts (attempt_id, provider_period, kind) VALUES (gen_random_uuid(), '2027-01', 'core')`)),
    ).toMatchObject({ code: '23503' });
    // settled iff an actual charge is recorded
    expect(
      await failure(client.query(`INSERT INTO attempts (attempt_id, provider_period, kind, state) VALUES (gen_random_uuid(), '2026-12', 'core', 'settled')`)),
    ).toMatchObject(check('attempts_settled_check'));
    await client.query(`INSERT INTO attempts (attempt_id, provider_period, kind, state) VALUES ('60000000-0000-4000-8000-000000000001', '2026-12', 'optional', 'sent')`);
    await client.query(`INSERT INTO reservations (attempt_id, provider_period, kind, amount_usd) VALUES ('60000000-0000-4000-8000-000000000001', '2026-12', 'optional', 0.01)`);
    expect((await failure(client.query(`INSERT INTO reservations (attempt_id, provider_period, kind, amount_usd) VALUES ('60000000-0000-4000-8000-000000000001', '2026-12', 'optional', 0.01)`))).code).toBe('23505');
  });

  test('ip hashes are 16 hex characters; suggestion and note lengths follow W7', async () => {
    expect(await failure(client.query(`INSERT INTO recheck_requests (posting_id, ip_hash) VALUES (1, 'not-hex')`))).toMatchObject(check('recheck_requests_ip_hash_check'));
    expect(await failure(client.query(`INSERT INTO suggestions (name, careers_url, note) VALUES ('Acme', 'https://a.example', repeat('n', 501))`))).toMatchObject(check('suggestions_note_check'));
    expect(await failure(client.query(`INSERT INTO suggestions (name, careers_url) VALUES ('A', 'https://b.example')`))).toMatchObject(check('suggestions_name_check'));
    await client.query(`INSERT INTO suggestions (name, careers_url, ip_hash) VALUES ('Acme', 'https://c.example', '0123456789abcdef')`);
    // Nulling after 7 days (AC-P9) is a plain update.
    await client.query(`UPDATE suggestions SET ip_hash = NULL WHERE created_at < now() + interval '1 day'`);
  });

  test('a recheck concludes with a time, and a purged fetch only unlinks it', async () => {
    await client.query(`INSERT INTO fetches (id, board_id, poll_id, started_at, outcome) VALUES (7, 1, '70000000-0000-4000-8000-000000000001', now(), 'healthy')`);
    expect(await failure(client.query(`INSERT INTO recheck_requests (posting_id, status) VALUES (1, 'concluded')`))).toMatchObject(check('recheck_requests_concluded_check'));
    await client.query(`INSERT INTO recheck_requests (posting_id, status, concluded_at, concluded_fetch_id) VALUES (1, 'concluded', now(), 7)`);
    await client.query(`DELETE FROM fetches WHERE id = 7`);
    const row = await client.query(`SELECT status, concluded_fetch_id FROM recheck_requests`);
    expect(row.rows).toEqual([{ status: 'concluded', concluded_fetch_id: null }]);
  });
});
