/**
 * The pure builder of the weekly report (row D20, AC-M4, AC-P5, architecture §6): `buildReport(input)` derives every figure from what the query layer read, and nothing else.
 * No I/O, no clock (the instant of the report is `input.window.now`), no environment, no randomness.
 *
 * Truth rules (principle 1): a figure is a number the tables gave or an `unavailable` slot with its reason, never a zero made up; a ratio with no denominator is `unavailable`, never a
 * division by zero; a section whose query failed is `error: <code>` and the other sections still render; a question whose section failed is `unchecked` in the "needs a human" list,
 * never read as "fine".
 */
import { MAX_SAMPLE_AGE_MS } from '../freshness/types.ts';
import { summarise } from '../freshness/summary.ts';
import { parseFreshnessResult } from '../freshness/validate.ts';
import {
  BLOB_ADVANCED_ALLOWANCE,
  BLOB_LINES,
  BLOB_SIMPLE_PER_DAY,
  BLOB_WINDOW_MS,
  DAY_MS,
  DB_SIZE_LIMIT_BYTES,
  DEGRADED_NOT_RECORDED,
  FLEET_HOLD_MAX_MS,
  HOUR_MS,
  MONTHLY_CHECKLIST,
  NO_BLOBGET,
  NO_BLOBS,
  NO_BLOB_CALLS,
  NO_GENERATIONS,
  REPORT_VERSION,
  SKIPPED_NOT_RECORDED,
  TIERS,
} from './constants.ts';
import type {
  BoardsRaw,
  BoardsReport,
  CounterRow,
  Delta,
  DayFetchRow,
  EngagementRaw,
  EngagementReport,
  FreshnessInput,
  FreshnessReport,
  FetchesRaw,
  FetchesReport,
  Loaded,
  Metric,
  MoneyRaw,
  MoneyReport,
  NeedsHumanItem,
  PolicyRaw,
  PolicyReport,
  PublicationRaw,
  PublicationReport,
  PostingsRaw,
  PostingsReport,
  RegionRow,
  ReportInput,
  RetentionRaw,
  RetentionReport,
  Section,
  Slot,
  SourceFetchRow,
  Unavailable,
  UnavailableItem,
  WeeklyReport,
} from './types.ts';

const ok = <T>(value: T): Slot<T> => ({ state: 'ok', value });
const na = (reason: string): Unavailable => ({ state: 'unavailable', reason });

const round = (value: number, decimals: number): number => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};
const hours = (seconds: number): number => round(seconds / 3600, 1);

