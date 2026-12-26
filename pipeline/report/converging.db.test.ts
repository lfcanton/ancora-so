// Row D27d, part of the report: the converging boards on a REAL local PostgreSQL (`npm run test:db`). A capped run (`failed` / `details_deferred`) writes its fetch row with an `error` that starts with the classifier's marker and
// grammar (`details_deferred added=A owed=N stored=K`, `N+` when the number is only a floor); the report reads them back in ONE read-only statement: a board is CONVERGING while it has a capped run in the last day and no healthy
// fetch since, STALLED when it had at least two of them and its LATEST TWO both made no progress (backlog 257 j: a run makes progress when it added something AND, with an earlier capped row in the window, `owed` fell or `stored` grew since the run
// before; a floor cannot be compared and `added > 0` decides). A stalled board needs a human; a converging one is a line of its own, never an outage. The rest of the report does not move.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { buildReport } from './build.ts';
import { loadReportInput } from './load.ts';
import { renderMarkdown } from './render.ts';
import { addCompanyBoard, digestEverything, HOUR, iso } from './testing/db.ts';

let db: TestDatabase;
let session: pg.Client;
const now = new Date('2026-12-28T06:00:00.000Z');

/** The text of a capped run, as the classifier writes it (`classifyFetch.ts`; `convergingConstants.test.ts` pins the grammar against it). */
const capped = (added: number, owed: string, stored = 0): string => `details_deferred added=${added} owed=${owed} stored=${stored}: some words`;

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  const fetchRow = (board: number, ageMs: number, outcome: string, error: string | null) =>
    session.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome, http_status, error) VALUES ($1, gen_random_uuid(), $2::timestamptz, $3, 200, $4)`, [board, iso(now, ageMs), outcome, error]);
  const never = { last_healthy_fetch_at: null };
  /** One workday candidate board with its capped runs, OLDEST first, one every two hours back from five hours ago. */
  const workday = async (id: number, rows: readonly (readonly [number, string, number])[], extra: Record<string, unknown> = never, tier = 'candidate'): Promise<void> => {
    await addCompanyBoard(session, id, { ats: 'workday', tier, extra });
    for (const [index, [added, owed, stored]] of rows.entries()) await fetchRow(id, (rows.length - index) * 2 * HOUR, 'failed', capped(added, owed, stored));
  };
  // 1: CONVERGING: 300 added, then 300 more: the latest run added postings AND `owed` fell and `stored` grew
  await workday(1, [[300, '427', 0], [300, '127', 300]]);
  // 2: STALLED: three capped runs that added nothing, 727 owed every time
  await workday(2, [[0, '727', 0], [0, '727', 0], [0, '727', 0]]);
  // 3: STALLED in the LIST (the number owed is only a floor: not known)
  await workday(3, [[0, '1+', 0], [0, '1+', 0]]);
  // 4: ONE capped run that added nothing: a busy shard, not a stall (one row)
  await workday(4, [[0, '500', 0]]);
  // 5: capped runs, then a HEALTHY fetch: it has converged, it is not listed
  await addCompanyBoard(session, 5, { ats: 'workday', tier: 'active', extra: { last_healthy_fetch_at: iso(now, HOUR) } });
  await fetchRow(5, 5 * HOUR, 'failed', capped(0, '40'));
  await fetchRow(5, 3 * HOUR, 'failed', capped(0, '40'));
  // 6: its capped runs are older than a day; 7 is gone
  await addCompanyBoard(session, 6, { ats: 'workday', tier: 'candidate', extra: never });
  await fetchRow(6, 30 * HOUR, 'failed', capped(0, '40'));
  await fetchRow(6, 29 * HOUR, 'failed', capped(0, '40'));
  await addCompanyBoard(session, 7, { ats: 'workday', tier: 'gone', extra: never });
  await fetchRow(7, 2 * HOUR, 'failed', capped(0, '40'));
  await fetchRow(7, HOUR, 'failed', capped(0, '40'));
  // 8: THE CHECKER'S PROBE (D27d-1): the first run added 41 postings, and every run after it fetched the same 41 details again: `added=0`, `owed` and `stored` never move
  await workday(8, [[41, '686', 0], [0, '686', 0], [0, '686', 0], [0, '686', 0]]);
  // 9: the latest run says it added postings, but `owed` did not fall and `stored` did not grow since the run before: that run made NO progress, but the run before it added 5: NOT stalled (backlog 257 j)
  await workday(9, [[5, '100', 0], [5, '100', 0]]);
  // 10: `owed` did not fall but `stored` GREW: progress, converging
  await workday(10, [[10, '100', 10], [10, '100', 20]]);
  // 11: the run before had an unknown number owed (a floor), the latest added postings: they cannot be compared, `added > 0` decides: progress
  await workday(11, [[0, '1+', 0], [20, '60', 0]]);
  // 14: progress, progress, then ONE zero run: NOT stalled (the latest made no progress but the one before it did)
  await workday(14, [[300, '427', 0], [300, '127', 300], [0, '127', 300]]);
  // 15: progress, then TWO zero runs in a row: STALLED
  await workday(15, [[300, '427', 0], [0, '427', 300], [0, '427', 300]]);
  // 16: `owed` fell and `stored` grew, but the run added nothing: the existing progress meaning is kept, so neither run made progress: STALLED
  await workday(16, [[0, '427', 0], [0, '127', 10]]);
  // greenhouse 12: a FIRST capped run with postings added and no earlier row: converging
  await addCompanyBoard(session, 12, { ats: 'greenhouse', tier: 'candidate', extra: never });
  await fetchRow(12, 2 * HOUR, 'failed', capped(110, '40', 10));
  // lever 13: an ordinary failure with another text, and a row that only STARTS like the marker without the grammar
  await addCompanyBoard(session, 13, { ats: 'lever', tier: 'active', extra: never });
  await fetchRow(13, HOUR, 'failed', 'http 500');
  await fetchRow(13, 2 * HOUR, 'failed', 'details_deferred but not the grammar');
  await fetchRow(13, 3 * HOUR, 'healthy', null);
});
afterAll(async () => {
  await db?.drop();
});

describe('the converging boards in the weekly report', () => {
  test('per source: the boards, the stalled ones, the details still owed where known and how many boards do not know; nothing is written', async () => {
    const before = await digestEverything(session);
    const input = await loadReportInput(session, { now });
    expect(await digestEverything(session)).toEqual(before);
    if (!input.boards.ok) throw new Error(`boards failed: ${input.boards.code}`);
    expect(input.boards.data.converging).toEqual([
      { ats: 'greenhouse', boards: 1, stalled: 0, owed: 40, owedUnknown: 0 },
      { ats: 'workday', boards: 11, stalled: 5, owed: 127 + 727 + 500 + 686 + 100 + 100 + 60 + 127 + 427 + 127, owedUnknown: 1 },
    ]);
  });

  test('a stalled source is ONE needs-a-human line; a source that only converges has none; the Boards section has the converging table', async () => {
    const report = buildReport(await loadReportInput(session, { now }));
    const lines = report.needsHuman.filter((item) => item.code.startsWith('converging_stalled:'));
    expect(lines.map((line) => [line.code, line.state, line.count])).toEqual([['converging_stalled:workday', 'attention', 5]]);
    expect(lines[0]?.text).toContain('Source workday: 5 boards are fetched a slice at a time and made no progress');
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('Converging boards:');
    expect(markdown).toContain('| greenhouse | 1 | 0 | 40 |');
    expect(markdown).toContain('| workday | 11 | 5 | 2,981 (not known for 1 of 11 boards) |');
  });

  test('a database with no capped run adds no line and no table (the existing report does not move)', async () => {
    const clean = await createTestDatabase();
    try {
      const client = await clean.connect();
      await migrateTo(client, 'latest');
      await addCompanyBoard(client, 1, { ats: 'lever', tier: 'active', extra: {} });
      const report = buildReport(await loadReportInput(client, { now }));
      expect(report.needsHuman.filter((item) => item.code.startsWith('converging_stalled:'))).toEqual([]);
      expect(renderMarkdown(report)).not.toMatch(/Converging boards/);
      await client.end();
    } finally {
      await clean.drop();
    }
  });
});
