// Row D20, part B: the query layer on a REAL local PostgreSQL (`npm run test:db`). The first database is a scratch one made through the REAL runner with the five RECORDED feeds (fake
// `fetch`, no network), plus hand-inserted counters, spend, holds, policy activations and boards in every bad state. The second is a plain migrated one for the window boundaries under
// `Europe/Madrid` and a daylight-saving change, and for failing sections. Set REPORT_SAMPLE_FILE=<file> to write the Markdown of the first one.
import { writeFileSync } from 'node:fs';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTo } from '../../db/migrate.ts';
import { seedGeoCities } from '../../db/seedGeo.ts';
import { createTestDatabase, type TestDatabase } from '../../db/testing/testDatabase.ts';
import { report as runCli } from '../../scripts/report.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { countCards } from '../clustering/counts.ts';
import { runPurge } from '../retention/index.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { FEED_BOARDS } from '../runner/testing/feeds.ts';
import { createRig, LABEL, MINUTE as RIG_MINUTE, type Rig } from '../runner/testing/rig.ts';
import { status } from '../spend/index.ts';
import { buildReport } from './build.ts';
import { HEALTHY_STATEMENTS } from './constants.ts';
import { generateReport, loadReportInput, type ReportClient } from './load.ts';
import { renderMarkdown } from './render.ts';
import { addActivation, addAttempt, addCompanyBoard, addCounter, addFetchAt, addPeriod, DAY, digestEverything, HOUR, iso, MINUTE, resetExtra } from './testing/db.ts';
import type { ReportInput, Section, WeeklyReport } from './types.ts';

const data = <T>(section: Section<T>): T => {
  if (section.status !== 'ok') throw new Error(`section failed: ${section.code}`);
  return section.data;
};
const loaded = <T>(section: { ok: true; data: T } | { ok: false; code: string }): T => {
  if (!section.ok) throw new Error(`section failed: ${section.code}`);
  return section.data;
};

