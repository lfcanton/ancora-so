// Row D18: the seed import on a REAL local PostgreSQL (npm run test:db): the database here is the test's own `jb_test_<uuid>`, on this machine. No network, no key, no model. The pure validator
// is `schema.test.ts`; the committed file is `seedFile.test.ts`; the CLI guard cases are `cli.test.ts`; the CLI end to end is `cli.db.test.ts`.
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { seedReferenceData } from '../../db/seed.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { claimBoards } from '../claim/claimBoards.ts';
import { makeClaimPolicy } from '../claim/policy.ts';
import { HOUR } from '../claim/testing/support.ts';
import { DEFAULT_MAX_NEW, IMPORT_LOCK_TIMEOUT_MS, importSeed, SeedTermsError, SeedValidationError, validateSeed, type SeedClient, type SeedFile } from './index.ts';

let db: TestDatabase;
let session: pg.Client;
let pool: pg.Pool;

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
  await session.query('TRUNCATE scheduled_polls, fetches, boards, companies RESTART IDENTITY CASCADE');
  await session.query('TRUNCATE ats_terms');
  await seedReferenceData(session);
});
afterEach(() => {
  expect(pool.waitingCount).toBe(0);
  expect(pool.idleCount).toBe(pool.totalCount);
});

type Json = Record<string, unknown>;
const board = (extra: Json = {}): Json => ({ ats: 'greenhouse', slug: 'acme', evidence: 'recorded sample', approvedBy: 'agent', approvedOn: '2026-12-24', ...extra });
const company = (name: string, domain: string, boards: Json[], extra: Json = {}): Json => ({ name, canonicalDomain: domain, country: null, boards, ...extra });

/** A validated seed from plain data (a test never hands the importer anything the validator did not accept). */
function seedOf(...companies: Json[]): SeedFile {
  const result = validateSeed({ version: 1, companies });
  if (!result.ok) throw new Error(`test seed is invalid: ${JSON.stringify(result.issues)}`);
  return result.seed;
}

const client: SeedClient = { query: (text, values) => session.query(text, values) as never };
const rows = async (sql: string, values: unknown[] = []): Promise<Record<string, unknown>[]> => (await session.query(sql, values)).rows;
/** Inserts a company the way a later source would (no explicit id: an explicit id would leave the identity sequence behind and the import's own insert would collide). Returns its id. */
async function addCompany(name: string, domain: string, columns: Record<string, unknown> = {}): Promise<number> {
  const keys = ['name', 'canonical_domain', ...Object.keys(columns)];
  const values = [name, domain, ...Object.values(columns)];
  const result = await session.query(`INSERT INTO companies (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id::int AS id`, values);
  return Number(result.rows[0]?.id);
}
/** A fixture insert that names company ids: it then moves the identity sequence past them, so the import's own inserts do not collide with the fixture. */
async function insertWithIds(sql: string): Promise<void> {
  await session.query(sql);
  await session.query(`SELECT setval(pg_get_serial_sequence('companies', 'id'), (SELECT max(id) FROM companies))`);
}
const count = async (table: string): Promise<number> => Number((await rows(`SELECT count(*)::int AS n FROM ${table}`))[0]?.n);

/** Row count and a checksum of every row INCLUDING its `xmin` (a row that was updated, even to the same values, has a new one) for the three tables the import may touch. */
async function fingerprint(): Promise<string> {
  const parts: string[] = [];
  for (const [table, order] of [['companies', 'id'], ['boards', 'id'], ['ats_terms', 'ats']] as const) {
    const result = await rows(`SELECT count(*)::int AS n, coalesce(md5(string_agg(t.xmin::text || ':' || t::text, '|' ORDER BY t.${order})), '') AS sum FROM ${table} t`);
    parts.push(`${table}:${String(result[0]?.n)}:${String(result[0]?.sum)}`);
  }
  return parts.join(' ');
}

