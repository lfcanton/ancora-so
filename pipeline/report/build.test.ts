// Row D20, part A: the pure builder on hand-made inputs. No database. Every section, every `unavailable` reason, the deltas with a missing previous week, the needs-a-human list.
import { describe, expect, test } from 'vitest';
import { buildReport, NO_COUNTERS, NO_COUNTERS_PREVIOUS, UNAVAILABLE } from './build.ts';
import { DB_SIZE_LIMIT_BYTES } from './constants.ts';
import type { RegionRow, Section, WeeklyReport } from './types.ts';
import { boards, deepFreeze, emptyInput, engagement, failedInput, fetches, input, money, NOW, quietInput, switchedOffInput, WINDOW } from './testing/inputs.ts';

const data = <T>(section: Section<T>): T => {
  if (section.status !== 'ok') throw new Error(`section failed: ${section.code}`);
  return section.data;
};
const regionsOf = (slot: { state: string; value?: readonly RegionRow[] }): readonly RegionRow[] => {
  if (slot.state !== 'ok' || slot.value === undefined) throw new Error('regions are unavailable');
  return slot.value;
};

/** Every number anywhere in the report is finite (no NaN, no Infinity from a division by zero). */
function numbers(value: unknown, path = ''): string[] {
  if (typeof value === 'number') return Number.isFinite(value) ? [] : [path];
  if (Array.isArray(value)) return value.flatMap((item, index) => numbers(item, `${path}[${index}]`));
  if (value !== null && typeof value === 'object') return Object.entries(value).flatMap(([key, child]) => numbers(child, `${path}.${key}`));
  return [];
}
/** Every `unavailable` slot of the report, with its path. */
function unavailable(value: unknown, path = ''): { path: string; reason: string }[] {
  if (Array.isArray(value)) return value.flatMap((item, index) => unavailable(item, `${path}[${index}]`));
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (record.state === 'unavailable' && typeof record.reason === 'string') return [{ path, reason: record.reason }];
    return Object.entries(record).flatMap(([key, child]) => unavailable(child, `${path}.${key}`));
  }
  return [];
}

