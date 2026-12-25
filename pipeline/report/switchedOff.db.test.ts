// Row D27c (backlog 253 a): a source that is switched OFF is a deliberate stop, so the report does not also call it "overdue" or "silent" (three attention lines for one decision). On a REAL local
// PostgreSQL (`npm run test:db`), an enabled and a disabled source side by side with the same bad state on their boards: the enabled one is overdue and has no healthy fetch in 24 h, the disabled
// one is named once, by its own line, with the boards it paused.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { buildReport } from './build.ts';
import { loadReportInput } from './load.ts';
import { addCompanyBoard, addFetchAt, DAY, HOUR, iso } from './testing/db.ts';

let db: TestDatabase;
let session: pg.Client;
const now = new Date('2026-12-28T06:00:00.000Z');

beforeAll(async () => {
  db = await createTestDatabase();
  session = await db.connect();
  await migrateTo(session, 'latest');
  // the same state on two sources: three active boards, overdue by 20 h, last healthy fetch 3 days ago, no fetch at all in the last 24 h; one dormant board of each (due in the future)
  for (const [ats, firstId] of [['ashby', 1], ['lever', 11]] as const) {
    for (let id = firstId; id < firstId + 3; id += 1) await addCompanyBoard(session, id, { ats, tier: 'active', extra: { last_healthy_fetch_at: iso(now, 3 * DAY), next_due_at: iso(now, 20 * HOUR) } });
    await addCompanyBoard(session, firstId + 3, { ats, tier: 'dormant', extra: { last_healthy_fetch_at: iso(now, 3 * DAY), next_due_at: iso(now, -2 * DAY) } });
    await addCompanyBoard(session, firstId + 4, { ats, tier: 'gone', extra: { not_found_count: 2, last_healthy_fetch_at: iso(now, 40 * DAY) } });
  }
  // a third source with a board overdue and NO ats_terms row at all: it is on (the view's default) and stays overdue
  await addCompanyBoard(session, 21, { ats: 'personio', tier: 'active', extra: { last_healthy_fetch_at: iso(now, 3 * DAY), next_due_at: iso(now, 30 * HOUR) } });
  await addFetchAt(session, 1, iso(now, 3 * DAY), 'healthy', 200);
  await addFetchAt(session, 11, iso(now, 3 * DAY), 'healthy', 200);
  await session.query(
    `INSERT INTO ats_terms (ats, allow_summary, notes, enabled, disabled_at, disabled_reason) VALUES ('lever', false, 'test', false, $1::timestamptz, 'an employer asked us to stop listing') ON CONFLICT (ats) DO UPDATE SET enabled = false, disabled_at = EXCLUDED.disabled_at, disabled_reason = EXCLUDED.disabled_reason`,
    [iso(now, DAY)],
  );
  await session.query(`INSERT INTO ats_terms (ats, allow_summary, notes) VALUES ('ashby', false, 'test') ON CONFLICT (ats) DO UPDATE SET enabled = true, disabled_at = NULL, disabled_reason = NULL`);
});
afterAll(async () => {
  await db?.drop();
});

describe('a switched-off source in the weekly report', () => {
  test('the disabled source is neither overdue nor silent; the enabled one and the one with no row are both; the source line says how many boards are paused', async () => {
    const input = await loadReportInput(session, { now });
    if (!input.boards.ok) throw new Error(`boards failed: ${input.boards.code}`);
    // overdue: ashby 3 + personio 1 = 4 active boards; lever's 3 are not counted
    expect(input.boards.data.overdue).toEqual([{ tier: 'active', n: 4, worstLateSeconds: 30 * 3600 }]);

    const report = buildReport(input);
    const byCode = (code: string) => report.needsHuman.find((item) => item.code === code);
    expect(byCode('overdue_boards')).toMatchObject({ state: 'attention', count: 4 });
    // silent: ashby and personio have active boards and no healthy fetch in 24 h; lever is off, so it is not named
    const silent = byCode('source_without_healthy_fetch_24h');
    expect(silent).toMatchObject({ state: 'attention', count: 2 });
    expect(silent?.text).toContain('ashby');
    expect(silent?.text).toContain('personio');
    expect(silent?.text).not.toContain('lever');
    // lever is said ONCE, by its own line: 3 active + 1 dormant boards paused (the gone one is not paused: it was stopped before)
    const lines = report.needsHuman.filter((item) => /lever/.test(item.text));
    expect(lines.map((item) => item.code)).toEqual(['source_disabled:lever']);
    expect(lines[0]?.text).toContain('Source lever is switched off since 2026-12-27 06:00 UTC: an employer asked us to stop listing.');
    expect(lines[0]?.text).toContain('(4 boards paused)');
  });

  test('switching the source back on puts its boards back into the overdue figure (the exclusion follows the switch, nothing is remembered)', async () => {
    await session.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = 'lever'`);
    try {
      const input = await loadReportInput(session, { now });
      if (!input.boards.ok) throw new Error(`boards failed: ${input.boards.code}`);
      expect(input.boards.data.overdue).toEqual([{ tier: 'active', n: 7, worstLateSeconds: 30 * 3600 }]);
      const report = buildReport(input);
      expect(report.needsHuman.find((item) => item.code === 'source_without_healthy_fetch_24h')?.text).toContain('lever');
      expect(report.needsHuman.some((item) => item.code === 'source_disabled:lever')).toBe(false);
    } finally {
      await session.query(`UPDATE ats_terms SET enabled = false, disabled_at = $1::timestamptz, disabled_reason = 'an employer asked us to stop listing' WHERE ats = 'lever'`, [iso(now, DAY)]);
    }
  });
});
