// Row D27a, `scripts/source.ts` on a REAL local PostgreSQL (npm run test:db): the database here is the test's own `jb_test_<uuid>`, on this machine. The script is NOT run against any real database. The
// guard and the argument cases that need no database are in `cli.test.ts`; what the switch DOES to the claim, the plan and the view is in `pipeline/runner/sourceSwitch.db.test.ts` and `db/visibleView.db.test.ts`.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { computeInputHash } from '../../db/inputHash.ts';
import { migrateTo } from '../../db/migrate.ts';
import { seedReferenceData } from '../../db/seed.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { sourceCli } from '../../scripts/source.ts';
import { DISABLED_REASON_MAX, CREATED_BY_SWITCH_NOTE } from './switch.ts';

let db: TestDatabase;
let session: pg.Client;
beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
});
afterAll(async () => {
  await db?.drop();
});

// Backlog 259 a: the CLI opens its own connection, where `jb.as_of` is unset and `visible_postings` uses the real clock. The stamps are relative to the real now: the board is healthy 1 h before AS_OF (and now), or the fixture expires once 8 h pass.
const NOW = new Date();
const AS_OF = new Date(NOW.getTime() + 60 * 60 * 1000).toISOString();
const TITLE = 'Senior Product Designer';
const HASH = computeInputHash({ titleRaw: TITLE, departmentRaw: 'Design' });

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};
const insert = async (table: string, row: Record<string, unknown>): Promise<void> => {
  const keys = Object.keys(row);
  await session.query(`INSERT INTO ${table} (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
};

/** Two companies; greenhouse board 1 and lever board 2, one visible classified posting each (a board healthy 1 h before AS_OF). */
beforeEach(async () => {
  await session.query('TRUNCATE postings, boards, companies, role_taxonomy, ats_terms RESTART IDENTITY CASCADE');
  await seedReferenceData(session);
  await session.query(`UPDATE active_policy_version SET version = 'v1'`);
  await session.query(`SELECT set_config('jb.as_of', $1, false)`, [AS_OF]);
  for (const [id, ats, host] of [[1, 'greenhouse', 'boards-api.greenhouse.io'], [2, 'lever', 'api.lever.co']] as const) {
    await insert('companies', { id, name: `Company ${id}`, canonical_domain: `c${id}.example` });
    await insert('boards', { id, company_id: id, ats, slug: `b${id}`, host, tier: 'active', last_healthy_fetch_at: NOW.toISOString() });
    await insert('postings', { id, board_id: id, external_id: `e${id}`, url: `https://c${id}.example/jobs/${id}`, title_raw: TITLE, department_raw: 'Design', input_hash: HASH });
    await insert('classifications', { posting_id: id, version: 'v1', input_hash: HASH, status: 'classified', role_family: 'design', role: 'product', role_confidence: '0.900' });
  }
});

/** The statement texts a CLI call sends on its own connection(s) (the test's own session is a `pg.Client` too: it stays quiet while `work` runs). */
async function statementsOf(work: () => Promise<unknown>): Promise<string[]> {
  const texts: string[] = [];
  const original = pg.Client.prototype.query;
  const spy = vi.spyOn(pg.Client.prototype, 'query').mockImplementation(function (this: pg.Client, ...args: unknown[]) {
    if (this !== session) texts.push(typeof args[0] === 'string' ? args[0].trim().replace(/\s+/g, ' ') : String((args[0] as { text?: string }).text));
    return (original as (...a: unknown[]) => unknown).apply(this, args);
  } as never);
  try {
    await work();
  } finally {
    spy.mockRestore();
  }
  return texts;
}

const run = async (argv: string[], env: Record<string, string | undefined> = { DATABASE_URL: db.url }) => {
  const stdout = sink();
  const stderr = sink();
  const result = await sourceCli(env, argv, { stdout, stderr, now: () => NOW });
  return { ...result, stdout, stderr, line: stdout.chunks.length === 1 ? (JSON.parse(stdout.chunks[0] as string) as Record<string, unknown>) : null };
};
const visible = async (): Promise<string[]> => (await session.query<{ source: string }>(`SELECT source FROM visible_postings ORDER BY source`)).rows.map((row) => row.source);
const termsRow = async (ats: string) => (await session.query(`SELECT allow_summary, notes, enabled, disabled_at, disabled_reason, terms_checked_at FROM ats_terms WHERE ats = $1`, [ats])).rows[0];
/** One md5 per table of the data the switch must not touch, and the system column `xmin` of every row of them (a rewritten row gets a new `xmin`). */
const fingerprint = async (): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const table of ['postings', 'boards', 'classifications', 'companies', 'fetches', 'scheduled_polls', 'company_cluster_state']) {
    out[table] = (await session.query(`SELECT md5(coalesce(string_agg(x::text || ':' || xmin::text, ',' ORDER BY x::text), '')) AS h FROM ${table} x`)).rows[0].h as string;
  }
  return out;
};