describe('(a) views, clicks, alert interest', () => {
  const report = buildReport(input());
  const e = data(report.engagement);

  test('views, clicks, clicks per view and alert interest, with the previous week and the change', () => {
    expect(e.views).toEqual({ current: { state: 'ok', value: 1500 }, previous: { state: 'ok', value: 1000 }, delta: { state: 'ok', value: { abs: 500, pct: 50 } } });
    expect(e.clicks.current).toEqual({ state: 'ok', value: 90 });
    expect(e.clicksPerView.current).toEqual({ state: 'ok', value: 0.06 });
    expect(e.clicksPerView.previous).toEqual({ state: 'ok', value: 0.07 });
    expect(e.clicksPerView.delta).toEqual({ state: 'ok', value: { abs: -0.01, pct: -14.3 } });
    expect(e.alertInterest.current).toEqual({ state: 'ok', value: 12 });
    expect(e.alertFilters.current).toEqual({ state: 'ok', value: 5 });
    expect(e.counterDays).toEqual({ from: '2026-12-21', toExclusive: '2026-12-28' });
  });

  test('views by region: the biggest first, a region absent from a drained previous week is 0, never unavailable', () => {
    const rows = regionsOf(e.viewsByRegion);
    expect(rows.map((row) => row.region)).toEqual(['europe', 'north-america', 'asia']);
    expect(rows[1]?.views.previous).toEqual({ state: 'ok', value: 0 });
    expect(rows[2]?.views.current).toEqual({ state: 'ok', value: 0 });
  });

  test('click-outs by region is unavailable by design, with the reason', () => {
    expect(e.clicksByRegion.reason).toMatch(/keyed by posting/);
  });

  test('NO counters of a kind: the slot is unavailable with the D16 reason, never 0, and clicks per view is unavailable, never a division by zero', () => {
    const rows = engagement().rows.filter((row) => row.kind === 'view');
    const only = data(buildReport(input({ engagement: { ok: true, data: { rows, monthViews: null } } })).engagement);
    expect(only.clicks.current).toEqual({ state: 'unavailable', reason: NO_COUNTERS });
    expect(only.clicksPerView.current).toEqual({ state: 'unavailable', reason: NO_COUNTERS });
    expect(only.alertInterest.current.state).toBe('unavailable');
    const none = data(buildReport(emptyInput()).engagement);
    for (const metric of [none.views, none.clicks, none.clicksPerView, none.alertInterest, none.alertFilters]) {
      expect(metric.current).toEqual({ state: 'unavailable', reason: NO_COUNTERS });
      expect(metric.previous).toEqual({ state: 'unavailable', reason: NO_COUNTERS_PREVIOUS });
      expect(metric.delta.state).toBe('unavailable');
    }
    expect(none.viewsByRegion).toEqual({ state: 'unavailable', reason: NO_COUNTERS });
  });

  test('views counted but 0: clicks per view has no ratio (unavailable), not Infinity or NaN', () => {
    const zero = data(buildReport(input({ engagement: { ok: true, data: { rows: [{ window: 'current', kind: 'view', region: 'europe', n: 0, keys: 1 }, { window: 'current', kind: 'click', region: null, n: 3, keys: 1 }], monthViews: 0 } } })).engagement);
    expect(zero.views.current).toEqual({ state: 'ok', value: 0 });
    expect(zero.clicksPerView.current).toEqual({ state: 'unavailable', reason: 'no views in the week, so there is no ratio' });
    expect(zero.costPerView).toEqual({ state: 'unavailable', reason: 'no views in the last 30 complete UTC days, so there is no ratio' });
  });

  test('a missing previous week: the delta is unavailable with the previous-week reason, the current figure stays', () => {
    const rows = engagement().rows.filter((row) => row.window === 'current');
    const e2 = data(buildReport(input({ engagement: { ok: true, data: { rows, monthViews: 6000 } } })).engagement);
    expect(e2.views.current).toEqual({ state: 'ok', value: 1500 });
    expect(e2.views.previous).toEqual({ state: 'unavailable', reason: NO_COUNTERS_PREVIOUS });
    expect(e2.views.delta).toEqual({ state: 'unavailable', reason: NO_COUNTERS_PREVIOUS });
    const regions = regionsOf(e2.viewsByRegion);
    expect(regions[0]?.views.previous).toEqual({ state: 'unavailable', reason: NO_COUNTERS_PREVIOUS });
  });

  test('a previous value of 0 gives a delta with no percentage', () => {
    const rows = [...engagement().rows.filter((row) => row.window === 'current'), { window: 'previous' as const, kind: 'view', region: 'europe', n: 0, keys: 1 }];
    expect(data(buildReport(input({ engagement: { ok: true, data: { rows, monthViews: 1 } } })).engagement).views.delta).toEqual({ state: 'ok', value: { abs: 1500, pct: null } });
  });

  test('counter keys that are not region-shaped are folded into "other" and never printed', () => {
    const rows = [{ window: 'current' as const, kind: 'view', region: 'Not A Region! http://x.example/?q=1', n: 5, keys: 1 }, { window: 'current' as const, kind: 'view', region: 'europe', n: 7, keys: 1 }];
    const regions = regionsOf(data(buildReport(input({ engagement: { ok: true, data: { rows, monthViews: 12 } } })).engagement).viewsByRegion);
    expect(regions.map((row) => row.region)).toEqual(['europe', 'other']);
  });

  test('cost per view: a given monthly cost over the 30-day views; never a made-up cost', () => {
    expect(e.monthViews).toEqual({ state: 'ok', value: 6000 });
    expect(e.costPerView).toEqual({ state: 'ok', value: { eur: 0.000583, monthlyCostEur: 3.5, views: 6000 } });
    const withoutCost = data(buildReport(input({ monthlyCostEur: null })).engagement);
    expect(withoutCost.costPerView.state).toBe('unavailable');
    expect((withoutCost.costPerView as { reason: string }).reason).toMatch(/never makes one up/);
    expect(data(buildReport(emptyInput()).engagement).monthViews).toEqual({ state: 'unavailable', reason: 'no view counters in the last 30 complete UTC days (D16)' });
  });
});

