/**
 * Hand-made inputs of the report tests (row D20): a complete, plausible input for every section, and small helpers to take parts away. No database. Test support only.
 */
import { computeWindow } from '../window.ts';
import type { BoardsRaw, EngagementRaw, FetchesRaw, MoneyRaw, PolicyRaw, PostingsRaw, ReportInput, RetentionRaw } from '../types.ts';

/** A Monday morning, 06:00 UTC: the week is Monday 06:00 to Monday 06:00, the counter days are the seven complete UTC days before. */
export const NOW = new Date('2026-12-28T06:00:00.000Z');
export const WINDOW = computeWindow(NOW);

export const engagement = (): EngagementRaw => ({
  rows: [
    { window: 'current', kind: 'view', region: 'europe', n: 1200, keys: 1 },
    { window: 'current', kind: 'view', region: 'north-america', n: 300, keys: 1 },
    { window: 'current', kind: 'click', region: null, n: 90, keys: 40 },
    { window: 'current', kind: 'alert', region: null, n: 12, keys: 5 },
    { window: 'previous', kind: 'view', region: 'europe', n: 800, keys: 1 },
    { window: 'previous', kind: 'view', region: 'asia', n: 200, keys: 1 },
    { window: 'previous', kind: 'click', region: null, n: 70, keys: 30 },
    { window: 'previous', kind: 'alert', region: null, n: 8, keys: 4 },
  ],
  monthViews: 6000,
});

export const boards = (): BoardsRaw => ({
  tiers: [
    { ats: 'greenhouse', tier: 'active', n: 40, neverHealthy: 0, oldestHealthyAt: '2026-12-28T04:10:00.000Z' },
    { ats: 'greenhouse', tier: 'watching', n: 120, neverHealthy: 2, oldestHealthyAt: '2026-12-27T08:00:00.000Z' },
    { ats: 'lever', tier: 'active', n: 25, neverHealthy: 1, oldestHealthyAt: '2026-12-28T01:30:00.000Z' },
    { ats: 'lever', tier: 'dormant', n: 300, neverHealthy: 0, oldestHealthyAt: '2026-12-20T00:00:00.000Z' },
    { ats: 'ashby', tier: 'candidate', n: 12, neverHealthy: 12, oldestHealthyAt: null },
    { ats: 'recruitee', tier: 'gone', n: 3, neverHealthy: 0, oldestHealthyAt: '2026-11-01T00:00:00.000Z' },
  ],
  unreachable: [
    { ats: 'greenhouse', total: 2, gone: 0, robotsBlocked: 1, notFound: 0, failing: 1, over24h: 2, over7d: 1 },
    { ats: 'recruitee', total: 3, gone: 3, robotsBlocked: 0, notFound: 0, failing: 0, over24h: 0, over7d: 0 },
  ],
  unreachableList: [
    { boardId: 17, ats: 'greenhouse', tier: 'active', consecutiveFailures: 9, notFoundCount: 0, robotsBlocked: false, neverHealthy: false, ageSeconds: 9 * 86_400 },
    { boardId: 21, ats: 'greenhouse', tier: 'watching', consecutiveFailures: 0, notFoundCount: 0, robotsBlocked: true, neverHealthy: true, ageSeconds: 30 * 3600 },
    { boardId: 90, ats: 'recruitee', tier: 'gone', consecutiveFailures: 0, notFoundCount: 2, robotsBlocked: false, neverHealthy: false, ageSeconds: 50 * 86_400 },
    { boardId: 91, ats: 'recruitee', tier: 'gone', consecutiveFailures: 0, notFoundCount: 2, robotsBlocked: false, neverHealthy: false, ageSeconds: 51 * 86_400 },
    { boardId: 92, ats: 'recruitee', tier: 'gone', consecutiveFailures: 0, notFoundCount: 2, robotsBlocked: false, neverHealthy: false, ageSeconds: 52 * 86_400 },
  ],
  overdue: [{ tier: 'active', n: 2, worstLateSeconds: 11 * 3600 }],
  overdueAfterSeconds: 8 * 3600,
  switches: [],
  fleetHolds: [],
  goneRecent: [],
  converging: [],
});