describe('a first import', () => {
  test('creates the companies and their boards as candidates that were never scheduled, with the seed as the way they were discovered', async () => {
    const summary = await importSeed(
      client,
      seedOf(
        company('Ramp', 'ramp.com', [board({ ats: 'ashby', slug: 'ramp' })]),
        company('aaff B.V.', 'aaff.nl', [board({ ats: 'recruitee', slug: 'aaff' })], { country: 'NL', website: 'https://www.aaff.nl/' }),
      ),
    );
    expect(summary).toMatchObject({ dryRun: false, maxNew: DEFAULT_MAX_NEW, companiesInFile: 2, boardsInFile: 2, companies: { created: 2, existing: 0, failed: 0 }, boards: { created: 2, existing: 0, deferredByCap: 0, conflicts: 0 } });
    expect('plan' in summary).toBe(false);
    const companies = await rows('SELECT name, canonical_domain, country, website, blocked, logo_blocked, industry FROM companies ORDER BY id');
    expect(companies).toEqual([
      { name: 'Ramp', canonical_domain: 'ramp.com', country: null, website: null, blocked: false, logo_blocked: false, industry: null },
      { name: 'aaff B.V.', canonical_domain: 'aaff.nl', country: 'NL', website: 'https://www.aaff.nl/', blocked: false, logo_blocked: false, industry: null },
    ]);
    const boards = await rows('SELECT ats, slug, host, tier, next_due_at, last_fetch_at, last_healthy_fetch_at, lease_owner, blocked_by_robots, discovered_via, consecutive_failures, cadence_seconds FROM boards ORDER BY id');
    expect(boards).toEqual([
      { ats: 'ashby', slug: 'ramp', host: 'api.ashbyhq.com', tier: 'candidate', next_due_at: null, last_fetch_at: null, last_healthy_fetch_at: null, lease_owner: null, blocked_by_robots: false, discovered_via: 'seed', consecutive_failures: 0, cadence_seconds: null },
      { ats: 'recruitee', slug: 'aaff', host: 'aaff.recruitee.com', tier: 'candidate', next_due_at: null, last_fetch_at: null, last_healthy_fetch_at: null, lease_owner: null, blocked_by_robots: false, discovered_via: 'seed', consecutive_failures: 0, cadence_seconds: null },
    ]);
    expect(await count('scheduled_polls')).toBe(0);
    expect(await count('fetches')).toBe(0);
  });

  test('prints the terms status of every source in the file: the flag, the check date and the notes (the S3 verdict is prose in docs/research.md, so the row\'s notes are what is printed)', async () => {
    await session.query(`UPDATE ats_terms SET allow_summary = true, terms_checked_at = '2026-12-21T00:00:00Z' WHERE ats = 'lever'`);
    const summary = await importSeed(client, seedOf(company('Acme', 'acme.com', [board(), board({ ats: 'lever', host: 'api.lever.co' })]), company('Ramp', 'ramp.com', [board({ ats: 'ashby', slug: 'ramp' })])));
    expect(summary.terms.map((line) => line.ats)).toEqual(['ashby', 'greenhouse', 'lever']);
    expect(summary.terms.find((line) => line.ats === 'lever')).toMatchObject({ allowSummary: true, termsCheckedAt: '2026-12-21T00:00:00.000Z', boardsInFile: 1, boardsCreated: 1 });
    expect(summary.terms.find((line) => line.ats === 'greenhouse')).toMatchObject({ allowSummary: false, termsCheckedAt: null, notes: expect.stringContaining('docs/research.md'), boardsInFile: 1, boardsCreated: 1 });
  });
});

describe('idempotency', () => {
  const seed = () =>
    seedOf(
      company('Ramp', 'ramp.com', [board({ ats: 'ashby', slug: 'ramp' })]),
      company('Acme', 'acme.com', [board(), board({ ats: 'lever', host: 'api.eu.lever.co' })], { country: 'DE' }),
    );

  test('a second import changes nothing: same rows, same xmin, same counts', async () => {
    const first = await importSeed(client, seed());
    expect(first.boards.created).toBe(3);
    const before = await fingerprint();
    const second = await importSeed(client, seed());
    expect(second).toMatchObject({ companies: { created: 0, existing: 2, filled: 0, failed: 0 }, boards: { created: 0, existing: 3, discoveredViaFilled: 0, deferredByCap: 0 } });
    expect(await fingerprint()).toBe(before);
    expect(await count('companies')).toBe(2);
    expect(await count('boards')).toBe(3);
  });
});

describe('merging by canonical domain (architecture §4.8)', () => {
  test('two boards of one company on two ATSs are one company with two boards', async () => {
    await importSeed(client, seedOf(company('Acme', 'acme.com', [board(), board({ ats: 'ashby', slug: 'acme' })])));
    expect(await count('companies')).toBe(1);
    expect(await rows('SELECT ats FROM boards ORDER BY ats')).toEqual([{ ats: 'ashby' }, { ats: 'greenhouse' }]);
  });

  test('a later import with another board of the same domain adds the board to the SAME company and never overwrites its name or country', async () => {
    await addCompany('Acme Holding GmbH', 'acme.com', { country: 'DE', blocked: true, logo_blocked: true });
    const summary = await importSeed(client, seedOf(company('Acme (marketing name)', 'acme.com', [board()], { country: 'NL', website: 'https://acme.com/' })));
    expect(summary).toMatchObject({ companies: { created: 0, existing: 1, filled: 1 }, boards: { created: 1 } });
    // name and country kept, a NULL website filled, blocked and logo_blocked never touched
    expect(await rows('SELECT name, country, website, blocked, logo_blocked FROM companies')).toEqual([{ name: 'Acme Holding GmbH', country: 'DE', website: 'https://acme.com/', blocked: true, logo_blocked: true }]);
    expect(await count('boards')).toBe(1);
  });

  test('a NULL country is filled once, and a website that is already set is kept', async () => {
    await addCompany('Acme', 'acme.com', { website: 'https://original.example/' });
    await importSeed(client, seedOf(company('Acme', 'acme.com', [board()], { country: 'FR', website: 'https://other.example/' })));
    expect(await rows('SELECT country, website FROM companies')).toEqual([{ country: 'FR', website: 'https://original.example/' }]);
    const before = await fingerprint();
    await importSeed(client, seedOf(company('Acme', 'acme.com', [board()], { country: 'ES' })));
    expect(await fingerprint()).toBe(before);
  });
});