describe('npm run source -- list', () => {
  test('one JSON line with every source of the registry: enabled, allow_summary, since when and why it is off, boards and visible postings; nothing else on either stream; the URL is never in it', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'recruitee'`); // a registry source with no terms row
    const { code, stdout, stderr, line } = await run(['list']);
    expect(code).toBe(0);
    expect(stderr.chunks).toEqual([]);
    expect(stdout.chunks).toHaveLength(1);
    expect(stdout.chunks[0]?.endsWith('\n')).toBe(true);
    expect(stdout.chunks[0]).not.toContain(db.url);
    const sources = (line as { sources: Record<string, unknown>[] }).sources;
    expect(sources.map((source) => source.ats)).toEqual(['greenhouse', 'lever', 'ashby', 'recruitee', 'personio', 'workday', 'workable', 'teamtailor', 'pinpoint', 'bamboohr', 'breezy']);
    expect(sources.find((source) => source.ats === 'greenhouse')).toEqual({ ats: 'greenhouse', enabled: true, termsRow: true, allowSummary: false, disabledAt: null, disabledReason: null, boards: 1, visiblePostings: 1 });
    expect(sources.find((source) => source.ats === 'recruitee')).toEqual({ ats: 'recruitee', enabled: true, termsRow: false, allowSummary: false, disabledAt: null, disabledReason: null, boards: 0, visiblePostings: 0 }); // no row = on
    expect(sources.find((source) => source.ats === 'workday')).toMatchObject({ enabled: true, termsRow: true, allowSummary: false, boards: 0 }); // the seeded Workday row (D27a)
  });

  test('a source that is off shows its time, its reason and 0 visible postings; the listing writes nothing (the database refuses a write inside it)', async () => {
    await run(['disable', 'lever', '--reason', 'an employer asked']);
    const before = await fingerprint();
    const { line } = await run(['list']);
    const lever = (line as { sources: Record<string, unknown>[] }).sources.find((source) => source.ats === 'lever');
    expect(lever).toEqual({ ats: 'lever', enabled: false, termsRow: true, allowSummary: false, disabledAt: NOW.toISOString(), disabledReason: 'an employer asked', boards: 1, visiblePostings: 0 });
    expect(await fingerprint()).toEqual(before);
    // the statements the CLI itself sends: a READ ONLY transaction, reads only
    const sent = await statementsOf(() => run(['list']));
    expect(sent[0]).toBe('BEGIN READ ONLY');
    expect(sent.at(-1)).toBe('ROLLBACK');
    expect(sent.filter((text) => /^\s*(INSERT|UPDATE|DELETE|TRUNCATE|CREATE|DROP|ALTER)/i.test(text))).toEqual([]);
    expect(sent).not.toContain('COMMIT');
  });
});

describe('npm run source -- disable', () => {
  test('switches the source off: the row is written (time, reason), the line says so, the view hides the source at once and the other source is untouched', async () => {
    expect(await visible()).toEqual(['greenhouse', 'lever']);
    const { code, stderr, line, stdout } = await run(['disable', 'lever', '--reason', '  an employer asked to be removed  ']);
    expect(code).toBe(0);
    expect(stderr.chunks).toEqual([]);
    expect(stdout.chunks).toHaveLength(1);
    expect(line).toMatchObject({ command: 'disable', ats: 'lever', changed: true, createdRow: false, enabled: false, disabledAt: NOW.toISOString(), disabledReason: 'an employer asked to be removed', clearedDisabledAt: null });
    expect(await termsRow('lever')).toMatchObject({ enabled: false, disabled_reason: 'an employer asked to be removed', allow_summary: false });
    expect((await termsRow('lever')).disabled_at.toISOString()).toBe(NOW.toISOString());
    expect(await visible()).toEqual(['greenhouse']);
  });

  test('writes ONLY ats_terms: not one row of postings, boards, classifications, companies, fetches or polls is rewritten (md5 of every row and its xmin), and the other source\'s terms row is the same row', async () => {
    const before = await fingerprint();
    const greenhouse = await termsRow('greenhouse');
    expect((await run(['disable', 'lever', '--reason', 'terms question'])).code).toBe(0);
    expect(await fingerprint()).toEqual(before);
    expect(await termsRow('greenhouse')).toEqual(greenhouse);
    expect((await run(['enable', 'lever'])).code).toBe(0);
    expect(await fingerprint()).toEqual(before); // and enabling writes only ats_terms too
  });

  test('is idempotent: disabling a source that is already off changes nothing (exit 0, changed false) and KEEPS the first time and reason, even when the second reason differs', async () => {
    await run(['disable', 'lever', '--reason', 'first reason']);
    const row = await termsRow('lever');
    const again = await sourceCli({ DATABASE_URL: db.url }, ['disable', 'lever', '--reason', 'a second, different reason'], { stdout: sink(), stderr: sink(), now: () => new Date('2027-01-01T00:00:00Z') });
    expect(again.code).toBe(0);
    expect(again.result).toMatchObject({ command: 'disable', changed: false, enabled: false, disabledAt: NOW.toISOString(), disabledReason: 'first reason' });
    expect(await termsRow('lever')).toEqual(row);
  });

  test('a source with NO ats_terms row gets one: allow_summary false, no terms date, a note that says the switch made it; the source is hidden; enabling it later leaves the row with enabled true', async () => {
    await session.query(`DELETE FROM ats_terms WHERE ats = 'lever'`);
    const { code, line } = await run(['disable', 'lever', '--reason', 'no terms checked yet']);
    expect(code).toBe(0);
    expect(line).toMatchObject({ changed: true, createdRow: true, enabled: false });
    expect(await termsRow('lever')).toMatchObject({ allow_summary: false, terms_checked_at: null, notes: CREATED_BY_SWITCH_NOTE, enabled: false, disabled_reason: 'no terms checked yet' });
    expect(CREATED_BY_SWITCH_NOTE).toMatch(/no ats_terms row/);
    expect(await visible()).toEqual(['greenhouse']);
    await run(['enable', 'lever']);
    expect(await termsRow('lever')).toMatchObject({ enabled: true, disabled_at: null, disabled_reason: null, allow_summary: false });
  });

  test('keeps the other columns of an existing row (allow_summary true, its date and its note) when it switches the source off and on', async () => {
    await session.query(`UPDATE ats_terms SET allow_summary = true, notes = 'checked', terms_checked_at = '2026-12-01T00:00:00Z' WHERE ats = 'lever'`);
    await run(['disable', 'lever', '--reason', 'pause']);
    expect(await termsRow('lever')).toMatchObject({ allow_summary: true, notes: 'checked', enabled: false });
    await run(['enable', 'lever']);
    expect(await termsRow('lever')).toMatchObject({ allow_summary: true, notes: 'checked', enabled: true });
    expect((await termsRow('lever')).terms_checked_at.toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });

  test.each<[string, string[], RegExp]>([
    ['an unknown source', ['disable', 'monster', '--reason', 'x'], /unknown source "monster" \(known: greenhouse, lever/],
    ['a blank reason', ['disable', 'lever', '--reason', '   '], /--reason is required/],
    ['no reason', ['disable', 'lever'], /--reason is required/],
    ['a reason of 501 characters', ['disable', 'lever', '--reason', 'r'.repeat(DISABLED_REASON_MAX + 1)], /at most 500 characters/],
  ])('%s: exit 1, one line on stderr, nothing on stdout, nothing written', async (_name, argv, message) => {
    const before = JSON.stringify((await session.query(`SELECT * FROM ats_terms ORDER BY ats`)).rows);
    const { code, stdout, stderr } = await run(argv);
    expect(code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]).toMatch(message);
    expect(JSON.stringify((await session.query(`SELECT * FROM ats_terms ORDER BY ats`)).rows)).toBe(before);
  });

  test('a reason of exactly 500 characters is stored whole; the table itself refuses 501 (the check is the last word, not the CLI)', async () => {
    const reason = 'é'.repeat(DISABLED_REASON_MAX);
    expect((await run(['disable', 'lever', '--reason', reason])).code).toBe(0);
    expect((await termsRow('lever')).disabled_reason).toBe(reason);
    await expect(session.query(`UPDATE ats_terms SET disabled_reason = $1 WHERE ats = 'lever'`, ['é'.repeat(DISABLED_REASON_MAX + 1)])).rejects.toMatchObject({ code: '23514', constraint: 'ats_terms_enabled_check' });
  });

  test('is ONE transaction: BEGIN, one write, COMMIT on a session of its own; a failure inside it rolls back and leaves no half-written row', async () => {
    const seen: string[] = [];
    const sent = await statementsOf(() => run(['disable', 'greenhouse', '--reason', 'a clean run']));
    expect(sent.filter((text) => /^(BEGIN|COMMIT|ROLLBACK)/.test(text))).toEqual(['BEGIN', 'COMMIT']);
    expect(sent.filter((text) => /^(INSERT|UPDATE|DELETE)/i.test(text))).toHaveLength(1); // one write, to ats_terms
    expect(sent.find((text) => /^INSERT/i.test(text))).toContain('INSERT INTO ats_terms');
    await run(['enable', 'greenhouse']);
    await session.query(`CREATE OR REPLACE FUNCTION d27a_boom() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'injected' USING ERRCODE = '23514'; END $$ LANGUAGE plpgsql`);
    await session.query(`CREATE TRIGGER d27a_boom BEFORE INSERT OR UPDATE ON ats_terms FOR EACH ROW EXECUTE FUNCTION d27a_boom()`);
    try {
      const before = JSON.stringify((await session.query(`SELECT * FROM ats_terms ORDER BY ats`)).rows);
      const { code, stdout, stderr } = await run(['disable', 'lever', '--reason', 'will fail']);
      expect(code).toBe(1);
      expect(stdout.chunks).toEqual([]);
      expect(stderr.chunks).toHaveLength(1);
      expect(JSON.stringify((await session.query(`SELECT * FROM ats_terms ORDER BY ats`)).rows)).toBe(before);
      expect(await visible()).toEqual(['greenhouse', 'lever']);
      seen.push('rolled back');
    } finally {
      await session.query(`DROP TRIGGER d27a_boom ON ats_terms`);
      await session.query(`DROP FUNCTION d27a_boom()`);
    }
    expect(seen).toEqual(['rolled back']);
    expect((await run(['disable', 'lever', '--reason', 'works now'])).code).toBe(0);
  });
});

describe('npm run source -- enable', () => {
  test('switches the source back on: both audit columns are cleared, the line carries the time and reason that were cleared (where the trail is kept), the view shows the source again', async () => {
    await run(['disable', 'lever', '--reason', 'an employer asked']);
    const { code, line } = await run(['enable', 'lever']);
    expect(code).toBe(0);
    expect(line).toMatchObject({ command: 'enable', ats: 'lever', changed: true, enabled: true, disabledAt: null, disabledReason: null, clearedDisabledAt: NOW.toISOString(), clearedDisabledReason: 'an employer asked' });
    expect(await termsRow('lever')).toMatchObject({ enabled: true, disabled_at: null, disabled_reason: null });
    expect(await visible()).toEqual(['greenhouse', 'lever']);
  });

  test('of a source that was never switched off (or has no row) is a no-op that says so, writes nothing and exits 0', async () => {
    const before = await fingerprint();
    const rows = JSON.stringify((await session.query(`SELECT * FROM ats_terms ORDER BY ats`)).rows);
    const { code, line } = await run(['enable', 'lever']);
    expect(code).toBe(0);
    expect(line).toMatchObject({ command: 'enable', changed: false, enabled: true });
    expect(String(line?.message)).toMatch(/was not switched off/);
    await session.query(`DELETE FROM ats_terms WHERE ats = 'personio'`);
    expect((await run(['enable', 'personio'])).line).toMatchObject({ changed: false });
    expect(JSON.stringify((await session.query(`SELECT * FROM ats_terms WHERE ats <> 'personio' ORDER BY ats`)).rows)).toBe(JSON.stringify(JSON.parse(rows).filter((row: { ats: string }) => row.ats !== 'personio')));
    expect(await fingerprint()).toEqual(before);
  });

  test('an unknown source is refused by name', async () => {
    const { code, stdout, stderr } = await run(['enable', 'monster']);
    expect(code).toBe(1);
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks[0]).toMatch(/unknown source "monster"/);
  });
});

describe('the seeded Workday row (D27a)', () => {
  test('seeded on (enabled true, no time, no reason), with allow_summary false, the day of its terms check and its verdict; a re-seed neither switches it back on nor overwrites it', async () => {
    const row = await termsRow('workday');
    expect(row).toMatchObject({ allow_summary: false, enabled: true, disabled_at: null, disabled_reason: null });
    expect(row.terms_checked_at.toISOString()).toBe('2026-12-24T00:00:00.000Z');
    for (const part of ['J102', 'MEDIUM risk', '§2.1c', 'J124 O1', 'curated opt-in tenant list', 'own robots check per tenant', 'never zero jobs', 'relative to the check time', 'npm run source -- disable workday']) expect(row.notes, part).toContain(part);
    await run(['disable', 'workday', '--reason', 'Workday has not answered the written question']);
    expect((await seedReferenceData(session)).sources).toBe(0);
    expect(await termsRow('workday')).toMatchObject({ enabled: false, disabled_reason: 'Workday has not answered the written question' });
  });
});
