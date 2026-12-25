// Row D27b, part of the report: the fleet guard's lines on a REAL local PostgreSQL (`npm run test:db`). Read-only SQL over `boards` and `fetches`, same style as D20: a board is HELD when it is still in a
// not-found streak and a not-found fetch row of the streak starts with the guard's marker; a board is "gone in the last 7 days" when it is `gone` and its last fetch (the observation that made it so) is
// recent. The two lines appear only when there is something to say; the existing report is unchanged.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { FLEET_HOLD_AUDIT_PREFIX } from '../scheduling/fleetGuard.ts';
import { buildReport } from './build.ts';
import { loadReportInput } from './load.ts';
import { renderMarkdown } from './render.ts';
import { addCompanyBoard, DAY, digestEverything, HOUR, iso } from './testing/db.ts';

let db: TestDatabase;
let session: pg.Client;
const now = new Date('2026-12-28T06:00:00.000Z');

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  const note = (text: string) => `${FLEET_HOLD_AUDIT_PREFIX} ${text}`;
  const fetchRow = (board: number, ageMs: number, error: string | null) =>
    session.query(`INSERT INTO fetches (board_id, poll_id, started_at, outcome, http_status, error) VALUES ($1, gen_random_uuid(), $2::timestamptz, 'not_found', 404, $3)`, [board, iso(now, ageMs), error]);
  // workday: boards 1 to 3 HELD (streak started 3 days, 2 days and 1 day ago, a marked fetch row each), 4 an ordinary first not-found (no marker), 5 answered healthy since (count 0), 6 gone long ago
  for (const [id, firstAge] of [[1, 3 * DAY], [2, 2 * DAY], [3, DAY]] as const) {
    await addCompanyBoard(session, id, { ats: 'workday', tier: 'active', extra: { not_found_count: 1, first_not_found_at: iso(now, firstAge), last_fetch_at: iso(now, 6 * HOUR) } });
    await fetchRow(id, firstAge, 'plain detail');
    await fetchRow(id, firstAge - DAY, note('3 of 9 live workday boards ... | plain detail'));
  }
  await addCompanyBoard(session, 4, { ats: 'workday', tier: 'active', extra: { not_found_count: 1, first_not_found_at: iso(now, 5 * HOUR) } });
  await fetchRow(4, 5 * HOUR, 'plain detail');
  await addCompanyBoard(session, 5, { ats: 'workday', tier: 'active', extra: { not_found_count: 0 } });
  await fetchRow(5, 4 * DAY, note('older hold, then healthy'));
  await addCompanyBoard(session, 6, { ats: 'workday', tier: 'gone', extra: { not_found_count: 2, first_not_found_at: iso(now, 40 * DAY), last_fetch_at: iso(now, 30 * DAY) } });
  await fetchRow(6, 30 * DAY, note('a gone board is not held'));
  // lever: 7 and 8 went gone 2 and 6 days ago (listed), 9 went gone 8 days ago (not listed), 10 is active
  await addCompanyBoard(session, 7, { ats: 'lever', tier: 'gone', extra: { not_found_count: 2, last_fetch_at: iso(now, 2 * DAY) } });
  await addCompanyBoard(session, 8, { ats: 'lever', tier: 'gone', extra: { not_found_count: 2, last_fetch_at: iso(now, 6 * DAY) } });
  await addCompanyBoard(session, 9, { ats: 'lever', tier: 'gone', extra: { not_found_count: 2, last_fetch_at: iso(now, 8 * DAY) } });
  await addCompanyBoard(session, 10, { ats: 'lever', tier: 'active', extra: {} });
});
afterAll(async () => {
  await db?.drop();
});

describe('the fleet guard in the weekly report', () => {
  test('held boards per source (count, oldest hold, days left) and boards gone in the last 7 days, by name; nothing is written', async () => {
    const before = await digestEverything(session);
    const input = await loadReportInput(session, { now });
    expect(await digestEverything(session)).toEqual(before);
    if (!input.boards.ok) throw new Error(`boards failed: ${input.boards.code}`);
    expect(input.boards.data.fleetHolds).toEqual([{ ats: 'workday', boards: 3, oldestAgeSeconds: 3 * 86_400 }]);
    expect(input.boards.data.goneRecent).toEqual([{ ats: 'lever', n: 2 }]);

    const report = buildReport(input);
    const lines = report.needsHuman.filter((item) => /^(fleet_guard_hold|source_boards_gone_7d):/.test(item.code));
    expect(lines.map((line) => [line.code, line.state, line.count])).toEqual([['fleet_guard_hold:workday', 'attention', 3], ['source_boards_gone_7d:lever', 'attention', 2]]);
    expect(lines[0]?.text).toContain('3 boards held by the fleet guard');
    expect(lines[0]?.text).toContain('72 h old and ends in 4 days');
    expect(lines[1]?.text).toContain('2 boards went gone in the last 7 days');
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('| workday | 3 | 3.0 days | 4 days |');
    expect(markdown).toContain('Boards that went gone in the last 7 days: lever 2.');
  });

  test('a database with no hold and no recent gone board adds no line and no table (the existing report does not move)', async () => {
    const clean = await createTestDatabase();
    try {
      const client = await clean.connect();
      await migrateTo(client, 'latest');
      await addCompanyBoard(client, 1, { ats: 'lever', tier: 'active', extra: { not_found_count: 1, first_not_found_at: iso(now, DAY) } });
      const report = buildReport(await loadReportInput(client, { now }));
      expect(report.needsHuman.filter((item) => /^(fleet_guard_hold|source_boards_gone_7d):/.test(item.code))).toEqual([]);
      expect(renderMarkdown(report)).not.toMatch(/Fleet guard|went gone in the last 7 days/);
      await client.end();
    } finally {
      await clean.drop();
    }
  });
});