describe('an existing board is left as it is', () => {
  test('every column is kept; only a missing discovered_via is filled, and a value that is there stays', async () => {
    await insertWithIds(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.com')`);
    await session.query(
      `INSERT INTO boards (company_id, ats, slug, host, tier, next_due_at, last_fetch_at, last_healthy_fetch_at, last_job_count, consecutive_failures, not_found_count, blocked_by_robots, cadence_seconds, discovered_via, created_at)
       VALUES (1, 'greenhouse', 'acme', 'boards-api.greenhouse.io', 'active', '2026-12-24T10:00:00Z', '2026-12-24T08:00:00Z', '2026-12-24T08:00:00Z', 42, 2, 1, true, 7200, NULL, '2026-01-01T00:00:00Z'),
              (1, 'ashby', 'acme', 'api.ashbyhq.com', 'watching', '2026-12-25T10:00:00Z', NULL, NULL, NULL, 0, 0, false, NULL, 'manual', '2026-01-02T00:00:00Z')`,
    );
    const before = await rows('SELECT id, tier, next_due_at, last_fetch_at, last_healthy_fetch_at, last_job_count, consecutive_failures, not_found_count, blocked_by_robots, cadence_seconds, created_at FROM boards ORDER BY id');
    const summary = await importSeed(client, seedOf(company('Acme', 'acme.com', [board(), board({ ats: 'ashby', slug: 'acme' })])));
    expect(summary.boards).toMatchObject({ created: 0, existing: 2, discoveredViaFilled: 1 });
    expect(await rows('SELECT id, tier, next_due_at, last_fetch_at, last_healthy_fetch_at, last_job_count, consecutive_failures, not_found_count, blocked_by_robots, cadence_seconds, created_at FROM boards ORDER BY id')).toEqual(before);
    expect(await rows('SELECT slug, ats, discovered_via FROM boards ORDER BY id')).toEqual([
      { slug: 'acme', ats: 'greenhouse', discovered_via: 'seed' },
      { slug: 'acme', ats: 'ashby', discovered_via: 'manual' },
    ]);
  });

  test('a board that differs only in the case of its slug is the same board (no second row)', async () => {
    await insertWithIds(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.com')`);
    await session.query(`INSERT INTO boards (company_id, ats, slug, host, tier) VALUES (1, 'greenhouse', 'Acme', 'boards-api.greenhouse.io', 'active')`);
    const summary = await importSeed(client, seedOf(company('Acme', 'acme.com', [board({ slug: 'acme' })])));
    expect(summary.boards).toMatchObject({ created: 0, existing: 1 });
    expect(await rows('SELECT slug FROM boards')).toEqual([{ slug: 'Acme' }]);
  });

  test('a board that belongs to ANOTHER company is a reported conflict: it is not moved, the seed company is not created for it', async () => {
    await insertWithIds(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Holding', 'holding.example')`);
    await session.query(`INSERT INTO boards (company_id, ats, slug, host, tier, discovered_via) VALUES (1, 'greenhouse', 'acme', 'boards-api.greenhouse.io', 'active', NULL)`);
    const before = await fingerprint();
    const summary = await importSeed(client, seedOf(company('Acme', 'acme.com', [board()])));
    expect(summary).toMatchObject({ companies: { created: 0, notCreated: 1 }, boards: { created: 0, conflicts: 1 }, conflicts: [{ ats: 'greenhouse', slug: 'acme', seedDomain: 'acme.com', existingDomain: 'holding.example' }] });
    expect(await fingerprint()).toBe(before);
  });
});

describe('the import only adds', () => {
  test('a board and a company in the database that are not in the file are never removed or changed', async () => {
    await insertWithIds(`INSERT INTO companies (id, name, canonical_domain, country) VALUES (1, 'Old', 'old.example', 'FR'), (2, 'Acme', 'acme.com', NULL)`);
    await session.query(`INSERT INTO boards (company_id, ats, slug, host, tier, next_due_at) VALUES (1, 'greenhouse', 'old', 'boards-api.greenhouse.io', 'active', '2026-12-24T10:00:00Z'), (2, 'ashby', 'gone-from-file', 'api.ashbyhq.com', 'dormant', NULL)`);
    const keep = async () => rows(`SELECT b.id, b.slug, b.tier, b.next_due_at, b.discovered_via, b.xmin::text AS x, c.name, c.xmin::text AS cx FROM boards b JOIN companies c ON c.id = b.company_id WHERE b.slug IN ('old', 'gone-from-file') ORDER BY b.id`);
    const before = await keep();
    const summary = await importSeed(client, seedOf(company('Acme', 'acme.com', [board()])));
    expect(summary.boards.created).toBe(1);
    expect(await keep()).toEqual(before);
    expect(await count('companies')).toBe(2);
    expect(await count('boards')).toBe(3);
  });
});

describe('the throttle (D15b, backlog 192)', () => {
  const many = () =>
    seedOf(
      company('One', 'one.example', [board({ slug: 'one-a' }), board({ slug: 'one-b' })]),
      company('Two', 'two.example', [board({ slug: 'two-a' })]),
      company('Three', 'three.example', [board({ slug: 'three-a' }), board({ slug: 'three-b' })]),
    );

  test('at most maxNew NEW boards per run, in file order; the rest are counted as deferred and the next run takes them', async () => {
    const first = await importSeed(client, many(), { maxNew: 2 });
    expect(first.boards).toMatchObject({ created: 2, deferredByCap: 3 });
    expect(first.companies).toMatchObject({ created: 1, notCreated: 2 });
    expect((await rows('SELECT slug FROM boards ORDER BY id')).map((row) => row.slug)).toEqual(['one-a', 'one-b']);
    // a company none of whose boards is created is not created at all
    expect(await rows('SELECT canonical_domain FROM companies')).toEqual([{ canonical_domain: 'one.example' }]);

    const second = await importSeed(client, many(), { maxNew: 2 });
    expect(second.boards).toMatchObject({ created: 2, existing: 2, deferredByCap: 1 });
    expect((await rows('SELECT slug FROM boards ORDER BY id')).map((row) => row.slug)).toEqual(['one-a', 'one-b', 'two-a', 'three-a']);

    const third = await importSeed(client, many(), { maxNew: 2 });
    expect(third.boards).toMatchObject({ created: 1, existing: 4, deferredByCap: 0 });
    expect(await count('boards')).toBe(5);
    expect(await count('companies')).toBe(3);
  });

  test('a company with two new boards and one slot left gets one now and the other next time (no company is split without being counted)', async () => {
    const first = await importSeed(client, many(), { maxNew: 4 });
    expect(first.boards).toMatchObject({ created: 4, deferredByCap: 1 });
    expect((await rows('SELECT slug FROM boards ORDER BY id')).map((row) => row.slug)).toEqual(['one-a', 'one-b', 'two-a', 'three-a']);
  });

  test('the default is 50 and 0 creates nothing', async () => {
    const big = seedOf(...Array.from({ length: 60 }, (_, index) => company(`C${index}`, `c${index}.example`, [board({ slug: `s${index}` })])));
    expect((await importSeed(client, big)).boards).toMatchObject({ created: 50, deferredByCap: 10 });
    const none = await importSeed(client, many(), { maxNew: 0 });
    expect(none.boards).toMatchObject({ created: 0, deferredByCap: 5 });
    expect(await count('boards')).toBe(50);
  });

  test.each([[-1], [1.5], [10_001], [Number.NaN]])('maxNew %s is refused before anything is read', async (maxNew) => {
    await expect(importSeed(client, many(), { maxNew })).rejects.toThrow(RangeError);
    expect(await count('boards')).toBe(0);
  });
});

describe('--dry-run', () => {
  test('writes nothing (rows, xmin and counts of the three tables are the same) and says what a real run would do, company by company', async () => {
    await insertWithIds(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.com')`);
    await session.query(`INSERT INTO boards (company_id, ats, slug, host, tier) VALUES (1, 'greenhouse', 'acme', 'boards-api.greenhouse.io', 'active')`);
    const seed = seedOf(company('Acme', 'acme.com', [board(), board({ ats: 'ashby', slug: 'acme' })], { country: 'DE' }), company('Ramp', 'ramp.com', [board({ ats: 'ashby', slug: 'ramp' })]));
    const before = await fingerprint();
    const sequenceBefore = await rows(`SELECT last_value FROM boards_id_seq`);
    const dry = await importSeed(client, seed, { dryRun: true });
    expect(await fingerprint()).toBe(before);
    expect(await rows(`SELECT last_value FROM boards_id_seq`)).toEqual(sequenceBefore);
    expect(dry.dryRun).toBe(true);
    expect(dry.plan).toEqual([
      { canonicalDomain: 'acme.com', company: 'existing', boards: [{ ats: 'greenhouse', host: 'boards-api.greenhouse.io', slug: 'acme', action: 'exists' }, { ats: 'ashby', host: 'api.ashbyhq.com', slug: 'acme', action: 'create' }] },
      { canonicalDomain: 'ramp.com', company: 'new', boards: [{ ats: 'ashby', host: 'api.ashbyhq.com', slug: 'ramp', action: 'create' }] },
    ]);
    // row D27c: a dry run never says `created`: its counts are `wouldCreate`, on companies, boards and every terms line
    expect(JSON.stringify(dry)).not.toMatch(/"(created|boardsCreated)"/);
    expect(dry.companies).toEqual({ wouldCreate: 1, existing: 1, filled: 1, notCreated: 0, failed: 0 });
    expect(dry.boards).toEqual({ wouldCreate: 2, existing: 1, discoveredViaFilled: 1, deferredByCap: 0, conflicts: 0 });
    expect(dry.terms.map((line) => [line.ats, line.boardsInFile, line.boardsWouldCreate])).toEqual([['ashby', 2, 2], ['greenhouse', 1, 0]]);
    expect(dry.terms.every((line) => !('boardsCreated' in line))).toBe(true);
    // and the real run does exactly what the dry run said, under the real run's own names
    const real = await importSeed(client, seed);
    expect(real.companies).toEqual({ created: dry.companies.wouldCreate, existing: 1, filled: 1, notCreated: 0, failed: 0 });
    expect(real.boards).toEqual({ created: dry.boards.wouldCreate, existing: 1, discoveredViaFilled: 1, deferredByCap: 0, conflicts: 0 });
    expect(real.terms.map((line) => [line.ats, line.boardsInFile, line.boardsCreated])).toEqual(dry.terms.map((line) => [line.ats, line.boardsInFile, line.boardsWouldCreate]));
    expect(await count('boards')).toBe(3);
  });

  test('the refusal of a source with no terms row applies to a dry run too', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'workday'`); // seeded since D27a: this test is about a source whose row is missing
    await expect(importSeed(client, seedOf(company('Philips', 'philips.com', [board({ ats: 'workday', slug: 'jobs-and-careers', evidence: 'tenant philips in tenants.json' })])), { dryRun: true })).rejects.toThrow(SeedTermsError);
  });

  test('the database itself refuses a write inside the dry-run transaction (READ ONLY)', async () => {
    const statements: string[] = [];
    const spy: SeedClient = {
      query: (text, values) => {
        statements.push(text);
        return client.query(text, values);
      },
    };
    await importSeed(spy, seedOf(company('Acme', 'acme.com', [board()])), { dryRun: true });
    expect(statements).toContain('BEGIN READ ONLY');
    expect(statements.filter((text) => /^\s*(INSERT|UPDATE|DELETE)/i.test(text))).toEqual([]);
    expect(statements).not.toContain('COMMIT');
  });
});

describe('a Workday board (S3i, J124 O1, D27a: the seeded Workday terms row)', () => {
  const workday = () => seedOf(company('Philips', 'philips.com', [board({ ats: 'workday', slug: 'jobs-and-careers', evidence: 'tenant philips approved in pipeline/adapters/workday/tenants.json' })]), company('Acme', 'acme.com', [board()]));

  test('with its terms row GONE it is refused by name before anything is written: not even the other companies of the file are created', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'workday'`);
    expect(await rows(`SELECT 1 FROM ats_terms WHERE ats = 'workday'`)).toEqual([]);
    const before = await fingerprint();
    const error = await importSeed(client, workday()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedTermsError);
    expect((error as SeedTermsError).missing).toEqual(['workday']);
    expect((error as SeedTermsError).message).toContain('workday');
    expect(await fingerprint()).toBe(before);
  });

  test('for the adapter\'s listed tenant, with the evidence, is accepted with the SEEDED row (no manual insert), and the summary carries its date, its verdict and allow_summary false', async () => {
    expect(await rows(`SELECT allow_summary, enabled FROM ats_terms WHERE ats = 'workday'`)).toEqual([{ allow_summary: false, enabled: true }]);
    const summary = await importSeed(client, workday());
    expect(summary.boards.created).toBe(2);
    expect(summary.terms.find((line) => line.ats === 'workday')).toMatchObject({ allowSummary: false, termsCheckedAt: '2026-12-24T00:00:00.000Z', notes: expect.stringContaining('MEDIUM risk'), boardsInFile: 1, boardsCreated: 1 });
    expect(await rows(`SELECT host, slug, tier, next_due_at FROM boards WHERE ats = 'workday'`)).toEqual([{ host: 'philips.wd3.myworkdayjobs.com', slug: 'jobs-and-careers', tier: 'candidate', next_due_at: null }]);
  });

  test('an UNLISTED tenant is still refused, by the validator, before the importer: the named error, nothing written (the seeded row does not widen the curated list)', async () => {
    const unlisted = validateSeed({ version: 1, companies: [company('Acme', 'acme.com', [board({ ats: 'workday', slug: 'jobs-and-careers', host: 'acme.wd1.myworkdayjobs.com', evidence: 'tenant acme approved in pipeline/adapters/workday/tenants.json' })])] });
    expect(unlisted.ok).toBe(false);
    if (!unlisted.ok) expect(unlisted.issues.map((issue) => issue.code)).toContain('workday_tenant_not_listed');
    expect(await count('boards')).toBe(0);
  });

  test('a board of a source that is switched OFF is still imported (the import is a list, not a fetch) and is never claimed', async () => {
    await session.query(`UPDATE ats_terms SET enabled = false, disabled_at = now(), disabled_reason = 'terms question' WHERE ats = 'workday'`);
    const summary = await importSeed(client, workday());
    expect(summary.boards.created).toBe(2);
    const claimed = await claimBoards(pool, { runId: 'run-off', shardIndex: 0, maxBoards: 10, claimPolicy: makeClaimPolicy({ shardCount: 1 }) });
    expect(claimed.map((entry) => entry.ats)).toEqual(['greenhouse']); // the Acme (greenhouse) board; the Philips one is not
  });
});

describe('a Workable board (D26a)', () => {
  const workable = () => seedOf(company('AirHelp', 'airhelp.com', [board({ ats: 'workable', slug: 'airhelp', evidence: 'recorded sample pipeline/adapters/workable/fixtures/real-list.json' })]));

  test('is accepted with its seeded ats_terms row (no seed/boards.json change: a sample states no domain), its host derived, and the summary carries the row\'s date and note', async () => {
    const summary = await importSeed(client, workable());
    expect(summary.boards.created).toBe(1);
    expect(summary.terms.find((line) => line.ats === 'workable')).toMatchObject({ allowSummary: false, termsCheckedAt: '2026-12-24T00:00:00.000Z', notes: expect.stringContaining('D26a'), boardsInFile: 1, boardsCreated: 1 });
    expect(await rows(`SELECT ats, host, slug, tier, next_due_at FROM boards WHERE ats = 'workable'`)).toEqual([{ ats: 'workable', host: 'apply.workable.com', slug: 'airhelp', tier: 'candidate', next_due_at: null }]);
  });

  test('is refused by name when its terms row is gone, before anything is written', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'workable'`);
    const before = await fingerprint();
    const error = await importSeed(client, workable()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedTermsError);
    expect((error as SeedTermsError).missing).toEqual(['workable']);
    expect(await fingerprint()).toBe(before);
  });
});

describe('a Pinpoint board (D28a)', () => {
  const pinpoint = () => seedOf(company('Pinpoint', 'pinpointhq.com', [board({ ats: 'pinpoint', slug: 'workwithus', evidence: 'recorded sample pipeline/adapters/pinpoint/fixtures/real-feed.json' })]));

  test('is accepted with its seeded ats_terms row, its host derived from the slug, and the summary carries the row\'s date and note', async () => {
    const summary = await importSeed(client, pinpoint());
    expect(summary.boards.created).toBe(1);
    expect(summary.terms.find((line) => line.ats === 'pinpoint')).toMatchObject({ allowSummary: false, termsCheckedAt: '2026-12-25T00:00:00.000Z', notes: expect.stringContaining('D28a'), boardsInFile: 1, boardsCreated: 1 });
    expect(await rows(`SELECT ats, host, slug, tier, next_due_at FROM boards WHERE ats = 'pinpoint'`)).toEqual([{ ats: 'pinpoint', host: 'workwithus.pinpointhq.com', slug: 'workwithus', tier: 'candidate', next_due_at: null }]);
  });

  test('is refused by name when its terms row is gone, before anything is written', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'pinpoint'`);
    const before = await fingerprint();
    const error = await importSeed(client, pinpoint()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedTermsError);
    expect((error as SeedTermsError).missing).toEqual(['pinpoint']);
    expect(await fingerprint()).toBe(before);
  });
});