describe('(b) ingest health', () => {
  const report = buildReport(input());

  test('boards by tier (all five tiers, a real 0 where there is none), the oldest healthy fetch of the ACTIVE boards per source', () => {
    const b = data(report.boards);
    expect(b.byTier).toEqual([{ tier: 'candidate', n: 12 }, { tier: 'watching', n: 120 }, { tier: 'active', n: 65 }, { tier: 'dormant', n: 300 }, { tier: 'gone', n: 3 }]);
    expect(b.total).toBe(500);
    expect(b.receipts).toEqual([
      { ats: 'greenhouse', activeBoards: 40, neverHealthy: 0, oldestHealthyAt: '2026-12-28T04:10:00.000Z', oldestAgeHours: 1.8 },
      { ats: 'lever', activeBoards: 25, neverHealthy: 1, oldestHealthyAt: '2026-12-28T01:30:00.000Z', oldestAgeHours: 4.5 },
    ]);
  });

  test('unreachable boards: totals by reason and age, the list with its reasons, the truncation flag', () => {
    const u = data(report.boards).unreachable;
    expect(u).toMatchObject({ gone: 3, robotsBlocked: 1, notFound: 0, failing: 1, over24h: 2, over7d: 1 });
    expect(u.list.map((row) => [row.boardId, row.reasons, row.ageHours])).toEqual([[17, ['failing'], 216], [21, ['robots-blocked'], 30], [90, ['gone'], 1200], [91, ['gone'], 1224], [92, ['gone'], 1248]]);
    expect(u.listTruncated).toBe(false);
    const many = boards();
    const capped = data(buildReport(input({ boards: { ok: true, data: { ...many, unreachable: [{ ...many.unreachable[0]!, total: 80 }] } } })).boards).unreachable;
    expect(capped.listTruncated).toBe(true);
  });

  test('overdue boards', () => {
    expect(data(report.boards).overdue).toEqual({ total: 2, afterHours: 8, byTier: [{ tier: 'active', n: 2, worstLateSeconds: 39_600, worstLateHours: 11 }] });
  });

  test('fetches per source and per UTC day, the 429 count by http_status, non-2xx statuses, the previous week', () => {
    const f = data(report.fetches);
    const greenhouse = f.perSource.find((row) => row.source === 'greenhouse')!;
    expect(greenhouse.current).toEqual({ healthy: 780, suspect: 1, failed: 10, notFound: 0, total: 791 });
    expect(greenhouse.previous).toEqual({ healthy: 700, suspect: 0, failed: 0, notFound: 0, total: 700 });
    expect(greenhouse.status429).toBe(4);
    expect(greenhouse.nonOk).toEqual({ '429': 4, '503': 6 });
    expect(greenhouse.healthyLast24h).toBe(24);
    const lever = f.perSource.find((row) => row.source === 'lever')!;
    expect(lever.current).toEqual({ healthy: 150, suspect: 0, failed: 3, notFound: 2, total: 155 });
    expect(lever.nonOk).toEqual({ '404': 2 });
    expect(f.total.total).toBe(946);
    expect(f.previousTotal.total).toBe(821);
    expect(f.perDay.map((day) => [day.day, day.partial])).toEqual([['2026-12-21', true], ['2026-12-22', false], ['2026-12-23', false], ['2026-12-24', false], ['2026-12-25', false], ['2026-12-26', false], ['2026-12-27', false], ['2026-12-28', true]]);
    expect(f.perDay[1]?.counts).toEqual({ healthy: 480, suspect: 0, failed: 6, notFound: 0, total: 486 });
    expect(f.perDay[4]?.counts.total).toBe(0);
  });

  test('a source that only has a healthy-in-24h row, and one with no healthy fetch, are still listed', () => {
    const f = data(buildReport(input({ fetches: { ok: true, data: { rows: [], healthyLast24h: [{ ats: 'ashby', healthy: 3 }] } } })).fetches);
    expect(f.perSource).toEqual([expect.objectContaining({ source: 'ashby', healthyLast24h: 3, current: { healthy: 0, suspect: 0, failed: 0, notFound: 0, total: 0 } })]);
  });

  test('postings: visible now, cards, first seen, closed and still closed; visible seven days ago and reopened are unavailable with their reasons', () => {
    const p = data(report.postings);
    expect(p).toMatchObject({ visibleNow: 640, cards: 590, visibleFirstSeenInWindow: 51 });
    expect(p.firstSeen).toEqual({ current: { state: 'ok', value: 88 }, previous: { state: 'ok', value: 130 }, delta: { state: 'ok', value: { abs: -42, pct: -32.3 } } });
    expect(p.closedStillClosed.delta).toEqual({ state: 'ok', value: { abs: 60, pct: null } });
    expect(p.visibleSevenDaysAgo.reason).toMatch(/not stored/);
    expect(p.reopened.reason).toMatch(/AC-F4/);
  });
});