export const fetches = (): FetchesRaw => ({
  rows: [
    { window: 'current', ats: 'greenhouse', day: '2026-12-21', outcome: 'healthy', httpStatus: 200, n: 300 },
    { window: 'current', ats: 'greenhouse', day: '2026-12-22', outcome: 'healthy', httpStatus: 200, n: 480 },
    { window: 'current', ats: 'greenhouse', day: '2026-12-22', outcome: 'failed', httpStatus: 503, n: 6 },
    { window: 'current', ats: 'greenhouse', day: '2026-12-23', outcome: 'failed', httpStatus: 429, n: 4 },
    { window: 'current', ats: 'greenhouse', day: '2026-12-23', outcome: 'suspect', httpStatus: 200, n: 1 },
    { window: 'current', ats: 'lever', day: '2026-12-27', outcome: 'healthy', httpStatus: 200, n: 150 },
    { window: 'current', ats: 'lever', day: '2026-12-27', outcome: 'not_found', httpStatus: 404, n: 2 },
    { window: 'current', ats: 'lever', day: '2026-12-28', outcome: 'failed', httpStatus: null, n: 3 },
    { window: 'previous', ats: 'greenhouse', day: '2026-12-15', outcome: 'healthy', httpStatus: 200, n: 700 },
    { window: 'previous', ats: 'lever', day: '2026-12-16', outcome: 'healthy', httpStatus: 200, n: 120 },
    { window: 'previous', ats: 'lever', day: '2026-12-16', outcome: 'failed', httpStatus: 500, n: 1 },
  ],
  healthyLast24h: [
    { ats: 'greenhouse', healthy: 24 },
    { ats: 'lever', healthy: 12 },
  ],
});

export const postings = (): PostingsRaw => ({
  visible: 640,
  cards: 590,
  visibleFirstSeenInWindow: 51,
  firstSeen: { current: 88, previous: 130 },
  closedStillClosed: { current: 60, previous: 0 },
});

export const money = (): MoneyRaw => ({
  currentPeriod: '2026-12',
  periods: [
    { period: '2026-11', billedMicro: 410_000, reservedMicro: 0, unattributedMicro: 0, calls: 300 },
    { period: '2026-12', billedMicro: 1_250_000, reservedMicro: 40_000, unattributedMicro: 20_000, calls: 520 },
  ],
  byKind: {
    core: { billedMicro: 900_000, reservedMicro: 30_000, headroomMicro: 3_690_000 },
    optional: { billedMicro: 350_000, reservedMicro: 10_000, headroomMicro: 640_000 },
    eval: { billedMicro: 0, reservedMicro: 0, headroomMicro: 500_000 },
  },
  uncertainCount: 2,
  caps: { totalMicro: 5_000_000, optionalMicro: 2_000_000, coreReserveMicro: 3_000_000, evalRunMicro: 500_000 },
  holds: {
    count: 2,
    amountMicro: 31_000,
    rows: [
      { attemptId: '3f2c9a52-5b1d-4d83-9a0f-2c6b1f0e7a11', kind: 'core', period: '2026-12', amountMicro: 21_000, ageSeconds: 50 * 3600 },
      { attemptId: '9a0e8d44-6c27-41a5-bb7d-0d8e5b6a3c22', kind: 'optional', period: '2026-12', amountMicro: 10_000, ageSeconds: 3 * 3600 },
    ],
  },
  staleSent: { count: 1, amountMicro: 9_000 },
});

export const retention = (): RetentionRaw => ({
  growth: {
    tables: [
      { name: 'counters', estimatedRows: 4200, bytes: 655_360 },
      { name: 'model_spend', estimatedRows: null, bytes: 16_384 },
      { name: 'robots_cache', estimatedRows: 310, bytes: 98_304 },
    ],
    robotsCacheHosts: { count: 310, capped: false },
  },
  biggest: [
    { name: 'postings', estimatedRows: 52_000, bytes: 96_468_992 },
    { name: 'fetches', estimatedRows: 210_000, bytes: 41_943_040 },
    { name: 'classifications', estimatedRows: 60_000, bytes: 30_408_704 },
  ],
  databaseBytes: 214_958_080,
});

export const policy = (): PolicyRaw => ({
  activeVersion: 'rules-role-1+fields-1',
  activeSince: '2026-12-10T09:00:00.000Z',
  activations: { current: [], previousCount: 1 },
});