function section<Raw, Out>(loaded: Loaded<Raw>, build: (raw: Raw) => Out): Section<Out> {
  return loaded.ok ? { status: 'ok', data: build(loaded.data) } : { status: 'error', code: loaded.code };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Metrics: a figure, the previous week, their difference
// ---------------------------------------------------------------------------------------------------------------------------------------

function delta(current: Slot<number>, previous: Slot<number>, decimals: number): Slot<Delta> {
  if (current.state !== 'ok') return na(current.reason);
  if (previous.state !== 'ok') return na(previous.reason);
  const abs = round(current.value - previous.value, decimals);
  return ok({ abs, pct: previous.value === 0 ? null : round(((current.value - previous.value) / previous.value) * 100, 1) });
}
const metric = (current: Slot<number>, previous: Slot<number>, decimals = 0): Metric => ({ current, previous, delta: delta(current, previous, decimals) });

// ---------------------------------------------------------------------------------------------------------------------------------------
// (a) Views, clicks, alert interest
// ---------------------------------------------------------------------------------------------------------------------------------------

export const NO_COUNTERS = 'no drained counters yet (D16)';
export const NO_COUNTERS_PREVIOUS = 'no drained counters in the previous week (D16)';

const REGION_PATTERN = /^[a-z0-9_-]{1,32}$/;

/** The rows of one kind in one window: `null` when there are none (the table has not been drained for it: never a zero). */
function ofKind(rows: readonly CounterRow[], window: 'current' | 'previous', kind: string): { readonly n: number; readonly keys: number } | null {
  const own = rows.filter((row) => row.window === window && row.kind === kind);
  if (own.length === 0) return null;
  return { n: own.reduce((sum, row) => sum + row.n, 0), keys: own.reduce((sum, row) => sum + row.keys, 0) };
}
const slotOf = (found: { readonly n: number; readonly keys: number } | null, pick: 'n' | 'keys', window: 'current' | 'previous'): Slot<number> =>
  found === null ? na(window === 'current' ? NO_COUNTERS : NO_COUNTERS_PREVIOUS) : ok(found[pick]);

function ratio(clicks: Slot<number>, views: Slot<number>): Slot<number> {
  if (views.state !== 'ok') return na(views.reason);
  if (clicks.state !== 'ok') return na(clicks.reason);
  if (views.value === 0) return na('no views in the week, so there is no ratio');
  return ok(round(clicks.value / views.value, 4));
}

function buildEngagement(raw: EngagementRaw, input: ReportInput): EngagementReport {
  const { window } = input;
  const pair = (kind: string, pick: 'n' | 'keys'): Metric => metric(slotOf(ofKind(raw.rows, 'current', kind), pick, 'current'), slotOf(ofKind(raw.rows, 'previous', kind), pick, 'previous'));
  const views = pair('view', 'n');
  const clicks = pair('click', 'n');
  const clicksPerView = metric(ratio(clicks.current, views.current), ratio(clicks.previous, views.previous), 4);

  const regionRows = (windowName: 'current' | 'previous'): Map<string, number> => {
    const byRegion = new Map<string, number>();
    for (const row of raw.rows) {
      if (row.window !== windowName || row.kind !== 'view') continue;
      const region = row.region !== null && REGION_PATTERN.test(row.region) ? row.region : 'other';
      byRegion.set(region, (byRegion.get(region) ?? 0) + row.n);
    }
    return byRegion;
  };
  const currentRegions = regionRows('current');
  const previousRegions = regionRows('previous');
  let viewsByRegion: Slot<readonly RegionRow[]>;
  if (currentRegions.size === 0) viewsByRegion = na(NO_COUNTERS);
  else {
    const regions = [...new Set([...currentRegions.keys(), ...previousRegions.keys()])];
    const rows = regions
      .map((region): RegionRow => ({
        region,
        // A region with no key in a window that was drained for views had no view counted: the counters only hold keys that were incremented.
        views: metric(ok(currentRegions.get(region) ?? 0), previousRegions.size === 0 ? na(NO_COUNTERS_PREVIOUS) : ok(previousRegions.get(region) ?? 0)),
      }))
      .sort((a, b) => (b.views.current.state === 'ok' ? b.views.current.value : 0) - (a.views.current.state === 'ok' ? a.views.current.value : 0) || a.region.localeCompare(b.region));
    viewsByRegion = ok(rows);
  }

  const monthViews: Slot<number> = raw.monthViews === null ? na('no view counters in the last 30 complete UTC days (D16)') : ok(raw.monthViews);
  let costPerView: EngagementReport['costPerView'];
  if (input.monthlyCostEur === null) costPerView = na('no monthly cost estimate was given (REPORT_MONTHLY_COST_EUR); the report never makes one up');
  else if (monthViews.state !== 'ok') costPerView = na(monthViews.reason);
  else if (monthViews.value === 0) costPerView = na('no views in the last 30 complete UTC days, so there is no ratio');
  else costPerView = ok({ eur: round(input.monthlyCostEur / monthViews.value, 6), monthlyCostEur: input.monthlyCostEur, views: monthViews.value });

  return {
    counterDays: { from: window.counterFrom, toExclusive: window.counterTo },
    views,
    clicks,
    clicksPerView,
    alertInterest: pair('alert', 'n'),
    alertFilters: pair('alert', 'keys'),
    viewsByRegion,
    clicksByRegion: na('click counters are keyed by posting, not by region (architecture §6), so there is no per-region click figure'),
    monthViews,
    costPerView,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (b) Ingest health
// ---------------------------------------------------------------------------------------------------------------------------------------

function buildBoards(raw: BoardsRaw, nowMs: number): BoardsReport {
  const byTier = TIERS.map((tier) => ({ tier, n: raw.tiers.filter((row) => row.tier === tier).reduce((sum, row) => sum + row.n, 0) }));
  const active = raw.tiers.filter((row) => row.tier === 'active');
  const sources = [...new Set(active.map((row) => row.ats))].sort();
  const receipts = sources.map((ats) => {
    const own = active.filter((row) => row.ats === ats);
    const times = own.flatMap((row) => (row.oldestHealthyAt === null ? [] : [Date.parse(row.oldestHealthyAt)]));
    const oldest = times.length === 0 ? null : Math.min(...times);
    return {
      ats,
      activeBoards: own.reduce((sum, row) => sum + row.n, 0),
      neverHealthy: own.reduce((sum, row) => sum + row.neverHealthy, 0),
      oldestHealthyAt: oldest === null ? null : new Date(oldest).toISOString(),
      oldestAgeHours: oldest === null ? null : round((nowMs - oldest) / HOUR_MS, 1),
    };
  });
  const sum = (pick: (row: BoardsRaw['unreachable'][number]) => number): number => raw.unreachable.reduce((total, row) => total + pick(row), 0);
  const listed = raw.unreachableList.map((row) => ({
    ...row,
    ageHours: hours(row.ageSeconds),
    reasons: [row.tier === 'gone' ? 'gone' : null, row.robotsBlocked && row.tier !== 'gone' ? 'robots-blocked' : null, row.notFoundCount > 0 && row.tier !== 'gone' ? 'not_found' : null, row.consecutiveFailures > 0 && row.tier !== 'gone' ? 'failing' : null].filter((reason): reason is string => reason !== null),
  }));
  return {
    total: byTier.reduce((total, row) => total + row.n, 0),
    byTier,
    receipts,
    unreachable: {
      gone: sum((row) => row.gone),
      robotsBlocked: sum((row) => row.robotsBlocked),
      notFound: sum((row) => row.notFound),
      failing: sum((row) => row.failing),
      over24h: sum((row) => row.over24h),
      over7d: sum((row) => row.over7d),
      perSource: [...raw.unreachable].sort((a, b) => a.ats.localeCompare(b.ats)),
      list: listed,
      listTruncated: sum((row) => row.total) > listed.length,
    },
    overdue: {
      total: raw.overdue.reduce((total, row) => total + row.n, 0),
      afterHours: hours(raw.overdueAfterSeconds),
      byTier: raw.overdue.map((row) => ({ ...row, worstLateHours: hours(row.worstLateSeconds) })),
    },
    // `pausedBoards`: the boards of the source that are not `gone` (a gone board was stopped before the switch); read from the tier counts, so no statement is added.
    switches: [...raw.switches].sort((a, b) => a.ats.localeCompare(b.ats)).map((row) => ({ ...row, pausedBoards: raw.tiers.filter((tier) => tier.ats === row.ats && tier.tier !== 'gone').reduce((total, tier) => total + tier.n, 0) })),
    fleetHolds: [...raw.fleetHolds]
      .sort((a, b) => a.ats.localeCompare(b.ats))
      .map((row) => ({ ...row, oldestAgeHours: hours(row.oldestAgeSeconds), daysLeft: Math.max(0, round((FLEET_HOLD_MAX_MS / 1000 - row.oldestAgeSeconds) / 86_400, 1)) })),
    goneRecent: [...raw.goneRecent].sort((a, b) => a.ats.localeCompare(b.ats)),
    converging: [...raw.converging].sort((a, b) => a.ats.localeCompare(b.ats)),
  };
}

const emptyCounts = (): { healthy: number; suspect: number; failed: number; notFound: number; total: number } => ({ healthy: 0, suspect: 0, failed: 0, notFound: 0, total: 0 });
function addOutcome(counts: ReturnType<typeof emptyCounts>, outcome: string, n: number): void {
  if (outcome === 'healthy') counts.healthy += n;
  else if (outcome === 'suspect') counts.suspect += n;
  else if (outcome === 'failed') counts.failed += n;
  else if (outcome === 'not_found') counts.notFound += n;
  else return; // the table's check constraint admits four outcomes; anything else is not counted as one of them or in the total
  counts.total += n;
}

/** The UTC dates a window `[start, end)` touches, first to last. */
function datesOf(startMs: number, endMs: number): string[] {
  const out: string[] = [];
  for (let day = Math.floor(startMs / DAY_MS) * DAY_MS; day < endMs; day += DAY_MS) out.push(new Date(day).toISOString().slice(0, 10));
  return out;
}

function buildFetches(raw: FetchesRaw, input: ReportInput): FetchesReport {
  const startMs = Date.parse(input.window.start);
  const endMs = Date.parse(input.window.end);
  const sources = [...new Set([...raw.rows.map((row) => row.ats), ...raw.healthyLast24h.map((row) => row.ats)])].sort();
  const total = emptyCounts();
  const previousTotal = emptyCounts();
  const perSource = sources.map((source): SourceFetchRow => {
    const current = emptyCounts();
    const previous = emptyCounts();
    const nonOk: Record<string, number> = {};
    for (const row of raw.rows) {
      if (row.ats !== source) continue;
      const counts = row.window === 'current' ? current : previous;
      addOutcome(counts, row.outcome, row.n);
      addOutcome(row.window === 'current' ? total : previousTotal, row.outcome, row.n);
      if (row.window === 'current' && row.httpStatus !== null && (row.httpStatus < 200 || row.httpStatus > 299)) nonOk[String(row.httpStatus)] = (nonOk[String(row.httpStatus)] ?? 0) + row.n;
    }
    return { source, current, previous, status429: nonOk['429'] ?? 0, nonOk, healthyLast24h: raw.healthyLast24h.find((row) => row.ats === source)?.healthy ?? 0 };
  });
  const perDay = datesOf(startMs, endMs).map((day): DayFetchRow => {
    const counts = emptyCounts();
    for (const row of raw.rows) if (row.window === 'current' && row.day === day) addOutcome(counts, row.outcome, row.n);
    const dayStart = Date.parse(`${day}T00:00:00.000Z`);
    return { day, partial: dayStart < startMs || dayStart + DAY_MS > endMs, counts };
  });
  return { perSource, perDay, total, previousTotal };
}

function buildPostings(raw: PostingsRaw): PostingsReport {
  return {
    visibleNow: raw.visible,
    cards: raw.cards,
    visibleFirstSeenInWindow: raw.visibleFirstSeenInWindow,
    visibleSevenDaysAgo: na('visibility is not stored: the view is the current state only, so a count "as of seven days ago" would be today\'s postings under an older clock; the generation health records (D14b) will carry it'),
    firstSeen: metric(ok(raw.firstSeen.current), ok(raw.firstSeen.previous)),
    closedStillClosed: metric(ok(raw.closedStillClosed.current), ok(raw.closedStillClosed.previous)),
    reopened: na('no reopening is stored: it is logged in the ingest run summary only (AC-F4), shown in the ingest job summary for 90 days (D17); it is not in the report artifact'),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (c) Money, (d) retention, policy
// ---------------------------------------------------------------------------------------------------------------------------------------

function buildMoney(raw: MoneyRaw): MoneyReport {
  return {
    currentPeriod: raw.currentPeriod,
    periods: [...raw.periods].sort((a, b) => b.period.localeCompare(a.period)).map((row) => ({ ...row, exposureMicro: row.billedMicro + row.reservedMicro + row.unattributedMicro })),
    byKind: raw.byKind,
    caps: raw.caps,
    uncertainCount: raw.uncertainCount,
    holds: { count: raw.holds.count, amountMicro: raw.holds.amountMicro, rows: raw.holds.rows.map((row) => ({ ...row, ageHours: hours(row.ageSeconds) })), truncated: raw.holds.count > raw.holds.rows.length },
    staleSent: raw.staleSent,
  };
}

function buildRetention(raw: RetentionRaw): RetentionReport {
  return {
    growth: raw.growth,
    biggest: raw.biggest,
    database: { bytes: raw.databaseBytes, limitBytes: DB_SIZE_LIMIT_BYTES, pct: round((raw.databaseBytes / DB_SIZE_LIMIT_BYTES) * 100, 1) },
    rowsPurged: na('rows purged are stored nowhere: the purge prints its summary to its job summary only (D17); the report artifact does not include it'),
  };
}

function buildPolicy(raw: PolicyRaw): PolicyReport {
  return { activeVersion: raw.activeVersion, activeSince: raw.activeSince, activationsThisWeek: raw.activations.current, activationsPreviousWeek: raw.activations.previousCount };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (f) Needs a human
// ---------------------------------------------------------------------------------------------------------------------------------------

const usd = (micro: number): string => `$${round(micro / 1_000_000, 6)}`;
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;
/** Days with a correct singular: `1 day`, `4.8 days`, `0 days` (row D27c). */
export const fmtDays = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;

function needsHuman(report: Omit<WeeklyReport, 'needsHuman'>): NeedsHumanItem[] {
  const items: NeedsHumanItem[] = [];
  const unchecked = (code: string, text: string, names: readonly string[]): NeedsHumanItem => ({ code, state: 'unchecked', text: `Could not check: ${text} (${names.join(', ')} could not be read).`, count: null });

  const money = report.money;
  if (money.status === 'ok') {
    const holds = money.data.holds;
    items.push(
      holds.count > 0
        ? { code: 'held_uncertain_spend', state: 'attention', count: holds.count, text: `${plural(holds.count, 'uncertain model-call hold', 'uncertain model-call holds')} older than 1 h ${holds.count === 1 ? 'keeps' : 'keep'} ${usd(holds.amountMicro)} reserved. An operator releases each one against the provider console (releaseHold, J122); the list is in the Money section.` }
        : { code: 'held_uncertain_spend', state: 'ok', count: 0, text: 'No uncertain model-call hold older than 1 h.' },
    );
  } else items.push(unchecked('held_uncertain_spend', 'uncertain model-call holds', ['Money']));

  if (report.boards.status === 'ok') {
    const n = report.boards.data.unreachable.over7d;
    items.push(
      n > 0
        ? { code: 'unreachable_boards_7d', state: 'attention', count: n, text: `${plural(n, 'board', 'boards')} ${n === 1 ? 'is' : 'are'} failing, not found or blocked by robots.txt and ${n === 1 ? 'has' : 'have'} had no healthy fetch for more than 7 days (gone boards are not counted here).` }
        : { code: 'unreachable_boards_7d', state: 'ok', count: 0, text: 'No failing, not-found or blocked board has been without a healthy fetch for more than 7 days.' },
    );
  } else items.push(unchecked('unreachable_boards_7d', 'boards unreachable for more than 7 days', ['Boards']));

  if (report.boards.status === 'ok' && report.fetches.status === 'ok') {
    const fetches = report.fetches.data;
    // A source that is switched OFF (row D27a) is a deliberate stop, with its own line below: it is not "silent" (row D27c).
    const off = new Set(report.boards.data.switches.filter((row) => !row.enabled).map((row) => row.ats));
    const silent = report.boards.data.receipts.filter((receipt) => !off.has(receipt.ats) && receipt.activeBoards > 0 && (fetches.perSource.find((row) => row.source === receipt.ats)?.healthyLast24h ?? 0) === 0).map((receipt) => receipt.ats);
    items.push(
      silent.length > 0
        ? { code: 'source_without_healthy_fetch_24h', state: 'attention', count: silent.length, text: `${plural(silent.length, 'source', 'sources')} with active boards had no healthy fetch in the last 24 h: ${silent.join(', ')}.` }
        : { code: 'source_without_healthy_fetch_24h', state: 'ok', count: 0, text: 'Every source with active boards had a healthy fetch in the last 24 h.' },
    );
  } else items.push(unchecked('source_without_healthy_fetch_24h', 'sources without a healthy fetch in 24 h', [report.boards.status === 'error' ? 'Boards' : null, report.fetches.status === 'error' ? 'Fetches' : null].filter((name): name is string => name !== null)));

  if (money.status === 'ok') {
    const own = money.data.periods.filter((period) => period.unattributedMicro > 0);
    items.push(
      own.length > 0
        ? { code: 'unattributed_spend', state: 'attention', count: own.length, text: `Unattributed model spend is booked: ${own.map((period) => `${usd(period.unattributedMicro)} in ${period.period}`).join(', ')}. It counts against the caps; a human reconciles it with the provider console.` }
        : { code: 'unattributed_spend', state: 'ok', count: 0, text: 'No unattributed model spend in this or the previous period.' },
    );
  } else items.push(unchecked('unattributed_spend', 'unattributed model spend', ['Money']));

  if (report.policy.status === 'ok') {
    const own = report.policy.data.activationsThisWeek;
    items.push(
      own.length > 0
        ? { code: 'policy_activation_in_week', state: 'attention', count: own.length, text: `The active classification version changed ${own.length === 1 ? 'once' : `${own.length} times`} this week: ${own.map((row) => `${row.kind} ${row.previousVersion} to ${row.version}`).join('; ')}.` }
        : { code: 'policy_activation_in_week', state: 'ok', count: 0, text: 'The active classification version did not change this week.' },
    );
  } else items.push(unchecked('policy_activation_in_week', 'policy activations', ['Policy']));

  if (report.boards.status === 'ok') {
    const overdue = report.boards.data.overdue;
    items.push(
      overdue.total > 0
        ? { code: 'overdue_boards', state: 'attention', count: overdue.total, text: `${plural(overdue.total, 'board', 'boards')} ${overdue.total === 1 ? 'is' : 'are'} more than ${overdue.afterHours} h past their due time (${overdue.byTier.map((row) => `${row.n} ${row.tier}, worst ${row.worstLateHours} h late`).join('; ')}).` }
        : { code: 'overdue_boards', state: 'ok', count: 0, text: `No board is more than ${overdue.afterHours} h past its due time.` },
    );
  } else items.push(unchecked('overdue_boards', 'overdue boards', ['Boards']));

  // Row D27a: one line per source that is switched OFF (none when every source is on: the list has no "ok" line for it).
  if (report.boards.status === 'ok') {
    for (const row of report.boards.data.switches) {
      if (row.enabled) continue;
      const since = row.disabledAt === null ? 'an unknown time' : `${row.disabledAt.slice(0, 10)} ${row.disabledAt.slice(11, 16)} UTC`;
      items.push({ code: `source_disabled:${row.ats}`, state: 'attention', count: row.openPostings, text: `Source ${row.ats} is switched off since ${since}: ${row.disabledReason ?? 'no reason recorded'}. Its boards are not fetched (${plural(row.pausedBoards, 'board', 'boards')} paused) and its postings are hidden (${plural(row.openPostings, 'open posting', 'open postings')} on its boards).` });
    }
  }

  // Row D27b: one line per source with a board held by the fleet guard, and one per source with boards that went `gone` in the last 7 days (none when there are none: no "ok" line).
  if (report.boards.status === 'ok') {
    for (const row of report.boards.data.fleetHolds) {
      items.push({
        code: `fleet_guard_hold:${row.ats}`,
        state: 'attention',
        count: row.boards,
        text: `Source ${row.ats}: ${plural(row.boards, 'board', 'boards')} held by the fleet guard (a quarter of the source answered "not found", so ${row.boards === 1 ? 'it was' : 'they were'} not made gone). The oldest hold is ${row.oldestAgeHours} h old and ends in ${fmtDays(row.daysLeft)}, after which the board goes gone anyway. Check whether the vendor moved its API path.`,
      });
    }
    for (const row of report.boards.data.goneRecent) {
      items.push({
        code: `source_boards_gone_7d:${row.ats}`,
        state: 'attention',
        count: row.n,
        text: `Source ${row.ats}: ${plural(row.n, 'board', 'boards')} went gone in the last 7 days. A board that was gone by mistake comes back with \`npm run board -- reinstate\`.`,
      });
    }
  }

  // Row D27d: a converging board is NOT an outage (it shows on its own line in the Boards section); one source line per source whose converging boards are STALLED (at least two capped runs in a day and the latest two both made no progress, backlog 257 j) needs a human.
  if (report.boards.status === 'ok') {
    for (const row of report.boards.data.converging) {
      if (row.stalled === 0) continue;
      items.push({
        code: `converging_stalled:${row.ats}`,
        state: 'attention',
        count: row.stalled,
        text: `Source ${row.ats}: ${plural(row.stalled, 'board', 'boards')} ${row.stalled === 1 ? 'is' : 'are'} fetched a slice at a time and made no progress (neither of their latest two capped runs made progress: each added nothing, or its details still owed and postings kept did not move from the run before). A host that states a long Crawl-delay, a list that does not fit a shard, or a slow tenant can do this.`,
      });
    }
  }

  const order = { attention: 0, unchecked: 1, ok: 2 } as const;
  return items.map((item, index) => ({ item, index })).sort((a, b) => order[a.item.state] - order[b.item.state] || a.index - b.index).map(({ item }) => item);
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (e) Unavailable slots
// ---------------------------------------------------------------------------------------------------------------------------------------

export const UNAVAILABLE: readonly UnavailableItem[] = [
  { id: 'actions_minutes', label: 'GitHub Actions minutes used', reason: 'needs the GitHub API (a network call and a token), which the D17 workflow does not call' },
  { id: 'disabled_workflows', label: 'Disabled workflows', reason: 'needs the GitHub API (a network call and a token), which the D17 workflow does not call' },
  { id: 'snapshot_publish', label: 'Snapshot generation and last publish', reason: 'the publish and the served pointer are row D14b; nothing is published yet' },
  { id: 'freshness_sample', label: 'Automated freshness sample (AC-F5)', reason: 'the sampler is row D22' },
  { id: 'coverage_measurement', label: 'Coverage measurement', reason: 'the method is not defined yet (backlog 147)' },
  { id: 'rows_purged', label: 'Rows purged by the weekly purge', reason: 'the purge prints its summary to its job summary only (D17); the report artifact does not include it' },
];

// ---------------------------------------------------------------------------------------------------------------------------------------
// (g) The Blob publication (row D14b-4, AC-PUB-22): every figure a table gave or `unavailable` with its reason, never a made-up zero
// ---------------------------------------------------------------------------------------------------------------------------------------

export function buildPublication(raw: PublicationRaw, window: ReportInput['window']): PublicationReport {
  const hasCalls = raw.firstCallAt !== null;
  const advanced = raw.windowByOp.put + raw.windowByOp.list;
  const windowSlot: PublicationReport['window'] = hasCalls
    ? ok({
        advanced,
        allowance: BLOB_ADVANCED_ALLOWANCE,
        byOp: { put: raw.windowByOp.put, list: raw.windowByOp.list },
        // `del` is NOT an advanced operation (S2b): it is shown beside, never added
        deletes: raw.windowByOp.del,
        failedCalls: raw.failedCalls,
        alert: advanced > BLOB_LINES.alert,
        degraded: advanced > BLOB_LINES.degrade,
        hardCap: BLOB_LINES.hardCap,
      })
    : na(NO_BLOB_CALLS);

  // Projection: the week's calls, per op, scaled from the days the data covers (at most 7) to a 31-day window.
  const firstMs = raw.firstCallAt === null ? null : Date.parse(raw.firstCallAt);
  const weekStartMs = Date.parse(window.start);
  const weekEndMs = Date.parse(window.end);
  let projection: PublicationReport['projection'];
  if (firstMs === null) projection = na(NO_BLOB_CALLS);
  else if (firstMs >= weekEndMs) projection = na('the first Blob call is after this week: there is no week of data to project from');
  else {
    const days = Math.min(7, Math.max(1, Math.ceil((weekEndMs - Math.max(firstMs, weekStartMs)) / DAY_MS)));
    const scale = BLOB_WINDOW_MS / DAY_MS / days;
    const put = Math.round(raw.weekByOp.put * scale);
    const list = Math.round(raw.weekByOp.list * scale);
    const del = Math.round(raw.weekByOp.del * scale);
    projection = ok({ basedOnDays: days, byOp: { put, list }, advanced: put + list, deletes: del, overAllowance: put + list > BLOB_ADVANCED_ALLOWANCE });
  }

  const uploaded: PublicationReport['uploaded'] = raw.blobRows === 0 ? na(NO_BLOBS) : ok({ blobs: raw.uploadedInWeek.blobs, bytes: raw.uploadedInWeek.bytes });
  const storage: PublicationReport['storage'] = raw.blobRows === 0 ? na(NO_BLOBS) : ok({ blobs: raw.live.blobs, bytes: raw.live.bytes });

  let fetches: PublicationReport['readerFetches'];
  if (raw.blobgetDays.length === 0) fetches = na(NO_BLOBGET);
  else {
    const total = raw.blobgetDays.reduce((sum, day) => sum + day.n, 0);
    fetches = ok({ perDayAverage: Math.round((total / raw.blobgetDays.length) * 10) / 10, maxDay: Math.max(...raw.blobgetDays.map((day) => day.n)), days: raw.blobgetDays.length, allowancePerDay: BLOB_SIMPLE_PER_DAY });
  }

  const served: PublicationReport['served'] = raw.generationRows === 0 ? na(NO_GENERATIONS) : ok(raw.servedInWeek);
  const abandoned: PublicationReport['abandoned'] = raw.generationRows === 0 ? na(NO_GENERATIONS) : ok(raw.abandonedInWeek);
  const degradedNow: PublicationReport['degradedNow'] = hasCalls ? ok(advanced > BLOB_LINES.degrade) : na(NO_BLOB_CALLS);

  return { window: windowSlot, projection, uploaded, storage, readerFetches: fetches, served, abandoned, skipped: na(SKIPPED_NOT_RECORDED), degraded: na(DEGRADED_NOT_RECORDED), degradedNow, checklist: MONTHLY_CHECKLIST };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (f) The freshness sample (row D22)
// ---------------------------------------------------------------------------------------------------------------------------------------

/** The sample is this week's when it was taken inside the report's week and is not older than 8 days: anything else is stale, never shown as this week's. */
function buildFreshness(input: FreshnessInput | undefined, window: ReportInput['window']): Slot<FreshnessReport> {
  if (input === undefined) return na(UNAVAILABLE.find((item) => item.id === 'freshness_sample')?.reason ?? 'no freshness sample was given');
  if (input.state === 'unreadable') return na(FRESHNESS_UNREADABLE);
  const parsed = parseFreshnessResult(input.value);
  if (!parsed.ok) return na(FRESHNESS_MALFORMED);
  const takenMs = Date.parse(parsed.value.generatedAt);
  const inWeek = takenMs >= Date.parse(window.start) && takenMs <= Date.parse(window.end);
  const young = Date.parse(window.now) - takenMs <= MAX_SAMPLE_AGE_MS;
  if (!inWeek || !young) return na(FRESHNESS_STALE);
  return ok({ result: parsed.value, summary: summarise(parsed.value) });
}

export const FRESHNESS_MALFORMED = 'malformed freshness file';
/** The file could not be read at all (missing, too big, not JSON): not "malformed", which says it was read and was not a result (row D27c). */
export const FRESHNESS_UNREADABLE = 'freshness file could not be read';
export const FRESHNESS_STALE = 'stale sample';

// ---------------------------------------------------------------------------------------------------------------------------------------

export function buildReport(input: ReportInput): WeeklyReport {
  const nowMs = Date.parse(input.window.now);
  const freshness = buildFreshness(input.freshness, input.window);
  const withoutHuman = {
    version: REPORT_VERSION,
    window: input.window,
    engagement: section(input.engagement, (raw) => buildEngagement(raw, input)),
    boards: section(input.boards, (raw) => buildBoards(raw, nowMs)),
    fetches: section(input.fetches, (raw) => buildFetches(raw, input)),
    postings: section(input.postings, buildPostings),
    money: section(input.money, buildMoney),
    retention: section(input.retention, buildRetention),
    policy: section(input.policy, buildPolicy),
    ...(input.publication === undefined ? {} : { publication: section(input.publication, (raw) => buildPublication(raw, input.window)) }),
    freshness,
    // A freshness sample that was given and is this week's leaves the list (it has its own section); one that was given and is unusable says why in the list.
    unavailable: freshness.state === 'ok' ? UNAVAILABLE.filter((item) => item.id !== 'freshness_sample') : input.freshness === undefined ? UNAVAILABLE : UNAVAILABLE.map((item) => (item.id === 'freshness_sample' ? { ...item, reason: freshness.reason } : item)),
  };
  return { ...withoutHuman, needsHuman: needsHuman(withoutHuman) };
}
