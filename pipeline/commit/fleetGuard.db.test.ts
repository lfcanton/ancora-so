// Row D27b: the fleet guard in the commit, on a REAL local PostgreSQL (npm run test:db). The REAL commit, classifier and tier machine over a controlled clock (fixed observation instants). What is pinned:
// a source whose boards all answer a definitive not-found is HELD, not `gone`; a lone not-found of another source still goes `gone` (no cross-source effect); the hold lasts until 7 days after the first
// sighting and then the board goes `gone`; a held board that answers healthy resets; the audit lives on the fetch row; the hot path (a healthy commit, a first not-found) runs EXACTLY the statements it ran
// before, and the counts statement runs only for the observation that would reach `gone`; the counts statement reads `boards` through the `ats` index, never `postings`. Row D27c: only boards that were ONCE
// healthy are evidence (live and not-found alike), and a board that was never healthy is never held.
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { FLEET_HOLD_AUDIT_PREFIX, FLEET_HOLD_MAX_MS } from '../scheduling/fleetGuard.ts';
import { commitObservation } from './commitObservation.ts';
import { FLEET_COUNTS_SQL } from './fleetCounts.ts';
import { at, buildCommitInput, httpError, LEASE_OWNER, LEASE_TOKEN, ok, rawRange, T0, type Scenario } from './testing/fixtures.ts';
import type { CommitClient, CommitPool, CommitResult } from './types.ts';

let db: TestDatabase;
let pool: pg.Pool;
let session: pg.Client;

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
  await session.query('TRUNCATE postings, fetches, boards, companies, role_taxonomy RESTART IDENTITY CASCADE');
  await session.query(`INSERT INTO companies (id, name, canonical_domain) VALUES (1, 'Acme', 'acme.example')`);
  poll = 1000;
});

type Row = Record<string, unknown>;
let poll = 1000;
const DAY_H = 24;
const NOT_FOUND = httpError(404, { definitiveNotFound: true });

async function addBoards(ats: string, ids: readonly number[], extra: Row = {}): Promise<void> {
  for (const id of ids) {
    // a board is once healthy by default (row D27c: only such boards count toward the fleet); a test of never-healthy boards passes `last_healthy_fetch_at: null`
    const row: Row = { id, company_id: 1, ats, slug: `${ats}-${id}`, host: `${ats}.example.com`, tier: 'active', created_at: '2026-12-01T00:00:00Z', last_healthy_fetch_at: '2026-11-30T00:00:00Z', ...extra };
    const keys = Object.keys(row);
    await session.query(`INSERT INTO boards (${keys.join(', ')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(', ')})`, Object.values(row));
  }
}
const board = async (id: number): Promise<Row> => (await session.query('SELECT * FROM boards WHERE id = $1', [id])).rows[0];
const iso = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : null);
const fetchesOf = async (id: number): Promise<Row[]> => (await session.query('SELECT * FROM fetches WHERE board_id = $1 ORDER BY started_at, id', [id])).rows;

/** A pool that records every statement of the commits that go through it. */
function spyPool(): { pool: CommitPool; statements: string[] } {
  const statements: string[] = [];
  return {
    statements,
    pool: {
      async connect(): Promise<CommitClient> {
        const client = await pool.connect();
        return {
          async query(text, values) {
            statements.push(text);
            return (await client.query(text, values)) as never;
          },
          release: (destroy) => client.release(destroy),
          on: (event, listener) => client.on(event, listener),
          removeListener: (event, listener) => client.removeListener(event, listener),
        } as CommitClient;
      },
    },
  };
}

/** One commit of board `id` at `observedAt`: a claim by plain SQL, then the real commit. */
async function commit(id: number, scenario: Omit<Scenario, 'poll' | 'boardId' | 'observedAt'> & { observedAt: Date }, via: CommitPool = pool as unknown as CommitPool): Promise<CommitResult> {
  await session.query(`UPDATE boards SET lease_owner = $2, lease_token = $3::uuid, lease_until = clock_timestamp() + interval '30 minutes' WHERE id = $1`, [id, LEASE_OWNER, LEASE_TOKEN]);
  poll += 1;
  return commitObservation(via, buildCommitInput({ ...scenario, boardId: id, poll }));
}
const notFound = (id: number, observedAt: Date, via?: CommitPool) => commit(id, { result: NOT_FOUND, observedAt }, via);