describe('a BambooHR board (D28b)', () => {
  const bamboohr = () => seedOf(company('Avolution', 'avolution.com', [board({ ats: 'bamboohr', slug: 'avolution', evidence: 'recorded sample pipeline/adapters/bamboohr/fixtures/real-list.json' })]));

  test('is accepted with its seeded ats_terms row, its host derived from the slug, and the summary carries the row\'s date and note', async () => {
    const summary = await importSeed(client, bamboohr());
    expect(summary.boards.created).toBe(1);
    expect(summary.terms.find((line) => line.ats === 'bamboohr')).toMatchObject({ allowSummary: false, termsCheckedAt: '2026-12-25T00:00:00.000Z', notes: expect.stringContaining('D28b'), boardsInFile: 1, boardsCreated: 1 });
    expect(await rows(`SELECT ats, host, slug, tier, next_due_at FROM boards WHERE ats = 'bamboohr'`)).toEqual([{ ats: 'bamboohr', host: 'avolution.bamboohr.com', slug: 'avolution', tier: 'candidate', next_due_at: null }]);
  });

  test('is refused by name when its terms row is gone, before anything is written', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'bamboohr'`);
    const before = await fingerprint();
    const error = await importSeed(client, bamboohr()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedTermsError);
    expect((error as SeedTermsError).missing).toEqual(['bamboohr']);
    expect(await fingerprint()).toBe(before);
  });

  test('an UNLISTED tenant is refused by the validator, before the importer: the named error, nothing written (backlog 272 d)', async () => {
    const unlisted = validateSeed({ version: 1, companies: [company('Acme', 'acme.com', [board({ ats: 'bamboohr', slug: 'storyofams', evidence: 'recorded sample' })])] });
    expect(unlisted.ok).toBe(false);
    if (!unlisted.ok) expect(unlisted.issues.map((issue) => issue.code)).toContain('bamboohr_tenant_not_listed');
    expect(await count('boards')).toBe(0);
  });
});

describe('a Breezy board (D28c)', () => {
  const breezy = () => seedOf(company('Mapon', 'mapon.lv', [board({ ats: 'breezy', slug: 'mapon', evidence: 'recorded sample pipeline/adapters/breezy/fixtures/real-list.json' })]));

  test('is accepted with its seeded ats_terms row, its host derived from the slug, and the summary carries the row\'s date and note', async () => {
    const summary = await importSeed(client, breezy());
    expect(summary.boards.created).toBe(1);
    expect(summary.terms.find((line) => line.ats === 'breezy')).toMatchObject({ allowSummary: false, termsCheckedAt: '2026-12-26T00:00:00.000Z', notes: expect.stringContaining('D28c'), boardsInFile: 1, boardsCreated: 1 });
    expect(await rows(`SELECT ats, host, slug, tier, next_due_at FROM boards WHERE ats = 'breezy'`)).toEqual([{ ats: 'breezy', host: 'mapon.breezy.hr', slug: 'mapon', tier: 'candidate', next_due_at: null }]);
  });

  test('is refused by name when its terms row is gone, before anything is written', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'breezy'`);
    const before = await fingerprint();
    const error = await importSeed(client, breezy()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedTermsError);
    expect((error as SeedTermsError).missing).toEqual(['breezy']);
    expect(await fingerprint()).toBe(before);
  });

  test('an UNLISTED tenant is refused by the validator, before the importer: the named error, nothing written (backlog 273 d)', async () => {
    const unlisted = validateSeed({ version: 1, companies: [company('Acme', 'acme.com', [board({ ats: 'breezy', slug: 'storyofams', evidence: 'recorded sample' })])] });
    expect(unlisted.ok).toBe(false);
    if (!unlisted.ok) expect(unlisted.issues.map((issue) => issue.code)).toContain('breezy_tenant_not_listed');
    expect(await count('boards')).toBe(0);
  });
});

