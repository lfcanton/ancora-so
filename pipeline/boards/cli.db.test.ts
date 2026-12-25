// Row D27b, `scripts/board.ts reinstate` on a REAL local PostgreSQL (npm run test:db): the database here is the test's own `jb_test_<uuid>`, on this machine. The script is NOT run against any real database.
// The guard and the argument cases that need no database are in `cli.test.ts`.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { computeInputHash } from '../../db/inputHash.ts';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { boardCli } from '../../scripts/board.ts';
import { REINSTATE_CAP, reinstateBoards } from './reinstate.ts';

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

interface ResultLine {
  readonly message: string;
  readonly boards: { id: number; reinstated: boolean; previous: Record<string, unknown> }[];
  readonly [key: string]: unknown;
}
const NOW = new Date('2026-12-25T11:00:00.000Z');
const WENT_GONE = '2026-12-24T09:00:00.000Z';

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};
const run = async (argv: string[], env: Record<string, string | undefined> = { DATABASE_URL: db.url }) => {
  const stdout = sink();
  const stderr = sink();
  const result = await boardCli(env, argv, { stdout, stderr, now: () => NOW });
  return { ...result, stdout, stderr, line: stdout.chunks.length === 1 ? (JSON.parse(stdout.chunks[0] as string) as ResultLine) : null };
};
const board = async (id: number): Promise<Record<string, unknown>> => (await session.query('SELECT * FROM boards WHERE id = $1', [id])).rows[0];
const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);

/** One md5 per table, with `xmin` (a rewritten row gets a new one): the tables the command must not touch. */
const fingerprint = async (tables: readonly string[]): Promise<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const table of tables) out[table] = (await session.query(`SELECT md5(coalesce(string_agg(x::text || ':' || xmin::text, ',' ORDER BY x::text), '')) AS h FROM ${table} x`)).rows[0].h as string;
  return out;
};
const OTHER_TABLES = ['postings', 'companies', 'fetches', 'scheduled_polls', 'ats_terms', 'classifications', 'company_cluster_state'] as const;

async function add(id: number, ats: string, tier: string, extra: Record<string, unknown> = {}): Promise<void> {
  const row: Record<string, unknown> = { id, company_id: 1, ats, slug: `s${id}`, host: `${ats}.example.com`, tier, created_at: '2026-12-01T00:00:00Z', ...extra };
  const keys = Object.keys(row);
  await session.query(`INSERT INTO boards (${keys.join(', ')}) VALUES (${keys.map((_, index) => `$${index + 1}`).join(', ')})`, Object.values(row));
}
const GONE = { not_found_count: 2, first_not_found_at: '2026-12-23T08:00:00Z', consecutive_failures: 3, last_fetch_at: WENT_GONE, last_healthy_fetch_at: '2026-12-20T00:00:00Z', last_job_count: 7, cadence_seconds: 7200, next_due_at: null };

beforeEach(async () => {
  await session.query('TRUNCATE postings, boards, companies, role_taxonomy, ats_terms RESTART IDENTITY CASCADE');
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
  await add(1, 'workable', 'gone', GONE);
  await add(2, 'workable', 'gone', { ...GONE, lease_owner: 'run-0', lease_token: '00000000-0000-4000-8000-000000000001', lease_until: '2026-12-26T00:00:00Z' });
  await add(3, 'workable', 'active', { last_healthy_fetch_at: '2026-12-25T10:00:00Z', next_due_at: '2026-12-25T12:00:00Z' });
  await add(4, 'lever', 'gone', GONE);
});