describe('the fleet guard in the commit', () => {
  test('4 of 10 boards of one source answer not-found twice 24 h apart: all four are HELD (still active, count 1, first sighting kept, due in 24 h), while a lone board of ANOTHER source goes gone after two', async () => {
    await addBoards('ashby', [1, 2, 3, 4], { next_due_at: T0.toISOString() });
    await addBoards('ashby', [5, 6, 7, 8, 9, 10], { last_healthy_fetch_at: T0.toISOString() });
    await addBoards('lever', [11], { next_due_at: T0.toISOString() });
    for (const id of [1, 2, 3, 4, 11]) await notFound(id, T0);
    for (const id of [1, 2, 3, 4, 11]) expect(await board(id)).toMatchObject({ tier: 'active', not_found_count: 1 });

    const results: CommitResult[] = [];
    for (const id of [1, 2, 3, 4, 11]) results.push(await notFound(id, at(DAY_H)));

    for (const [index, id] of [1, 2, 3, 4].entries()) {
      const row = await board(id);
      expect(row, `board ${id}`).toMatchObject({ tier: 'active', not_found_count: 1, consecutive_failures: 0 });
      expect(iso(row.first_not_found_at)).toBe(T0.toISOString());
      expect(iso(row.last_fetch_at)).toBe(at(DAY_H).toISOString());
      expect(iso(row.next_due_at)).toBe(at(2 * DAY_H).toISOString());
      expect(results[index]).toMatchObject({ status: 'committed', boardPatchMeta: { heldByFleetGuard: true, reason: 'not_found_definitive' } });
    }
    // no cross-source effect: the lone lever board counts 1 of 1 and goes gone exactly as before
    expect(await board(11)).toMatchObject({ tier: 'gone', not_found_count: 2, next_due_at: null });
    expect((results[4] as unknown as { boardPatchMeta: Row }).boardPatchMeta.heldByFleetGuard).toBeUndefined();
  });

  test('the hold audit is the fetch row itself: the second row of a held board starts with the marker and keeps the classifier\'s detail; the first row and a lone board\'s rows carry no marker', async () => {
    await addBoards('ashby', [1, 2, 3, 4]);
    await addBoards('lever', [5]);
    for (const id of [1, 2, 3, 4, 5]) await notFound(id, T0);
    for (const id of [1, 2, 3, 4, 5]) await notFound(id, at(DAY_H));
    for (const id of [1, 2, 3, 4]) {
      const rows = await fetchesOf(id);
      expect(rows).toHaveLength(2);
      expect(rows[0]?.error).not.toMatch(new RegExp(`^${FLEET_HOLD_AUDIT_PREFIX}`));
      const note = rows[1]?.error as string;
      expect(note.startsWith(`${FLEET_HOLD_AUDIT_PREFIX} 4 of 4 live ashby boards were in a not-found streak and looked at within 48 h`)).toBe(true);
      expect(note).toContain(`the hold ends ${new Date(T0.getTime() + FLEET_HOLD_MAX_MS).toISOString()}`);
      expect(note).toContain(' | '); // the classifier's own detail follows
      expect(rows[1]).toMatchObject({ outcome: 'not_found', http_status: 404 });
    }
    for (const row of await fetchesOf(5)) expect(row.error as string).not.toContain(FLEET_HOLD_AUDIT_PREFIX);
  });

  test('the hold lasts until 7 days after the first sighting (held on days 1 to 6, longer than the 48 h window), then every board goes gone', async () => {
    await addBoards('ashby', [1, 2, 3, 4]);
    await addBoards('ashby', [5, 6, 7, 8, 9, 10]);
    for (const id of [1, 2, 3, 4]) await notFound(id, T0);
    for (let day = 1; day <= 6; day += 1) {
      for (const id of [1, 2, 3, 4]) await notFound(id, at(day * DAY_H));
      for (const id of [1, 2, 3, 4]) expect(await board(id), `day ${day} board ${id}`).toMatchObject({ tier: 'active', not_found_count: 1 });
    }
    for (const id of [1, 2, 3, 4]) {
      const result = await notFound(id, at(7 * DAY_H));
      expect(await board(id), `day 7 board ${id}`).toMatchObject({ tier: 'gone', not_found_count: 2, next_due_at: null });
      expect((result as unknown as { boardPatchMeta: Row }).boardPatchMeta.heldByFleetGuard).toBeUndefined();
    }
  });

  test('a held board that then answers healthy resets as any board does, and its next not-found is a FIRST one again', async () => {
    await addBoards('ashby', [1, 2, 3, 4]);
    for (const id of [1, 2, 3, 4]) await notFound(id, T0);
    for (const id of [1, 2, 3, 4]) await notFound(id, at(DAY_H));
    expect(await board(1)).toMatchObject({ tier: 'active', not_found_count: 1 });
    await commit(1, { result: ok(rawRange(1, 3)), observedAt: at(2 * DAY_H) });
    expect(await board(1)).toMatchObject({ tier: 'active', not_found_count: 0, first_not_found_at: null, consecutive_failures: 0 });
    expect(iso((await board(1)).last_healthy_fetch_at)).toBe(at(2 * DAY_H).toISOString());
    await notFound(1, at(3 * DAY_H));
    expect(iso((await board(1)).first_not_found_at)).toBe(at(3 * DAY_H).toISOString());
    expect(await board(1)).toMatchObject({ tier: 'active', not_found_count: 1 });
  });

  test('a fleet below a quarter or below three boards does not hold: 3 of 13 go gone, 2 of 2 go gone', async () => {
    await addBoards('ashby', [1, 2, 3]);
    await addBoards('ashby', [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    await addBoards('lever', [21, 22]);
    for (const id of [1, 2, 3, 21, 22]) await notFound(id, T0);
    for (const id of [1, 2, 3, 21, 22]) await notFound(id, at(DAY_H));
    for (const id of [1, 2, 3, 21, 22]) expect(await board(id), `board ${id}`).toMatchObject({ tier: 'gone' });
  });

  test('a stale streak is not a board answering now: boards with a not-found count whose last look is older than 48 h do not make a fleet (3 of 14 go gone although 5 of 14 have a count)', async () => {
    await addBoards('ashby', [1, 2, 3]);
    await addBoards('ashby', [4, 5], { not_found_count: 1, first_not_found_at: at(-5 * DAY_H).toISOString(), last_fetch_at: at(-4 * DAY_H).toISOString() });
    await addBoards('ashby', [6, 7, 8, 9, 10, 11, 12, 13, 14]);
    for (const id of [1, 2, 3]) await notFound(id, T0);
    for (const id of [1, 2, 3]) await notFound(id, at(DAY_H));
    for (const id of [1, 2, 3]) expect(await board(id), `board ${id}`).toMatchObject({ tier: 'gone' });
  });

  test('exactly a quarter holds: 3 of 12', async () => {
    await addBoards('ashby', [1, 2, 3]);
    await addBoards('ashby', [4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const id of [1, 2, 3]) await notFound(id, T0);
    for (const id of [1, 2, 3]) await notFound(id, at(DAY_H));
    for (const id of [1, 2, 3]) expect(await board(id), `board ${id}`).toMatchObject({ tier: 'active', not_found_count: 1 });
  });

  test('gone boards are not live and a board of another tier counts: 3 not-found of 4 live (one more is gone already) is held; dormant, watching and candidate boards are live', async () => {
    await addBoards('ashby', [1, 2, 3]);
    await addBoards('ashby', [4], { tier: 'gone' });
    await addBoards('ashby', [5], { tier: 'dormant' });
    await addBoards('ashby', [6], { tier: 'watching' });
    await addBoards('ashby', [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18], { tier: 'candidate' });
    // live = 3 + 1 + 1 + 12 = 17, 3 * 4 = 12 < 17: not a quarter, so these go gone; gone board 4 is not in the 17
    for (const id of [1, 2, 3]) await notFound(id, T0);
    const rows = await session.query(FLEET_COUNTS_SQL, ['ashby', 1, at(-48).toISOString(), at(-7 * DAY_H).toISOString()]);
    expect(rows.rows[0]).toMatchObject({ live: 17, not_found: 3, self_once_healthy: true });
    for (const id of [1, 2, 3]) await notFound(id, at(DAY_H));
    for (const id of [1, 2, 3]) expect(await board(id), `board ${id}`).toMatchObject({ tier: 'gone' });
  });
});

describe('only boards that were once healthy are evidence (row D27c, backlog 254 b)', () => {
  const NEVER = { last_healthy_fetch_at: null };
  const twice = async (ids: readonly number[]): Promise<void> => {
    for (const id of ids) await notFound(id, T0);
    for (const id of ids) await notFound(id, at(DAY_H));
  };

  test('10 new candidates with wrong slugs (never healthy) and 3 once-healthy boards of the same source all answer not-found twice: the 10 go gone, only the 3 real boards are held', async () => {
    await addBoards('ashby', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], { tier: 'candidate', ...NEVER });
    await addBoards('ashby', [11, 12, 13]);
    await twice([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) expect(await board(id), `never healthy ${id}`).toMatchObject({ tier: 'gone', not_found_count: 2, next_due_at: null });
    for (const id of [11, 12, 13]) expect(await board(id), `once healthy ${id}`).toMatchObject({ tier: 'active', not_found_count: 1 });
    // the audit says 3 of 3: the wrong slugs are in neither number
    const note = (await fetchesOf(11)).at(-1)?.error as string;
    expect(note.startsWith(`${FLEET_HOLD_AUDIT_PREFIX} 3 of 3 live ashby boards`)).toBe(true);
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) for (const row of await fetchesOf(id)) expect(row.error as string).not.toContain(FLEET_HOLD_AUDIT_PREFIX);
  });

  test('a never-healthy board is NEVER held, even when a real fleet of the same source is down (the real boards are held, it goes gone)', async () => {
    await addBoards('lever', [1, 2, 3, 4]);
    await addBoards('lever', [5], NEVER);
    await twice([1, 2, 3, 4, 5]);
    for (const id of [1, 2, 3, 4]) expect(await board(id), `board ${id}`).toMatchObject({ tier: 'active', not_found_count: 1 });
    expect(await board(5)).toMatchObject({ tier: 'gone', not_found_count: 2 });
  });

  test('never-healthy boards are not live either: 3 of 12 once-healthy hold although 20 more never-healthy boards are in the source (3 of 32 would not); 4 of 12 (a third) hold; 3 of 13 do not', async () => {
    await addBoards('ashby', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    await addBoards('ashby', Array.from({ length: 20 }, (_, i) => 100 + i), { tier: 'candidate', ...NEVER });
    await twice([1, 2, 3]);
    for (const id of [1, 2, 3]) expect(await board(id), `3 of 12, board ${id}`).toMatchObject({ tier: 'active', not_found_count: 1 });

    // a third of 12 (4 of 12): held
    await addBoards('lever', [201, 202, 203, 204, 205, 206, 207, 208, 209, 210, 211, 212]);
    await addBoards('lever', [300, 301, 302, 303, 304], { tier: 'candidate', ...NEVER });
    await twice([201, 202, 203, 204]);
    for (const id of [201, 202, 203, 204]) expect(await board(id), `4 of 12, board ${id}`).toMatchObject({ tier: 'active', not_found_count: 1 });

    // 3 of 13 once-healthy: below a quarter, they go gone (the never-healthy extras change nothing in either direction)
    await addBoards('personio', [401, 402, 403, 404, 405, 406, 407, 408, 409, 410, 411, 412, 413]);
    await addBoards('personio', [500, 501], { tier: 'candidate', ...NEVER });
    await twice([401, 402, 403]);
    for (const id of [401, 402, 403]) expect(await board(id), `3 of 13, board ${id}`).toMatchObject({ tier: 'gone' });
  });

  test('the counts statement: a never-healthy observed board hands over no count at all (notFound 0), a once-healthy one counts itself once', async () => {
    await addBoards('ashby', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], { tier: 'candidate', ...NEVER });
    await addBoards('ashby', [11, 12]);
    const args = (id: number): unknown[] => ['ashby', id, at(-48).toISOString(), at(-7 * DAY_H).toISOString()];
    expect((await session.query(FLEET_COUNTS_SQL, args(1))).rows[0]).toMatchObject({ live: 2, not_found: 0, self_once_healthy: false });
    expect((await session.query(FLEET_COUNTS_SQL, args(11))).rows[0]).toMatchObject({ live: 2, not_found: 1, self_once_healthy: true });
  });
});

describe('the hot path', () => {
  test('a healthy commit runs EXACTLY the statements it ran before this row (11), none of them the counts or the audit', async () => {
    await addBoards('ashby', [1]);
    const spy = spyPool();
    await commit(1, { result: ok(rawRange(1, 3)), observedAt: T0 }, spy.pool);
    expect(spy.statements.some((text) => text.includes('FROM boards\n WHERE ats') || text.includes('UPDATE fetches'))).toBe(false);
    expect(spy.statements.length).toBe(HEALTHY_STATEMENTS);
  });

  test('a first definitive not-found and an unconfirmed 404 run the statements of any other commit (no counts); the counted second one that goes gone adds ONE (the counts), a held one adds TWO (the counts and the audit)', async () => {
    await addBoards('ashby', [1, 2, 3, 4]);
    await addBoards('lever', [5]);
    const base = spyPool();
    await commit(5, { result: ok(rawRange(1, 1)), observedAt: T0 }, base.pool);
    const first = spyPool();
    await notFound(1, T0, first.pool);
    expect(first.statements.filter((text) => /FROM boards\s+WHERE ats|UPDATE fetches/.test(text))).toEqual([]);
    const unconfirmed = spyPool();
    await commit(2, { result: httpError(404), observedAt: T0 }, unconfirmed.pool);
    expect(unconfirmed.statements.filter((text) => /FROM boards\s+WHERE ats|UPDATE fetches/.test(text))).toEqual([]);

    for (const id of [2, 3, 4]) await notFound(id, T0);
    const held = spyPool();
    await notFound(1, at(DAY_H), held.pool);
    expect(held.statements.filter((text) => /FROM boards\s+WHERE ats/.test(text))).toHaveLength(1);
    expect(held.statements.filter((text) => /^UPDATE fetches SET error/.test(text))).toHaveLength(1);
    const gone = spyPool();
    await notFound(5, T0, spyPool().pool);
    await notFound(5, at(DAY_H), gone.pool);
    expect(gone.statements.filter((text) => /FROM boards\s+WHERE ats/.test(text))).toHaveLength(1);
    expect(gone.statements.filter((text) => /UPDATE fetches/.test(text))).toHaveLength(0);
    expect(held.statements.length).toBe(gone.statements.length + 1);
  });
});

describe('the counts statement', () => {
  test('EXPLAIN at volume: it reads `boards` through the unique index on `ats` and never touches `postings`', async () => {
    await session.query(
      `INSERT INTO boards (company_id, ats, slug, host, tier)
       SELECT 1, 'src' || (g % 150), 'slug' || g, 'h' || (g % 150) || '.example.com', (ARRAY['active','watching','dormant','candidate','gone'])[1 + g % 5] FROM generate_series(1, 6000) g`,
    );
    await session.query(`UPDATE boards SET last_healthy_fetch_at = '2026-11-30T00:00:00Z' WHERE id % 7 = 0`);
    await session.query('ANALYZE boards');
    const plan = await session.query(`EXPLAIN (FORMAT JSON) ${FLEET_COUNTS_SQL}`, ['src7', 1, at(-48).toISOString(), at(-7 * DAY_H).toISOString()]);
    const text = JSON.stringify(plan.rows[0]);
    expect(text).toContain('boards_ats_host_slug_uq');
    expect(text).not.toMatch(/"Node Type":"Seq Scan"/);
    expect(text).not.toContain('"Relation Name":"postings"');
    const counted = await session.query(FLEET_COUNTS_SQL, ['src7', 1, at(-48).toISOString(), at(-7 * DAY_H).toISOString()]);
    const live = await session.query(`SELECT count(*)::int AS n FROM boards WHERE ats = 'src7' AND tier <> 'gone' AND last_healthy_fetch_at IS NOT NULL`);
    // board 1 is not a `src7` board: it is not in the source, so it is no evidence, and nothing of the source is in a streak
    expect(counted.rows[0]).toMatchObject({ live: live.rows[0].n, not_found: 0, self_once_healthy: false });
    expect(live.rows[0].n).toBeGreaterThan(0);
  });
});

/** Measured on the code BEFORE this row (the same test run against `git stash`): a healthy commit of one board with three new postings. */
const HEALTHY_STATEMENTS = 11;