export const input = (overrides: Partial<ReportInput> = {}): ReportInput => ({
  window: WINDOW,
  monthlyCostEur: 3.5,
  engagement: { ok: true, data: engagement() },
  boards: { ok: true, data: boards() },
  fetches: { ok: true, data: fetches() },
  postings: { ok: true, data: postings() },
  money: { ok: true, data: money() },
  retention: { ok: true, data: retention() },
  policy: { ok: true, data: policy() },
  ...overrides,
});

/** The busy week with one source switched OFF (row D27a): `lever` since the morning of the 27th, for a reason the founder wrote, with 41 open postings on its boards; the others are on. */
export const switchedOffInput = (): ReportInput =>
  input({
    boards: {
      ok: true,
      data: {
        ...boards(),
        switches: [
          { ats: 'ashby', enabled: true, disabledAt: null, disabledReason: null, openPostings: 0 },
          { ats: 'greenhouse', enabled: true, disabledAt: null, disabledReason: null, openPostings: 0 },
          { ats: 'lever', enabled: false, disabledAt: '2026-12-27T08:30:00.000Z', disabledReason: 'an employer asked us to stop listing | their jobs', openPostings: 41 },
          { ats: 'workday', enabled: true, disabledAt: null, disabledReason: null, openPostings: 0 },
        ],
      },
    },
  });

/** The busy week with the fleet guard holding four `workday` boards (the oldest first seen 2 days 6 h ago) and two `lever` boards that went gone in the last 7 days (row D27b). */
export const fleetGuardInput = (): ReportInput =>
  input({
    boards: {
      ok: true,
      data: {
        ...boards(),
        fleetHolds: [{ ats: 'workday', boards: 4, oldestAgeSeconds: 54 * 3600 }],
        goneRecent: [{ ats: 'lever', n: 2 }],
      },
    },
  });

/**
 * The busy week with converging boards (row D27d): `workday` has three boards fetched a slice at a time (one of them has not finished its list, so what it still owes is not known; one is STALLED), and `greenhouse` has two
 * that are making progress. The converging line and the one stalled line are the only difference from the busy golden.
 */
export const convergingInput = (): ReportInput =>
  input({
    boards: {
      ok: true,
      data: {
        ...boards(),
        converging: [
          { ats: 'greenhouse', boards: 2, stalled: 0, owed: 310, owedUnknown: 0 },
          { ats: 'workday', boards: 3, stalled: 1, owed: 1_050, owedUnknown: 1 },
        ],
      },
    },
  });

/** A quiet week: nothing needs a human. */
export const quietInput = (): ReportInput =>
  input({
    boards: { ok: true, data: { ...boards(), unreachable: [], unreachableList: [], overdue: [] } },
    money: { ok: true, data: { ...money(), periods: [{ period: '2026-12', billedMicro: 100_000, reservedMicro: 0, unattributedMicro: 0, calls: 10 }], holds: { count: 0, amountMicro: 0, rows: [] }, staleSent: { count: 0, amountMicro: 0 }, uncertainCount: 0 } },
  });

/** Everything missing: an empty database, no counters drained, no model call yet. */
export const emptyInput = (): ReportInput =>
  input({
    monthlyCostEur: null,
    engagement: { ok: true, data: { rows: [], monthViews: null } },
    boards: { ok: true, data: { tiers: [], unreachable: [], unreachableList: [], overdue: [], overdueAfterSeconds: 8 * 3600, switches: [], fleetHolds: [], goneRecent: [], converging: [] } },
    fetches: { ok: true, data: { rows: [], healthyLast24h: [] } },
    postings: { ok: true, data: { visible: 0, cards: 0, visibleFirstSeenInWindow: 0, firstSeen: { current: 0, previous: 0 }, closedStillClosed: { current: 0, previous: 0 } } },
    money: { ok: true, data: { ...money(), periods: [], byKind: { core: { billedMicro: 0, reservedMicro: 0, headroomMicro: 5_000_000 }, optional: { billedMicro: 0, reservedMicro: 0, headroomMicro: 2_000_000 }, eval: { billedMicro: 0, reservedMicro: 0, headroomMicro: 500_000 } }, uncertainCount: 0, holds: { count: 0, amountMicro: 0, rows: [] }, staleSent: { count: 0, amountMicro: 0 } } },
  });

export const failedInput = (): ReportInput =>
  input({
    engagement: { ok: false, code: '42703' },
    money: { ok: false, code: '57014' },
    policy: { ok: false, code: 'connection_lost' },
  });

/** Freezes an object tree: the builder must not change its input. */
export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
