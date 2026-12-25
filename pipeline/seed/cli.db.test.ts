// Row D18, the thin CLI (`scripts/import-seed.ts`) on a REAL local PostgreSQL: the database here is the test's own `jb_test_<uuid>`, on this machine. The script is NOT run against any real
// database. The guard cases that need no database are in `cli.test.ts`.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { seedReferenceData } from '../../db/seed.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { DEFAULT_SEED_FILE, importSeedCli } from '../../scripts/import-seed.ts';

let db: TestDatabase;
let session: pg.Client;
let dir: string;
beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), 'd18-cli-db-'));
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
});
afterAll(async () => {
  await db?.drop();
  rmSync(dir, { recursive: true, force: true });
});
beforeEach(async () => {
  await session.query('TRUNCATE boards, companies RESTART IDENTITY CASCADE');
  await session.query('TRUNCATE ats_terms');
  await seedReferenceData(session);
});

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};
const board = (extra: Record<string, unknown> = {}) => ({ ats: 'greenhouse', slug: 'acme', evidence: 'https://example.com/the-secret-evidence-text', approvedBy: 'agent', approvedOn: '2026-12-24', ...extra });
const write = (name: string, companies: unknown[]): string => {
  const file = path.join(dir, name);
  writeFileSync(file, JSON.stringify({ version: 1, companies }));
  return file;
};
const count = async (table: string): Promise<number> => Number((await session.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0]?.n);