describe('(c) money, (d) retention, policy', () => {
  test('the periods with their exposure, headroom per kind, the held uncertain attempts with their age, the stale sent count', () => {
    const m = data(buildReport(input()).money);
    expect(m.periods.map((p) => [p.period, p.exposureMicro])).toEqual([['2026-12', 1_310_000], ['2026-11', 410_000]]);
    expect(m.byKind.core?.headroomMicro).toBe(3_690_000);
    expect(m.holds).toMatchObject({ count: 2, amountMicro: 31_000, truncated: false });
    expect(m.holds.rows.map((row) => [row.attemptId.slice(0, 8), row.ageHours])).toEqual([['3f2c9a52', 50], ['9a0e8d44', 3]]);
    expect(m.staleSent).toEqual({ count: 1, amountMicro: 9_000 });
  });

  test('a hold list cut by the cap says so', () => {
    const base = money();
    expect(data(buildReport(input({ money: { ok: true, data: { ...base, holds: { ...base.holds, count: 30 } } } })).money).holds.truncated).toBe(true);
  });

  test('retention: sizes and the share of the database limit; rows purged is unavailable with the reason', () => {
    const r = data(buildReport(input()).retention);
    expect(r.database).toEqual({ bytes: 214_958_080, limitBytes: DB_SIZE_LIMIT_BYTES, pct: 20 });
    expect(r.biggest[0]?.name).toBe('postings');
    expect(r.growth.tables.find((t) => t.name === 'model_spend')?.estimatedRows).toBeNull();
    expect(r.rowsPurged.reason).toMatch(/D17/);
  });

  test('the static unavailable list names every row that supplies a missing figure', () => {
    const report = buildReport(input());
    expect(report.unavailable).toBe(UNAVAILABLE);
    expect(report.unavailable.map((item) => item.id)).toEqual(['actions_minutes', 'disabled_workflows', 'snapshot_publish', 'freshness_sample', 'coverage_measurement', 'rows_purged']);
    expect(report.unavailable.map((item) => item.reason).join(' ')).toMatch(/D17[\s\S]*D14b[\s\S]*D22[\s\S]*backlog 147/);
  });
});