describe('a Teamtailor board (D26b)', () => {
  const teamtailor = () => seedOf(company('Bakken & Bæck', 'bakkenbaeck.com', [board({ ats: 'teamtailor', slug: 'bakkenbaeck', evidence: 'recorded sample pipeline/adapters/teamtailor/fixtures/real-feed.xml' })]));

  test('is accepted with its seeded ats_terms row (no seed/boards.json change: a sample states no domain), its host derived from the slug, and the summary carries the row\'s date and note', async () => {
    const summary = await importSeed(client, teamtailor());
    expect(summary.boards.created).toBe(1);
    expect(summary.terms.find((line) => line.ats === 'teamtailor')).toMatchObject({ allowSummary: false, termsCheckedAt: '2026-12-24T00:00:00.000Z', notes: expect.stringContaining('D26b'), boardsInFile: 1, boardsCreated: 1 });
    expect(await rows(`SELECT ats, host, slug, tier, next_due_at FROM boards WHERE ats = 'teamtailor'`)).toEqual([{ ats: 'teamtailor', host: 'bakkenbaeck.teamtailor.com', slug: 'bakkenbaeck', tier: 'candidate', next_due_at: null }]);
  });

  test('is refused by name when its terms row is gone, before anything is written', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'teamtailor'`);
    const before = await fingerprint();
    const error = await importSeed(client, teamtailor()).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedTermsError);
    expect((error as SeedTermsError).missing).toEqual(['teamtailor']);
    expect(await fingerprint()).toBe(before);
  });
});

describe('a seed the validator did not accept never reaches the database', () => {
  test('a hand-made object with a bad domain is refused with the typed issues', async () => {
    const bad = { version: 1, companies: [{ name: 'X', canonicalDomain: 'HTTPS://X.com', country: null, website: null, boards: [] }] } as unknown as SeedFile;
    const error = await importSeed(client, bad).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SeedValidationError);
    expect((error as SeedValidationError).issues.map((issue) => issue.code)).toEqual(expect.arrayContaining(['bad_domain', 'no_boards']));
    expect(await count('companies')).toBe(0);
  });
});

describe('one transaction per company', () => {
  // a database-level fault: a board with the slug "boom" cannot be inserted (a trigger raises a check violation), after its company was inserted in the same transaction
  beforeEach(async () => {
    await session.query(`CREATE OR REPLACE FUNCTION d18_boom() RETURNS trigger AS $$ BEGIN IF NEW.slug = 'boom' THEN RAISE EXCEPTION 'injected' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await session.query(`CREATE TRIGGER d18_boom BEFORE INSERT ON boards FOR EACH ROW EXECUTE FUNCTION d18_boom()`);
  });
  afterEach(async () => {
    await session.query('DROP TRIGGER IF EXISTS d18_boom ON boards');
    await session.query('DROP FUNCTION IF EXISTS d18_boom()');
  });

  const faulty = () =>
    seedOf(
      company('First', 'first.example', [board({ slug: 'first' })]),
      company('Second', 'second.example', [board({ slug: 'second-a' }), board({ slug: 'boom' })], { country: 'DE' }),
      company('Third', 'third.example', [board({ slug: 'third' })]),
    );

  test('a company that fails rolls back alone: its company row and its first board are gone, the one before and the one after are imported', async () => {
    const summary = await importSeed(client, faulty());
    expect(summary.companies).toMatchObject({ created: 2, failed: 1 });
    expect(summary.boards.created).toBe(2);
    expect(summary.failures).toEqual([{ canonicalDomain: 'second.example', error: '23514' }]);
    expect(await rows('SELECT canonical_domain FROM companies ORDER BY id')).toEqual([{ canonical_domain: 'first.example' }, { canonical_domain: 'third.example' }]);
    expect(await rows('SELECT slug FROM boards ORDER BY id')).toEqual([{ slug: 'first' }, { slug: 'third' }]);
    // the terms line counts only what committed
    expect(summary.terms.find((line) => line.ats === 'greenhouse')).toMatchObject({ boardsInFile: 4, boardsCreated: 2 });
  });

  test('a failed company does not use up the cap, and fixing the fault lets the next run import it', async () => {
    const first = await importSeed(client, faulty(), { maxNew: 3 });
    expect(first.boards).toMatchObject({ created: 2, deferredByCap: 0 });
    await session.query('DROP TRIGGER d18_boom ON boards');
    const second = await importSeed(client, faulty(), { maxNew: 3 });
    expect(second.companies.failed).toBe(0);
    expect(second.boards).toMatchObject({ created: 2, existing: 2 });
    expect(await count('boards')).toBe(4);
  });

  test('a connection that cannot even roll back is not swallowed: the import rejects', async () => {
    const broken: SeedClient = {
      query: (text, values) => {
        if (text === 'ROLLBACK') return Promise.reject(new Error('connection lost'));
        return client.query(text, values);
      },
    };
    await expect(importSeed(broken, faulty())).rejects.toThrow();
    await session.query('ROLLBACK'); // the real connection is still inside the failed transaction: clean it for the next test
    expect(await count('boards')).toBe(1);
  });
});