/** A client that records every statement text (the loader's, in order). */
function spy(client: pg.Client): { client: ReportClient; statements: { text: string; values: unknown[] | undefined }[] } {
  const statements: { text: string; values: unknown[] | undefined }[] = [];
  return {
    statements,
    client: {
      query: (text, values) => {
        statements.push({ text, values });
        return client.query(text, values) as never;
      },
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// The recorded feeds through the runner
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('the report on the five recorded feeds and a populated database', () => {
  let rig: Rig;
  let now: Date;
  let input: ReportInput;
  let report: WeeklyReport;
  let before: Record<string, string>;
  let after: Record<string, string>;
  let counted: { statements: number };

  beforeAll(async () => {
    rig = await createRig();
    await seedGeoCities(rig.session);
    await rig.reset();
    await resetExtra(rig.session);
    for (const [index, feed] of FEED_BOARDS.entries()) {
      await rig.addCompany(index + 1);
      await rig.addBoard({ id: index + 1, feed });
      Object.assign(rig.routes, feed.routes());
    }
    await rig.setActive(LABEL);
    const summary = await rig.shard({ runId: 'real-1', maxBoards: 10 }, rig.deps({ mappers: [rulesMapper] }));
    expect(summary).toMatchObject({ claimed: 5, committed: 5, failed: [] });
    await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex(), mapper: rulesMapper });
    now = new Date(rig.clock.now().getTime() + 30 * RIG_MINUTE);

    // boards in every bad state (ids 101 to 106): failing for ten days, blocked by robots, never healthy and not found, gone, overdue, a source with no healthy fetch
    const q = rig.session;
    await addCompanyBoard(q, 101, { ats: 'greenhouse', tier: 'active', extra: { consecutive_failures: 5, last_healthy_fetch_at: iso(now, 10 * DAY), next_due_at: iso(now, 20 * HOUR) } });
    await addCompanyBoard(q, 102, { ats: 'lever', tier: 'watching', extra: { blocked_by_robots: true, last_healthy_fetch_at: iso(now, 30 * HOUR), next_due_at: iso(now, HOUR) } });
    await addCompanyBoard(q, 103, { ats: 'ashby', tier: 'candidate', extra: { not_found_count: 1, created_at: iso(now, 3 * DAY) } });
    await addCompanyBoard(q, 104, { ats: 'recruitee', tier: 'gone', extra: { not_found_count: 2, last_healthy_fetch_at: iso(now, 40 * DAY) } });
    await addCompanyBoard(q, 105, { ats: 'greenhouse', tier: 'active', extra: { last_healthy_fetch_at: iso(now, 2 * HOUR), next_due_at: iso(now, 12 * HOUR) } });
    await addCompanyBoard(q, 106, { ats: 'workable', tier: 'active', extra: { last_healthy_fetch_at: iso(now, 9 * HOUR), next_due_at: iso(now, 9 * HOUR) } });
    // fetches: 429s and 503s this week, a healthy one, and a previous week
    for (const [age, outcome, status] of [[2 * DAY, 'failed', 429], [2 * DAY + HOUR, 'failed', 429], [2 * DAY + 2 * HOUR, 'failed', 429], [3 * DAY, 'failed', 503], [3 * DAY + HOUR, 'failed', 503], [3 * DAY + 2 * HOUR, 'healthy', 200], [9 * DAY, 'healthy', 200], [9 * DAY + HOUR, 'healthy', 200], [10 * DAY, 'failed', 500]] as const) {
      await addFetchAt(q, 1, iso(now, age), outcome, status);
    }
    // counters: this week's days 15 to 21 December, the previous week's, and two rows that must NOT count (the day in progress, and the spend guard's own kind)
    for (const day of ['2026-12-15', '2026-12-18', '2026-12-21']) {
      await addCounter(q, day, 'view', 'europe', 100);
      await addCounter(q, day, 'view', 'north-america', 20);
      await addCounter(q, day, 'click', 'p-secret-posting-1', 7);
      await addCounter(q, day, 'click', 'p-secret-posting-2', 3);
      await addCounter(q, day, 'alert', '0123456789abcdef', 2);
      await addCounter(q, day, 'alert', 'fedcba9876543210', 1);
    }
    await addCounter(q, '2026-12-09', 'view', 'europe', 150);
    await addCounter(q, '2026-12-10', 'click', 'p-secret-posting-1', 30);
    await addCounter(q, '2026-12-22', 'view', 'europe', 99_999);
    await addCounter(q, '2026-12-20', 'spend', 'reserve', 4_242);
    // spend: this period and the previous one, an uncertain hold of 50 h, a young one, a stale sent, a settled attempt
    await addPeriod(q, '2026-11', '0.410000', '0', '0', 300);
    await addPeriod(q, '2026-12', '1.250000', '0.040000', '0.020000', 520);
    await addAttempt(q, { id: '3f2c9a52-5b1d-4d83-9a0f-2c6b1f0e7a11', period: '2026-12', kind: 'core', state: 'uncertain', createdAt: iso(now, 50 * HOUR), amount: '0.021000' });
    await addAttempt(q, { id: '9a0e8d44-6c27-41a5-bb7d-0d8e5b6a3c22', period: '2026-12', kind: 'optional', state: 'uncertain', createdAt: iso(now, 30 * MINUTE), amount: '0.010000' });
    await addAttempt(q, { id: 'c1d2e3f4-0000-4000-8000-000000000003', period: '2026-12', kind: 'core', state: 'sent', createdAt: iso(now, 2 * HOUR), amount: '0.009000' });
    await addAttempt(q, { id: 'c1d2e3f4-0000-4000-8000-000000000004', period: '2026-12', kind: 'core', state: 'settled', createdAt: iso(now, 5 * HOUR), amount: '0.900000', released: true });
    // two activations this week, one the week before
    await addActivation(q, { version: 'rules-role-0+fields-0', previous: '0', kind: 'bootstrap', at: iso(now, 9 * DAY) });
    await addActivation(q, { version: LABEL, previous: 'rules-role-0+fields-0', kind: 'activate', at: iso(now, DAY) });
    await q.query('ANALYZE');

    before = await digestEverything(q);
    const spied = spy(q);
    input = await loadReportInput(spied.client, { now, monthlyCostEur: 3.5 });
    counted = { statements: spied.statements.length };
    after = await digestEverything(q);
    report = buildReport(input);
    if (process.env.REPORT_SAMPLE_FILE !== undefined) writeFileSync(process.env.REPORT_SAMPLE_FILE, renderMarkdown(report));
  }, 240_000);
  afterAll(async () => {
    await rig?.close();
  });

  test('every section loaded, and the report is built from them', () => {
    for (const section of [input.engagement, input.boards, input.fetches, input.postings, input.money, input.retention, input.policy]) expect(section.ok).toBe(true);
    for (const section of [report.engagement, report.boards, report.fetches, report.postings, report.money, report.retention, report.policy]) expect(section.status).toBe('ok');
  });

  test('read only: not a row of any table (xmin and position) and not a sequence changed, and the statements are a constant number', () => {
    expect(after).toEqual(before);
    expect(counted.statements).toBeLessThanOrEqual(HEALTHY_STATEMENTS);
  });

  test('(a) counters: this week and the previous week by UTC day, regions, distinct filters; the day in progress and the guard counters are not engagement', () => {
    const e = data(report.engagement);
    expect(e.counterDays).toEqual({ from: '2026-12-15', toExclusive: '2026-12-22' });
    expect(e.views.current).toEqual({ state: 'ok', value: 360 });
    expect(e.views.previous).toEqual({ state: 'ok', value: 150 });
    expect(e.clicks.current).toEqual({ state: 'ok', value: 30 });
    expect(e.clicks.previous).toEqual({ state: 'ok', value: 30 });
    expect(e.clicksPerView.current).toEqual({ state: 'ok', value: 0.0833 });
    expect(e.alertInterest.current).toEqual({ state: 'ok', value: 9 });
    expect(e.alertFilters.current).toEqual({ state: 'ok', value: 2 }); // distinct hashes over the three days, not 6
    expect(e.alertInterest.previous).toEqual({ state: 'unavailable', reason: expect.stringMatching(/previous week/) });
    const regions = e.viewsByRegion.state === 'ok' ? e.viewsByRegion.value.map((row) => [row.region, row.views.current]) : [];
    expect(regions).toEqual([['europe', { state: 'ok', value: 300 }], ['north-america', { state: 'ok', value: 60 }]]);
    expect(e.monthViews).toEqual({ state: 'ok', value: 510 });
    expect(e.costPerView).toMatchObject({ state: 'ok', value: { monthlyCostEur: 3.5, views: 510 } });
  });

  test('(b) boards: by tier (against the table), unreachable by reason and age, overdue, the oldest receipt per source', async () => {
    const b = data(report.boards);
    const tiers = Object.fromEntries((await rig.rows(`SELECT tier, count(*)::int AS n FROM boards GROUP BY tier`)).map((row) => [String(row.tier), Number(row.n)]));
    expect(b.total).toBe(11);
    expect(Object.fromEntries(b.byTier.map((row) => [row.tier, row.n]))).toEqual({ candidate: 0, watching: 0, active: 0, dormant: 0, gone: 0, ...tiers });
    expect(b.unreachable).toMatchObject({ gone: 1, robotsBlocked: 1, notFound: 1, failing: 1, over24h: 3, over7d: 1 });
    // oldest first (age since the last healthy fetch, or since creation for a board that never had one), gone boards last
    expect(b.unreachable.list.map((row) => [row.boardId, row.reasons.join('+')])).toEqual([[101, 'failing'], [103, 'not_found'], [102, 'robots-blocked'], [104, 'gone']]);
    expect(b.unreachable.list.find((row) => row.boardId === 103)).toMatchObject({ neverHealthy: true, ageHours: 72 });
    expect(b.unreachable.listTruncated).toBe(false);
    expect(b.overdue).toMatchObject({ total: 3, afterHours: 8, byTier: [{ tier: 'active', n: 3, worstLateHours: 20 }] });
    expect(b.receipts.find((row) => row.ats === 'workable')).toMatchObject({ activeBoards: 1, neverHealthy: 0, oldestAgeHours: 9 });
  });

  test('(b) source switches (D27a): every ats_terms row by name, all ON here; a source switched off adds ONE needs-a-human line (since when, the reason, the open postings on its boards) and the read still writes nothing', async () => {
    const own = data(report.boards).switches;
    expect(own.map((row) => row.ats)).toEqual(['ashby', 'bamboohr', 'breezy', 'greenhouse', 'lever', 'personio', 'pinpoint', 'recruitee', 'teamtailor', 'workable', 'workday']);
    for (const row of own) expect(row).toEqual({ ats: row.ats, enabled: true, disabledAt: null, disabledReason: null, openPostings: 0, pausedBoards: expect.any(Number) });
    expect(report.needsHuman.filter((item) => item.code.startsWith('source_disabled'))).toEqual([]); // none off: no line, no "fine" line either
    expect(renderMarkdown(report)).toContain('| lever | on |');

    await rig.session.query(`UPDATE ats_terms SET enabled = false, disabled_at = $1::timestamptz, disabled_reason = 'an employer asked to be removed' WHERE ats = 'lever'`, [iso(now, 3 * HOUR)]);
    try {
      const openOnLever = ((await rig.rows(`SELECT count(*)::int AS n FROM postings p JOIN boards b ON b.id = p.board_id WHERE b.ats = 'lever' AND p.lifecycle = 'open'`))[0] as { n: number }).n;
      expect(openOnLever).toBeGreaterThan(0);
      const quiet = await digestEverything(rig.session);
      const switched = buildReport(await loadReportInput(rig.session, { now, monthlyCostEur: 3.5 }));
      expect(await digestEverything(rig.session)).toEqual(quiet);
      expect(data(switched.boards).switches.find((row) => row.ats === 'lever')).toEqual({ ats: 'lever', enabled: false, disabledAt: iso(now, 3 * HOUR), disabledReason: 'an employer asked to be removed', openPostings: openOnLever, pausedBoards: expect.any(Number) });
      const lines = switched.needsHuman.filter((item) => item.code.startsWith('source_disabled'));
      expect(lines).toHaveLength(1);
      expect(lines[0]).toMatchObject({ code: 'source_disabled:lever', state: 'attention', count: openOnLever });
      expect(lines[0]?.text).toContain('an employer asked to be removed');
      expect(lines[0]?.text).toContain('Source lever is switched off since');
      expect(renderMarkdown(switched)).toContain('| lever | off |');
      // the report reads the view (principle 6): a switched-off source can only lower the figure
      expect(data(switched.postings).visibleNow).toBeLessThanOrEqual(data(report.postings).visibleNow);
    } finally {
      await rig.session.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = 'lever'`);
    }
  });

  test('(b) fetches: outcomes per source and day from the table, 429 by http_status, the oldest source silence', async () => {
    const f = data(report.fetches);
    const oracle = (await rig.rows(`SELECT count(*)::int AS n FROM fetches WHERE started_at >= $1 AND started_at < $2`, [input.window.start, input.window.end]))[0]?.n;
    expect(f.total.total).toBe(Number(oracle));
    const greenhouse = f.perSource.find((row) => row.source === 'greenhouse')!;
    expect(greenhouse.status429).toBe(3);
    expect(greenhouse.nonOk).toMatchObject({ '429': 3, '503': 2 });
    expect(greenhouse.previous.healthy).toBe(2);
    expect(greenhouse.previous.failed).toBe(1);
    expect(f.perDay.reduce((sum, day) => sum + day.counts.total, 0)).toBe(f.total.total);
    expect(f.perDay).toHaveLength(8);
    const silent = report.needsHuman.find((item) => item.code === 'source_without_healthy_fetch_24h');
    expect(silent?.state).toBe('attention');
    expect(silent?.text).toMatch(/workable/);
  });

  test('(b) postings: visible now through the view equals what `countCards` is given; cards equal `countCards`; closed and first seen come from the table', async () => {
    await rig.session.query(`SELECT set_config('jb.as_of', $1, false)`, [now.toISOString()]);
    const rows = Number((await rig.rows(`SELECT count(*)::int AS n FROM visible_postings`))[0]?.n);
    const p = data(report.postings);
    expect(rows).toBeGreaterThan(0);
    expect(p.visibleNow).toBe(rows);
    expect(p.cards).toBe(await countCards(rig.session));
    expect(p.cards).toBeLessThanOrEqual(p.visibleNow);
    const first = Number((await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE first_seen_at >= $1 AND first_seen_at < $2`, [input.window.start, input.window.end]))[0]?.n);
    expect(p.firstSeen.current).toEqual({ state: 'ok', value: first });
    expect(p.visibleFirstSeenInWindow).toBeLessThanOrEqual(p.visibleNow);
    expect(p.closedStillClosed.current).toEqual({ state: 'ok', value: 0 });
    expect(p.visibleSevenDaysAgo.state).toBe('unavailable');
    expect(p.reopened.state).toBe('unavailable');
  });

  test('(c) money: the periods, the headroom the guard reports, the holds older than 1 h with their age, unattributed spend', async () => {
    const m = data(report.money);
    expect(m.currentPeriod).toBe('2026-12');
    expect(m.periods.map((p) => [p.period, p.billedMicro, p.unattributedMicro])).toEqual([['2026-12', 1_250_000, 20_000], ['2026-11', 410_000, 0]]);
    expect(m.holds).toMatchObject({ count: 1, amountMicro: 21_000, truncated: false });
    expect(m.holds.rows).toEqual([{ attemptId: '3f2c9a52-5b1d-4d83-9a0f-2c6b1f0e7a11', kind: 'core', period: '2026-12', amountMicro: 21_000, ageSeconds: 180_000, ageHours: 50 }]);
    expect(m.staleSent).toEqual({ count: 1, amountMicro: 9_000 });
    // the very figures the guard's own `status` reports
    const guard = await status(rig.session, '2026-12');
    if (!guard.ok) throw new Error('status failed');
    for (const kind of ['core', 'optional', 'eval'] as const) {
      expect(m.byKind[kind]).toEqual({ billedMicro: Number(guard.byKind[kind].billedMicro), reservedMicro: Number(guard.byKind[kind].reservedMicro), headroomMicro: Number(guard.headroomMicro[kind]) });
    }
    expect(m.uncertainCount).toBe(guard.uncertainCount);
    expect(m.caps).toEqual({ totalMicro: 5_000_000, optionalMicro: 2_000_000, coreReserveMicro: 3_000_000, evalRunMicro: 500_000 });
    const codes = report.needsHuman.filter((item) => item.state === 'attention').map((item) => item.code);
    expect(codes).toEqual(expect.arrayContaining(['held_uncertain_spend', 'unattributed_spend', 'unreachable_boards_7d', 'policy_activation_in_week', 'overdue_boards', 'source_without_healthy_fetch_24h']));
  });

  test('(d) retention: the same growth figures the purge reports, table sizes, the database size', async () => {
    const r = data(report.retention);
    const purged = await runPurge({ client: rig.session, now: () => now });
    const growth = purged.growth;
    if (growth === undefined || growth === null || growth === 'skipped') throw new Error('the purge did not report its growth');
    const fromPurge = Object.fromEntries(Object.entries(growth.tables).map(([name, figure]) => [name, { name, estimatedRows: figure.estimatedRows, bytes: figure.bytes }]));
    expect(Object.fromEntries(r.growth.tables.map((table) => [table.name, table]))).toEqual(fromPurge);
    expect(r.growth.robotsCacheHosts).toEqual(growth.robotsCacheHosts);
    expect(r.biggest.length).toBe(10);
    expect(r.biggest.map((table) => table.bytes)).toEqual([...r.biggest.map((table) => table.bytes)].sort((a, b) => b - a));
    expect(r.database.bytes).toBeGreaterThan(r.biggest[0]!.bytes);
    expect(r.rowsPurged.state).toBe('unavailable');
  });

  test('policy: the active label and the activations of the week and the week before', () => {
    const p = data(report.policy);
    expect(p.activeVersion).toBe(LABEL);
    expect(p.activationsThisWeek.map((row) => [row.kind, row.version])).toEqual([['activate', LABEL]]);
    expect(p.activationsPreviousWeek).toBe(1);
  });

  test('truth: no URL, no title, no click key, no filter hash and no person id anywhere in the JSON or the Markdown', async () => {
    const titles = (await rig.rows(`SELECT title_raw FROM postings`)).map((row) => String(row.title_raw));
    expect(titles.length).toBeGreaterThan(5);
    const everything = `${JSON.stringify(report)}\n${renderMarkdown(report)}`;
    for (const title of titles) expect(everything, title).not.toContain(title);
    for (const secret of ['p-secret-posting-1', 'p-secret-posting-2', '0123456789abcdef', 'fedcba9876543210']) expect(everything).not.toContain(secret);
    expect(everything).not.toMatch(/https?:\/\//);
    expect(everything).not.toMatch(/ip_hash|deadbeef/);
  });

  test('the loader changes neither the session time zone nor `jb.as_of` of the connection it used', async () => {
    const client = await rig.db.connect();
    await client.query(`SET TIME ZONE 'Europe/Madrid'`);
    await client.query(`SET jb.as_of = '2026-01-01T00:00:00Z'`);
    await loadReportInput(client, { now });
    expect((await client.query(`SHOW TimeZone`)).rows[0]?.TimeZone).toBe('Europe/Madrid');
    expect((await client.query(`SELECT current_setting('jb.as_of') AS v`)).rows[0]?.v).toBe('2026-01-01T00:00:00Z');
    expect((await client.query(`SELECT current_setting('transaction_read_only') AS v`)).rows[0]?.v).toBe('off');
    expect((await client.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid = pg_backend_pid() AND state = 'idle in transaction'`)).rows[0]?.n).toBe(0);
  });

  test('the statements per report are the same on this database and on an empty one', async () => {
    const empty = await createTestDatabase();
    try {
      const client = await empty.connect();
      await migrateTo(client, 'latest');
      const spiedEmpty = spy(client);
      await loadReportInput(spiedEmpty.client, { now });
      const spiedFull = spy(rig.session);
      await loadReportInput(spiedFull.client, { now });
      expect(spiedEmpty.statements.length).toBe(spiedFull.statements.length);
      expect(spiedFull.statements.length).toBeLessThanOrEqual(HEALTHY_STATEMENTS);
      for (const { text } of spiedFull.statements) expect(text).toMatch(/^\s*(SELECT|WITH|BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;|SAVEPOINT|RELEASE SAVEPOINT|ROLLBACK)/);
    } finally {
      await empty.drop();
    }
  });

  test('a long hold list is cut at 25 with the exact count and amount beside it', async () => {
    for (let i = 0; i < 30; i += 1) {
      await addAttempt(rig.session, { id: `aaaaaaaa-0000-4000-8000-${String(i).padStart(12, '0')}`, period: '2026-12', kind: 'optional', state: 'uncertain', createdAt: iso(now, (100 + i) * HOUR), amount: '0.001000' });
    }
    try {
      const m = data((await generateReport(rig.session, { now })).money);
      expect(m.holds.count).toBe(31);
      expect(m.holds.amountMicro).toBe(21_000 + 30_000);
      expect(m.holds.rows).toHaveLength(25);
      expect(m.holds.truncated).toBe(true);
      expect(m.holds.rows[0]?.ageHours).toBe(129);
    } finally {
      await rig.session.query(`DELETE FROM reservations WHERE attempt_id::text LIKE 'aaaaaaaa-%'`);
      await rig.session.query(`DELETE FROM attempts WHERE attempt_id::text LIKE 'aaaaaaaa-%'`);
    }
  });

  test('the CLI end to end on this database: Markdown by default, the JSON with --json, REPORT_NOW honoured, nothing left connected', async () => {
    const chunks: string[] = [];
    const md = await runCli({ DATABASE_URL: rig.db.url, REPORT_NOW: now.toISOString(), REPORT_MONTHLY_COST_EUR: '3.5' }, [], { stdout: { write: (t) => chunks.push(t) }, stderr: { write: () => undefined } });
    expect(md.code).toBe(0);
    expect(chunks.join('')).toBe(renderMarkdown(md.report!));
    expect(chunks.join('')).toMatch(/^# ancora weekly report/);
    expect(chunks.join('')).not.toContain(rig.db.url);
    const json: string[] = [];
    const asJson = await runCli({ DATABASE_URL: rig.db.url, REPORT_NOW: now.toISOString() }, ['--json'], { stdout: { write: (t) => json.push(t) }, stderr: { write: () => undefined } });
    expect(asJson.code).toBe(0);
    expect(json).toHaveLength(1);
    expect(json[0]?.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(json[0]!) as WeeklyReport;
    expect(parsed.window.now).toBe(now.toISOString());
    expect(parsed.version).toBe(1);
    expect(parsed.engagement.status).toBe('ok');
    expect(parsed.money.status).toBe('ok');
    expect((await rig.session.query(`SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state LIKE 'idle in transaction%'`)).rows[0]?.n).toBe(0);
  });

  test('the CLI on an unreachable database is exit code 1, one line on stderr, nothing on stdout', async () => {
    const stdout: string[] = [];
    const stderr: string[] = [];
    const result = await runCli({ DATABASE_URL: 'postgres://u:hunter2@127.0.0.1:1/none' }, [], { stdout: { write: (t) => stdout.push(t) }, stderr: { write: (t) => stderr.push(t) } });
    expect(result).toEqual({ code: 1, report: null });
    expect(stdout).toEqual([]);
    expect(stderr.join('')).toMatch(/report could not start/);
    expect(stderr.join('')).not.toContain('hunter2');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Windows and failing sections on a plain migrated database
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('windows are elapsed time, in UTC, whatever the session time zone', () => {
  let db: TestDatabase;
  let madrid: pg.Client;
  beforeAll(async () => {
    db = await createTestDatabase();
    const admin = await db.connect();
    await migrateTo(admin, 'latest');
    await addCompanyBoard(admin, 1, { ats: 'greenhouse', tier: 'active' });
    madrid = new pg.Client({ connectionString: db.url, options: '-c TimeZone=Europe/Madrid' });
    await madrid.connect();
  }, 120_000);
  afterAll(async () => {
    await madrid?.end();
    await db?.drop();
  });

  test('the trap exists in this database: a calendar interval under Europe/Madrid is an hour off the 168 elapsed hours, on both sides of the change', async () => {
    expect((await madrid.query(`SHOW TimeZone`)).rows[0]?.TimeZone).toBe('Europe/Madrid');
    const utc = async (sql: string): Promise<string> => String((await madrid.query(`SELECT to_char((${sql}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') AS t`)).rows[0]?.t);
    expect(await utc(`'2026-03-30T10:00:00Z'::timestamptz - interval '7 days'`)).toBe('2026-03-23T11:00'); // 167 elapsed hours
    expect(await utc(`'2026-10-26T10:00:00Z'::timestamptz - interval '7 days'`)).toBe('2026-10-19T09:00'); // 169 elapsed hours
    expect(await utc(`'2026-03-30T10:00:00Z'::timestamptz - interval '168 hours'`)).toBe('2026-03-23T10:00'); // what the report uses
  });

  test.each([
    ['spring (29 March 2026, 01:00 UTC)', '2026-03-30T10:00:00.000Z', '2026-03-29T23:30:00.000Z'],
    ['autumn (25 October 2026, 01:00 UTC)', '2026-10-26T10:00:00.000Z', '2026-10-24T22:30:00.000Z'],
  ])('across the %s change: boundaries at exactly 168 h and 24 h, the end excluded, the day is the UTC date (a JavaScript oracle on the same instants)', async (_name, nowIso, lateEveningIso) => {
    await madrid.query(`DELETE FROM fetches`);
    await madrid.query(`DELETE FROM counters`);
    const nowDate = new Date(nowIso);
    const at = (ms: number): string => new Date(nowDate.getTime() + ms).toISOString();
    const week = 7 * DAY;
    const inserted: { at: string; outcome: string }[] = [
      { at: at(-week - 30 * MINUTE), outcome: 'failed' }, // 168 h and 30 min ago: the previous week
      { at: at(-week), outcome: 'healthy' }, // exactly 168 h ago: this week (the start is inclusive); a calendar week under Madrid time starts an hour away on one side or the other
      { at: lateEveningIso, outcome: 'healthy' }, // a UTC day of its own, whatever Madrid says
      { at: at(-1000), outcome: 'failed' }, // one second before now
      { at: at(0), outcome: 'healthy' }, // exactly now: out (the end is exclusive)
      { at: at(-DAY - 30 * MINUTE), outcome: 'healthy' }, // 24 h 30 min ago: not in the last 24 h
      { at: at(-DAY), outcome: 'healthy' }, // exactly 24 h ago: in the last 24 h
    ];
    for (const row of inserted) await addFetchAt(madrid, 1, row.at, row.outcome, row.outcome === 'healthy' ? 200 : 503);
    const dayOf = (ms: number): string => at(ms).slice(0, 10);
    await addCounter(madrid, dayOf(-week - DAY), 'view', 'europe', 1); // the previous week
    await addCounter(madrid, dayOf(-3 * DAY), 'view', 'europe', 5); // this week
    await addCounter(madrid, nowIso.slice(0, 10), 'view', 'europe', 100); // the day in progress: not counted
    const loadedInput = await loadReportInput(madrid, { now: nowDate });
    const fetches = loaded(loadedInput.fetches);

    const startMs = nowDate.getTime() - week;
    const expected = new Map<string, number>();
    for (const row of inserted) {
      const ms = Date.parse(row.at);
      const window = ms >= startMs && ms < nowDate.getTime() ? 'current' : ms >= startMs - week && ms < startMs ? 'previous' : null;
      if (window === null) continue;
      const key = `${window} ${row.at.slice(0, 10)} ${row.outcome}`;
      expected.set(key, (expected.get(key) ?? 0) + 1);
    }
    const got = new Map<string, number>();
    for (const row of fetches.rows) got.set(`${row.window} ${row.day} ${row.outcome}`, (got.get(`${row.window} ${row.day} ${row.outcome}`) ?? 0) + row.n);
    expect(Object.fromEntries(got)).toEqual(Object.fromEntries(expected));
    expect(fetches.rows.filter((row) => row.window === 'previous').reduce((sum, row) => sum + row.n, 0)).toBe(1);
    expect(fetches.rows.filter((row) => row.window === 'current').reduce((sum, row) => sum + row.n, 0)).toBe(5);
    expect(got.get(`current ${lateEveningIso.slice(0, 10)} healthy`)).toBeGreaterThanOrEqual(1);

    const since = nowDate.getTime() - DAY;
    const healthy24 = inserted.filter((row) => row.outcome === 'healthy' && Date.parse(row.at) >= since && Date.parse(row.at) < nowDate.getTime()).length;
    expect(healthy24).toBeGreaterThanOrEqual(1);
    expect(fetches.healthyLast24h).toEqual([{ ats: 'greenhouse', healthy: healthy24 }]);

    expect(loaded(loadedInput.engagement).rows).toEqual([
      { window: 'current', kind: 'view', region: 'europe', n: 5, keys: 1 },
      { window: 'previous', kind: 'view', region: 'europe', n: 1, keys: 1 },
    ]);
    // the session of the caller is untouched
    expect((await madrid.query(`SHOW TimeZone`)).rows[0]?.TimeZone).toBe('Europe/Madrid');
  });

  test('a pinned week start moves the whole window: only the fetches of that week come back', async () => {
    await madrid.query(`DELETE FROM fetches`);
    await addFetchAt(madrid, 1, '2026-03-20T12:00:00.000Z', 'healthy', 200);
    await addFetchAt(madrid, 1, '2026-03-28T12:00:00.000Z', 'healthy', 200);
    await addFetchAt(madrid, 1, '2026-03-12T12:00:00.000Z', 'failed', 500);
    const pinned = await loadReportInput(madrid, { now: new Date('2026-03-30T10:00:00.000Z'), weekStart: new Date('2026-03-16T10:00:00.000Z') });
    expect(pinned.window).toMatchObject({ start: '2026-03-16T10:00:00.000Z', end: '2026-03-23T10:00:00.000Z', previousStart: '2026-03-09T10:00:00.000Z' });
    expect(loaded(pinned.fetches).rows).toEqual([
      { window: 'current', ats: 'greenhouse', day: '2026-03-20', outcome: 'healthy', httpStatus: 200, n: 1 },
      { window: 'previous', ats: 'greenhouse', day: '2026-03-12', outcome: 'failed', httpStatus: 500, n: 1 },
    ]);
  });
});

describe('a section that cannot be read is `error` and the others still render', () => {
  let db: TestDatabase;
  let session: pg.Client;
  beforeAll(async () => {
    db = await createTestDatabase();
    session = await db.connect();
    await migrateTo(session, 'latest');
    await addCompanyBoard(session, 1, { ats: 'greenhouse', tier: 'active' });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  });

  test('a bad column in the counters table and in the activation log: two error sections (SQLSTATE 42703), five good ones, and the transaction survives the first failure', async () => {
    await session.query(`ALTER TABLE counters RENAME COLUMN n TO n_renamed`);
    await session.query(`ALTER TABLE policy_activations RENAME COLUMN kind TO kind_renamed`);
    try {
      const now = new Date('2026-12-28T06:00:00.000Z');
      const built = await generateReport(session, { now });
      expect(built.engagement).toEqual({ status: 'error', code: '42703' });
      expect(built.policy).toEqual({ status: 'error', code: '42703' });
      for (const ok of [built.boards, built.fetches, built.postings, built.money, built.retention]) expect(ok.status).toBe('ok');
      const markdown = renderMarkdown(built);
      expect(markdown).toContain('error 42703');
      expect(markdown).toContain('## Money');
      expect(markdown).toContain('### Fetches');
      expect(built.needsHuman.find((item) => item.code === 'policy_activation_in_week')?.state).toBe('unchecked');
      // the session is usable and not left in a transaction
      expect((await session.query(`SELECT 1 AS one`)).rows[0]?.one).toBe(1);
      expect((await session.query(`SELECT txid_current_if_assigned() IS NULL AS clean`)).rows[0]?.clean).toBe(true);
    } finally {
      await session.query(`ALTER TABLE counters RENAME COLUMN n_renamed TO n`);
      await session.query(`ALTER TABLE policy_activations RENAME COLUMN kind_renamed TO kind`);
    }
    expect((await generateReport(session, { now: new Date('2026-12-28T06:00:00.000Z') })).engagement.status).toBe('ok');
  });

  test('a missing visibility settings row is an error of the boards section only', async () => {
    await session.query(`ALTER TABLE visibility_settings DISABLE TRIGGER USER`);
    const saved = (await session.query(`SELECT min_role_confidence, board_max_age::text AS age FROM visibility_settings`)).rows[0]!;
    await session.query(`DELETE FROM visibility_settings`);
    try {
      const built = await generateReport(session, { now: new Date('2026-12-28T06:00:00.000Z') });
      expect(built.boards).toEqual({ status: 'error', code: 'visibility_settings_missing' });
      expect(built.fetches.status).toBe('ok');
      expect(built.postings.status).toBe('ok');
    } finally {
      await session.query(`INSERT INTO visibility_settings (id, min_role_confidence, board_max_age) VALUES (true, $1, $2::interval)`, [saved.min_role_confidence, saved.age]);
      await session.query(`ALTER TABLE visibility_settings ENABLE TRIGGER USER`);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D20-1: "closed in the week and still closed"
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('closed in the week and still closed (D20-1)', () => {
  let db: TestDatabase;
  let session: pg.Client;
  const NOW = new Date('2026-12-28T06:00:00.000Z');
  const insert = (externalId: string) =>
    session.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, first_seen_at, last_seen_at) VALUES (1, $1, 'https://x.example/1', 'A role', $2, $3::timestamptz, $3::timestamptz) RETURNING id::int AS id`, [externalId, 'a'.repeat(64), iso(NOW, 60 * DAY)]).then((r) => Number(r.rows[0]?.id));
  const close = (id: number, at: string) => session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $2::timestamptz, desc_excerpt = NULL WHERE id = $1`, [id, at]);
  const reopen = (id: number) => session.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL, desc_excerpt = 'again' WHERE id = $1`, [id]);
  const closedFigures = async () => {
    const built = buildReport(await loadReportInput(session, { now: NOW }));
    return { report: built, figure: data(built.postings).closedStillClosed };
  };

  beforeAll(async () => {
    db = await createTestDatabase();
    session = await db.connect();
    await migrateTo(session, 'latest');
    await addCompanyBoard(session, 1, { ats: 'greenhouse', tier: 'active' });
  }, 120_000);
  afterAll(async () => {
    await db?.drop();
  });

  test('a posting closed and then reopened inside the week is NOT counted; the label says "still closed" and the page says why', async () => {
    const stays = await insert('stays-closed');
    await close(stays, iso(NOW, 2 * DAY));
    const flips = await insert('closed-then-reopened');
    await close(flips, iso(NOW, 3 * DAY));
    await reopen(flips);
    const { report, figure } = await closedFigures();
    expect(figure.current).toEqual({ state: 'ok', value: 1 });
    expect(figure.previous).toEqual({ state: 'ok', value: 0 });
    const markdown = renderMarkdown(report);
    expect(markdown).toContain('| Closed in the week and still closed | 1 | 0 | +1 |');
    expect(markdown).toContain('A posting that closed and then reopened is not counted, because no close event is stored');
    expect(markdown).not.toContain('Postings closed');
    expect(JSON.stringify(report)).toContain('closedStillClosed');
    expect(JSON.stringify(report)).not.toContain('"closed":');
  });

  test('closed, reopened, closed again: counted once, in the week of the LAST close only', async () => {
    const twice = await insert('closed-twice');
    await close(twice, iso(NOW, 10 * DAY)); // the previous week
    await reopen(twice);
    await close(twice, iso(NOW, 1 * DAY)); // this week
    const { figure } = await closedFigures();
    expect(figure.current).toEqual({ state: 'ok', value: 2 }); // the one that stayed closed, and this one
    expect(figure.previous).toEqual({ state: 'ok', value: 0 }); // the first close left no trace
    // and the other way round: last closed in the previous week
    await reopen(twice);
    await close(twice, iso(NOW, 9 * DAY));
    const later = await closedFigures();
    expect(later.figure.current).toEqual({ state: 'ok', value: 1 });
    expect(later.figure.previous).toEqual({ state: 'ok', value: 1 });
  });
});