describe('(f) needs a human', () => {
  test('a busy week: every question answered, attention first, with counts', () => {
    const items = buildReport(input({ policy: { ok: true, data: { activeVersion: 'rules-2', activeSince: '2026-12-25T00:00:00.000Z', activations: { current: [{ version: 'rules-2', previousVersion: 'rules-1', kind: 'activate', activatedAt: '2026-12-25T00:00:00.000Z' }], previousCount: 0 } } } })).needsHuman;
    expect(items.map((item) => [item.code, item.state, item.count])).toEqual([
      ['held_uncertain_spend', 'attention', 2],
      ['unreachable_boards_7d', 'attention', 1],
      ['unattributed_spend', 'attention', 1],
      ['policy_activation_in_week', 'attention', 1],
      ['overdue_boards', 'attention', 2],
      ['source_without_healthy_fetch_24h', 'ok', 0],
    ]);
    expect(items[0]?.text).toMatch(/\$0\.031 reserved/);
    expect(items[2]?.text).toMatch(/\$0\.02 in 2026-12/);
    expect(items[3]?.text).toMatch(/activate rules-1 to rules-2/);
  });

  test('a source with active boards and no healthy fetch in 24 h is named', () => {
    const f = fetches();
    const silent = buildReport(input({ fetches: { ok: true, data: { ...f, healthyLast24h: [{ ats: 'greenhouse', healthy: 24 }] } } })).needsHuman.find((item) => item.code === 'source_without_healthy_fetch_24h');
    expect(silent).toMatchObject({ state: 'attention', count: 1 });
    expect(silent?.text).toMatch(/lever/);
  });

  test('a source switched OFF (D27a): one attention line for it (since when, the reason as written, the open postings it hides), none for a source that is on, no "fine" line either; the other lines are the same as in the busy week', () => {
    const report = buildReport(switchedOffInput());
    const lines = report.needsHuman.filter((item) => item.code.startsWith('source_disabled'));
    expect(lines).toEqual([{ code: 'source_disabled:lever', state: 'attention', count: 41, text: expect.stringContaining('Source lever is switched off since 2026-12-27 08:30 UTC: an employer asked us to stop listing | their jobs.') }]);
    expect(lines[0]?.text).toContain('41 open postings on its boards');
    // the rest of the list is exactly the busy week's, in the same order, with the new line after the other attention lines
    const busy = buildReport(input()).needsHuman;
    expect(report.needsHuman.filter((item) => !item.code.startsWith('source_disabled'))).toEqual(busy);
    const attention = report.needsHuman.filter((item) => item.state === 'attention').map((item) => item.code);
    expect(attention.at(-1)).toBe('source_disabled:lever');
    expect(data(report.boards).switches.map((row) => [row.ats, row.enabled])).toEqual([['ashby', true], ['greenhouse', true], ['lever', false], ['workday', true]]);
  });

  test('a source switched OFF is a deliberate stop, not a silent source (row D27c): no "no healthy fetch" line for it, one for the same silence of a source that is on, and the one source line says how many boards are paused', () => {
    const silentWith = (source: ReturnType<typeof switchedOffInput>) =>
      buildReport({ ...source, fetches: { ok: true, data: { ...fetches(), healthyLast24h: [{ ats: 'greenhouse', healthy: 24 }] } } }).needsHuman;
    // lever has 25 active boards and no healthy fetch in 24 h: named while it is on, not named while it is off
    const on = silentWith(input());
    expect(on.find((item) => item.code === 'source_without_healthy_fetch_24h')).toMatchObject({ state: 'attention', count: 1, text: expect.stringContaining('lever') });
    const off = silentWith(switchedOffInput());
    expect(off.find((item) => item.code === 'source_without_healthy_fetch_24h')).toMatchObject({ state: 'ok', count: 0 });
    // the stop is still said once: lever's own line carries the boards it paused (25 active + 300 dormant; the gone board of another source is not its own)
    expect(off.filter((item) => item.code === 'source_disabled:lever')).toHaveLength(1);
    expect(off.find((item) => item.code === 'source_disabled:lever')?.text).toContain('Its boards are not fetched (325 boards paused) and its postings are hidden (41 open postings on its boards).');
    expect(data(buildReport(switchedOffInput()).boards).switches.find((row) => row.ats === 'lever')?.pausedBoards).toBe(325);
    // one board paused reads in the singular; a gone board is not a paused one
    const one = input({ boards: { ok: true, data: { ...boards(), tiers: [{ ats: 'lever', tier: 'active', n: 1, neverHealthy: 0, oldestHealthyAt: null }, { ats: 'lever', tier: 'gone', n: 9, neverHealthy: 0, oldestHealthyAt: null }], switches: [{ ats: 'lever', enabled: false, disabledAt: '2026-12-27T08:30:00.000Z', disabledReason: 'why', openPostings: 0 }] } } });
    expect(buildReport(one).needsHuman.find((item) => item.code === 'source_disabled:lever')?.text).toContain('(1 board paused)');
  });

  test('the fleet guard line and its table cell say "1 day", never "1 days" (row D27c)', () => {
    const held = (oldestAgeSeconds: number) => input({ boards: { ok: true, data: { ...boards(), fleetHolds: [{ ats: 'workday', boards: 1, oldestAgeSeconds }] } } });
    const line = (oldestAgeSeconds: number) => buildReport(held(oldestAgeSeconds)).needsHuman.find((item) => item.code === 'fleet_guard_hold:workday')?.text;
    expect(line(6 * 86_400)).toContain('ends in 1 day,');
    expect(line(6 * 86_400)).not.toContain('1 days');
    expect(line(54 * 3600)).toContain('ends in 4.8 days,');
    expect(line(8 * 86_400)).toContain('ends in 0 days,');
    expect(data(buildReport(held(6 * 86_400)).boards).fleetHolds[0]?.daysLeft).toBe(1);
  });

  test('every source on, or no ats_terms row at all: no source line and nothing else changes (the goldens do not move)', () => {
    for (const source of [input(), quietInput(), emptyInput()]) {
      expect(buildReport(source).needsHuman.filter((item) => item.code.startsWith('source_disabled'))).toEqual([]);
      expect(data(buildReport(source).boards).switches).toEqual([]);
    }
    const allOn = input({ boards: { ok: true, data: { ...boards(), switches: [{ ats: 'lever', enabled: true, disabledAt: null, disabledReason: null, openPostings: 0 }] } } });
    expect(buildReport(allOn).needsHuman).toEqual(buildReport(input()).needsHuman);
  });

  test('a boards section that failed leaves no source line (the questions it answers are already unchecked)', () => {
    expect(buildReport(failedInput()).needsHuman.filter((item) => item.code.startsWith('source_disabled'))).toEqual([]);
  });

  test('a quiet week: nothing needs a human, and every check says so', () => {
    const items = buildReport(quietInput()).needsHuman;
    expect(items.every((item) => item.state === 'ok')).toBe(true);
    expect(items).toHaveLength(6);
  });

  test('a section that failed leaves its questions UNCHECKED, never "fine"', () => {
    const items = buildReport(failedInput()).needsHuman;
    const byCode = Object.fromEntries(items.map((item) => [item.code, item]));
    expect(byCode.held_uncertain_spend?.state).toBe('unchecked');
    expect(byCode.unattributed_spend?.state).toBe('unchecked');
    expect(byCode.policy_activation_in_week?.state).toBe('unchecked');
    expect(byCode.held_uncertain_spend?.text).toMatch(/Could not check/);
    expect(items.slice(0, 3).every((item) => item.state === 'attention' || item.state === 'unchecked')).toBe(true);
    // the questions of the sections that did load are answered
    expect(byCode.unreachable_boards_7d?.state).toBe('attention');
  });
});