describe('scripts/import-seed.ts', () => {
  test('the committed seed file, end to end: one JSON line that is the summary, exit code 0, nothing else on either stream, no URL or evidence in the line', async () => {
    const stdout = sink();
    const stderr = sink();
    const result = await importSeedCli({ DATABASE_URL: db.url }, [], { stdout, stderr });
    expect(result.code).toBe(0);
    expect(stderr.chunks).toEqual([]);
    expect(stdout.chunks).toHaveLength(1);
    expect(stdout.chunks[0]?.endsWith('\n')).toBe(true);
    const line = JSON.parse(stdout.chunks[0] as string);
    expect(line).toEqual(JSON.parse(JSON.stringify(result.summary)));
    expect(line).toMatchObject({ dryRun: false, maxNew: 50, companiesInFile: 2, boardsInFile: 2, companies: { created: 2, failed: 0 }, boards: { created: 2 }, failures: [], conflicts: [] });
    expect(line.terms.map((entry: { ats: string }) => entry.ats)).toEqual(['ashby', 'recruitee']);
    expect(stdout.chunks[0]).not.toContain(db.url);
    expect(stdout.chunks[0]).not.toContain('recorded sample');
    expect(await session.query(`SELECT ats, slug, tier, discovered_via, next_due_at FROM boards ORDER BY id`).then((r) => r.rows)).toEqual([
      { ats: 'ashby', slug: 'ramp', tier: 'candidate', discovered_via: 'seed', next_due_at: null },
      { ats: 'recruitee', slug: 'aaff', tier: 'candidate', discovered_via: 'seed', next_due_at: null },
    ]);
    // the connection is closed: nothing of the CLI stays connected
    expect((await session.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()`)).rows[0]?.n).toBe(0);
    // and running it again changes nothing
    const again = await importSeedCli({ DATABASE_URL: db.url }, [], { stdout: sink(), stderr: sink() });
    expect(again.summary).toMatchObject({ companies: { created: 0, existing: 2 }, boards: { created: 0, existing: 2 } });
    expect(DEFAULT_SEED_FILE.endsWith(path.join('seed', 'boards.json'))).toBe(true);
  });

  test('--dry-run prints the plan and writes nothing', async () => {
    const stdout = sink();
    const result = await importSeedCli({ DATABASE_URL: db.url }, ['--dry-run'], { stdout, stderr: sink() });
    expect(result.code).toBe(0);
    const line = JSON.parse(stdout.chunks[0] as string);
    expect(line.dryRun).toBe(true);
    expect(line.plan).toEqual([
      { canonicalDomain: 'ramp.com', company: 'new', boards: [{ ats: 'ashby', host: 'api.ashbyhq.com', slug: 'ramp', action: 'create' }] },
      { canonicalDomain: 'aaff.nl', company: 'new', boards: [{ ats: 'recruitee', host: 'aaff.recruitee.com', slug: 'aaff', action: 'create' }] },
    ]);
    expect(await count('companies')).toBe(0);
    expect(await count('boards')).toBe(0);
  });

  test('--max-new caps the new boards and says how many were deferred', async () => {
    const file = write('three.json', [1, 2, 3].map((n) => ({ name: `C${n}`, canonicalDomain: `c${n}.example`, country: null, boards: [board({ slug: `s${n}` })] })));
    const stdout = sink();
    const result = await importSeedCli({ DATABASE_URL: db.url }, ['--max-new', '2', '--file', file], { stdout, stderr: sink() });
    expect(result.code).toBe(0);
    expect(JSON.parse(stdout.chunks[0] as string)).toMatchObject({ maxNew: 2, boards: { created: 2, deferredByCap: 1 } });
    expect(await count('boards')).toBe(2);
  });

  test('a Workday board for the listed tenant is accepted with the seeded terms row; an unlisted tenant is refused by name (D27a)', async () => {
    const listed = write('philips.json', [{ name: 'Philips', canonicalDomain: 'philips.com', country: null, boards: [board({ ats: 'workday', slug: 'jobs-and-careers', evidence: 'tenant philips approved in pipeline/adapters/workday/tenants.json' })] }]);
    const stdout = sink();
    const result = await importSeedCli({ DATABASE_URL: db.url }, ['--file', listed], { stdout, stderr: sink() });
    expect(result.code).toBe(0);
    expect(JSON.parse(stdout.chunks[0] as string)).toMatchObject({ boards: { created: 1 }, terms: [{ ats: 'workday', allowSummary: false, termsCheckedAt: '2026-12-24T00:00:00.000Z' }] });
    expect(await session.query(`SELECT host FROM boards WHERE ats = 'workday'`).then((r) => r.rows)).toEqual([{ host: 'philips.wd3.myworkdayjobs.com' }]);

    const unlisted = write('acme.json', [{ name: 'Acme', canonicalDomain: 'acme.com', country: null, boards: [board({ ats: 'workday', slug: 'jobs-and-careers', host: 'acme.wd1.myworkdayjobs.com', evidence: 'tenant acme approved in pipeline/adapters/workday/tenants.json' })] }]);
    const stderr = sink();
    const refused = await importSeedCli({ DATABASE_URL: db.url }, ['--file', unlisted], { stdout: sink(), stderr });
    expect(refused.code).toBe(1);
    expect(stderr.chunks[0]).toContain('workday_tenant_not_listed');
    expect(await count('companies')).toBe(1); // Philips only
  });

  test('a source with no ats_terms row: exit 1, one line on stderr that names it, nothing on stdout, nothing written', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'workday'`); // seeded since D27a: this test is about a source whose row is missing
    const file = write('workday.json', [
      { name: 'Acme', canonicalDomain: 'acme.com', country: null, boards: [board()] },
      { name: 'Philips', canonicalDomain: 'philips.com', country: null, boards: [board({ ats: 'workday', slug: 'jobs-and-careers', evidence: 'tenant philips approved in pipeline/adapters/workday/tenants.json' })] },
    ]);
    const stdout = sink();
    const stderr = sink();
    const result = await importSeedCli({ DATABASE_URL: db.url }, ['--file', file], { stdout, stderr });
    expect(result).toEqual({ code: 1, summary: null });
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]).toContain('no ats_terms row for workday');
    expect(await count('companies')).toBe(0);
  });

  test('a company that fails (a database fault) is exit code 1 with the summary on stdout and one line on stderr; the others are imported', async () => {
    await session.query(`CREATE OR REPLACE FUNCTION d18_cli_boom() RETURNS trigger AS $$ BEGIN IF NEW.slug = 'boom' THEN RAISE EXCEPTION 'injected' USING ERRCODE = '23514'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await session.query(`CREATE TRIGGER d18_cli_boom BEFORE INSERT ON boards FOR EACH ROW EXECUTE FUNCTION d18_cli_boom()`);
    try {
      const file = write('boom.json', [
        { name: 'First', canonicalDomain: 'first.example', country: null, boards: [board({ slug: 'first' })] },
        { name: 'Second', canonicalDomain: 'second.example', country: null, boards: [board({ slug: 'boom' })] },
        { name: 'Third', canonicalDomain: 'third.example', country: null, boards: [board({ slug: 'third' })] },
      ]);
      const stdout = sink();
      const stderr = sink();
      const result = await importSeedCli({ DATABASE_URL: db.url }, ['--file', file], { stdout, stderr });
      expect(result.code).toBe(1);
      expect(stdout.chunks).toHaveLength(1);
      expect(JSON.parse(stdout.chunks[0] as string)).toMatchObject({ companies: { created: 2, failed: 1 }, failures: [{ canonicalDomain: 'second.example', error: '23514' }] });
      expect(stderr.chunks).toHaveLength(1);
      expect(stderr.chunks[0]).toContain('second.example');
      expect((await session.query(`SELECT canonical_domain FROM companies ORDER BY id`)).rows.map((row) => row.canonical_domain)).toEqual(['first.example', 'third.example']);
    } finally {
      await session.query('DROP TRIGGER IF EXISTS d18_cli_boom ON boards');
      await session.query('DROP FUNCTION IF EXISTS d18_cli_boom()');
    }
  });

  test('a database that cannot be reached is exit code 1 with one line on stderr and no password in it', async () => {
    const stdout = sink();
    const stderr = sink();
    const result = await importSeedCli({ DATABASE_URL: 'postgres://nobody:hunter2@127.0.0.1:1/none' }, [], { stdout, stderr });
    expect(result.code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]).not.toContain('hunter2');
  });
});