describe('a lock another writer holds (row D27c, backlog 249 d)', () => {
  test('each company transaction sets its own `lock_timeout` right after BEGIN, for the dry run too', async () => {
    const statements: string[] = [];
    const spy: SeedClient = {
      query: (text, values) => {
        statements.push(text.trim());
        return client.query(text, values);
      },
    };
    await importSeed(spy, seedOf(company('Acme', 'acme.com', [board()]), company('Ramp', 'ramp.com', [board({ ats: 'ashby', slug: 'ramp' })])));
    const begins = statements.flatMap((text, index) => (text === 'BEGIN' ? [index] : []));
    expect(begins).toHaveLength(2);
    for (const index of begins) expect(statements[index + 1]).toBe(`SET LOCAL lock_timeout = ${IMPORT_LOCK_TIMEOUT_MS}`);
    expect(IMPORT_LOCK_TIMEOUT_MS).toBe(2_000);
    statements.length = 0;
    await importSeed(spy, seedOf(company('Third', 'third.example', [board({ slug: 'third' })])), { dryRun: true });
    expect(statements.slice(statements.indexOf('BEGIN READ ONLY'), statements.indexOf('BEGIN READ ONLY') + 2)).toEqual(['BEGIN READ ONLY', `SET LOCAL lock_timeout = ${IMPORT_LOCK_TIMEOUT_MS}`]);
  });

  test('a lock that is not granted in time fails THAT company with 55P03 (rolled back, listed), instead of waiting for ever; the same file imports once the lock is gone', async () => {
    const other = await db.connect();
    try {
      await other.query('BEGIN');
      await other.query('LOCK TABLE companies IN ACCESS EXCLUSIVE MODE');
      const started = Date.now();
      const stuck = await importSeed(client, seedOf(company('Acme', 'acme.com', [board()])));
      expect(Date.now() - started).toBeLessThan(IMPORT_LOCK_TIMEOUT_MS + 5_000);
      expect(stuck.failures).toEqual([{ canonicalDomain: 'acme.com', error: '55P03' }]);
      expect(stuck.companies).toMatchObject({ created: 0, failed: 1 });
    } finally {
      await other.query('ROLLBACK');
      await other.end();
    }
    expect(await count('companies')).toBe(0);
    const again = await importSeed(client, seedOf(company('Acme', 'acme.com', [board()])));
    expect(again.companies).toMatchObject({ created: 1, failed: 0 });
  });
});