describe('truth rules', () => {
  test('a section whose query failed is `error: <code>` and every other section is built', () => {
    const report = buildReport(failedInput());
    expect(report.engagement).toEqual({ status: 'error', code: '42703' });
    expect(report.money).toEqual({ status: 'error', code: '57014' });
    expect(report.policy).toEqual({ status: 'error', code: 'connection_lost' });
    for (const ok of [report.boards, report.fetches, report.postings, report.retention]) expect(ok.status).toBe('ok');
  });

  test('every section failing still builds a report', () => {
    const every = buildReport(input({ engagement: { ok: false, code: 'a' }, boards: { ok: false, code: 'b' }, fetches: { ok: false, code: 'c' }, postings: { ok: false, code: 'd' }, money: { ok: false, code: 'e' }, retention: { ok: false, code: 'f' }, policy: { ok: false, code: 'g' } }));
    expect([every.engagement, every.boards, every.fetches, every.postings, every.money, every.retention, every.policy].every((section) => section.status === 'error')).toBe(true);
    expect(every.needsHuman.every((item) => item.state === 'unchecked')).toBe(true);
  });

  test('no NaN or Infinity anywhere, on a full, an empty and a failed input', () => {
    for (const source of [input(), emptyInput(), failedInput(), quietInput()]) expect(numbers(buildReport(source))).toEqual([]);
  });

  test('the builder is a pure function: it changes nothing in its input, and equal inputs give equal reports', () => {
    const frozen = deepFreeze(input());
    const first = buildReport(frozen);
    expect(buildReport(input())).toEqual(first);
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);
    expect(first.window).toBe(WINDOW);
    expect(first.window.now).toBe(NOW.toISOString());
  });

  test('the report carries no URL, no query string and no hash', () => {
    const json = JSON.stringify(buildReport(input()));
    expect(json).not.toMatch(/https?:\/\//);
    expect(json).not.toMatch(/\?[a-z]+=/);
    expect(json).not.toMatch(/[0-9a-f]{32,}/);
  });

  test('every `unavailable` slot has a non-empty reason', () => {
    for (const source of [input(), emptyInput()]) {
      const slots = unavailable(buildReport(source));
      expect(slots.length).toBeGreaterThan(0);
      for (const slot of slots) expect(slot.reason.length, slot.path).toBeGreaterThan(10);
    }
  });

  test('the report is typed as built: version 1 and the window of the input', () => {
    const report: WeeklyReport = buildReport(input());
    expect(report.version).toBe(1);
    expect(report.window).toEqual(WINDOW);
  });
});