describe('npm run board -- reinstate', () => {
  test('one board by id: tier candidate, counts and failures at zero, first sighting cleared, no lease, due now; the rest of the row keeps its history; ONE JSON line with the previous state; only `boards` is written', async () => {
    const before = await fingerprint(OTHER_TABLES);
    const other = await board(3);
    const { code, stderr, stdout, line } = await run(['reinstate', '--id', '2', '--reason', 'the vendor moved its API path']);
    expect(code).toBe(0);
    expect(stderr.chunks).toEqual([]);
    expect(stdout.chunks).toHaveLength(1);
    expect(stdout.chunks[0]?.endsWith('\n')).toBe(true);
    expect(stdout.chunks[0]).not.toContain(db.url);
    expect(line).toMatchObject({ command: 'reinstate', changed: true, reinstated: 1, unchanged: 0, reason: 'the vendor moved its API path', at: NOW.toISOString() });
    expect(line?.boards).toEqual([
      {
        id: 2,
        ats: 'workable',
        slug: 's2',
        host: 'workable.example.com',
        reinstated: true,
        previous: { tier: 'gone', notFoundCount: 2, firstNotFoundAt: '2026-12-23T08:00:00.000Z', consecutiveFailures: 3, lastFetchAt: WENT_GONE, lastHealthyFetchAt: '2026-12-20T00:00:00.000Z', nextDueAt: null },
      },
    ]);
    const row = await board(2);
    expect(row).toMatchObject({ tier: 'candidate', not_found_count: 0, first_not_found_at: null, consecutive_failures: 0, lease_owner: null, lease_token: null, lease_until: null, last_job_count: 7, cadence_seconds: 7200 });
    expect(iso(row.next_due_at)).toBe(NOW.toISOString());
    expect(iso(row.last_fetch_at)).toBe(WENT_GONE); // history kept
    expect(iso(row.last_healthy_fetch_at)).toBe('2026-12-20T00:00:00.000Z');
    expect(await board(3)).toEqual(other); // another board of the same source: not one column changed
    expect((await board(1)).tier).toBe('gone'); // and the other gone boards stay gone
    expect((await board(4)).tier).toBe('gone');
    expect(await fingerprint(OTHER_TABLES)).toEqual(before);
  });

  test('by source and slug, with and without the host; an ambiguous slug is refused and names the hosts', async () => {
    expect((await run(['reinstate', '--ats', 'workable', '--slug', 's1'])).line).toMatchObject({ changed: true, reinstated: 1, reason: null });
    expect((await board(1)).tier).toBe('candidate');
    expect((await run(['reinstate', '--ats', 'lever', '--slug', 's4', '--host', 'lever.example.com'])).line).toMatchObject({ changed: true });
    expect((await board(4)).tier).toBe('candidate');

    await add(5, 'lever', 'gone', { ...GONE, slug: 'twin', host: 'a.example.com' });
    await add(6, 'lever', 'gone', { ...GONE, slug: 'twin', host: 'b.example.com' });
    const ambiguous = await run(['reinstate', '--ats', 'lever', '--slug', 'twin']);
    expect(ambiguous.code).toBe(1);
    expect(ambiguous.stdout.chunks).toEqual([]);
    expect(ambiguous.stderr.chunks.join('')).toMatch(/ambiguous board: 2 lever boards are called "twin" \(hosts: "a.example.com", "b.example.com"\); give --host/);
    expect([(await board(5)).tier, (await board(6)).tier]).toEqual(['gone', 'gone']);
    expect((await run(['reinstate', '--ats', 'lever', '--slug', 'twin', '--host', 'b.example.com'])).line).toMatchObject({ reinstated: 1 });
    expect([(await board(5)).tier, (await board(6)).tier]).toEqual(['gone', 'candidate']);
  });

  test('a board that is not gone is a no-op that says so, and the command is idempotent: the second run of a reinstate changes nothing', async () => {
    const active = await board(3);
    const noop = await run(['reinstate', '--id', '3']);
    expect(noop.code).toBe(0);
    expect(noop.line).toMatchObject({ changed: false, reinstated: 0, unchanged: 1 });
    expect(noop.line?.message).toBe('the board is not gone (tier active): nothing changed');
    expect(noop.line?.boards[0]).toMatchObject({ id: 3, reinstated: false, previous: { tier: 'active' } });
    expect(await board(3)).toEqual(active);

    await run(['reinstate', '--id', '1']);
    const once = await board(1);
    const again = await run(['reinstate', '--id', '1']);
    expect(again.line).toMatchObject({ changed: false, reinstated: 0, unchanged: 1 });
    expect(again.line?.message).toBe('the board is not gone (tier candidate): nothing changed');
    expect(await board(1)).toEqual(once);
  });

  test('--all-gone-of reinstates every gone board of the source in one transaction and none of another source; the line lists them; a source with none gone says so', async () => {
    const before = await fingerprint(OTHER_TABLES);
    const { code, line } = await run(['reinstate', '--all-gone-of', 'workable', '--reason', 'workable moved its API path']);
    expect(code).toBe(0);
    expect(line).toMatchObject({ changed: true, reinstated: 2, unchanged: 0, reason: 'workable moved its API path' });
    expect(line?.boards.map((entry: { id: number }) => entry.id)).toEqual([1, 2]);
    expect([(await board(1)).tier, (await board(2)).tier, (await board(3)).tier, (await board(4)).tier]).toEqual(['candidate', 'candidate', 'active', 'gone']);
    expect(await fingerprint(OTHER_TABLES)).toEqual(before);
    const none = await run(['reinstate', '--all-gone-of', 'workable', '--reason', 'again']);
    expect(none.line).toMatchObject({ changed: false, reinstated: 0, boards: [] });
    expect(none.line?.message).toBe('no workable board is gone: nothing changed');
  });

  test('--all-gone-of needs a reason; with more than 500 gone boards it refuses and writes NOTHING; exactly 500 goes through', async () => {
    const noReason = await run(['reinstate', '--all-gone-of', 'workable']);
    expect(noReason.code).toBe(1);
    expect(noReason.stderr.chunks.join('')).toContain('--reason is required');
    expect((await board(1)).tier).toBe('gone');

    await session.query(`INSERT INTO boards (id, company_id, ats, slug, host, tier, not_found_count) SELECT 1000 + g, 1, 'lever', 'bulk' || g, 'bulk.example.com', 'gone', 2 FROM generate_series(1, ${REINSTATE_CAP + 1}) g`);
    const over = await run(['reinstate', '--all-gone-of', 'lever', '--reason', 'too many']);
    expect(over.code).toBe(1);
    expect(over.stdout.chunks).toEqual([]);
    expect(over.stderr.chunks.join('')).toContain(`more than ${REINSTATE_CAP} gone lever boards`);
    expect(Number((await session.query(`SELECT count(*) AS n FROM boards WHERE ats = 'lever' AND tier = 'gone'`)).rows[0].n)).toBe(REINSTATE_CAP + 2); // 501 bulk + board 4

    // row D27c (backlog 254 d): the edge itself. 501 is refused (a `>` that became `>=` would pass 499, which is why this test counts exactly), 500 goes through.
    await session.query(`DELETE FROM boards WHERE id = 4`);
    const gone = async (): Promise<number> => Number((await session.query(`SELECT count(*) AS n FROM boards WHERE ats = 'lever' AND tier = 'gone'`)).rows[0].n);
    expect(await gone()).toBe(REINSTATE_CAP + 1);
    const exactlyOver = await run(['reinstate', '--all-gone-of', 'lever', '--reason', 'one too many']);
    expect(exactlyOver.code).toBe(1);
    expect(exactlyOver.stdout.chunks).toEqual([]);
    expect(exactlyOver.stderr.chunks.join('')).toContain(`more than ${REINSTATE_CAP} gone lever boards`);
    expect(await gone()).toBe(REINSTATE_CAP + 1);

    await session.query(`DELETE FROM boards WHERE slug = 'bulk1'`);
    expect(await gone()).toBe(REINSTATE_CAP);
    const exact = await run(['reinstate', '--all-gone-of', 'lever', '--reason', 'exactly the cap']);
    expect(exact.code).toBe(0);
    expect(exact.line).toMatchObject({ changed: true, reinstated: REINSTATE_CAP });
    expect(await gone()).toBe(0);
  });

  test('the module itself (not only the argument parser) refuses --all-gone-of without a reason and writes nothing', async () => {
    await expect(reinstateBoards(session, { target: { kind: 'allGoneOf', ats: 'workable' }, reason: null, now: NOW })).rejects.toThrow(/--reason is required/);
    await expect(reinstateBoards(session, { target: { kind: 'allGoneOf', ats: 'workable' }, reason: '   ', now: NOW })).rejects.toThrow(/--reason is required/);
    expect((await board(1)).tier).toBe('gone');
    expect((await session.query('SELECT 1')).rowCount).toBe(1); // the session is not left in a transaction
  });

  test('an unknown board, an unknown id and an unknown source are refused by name; nothing is written', async () => {
    const before = await fingerprint(['boards', ...OTHER_TABLES]);
    const id = await run(['reinstate', '--id', '999']);
    expect([id.code, id.stdout.chunks, id.stderr.chunks.join('')]).toEqual([1, [], 'board could not run: unknown board: no board with id 999\n']);
    const slug = await run(['reinstate', '--ats', 'workable', '--slug', 'nobody']);
    expect(slug.code).toBe(1);
    expect(slug.stderr.chunks.join('')).toBe('board could not run: unknown board: no workable board "nobody"\n');
    const host = await run(['reinstate', '--ats', 'workable', '--slug', 's1', '--host', 'elsewhere.example.com']);
    expect(host.stderr.chunks.join('')).toContain('on host "elsewhere.example.com"');
    const source = await run(['reinstate', '--ats', 'monster', '--slug', 's1']);
    expect(source.code).toBe(1);
    expect(source.stderr.chunks.join('')).toContain('unknown source "monster"');
    expect(await fingerprint(['boards', ...OTHER_TABLES])).toEqual(before);
  });

  test('the commands never write anything but `boards`: every other table keeps its row versions (xmin) through a reinstate of everything', async () => {
    await session.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash) VALUES (1, 'e1', 'https://acme.example/1', 'Designer', $1)`, [computeInputHash({ titleRaw: 'Designer', departmentRaw: null })]);
    const before = await fingerprint(OTHER_TABLES);
    await run(['reinstate', '--all-gone-of', 'workable', '--reason', 'x']);
    await run(['reinstate', '--all-gone-of', 'lever', '--reason', 'x']);
    expect(await fingerprint(OTHER_TABLES)).toEqual(before);
  });
});