describe('two imports at once', () => {
  test('never duplicate a company or a board and neither fails (INSERT ... ON CONFLICT DO NOTHING)', async () => {
    const other = await db.connect();
    const second: SeedClient = { query: (text, values) => other.query(text, values) as never };
    const seed = seedOf(company('Acme', 'acme.com', [board(), board({ ats: 'ashby', slug: 'acme' })]), company('Ramp', 'ramp.com', [board({ ats: 'ashby', slug: 'ramp' })]));
    const [a, b] = await Promise.all([importSeed(client, seed), importSeed(second, seed)]);
    expect(a.companies.failed + b.companies.failed).toBe(0);
    expect(await count('companies')).toBe(2);
    expect(await count('boards')).toBe(3);
    expect(a.boards.created + b.boards.created).toBe(3);
  });
});

describe('the scheduler takes the seeded candidates AFTER the active boards (C3 amendments bq and br)', () => {
  test('claimBoards: with a few due active boards and the imported candidates, the active ones are claimed first, whatever their order in the table', async () => {
    const now = new Date(Date.now() + HOUR);
    await insertWithIds(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Live', 'live.example')`);
    // the candidates are imported FIRST, so their ids are the lowest and their rows are the oldest
    const imported = await importSeed(client, seedOf(...Array.from({ length: 5 }, (_, index) => company(`Seed ${index}`, `seed${index}.example`, [board({ slug: `seed-${index}` })]))));
    expect(imported).toMatchObject({ companies: { created: 5, failed: 0 }, boards: { created: 5 } });
    for (const index of [0, 1, 2]) {
      await session.query(
        `INSERT INTO boards (company_id, ats, slug, host, tier, next_due_at, last_fetch_at, last_healthy_fetch_at, discovered_via)
         VALUES (1, 'greenhouse', $1, 'boards-api.greenhouse.io', 'active', $2::timestamptz, $2::timestamptz, $2::timestamptz, 'manual')`,
        [`live-${index}`, new Date(now.getTime() - 5 * HOUR).toISOString()],
      );
    }
    const claimed = await claimBoards(pool, { runId: 'd18', shardIndex: 0, maxBoards: 100, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: () => now });
    expect(claimed).toHaveLength(8);
    expect(claimed.map((entry) => entry.state.tier)).toEqual(['active', 'active', 'active', 'candidate', 'candidate', 'candidate', 'candidate', 'candidate']);
    // a short claim takes the three active boards and one candidate: a candidate never outranks an active board
    await session.query(`UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL`);
    const short = await claimBoards(pool, { runId: 'd18-short', shardIndex: 0, maxBoards: 4, claimPolicy: makeClaimPolicy({ shardCount: 1 }), clock: () => new Date(now.getTime() + 3 * HOUR) });
    expect(short.map((entry) => entry.state.tier)).toEqual(['active', 'active', 'active', 'candidate']);
  });
});