describe('converging boards (row D27d)', () => {
  const withConverging = (converging: readonly { ats: string; boards: number; stalled: number; owed: number; owedUnknown: number }[]) => buildReport(input({ boards: { ok: true, data: { ...boards(), converging } } }));
  const lines = (report: ReturnType<typeof buildReport>) => report.needsHuman.filter((item) => item.code.startsWith('converging_stalled:'));

  test('converging boards are not an outage: no needs-a-human line while none is stalled, and the rows are sorted by source', () => {
    const report = withConverging([
      { ats: 'workday', boards: 3, stalled: 0, owed: 900, owedUnknown: 0 },
      { ats: 'greenhouse', boards: 1, stalled: 0, owed: 10, owedUnknown: 0 },
    ]);
    expect(lines(report)).toEqual([]);
    if (report.boards.status !== 'ok') throw new Error('boards');
    expect(report.boards.data.converging.map((row) => row.ats)).toEqual(['greenhouse', 'workday']);
  });

  test('a stalled board is ONE attention line per source, with its count; no line for the sources that only converge', () => {
    const report = withConverging([
      { ats: 'workday', boards: 3, stalled: 2, owed: 900, owedUnknown: 1 },
      { ats: 'greenhouse', boards: 4, stalled: 1, owed: 10, owedUnknown: 0 },
      { ats: 'workable', boards: 1, stalled: 0, owed: 10, owedUnknown: 0 },
    ]);
    expect(lines(report).map((item) => [item.code, item.state, item.count])).toEqual([['converging_stalled:greenhouse', 'attention', 1], ['converging_stalled:workday', 'attention', 2]]);
    expect(lines(report)[0]?.text).toContain('Source greenhouse: 1 board is fetched a slice at a time and made no progress');
  });

  test('a report with no converging board is exactly the report it was (the rest does not move)', () => {
    const without = buildReport(input());
    const empty = withConverging([]);
    expect(empty).toEqual(without);
  });
});
