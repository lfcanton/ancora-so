/**
 * Types of the weekly report (row D20, AC-M4, AC-P5, architecture §6). Pure: no import but types, no I/O.
 *
 * Two shapes: the INPUT (what the query layer read from Postgres in one read-only transaction, section by section, each section either its data or an error code) and the REPORT (what
 * the pure builder derives from it). Nothing in either carries a URL, a title, a hash of a person or a filter, or an id of a person: counts, ages, labels, and the identifiers an
 * operator needs to act (a board id, an attempt id for `releaseHold`).
 *
 * A value the data cannot give is a typed `unavailable` slot with its reason, never a zero (principle 1).
 */

import type { FreshnessResult } from '../freshness/types.ts';
import type { FreshnessSummary } from '../freshness/summary.ts';

export type Unavailable = { readonly state: 'unavailable'; readonly reason: string };
export type Slot<T> = { readonly state: 'ok'; readonly value: T } | Unavailable;

/** A section of the INPUT: its data, or the code of the failure (an SQLSTATE or an error name, never a message). */
export type Loaded<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly code: string };
/** A section of the REPORT. */
export type Section<T> = { readonly status: 'ok'; readonly data: T } | { readonly status: 'error'; readonly code: string };

export type WindowName = 'current' | 'previous';

/** Every instant of the week, computed once from `now` by `computeWindow`: elapsed hours of milliseconds (ISO UTC), and the UTC dates of the daily counters. */
export interface ReportWindow {
  readonly now: string;
  /** The week: `[start, end)`, 168 elapsed hours; the previous week is `[previousStart, start)`. `end` is `now` unless a pinned `weekStart` ends earlier. */
  readonly start: string;
  readonly end: string;
  readonly previousStart: string;
  /** The daily counters: the seven COMPLETE UTC days before the UTC day of `end` (`[counterFrom, counterTo)`, dates `YYYY-MM-DD`); the previous week is `[counterPreviousFrom, counterFrom)`; `monthFrom` starts the 30-day window of the cost per view. */
  readonly counterFrom: string;
  readonly counterTo: string;
  readonly counterPreviousFrom: string;
  readonly monthFrom: string;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// INPUT: raw rows of each section
// ---------------------------------------------------------------------------------------------------------------------------------------

export interface CounterRow {
  readonly window: WindowName;
  readonly kind: string;
  /** The key of a `view` counter (a region bucket); null for the other kinds (their keys are a posting or a filter hash: never read out). */
  readonly region: string | null;
  /** Sum of `n`. */
  readonly n: number;
  /** Distinct keys behind it (distinct postings clicked, distinct filter hashes, regions). */
  readonly keys: number;
}
export interface EngagementRaw {
  readonly rows: readonly CounterRow[];
  /** Views over the 30 complete UTC days (null when the table has no view row there). */
  readonly monthViews: number | null;
}

export interface BoardTierRow {
  readonly ats: string;
  readonly tier: string;
  readonly n: number;
  readonly neverHealthy: number;
  /** ISO time of the oldest `last_healthy_fetch_at` of these boards, null when none has one. */
  readonly oldestHealthyAt: string | null;
}
export interface UnreachableCountRow {
  readonly ats: string;
  /** Boards with at least one reason, `gone` included. */
  readonly total: number;
  readonly gone: number;
  readonly robotsBlocked: number;
  readonly notFound: number;
  readonly failing: number;
  /** Boards that are not `gone`, have one of the three reasons above and had no healthy fetch for more than 24 h / 7 d (or never one, counted from their creation). */
  readonly over24h: number;
  readonly over7d: number;
}
export interface UnreachableBoardRow {
  readonly boardId: number;
  readonly ats: string;
  readonly tier: string;
  readonly consecutiveFailures: number;
  readonly notFoundCount: number;
  readonly robotsBlocked: boolean;
  readonly neverHealthy: boolean;
  /** Seconds since the last healthy fetch (since the creation of the board when it never had one). */
  readonly ageSeconds: number;
}
export interface OverdueRow {
  readonly tier: string;
  readonly n: number;
  readonly worstLateSeconds: number;
}
/** One row of `ats_terms` (row D27a): the per-source off switch. `openPostings` is read only for a source that is OFF: the open postings on its boards, which `visible_postings` hides while the switch is off (an upper bound of what was visible: the view's other conditions are not re-evaluated); 0 for a source that is on. */
export interface SourceSwitchRow {
  readonly ats: string;
  readonly enabled: boolean;
  readonly disabledAt: string | null;
  readonly disabledReason: string | null;
  readonly openPostings: number;
}
/** Row D27b: a source with boards HELD by the fleet guard (a definitive not-found that did not make the board `gone`). `oldestAgeSeconds` counts from the oldest held board's first not-found sighting. */
export interface FleetHoldRow {
  readonly ats: string;
  readonly boards: number;
  readonly oldestAgeSeconds: number;
}
/** Row D27b: boards of a source that went `gone` in the last 7 days (their last fetch is the observation that made them so). */
export interface GoneRecentRow {
  readonly ats: string;
  readonly n: number;
}
/**
 * Row D27d: a source with CONVERGING boards: boards of a source whose details are fetched a slice at a time, with a capped run (`details_deferred`) in the last day and no healthy fetch since. `stalled` is the boards among
 * them with at least `STALLED_MIN_RUNS` capped runs that day whose LATEST TWO both made no progress (each added nothing, or `owed` did not fall and `stored` did not grow since the run before it); `owed` is the details still owed, summed over the boards whose last capped run knew the number, and `owedUnknown` the boards whose did not
 * (the list did not finish).
 */
export interface ConvergingRow {
  readonly ats: string;
  readonly boards: number;
  readonly stalled: number;
  readonly owed: number;
  readonly owedUnknown: number;
}
export interface BoardsRaw {
  readonly tiers: readonly BoardTierRow[];
  readonly unreachable: readonly UnreachableCountRow[];
  /** At most `LIST_CAP` boards (the oldest first, `gone` last); the totals above are exact. */
  readonly unreachableList: readonly UnreachableBoardRow[];
  readonly overdue: readonly OverdueRow[];
  /** `visibility_settings.board_max_age`, in seconds: a board is overdue when its `next_due_at` is this much in the past. */
  readonly overdueAfterSeconds: number;
  /** The switch of every source that has an `ats_terms` row, by name (row D27a). Empty when the table is empty. */
  readonly switches: readonly SourceSwitchRow[];
  /** Sources with at least one board held by the fleet guard, by name (row D27b). Empty when none. */
  readonly fleetHolds: readonly FleetHoldRow[];
  /** Sources with boards that went `gone` in the last 7 days, by name (row D27b). Empty when none. */
  readonly goneRecent: readonly GoneRecentRow[];
  /** Sources with converging boards, by name (row D27d). Empty when none. */
  readonly converging: readonly ConvergingRow[];
}

export interface FetchRow {
  readonly window: WindowName;
  readonly ats: string;
  /** UTC date `YYYY-MM-DD`. */
  readonly day: string;
  readonly outcome: string;
  readonly httpStatus: number | null;
  readonly n: number;
}
export interface HealthyDayRow {
  readonly ats: string;
  readonly healthy: number;
}
export interface FetchesRaw {
  readonly rows: readonly FetchRow[];
  /** Healthy fetches per source in the 24 elapsed hours before `now` (a source with none has no row). */
  readonly healthyLast24h: readonly HealthyDayRow[];
}

export interface PostingsRaw {
  /** `count(*)` of `visible_postings` at `jb_as_of() = now` (principle 6). */
  readonly visible: number;
  /** Distinct cards among them (the cluster key, else `u{id}`, as `countCards`). */
  readonly cards: number;
  /** Of the visible rows, those first seen inside the week. */
  readonly visibleFirstSeenInWindow: number;
  readonly firstSeen: { readonly current: number; readonly previous: number };
  /** Postings that are closed NOW with a `closed_at` inside the week. A reopen clears `closed_at` and no close event is stored, so one closed and reopened is not counted. */
  readonly closedStillClosed: { readonly current: number; readonly previous: number };
}

export interface PeriodRow {
  readonly period: string;
  readonly billedMicro: number;
  readonly reservedMicro: number;
  readonly unattributedMicro: number;
  readonly calls: number;
}
export interface KindSpend {
  readonly billedMicro: number;
  readonly reservedMicro: number;
  readonly headroomMicro: number;
}
export interface HoldRow {
  readonly attemptId: string;
  readonly kind: string;
  readonly period: string;
  readonly amountMicro: number;
  readonly ageSeconds: number;
}
export interface MoneyRaw {
  readonly currentPeriod: string;
  /** The period rows that exist for the current and the previous provider period. */
  readonly periods: readonly PeriodRow[];
  readonly byKind: Readonly<Record<string, KindSpend>>;
  /** Uncertain attempts of the current period whose reservation is still held (the guard's `status`). */
  readonly uncertainCount: number;
  readonly caps: { readonly totalMicro: number; readonly optionalMicro: number; readonly coreReserveMicro: number; readonly evalRunMicro: number };
  /** Uncertain attempts, held, older than `HOLD_MIN_AGE_MS`, every period: exact totals and at most `LIST_CAP` rows (oldest first). */
  readonly holds: { readonly count: number; readonly amountMicro: number; readonly rows: readonly HoldRow[] };
  /** `sent` attempts, held, older than the same window that no reconcile has turned uncertain yet. */
  readonly staleSent: { readonly count: number; readonly amountMicro: number };
}

export interface TableSize {
  readonly name: string;
  /** `pg_class.reltuples`: an ESTIMATE; null before the first analyze. */
  readonly estimatedRows: number | null;
  readonly bytes: number;
}
export interface RetentionRaw {
  /** The figures the purge reports as `growth` (same catalog statements): the tables it does not purge. */
  readonly growth: { readonly tables: readonly TableSize[]; readonly robotsCacheHosts: { readonly count: number; readonly capped: boolean } };
  readonly biggest: readonly TableSize[];
  readonly databaseBytes: number;
}

export interface ActivationRow {
  readonly version: string;
  readonly previousVersion: string;
  readonly kind: string;
  readonly activatedAt: string;
}
export interface PolicyRaw {
  readonly activeVersion: string;
  readonly activeSince: string;
  readonly activations: { readonly current: readonly ActivationRow[]; readonly previousCount: number };
}

/**
 * The freshness sample (row D22) as the CLI read it from `--freshness <file>`: the parsed JSON, not yet trusted (the builder validates it), or `unreadable` when the file could not be read or is
 * not JSON. A report built without one (the field absent) says the sample is unavailable, as before.
 */
export type FreshnessInput = { readonly state: 'given'; readonly value: unknown } | { readonly state: 'unreadable' };

export interface ReportInput {
  readonly window: ReportWindow;
  /** Optional (row D22): the freshness sample of the week. */
  readonly freshness?: FreshnessInput;
  /** The monthly running cost in EUR, given by the caller (never guessed); null leaves the cost per view `unavailable`. */
  readonly monthlyCostEur: number | null;
  readonly engagement: Loaded<EngagementRaw>;
  readonly boards: Loaded<BoardsRaw>;
  readonly fetches: Loaded<FetchesRaw>;
  readonly postings: Loaded<PostingsRaw>;
  readonly money: Loaded<MoneyRaw>;
  readonly retention: Loaded<RetentionRaw>;
  readonly policy: Loaded<PolicyRaw>;
  /** Optional (row D14b-4): the Blob publication lines, loaded only when the caller asks. */
  readonly publication?: Loaded<PublicationRaw>;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// REPORT
// ---------------------------------------------------------------------------------------------------------------------------------------

export interface Delta {
  readonly abs: number;
  /** Percentage change; null when the previous value is 0 (no ratio exists). */
  readonly pct: number | null;
}
/** A weekly figure with the previous week beside it and their difference. */
export interface Metric {
  readonly current: Slot<number>;
  readonly previous: Slot<number>;
  readonly delta: Slot<Delta>;
}

export interface RegionRow {
  readonly region: string;
  readonly views: Metric;
}
export interface EngagementReport {
  readonly counterDays: { readonly from: string; readonly toExclusive: string };
  readonly views: Metric;
  readonly clicks: Metric;
  readonly clicksPerView: Metric;
  /** Alert interest: the sum of the daily counts, and the number of distinct filter hashes (never printed). */
  readonly alertInterest: Metric;
  readonly alertFilters: Metric;
  readonly viewsByRegion: Slot<readonly RegionRow[]>;
  readonly clicksByRegion: Unavailable;
  readonly monthViews: Slot<number>;
  readonly costPerView: Slot<{ readonly eur: number; readonly monthlyCostEur: number; readonly views: number }>;
}

export interface TierCount {
  readonly tier: string;
  readonly n: number;
}
export interface ReceiptRow {
  readonly ats: string;
  readonly activeBoards: number;
  readonly neverHealthy: number;
  readonly oldestHealthyAt: string | null;
  /** Hours since that receipt (null when no active board has one). */
  readonly oldestAgeHours: number | null;
}
export interface UnreachableReport {
  readonly gone: number;
  readonly robotsBlocked: number;
  readonly notFound: number;
  readonly failing: number;
  readonly over24h: number;
  readonly over7d: number;
  readonly perSource: readonly UnreachableCountRow[];
  readonly list: readonly (UnreachableBoardRow & { readonly ageHours: number; readonly reasons: readonly string[] })[];
  readonly listTruncated: boolean;
}
export interface BoardsReport {
  readonly total: number;
  readonly byTier: readonly TierCount[];
  readonly receipts: readonly ReceiptRow[];
  readonly unreachable: UnreachableReport;
  readonly overdue: { readonly total: number; readonly afterHours: number; readonly byTier: readonly (OverdueRow & { readonly worstLateHours: number })[] };
  /** The switch state per source (row D27a), by name; `pausedBoards` (row D27c) is the boards of the source that are not `gone`. */
  readonly switches: readonly (SourceSwitchRow & { readonly pausedBoards: number })[];
  /** Sources with boards held by the fleet guard (row D27b): how many, the oldest hold, and the days left before the oldest hold expires (never below 0). */
  readonly fleetHolds: readonly (FleetHoldRow & { readonly oldestAgeHours: number; readonly daysLeft: number })[];
  /** Sources with boards that went `gone` in the last 7 days (row D27b). */
  readonly goneRecent: readonly GoneRecentRow[];
  /** Sources with converging boards (row D27d): a converging board is not an outage; a stalled one needs a human. */
  readonly converging: readonly ConvergingRow[];
}

export interface OutcomeCounts {
  readonly healthy: number;
  readonly suspect: number;
  readonly failed: number;
  readonly notFound: number;
  readonly total: number;
}
export interface SourceFetchRow {
  readonly source: string;
  readonly current: OutcomeCounts;
  readonly previous: OutcomeCounts;
  /** Fetches whose `http_status` was 429 this week. */
  readonly status429: number;
  /** Fetches of this week with a non-2xx `http_status`, by status. */
  readonly nonOk: Readonly<Record<string, number>>;
  readonly healthyLast24h: number;
}
export interface DayFetchRow {
  readonly day: string;
  /** The first and last day of the window are cut by its edges. */
  readonly partial: boolean;
  readonly counts: OutcomeCounts;
}
export interface FetchesReport {
  readonly perSource: readonly SourceFetchRow[];
  readonly perDay: readonly DayFetchRow[];
  readonly total: OutcomeCounts;
  readonly previousTotal: OutcomeCounts;
}

export interface PostingsReport {
  readonly visibleNow: number;
  readonly cards: number;
  readonly visibleFirstSeenInWindow: number;
  readonly visibleSevenDaysAgo: Unavailable;
  readonly firstSeen: Metric;
  /** "Closed in the week and still closed": see `PostingsRaw.closedStillClosed`. */
  readonly closedStillClosed: Metric;
  readonly reopened: Unavailable;
}

export interface PeriodReport extends PeriodRow {
  /** billed + reserved + unattributed: the exposure the caps count. */
  readonly exposureMicro: number;
}
export interface MoneyReport {
  readonly currentPeriod: string;
  readonly periods: readonly PeriodReport[];
  readonly byKind: Readonly<Record<string, KindSpend>>;
  readonly caps: MoneyRaw['caps'];
  readonly uncertainCount: number;
  readonly holds: {
    readonly count: number;
    readonly amountMicro: number;
    readonly rows: readonly (HoldRow & { readonly ageHours: number })[];
    readonly truncated: boolean;
  };
  readonly staleSent: MoneyRaw['staleSent'];
}

export interface RetentionReport {
  readonly growth: RetentionRaw['growth'];
  readonly biggest: readonly TableSize[];
  readonly database: { readonly bytes: number; readonly limitBytes: number; readonly pct: number };
  readonly rowsPurged: Unavailable;
}

export interface PolicyReport {
  readonly activeVersion: string;
  readonly activeSince: string;
  readonly activationsThisWeek: readonly ActivationRow[];
  readonly activationsPreviousWeek: number;
}

export type AttentionState = 'attention' | 'ok' | 'unchecked';
/** One line of the "needs a human" list. `unchecked`: the section it reads failed, so the question is unanswered (never read as "fine"). */
export interface NeedsHumanItem {
  readonly code: string;
  readonly state: AttentionState;
  readonly text: string;
  readonly count: number | null;
}

export interface UnavailableItem {
  readonly id: string;
  readonly label: string;
  readonly reason: string;
}

/** The validated freshness sample and its figures (row D22, AC-F5). */
export interface FreshnessReport {
  readonly result: FreshnessResult;
  readonly summary: FreshnessSummary;
}

export interface WeeklyReport {
  readonly version: number;
  readonly window: ReportWindow;
  readonly needsHuman: readonly NeedsHumanItem[];
  readonly engagement: Section<EngagementReport>;
  readonly boards: Section<BoardsReport>;
  readonly fetches: Section<FetchesReport>;
  readonly postings: Section<PostingsReport>;
  readonly money: Section<MoneyReport>;
  readonly retention: Section<RetentionReport>;
  readonly policy: Section<PolicyReport>;
  /** The Blob publication lines (row D14b-4, AC-PUB-22). Absent when the caller did not ask for them. */
  readonly publication?: Section<PublicationReport>;
  /** The automated freshness sample (AC-F5): the validated result of this week with its figures, or why there is none (absent, stale, malformed). */
  readonly freshness: Slot<FreshnessReport>;
  /** Figures that need an account or a network, or a row that is not built yet: each with the reason and the row that supplies it. */
  readonly unavailable: readonly UnavailableItem[];
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// BLOB PUBLICATION (row D14b-4, AC-PUB-22): `publication.ts`
// ---------------------------------------------------------------------------------------------------------------------------------------

/** What the ledger tables say, as the query layer read it. A figure that has no rows behind it is absent here (`null`, an empty list, a row count of 0), never a made-up zero. */
export interface PublicationRaw {
  /** The instant of the oldest `blob_ops` row ever, or null when the table is empty. */
  readonly firstCallAt: string | null;
  /** Σ `n` per operation inside the rolling 31-day window ending at the report's clock. */
  readonly windowByOp: { readonly put: number; readonly list: number; readonly del: number };
  /** Σ `n` per operation inside the report's week. */
  readonly weekByOp: { readonly put: number; readonly list: number; readonly del: number };
  /** Calls of the window that failed or were refused for quota. */
  readonly failedCalls: number;
  /** Rows of `snapshot_blobs`, all states (0: nothing was ever recorded). */
  readonly blobRows: number;
  readonly live: { readonly blobs: number; readonly bytes: number };
  readonly uploadedInWeek: { readonly blobs: number; readonly bytes: number };
  /** The drained `blobget` counters, one entry per UTC day of the week that has data. */
  readonly blobgetDays: readonly { readonly day: string; readonly n: number }[];
  /** Rows of `snapshot_generations`, all states. */
  readonly generationRows: number;
  /** Generations whose `served_at` is in the week (a fenced generation Redis never served is not counted, D14b-4-2). */
  readonly servedInWeek: number;
  readonly abandonedInWeek: number;
}

export interface PublicationReport {
  readonly window: Slot<{ readonly advanced: number; readonly allowance: number; readonly byOp: { readonly put: number; readonly list: number }; readonly deletes: number; readonly failedCalls: number; readonly alert: boolean; readonly degraded: boolean; readonly hardCap: number }>;
  readonly projection: Slot<{ readonly basedOnDays: number; readonly byOp: { readonly put: number; readonly list: number }; readonly advanced: number; readonly deletes: number; readonly overAllowance: boolean }>;
  readonly uploaded: Slot<{ readonly blobs: number; readonly bytes: number }>;
  readonly storage: Slot<{ readonly blobs: number; readonly bytes: number }>;
  readonly readerFetches: Slot<{ readonly perDayAverage: number; readonly maxDay: number; readonly days: number; readonly allowancePerDay: number }>;
  readonly served: Slot<number>;
  readonly abandoned: Slot<number>;
  /** Always unavailable: a run that stops before its intent leaves no row (see `publication.ts`). */
  readonly skipped: Slot<number>;
  readonly degraded: Slot<number>;
  readonly degradedNow: Slot<boolean>;
  /** The monthly human step. */
  readonly checklist: string;
}
