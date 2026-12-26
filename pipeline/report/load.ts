/**
 * The query layer of the weekly report (row D20): `loadReportInput(client, { now, weekStart })` reads everything the report needs in ONE read-only `REPEATABLE READ` transaction on one
 * session: one snapshot for every figure (a concurrent ingest never shows up in one section and not in another), `TIME ZONE 'UTC'`, and `jb.as_of` set to the report's `now` so the
 * one visibility rule (`visible_postings`, principle 6) is evaluated at the report's own clock. Every window is ELAPSED time computed in TypeScript and passed as a timestamp (never
 * a calendar interval, never the database's `now()`): the D14a and D19 lesson.
 *
 * It WRITES nothing (the transaction is `READ ONLY`; a test compares the `xmin` of every row of every table before and after). Each section runs under a savepoint: a section whose
 * statement fails comes back as `{ ok: false, code }` (an SQLSTATE or an error name, never a message) and the others still load. The number of statements is a constant of the code,
 * not of the data (`MAX_STATEMENTS`).
 *
 * No `pg` import (the client is a structural interface), no clock (`now` is injected), no environment.
 */
import { UNASSIGNED_KEY_PREFIX } from '../clustering/types.ts';
import { sourceEnabledSql } from '../core/sourceEnabledSql.ts';
import { GROWTH_HOST_CAP, GROWTH_HOSTS_SQL, GROWTH_TABLES, GROWTH_TABLES_SQL } from '../retention/growth.ts';
import { providerPeriod } from '../spend/period.ts';
import { STATUS_SQL, statusFromRows } from '../spend/status.ts';
import { BIGGEST_TABLES, BLOB_WINDOW_MS, CONVERGING_WINDOW_MS, DAY_MS, DETAILS_DEFERRED_GRAMMAR, DETAILS_DEFERRED_MARKER, FLEET_HOLD_AUDIT_PREFIX, HOLD_MIN_AGE_MS, LIST_CAP, SPEND_KINDS, STALLED_MIN_RUNS, UNREACHABLE_LONG_MS, UNREACHABLE_MS, WEEK_MS } from './constants.ts';
import { buildReport } from './build.ts';
import type {
  ActivationRow,
  BoardsRaw,
  ConvergingRow,
  CounterRow,
  EngagementRaw,
  FetchesRaw,
  FetchRow,
  HoldRow,
  KindSpend,
  Loaded,
  MoneyRaw,
  PeriodRow,
  PolicyRaw,
  PostingsRaw,
  PublicationRaw,
  FreshnessInput,
  ReportInput,
  RetentionRaw,
  TableSize,
  WeeklyReport,
  WindowName,
} from './types.ts';
import { computeWindow } from './window.ts';

/** What the loader needs of a connection: ONE session (a `pg.Client` or a client checked out of a pool), never a pool. */
export interface ReportClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount?: number | null }>;
}

export interface LoadOptions {
  /** The clock of the report. */
  readonly now: Date;
  /** Pins the start of the week (default `now` minus 168 elapsed hours). */
  readonly weekStart?: Date;
  /** The monthly running cost in EUR, when the caller knows it. */
  readonly monthlyCostEur?: number | null;
  /** The freshness sample of the week (row D22), as read from `--freshness <file>`: handed to the builder as it is, never read from the database. */
  readonly freshness?: FreshnessInput;
  /** Row D14b-4: also read the Blob publication lines (`publication.ts`, 4 more statements and a savepoint). Off by default: a report without it is what it was. */
  readonly publication?: boolean;
}

/** One statement longer than this fails the section (not the report). */
export const STATEMENT_TIMEOUT_MS = 30_000;

// ---------------------------------------------------------------------------------------------------------------------------------------
// Row readers: strict, so a column of the wrong type fails its section loudly instead of reading as a zero
// ---------------------------------------------------------------------------------------------------------------------------------------

const text = (value: unknown): string => {
  if (typeof value !== 'string') throw new TypeError('column is not text');
  return value;
};
function count(value: unknown): number {
  const n = typeof value === 'bigint' ? Number(value) : typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new RangeError('column is not a non-negative safe integer');
  return n;
}
function seconds(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError('column is not a finite number');
  return Math.max(0, Math.round(value * 1000) / 1000);
}
function instant(value: unknown): string {
  const date = value instanceof Date ? value : typeof value === 'string' ? new Date(value) : null;
  if (date === null || Number.isNaN(date.getTime())) throw new RangeError('column is not an instant');
  return date.toISOString();
}
function micro(value: unknown): number {
  const digits = /^(\d{1,6})(?:\.(\d{1,6}))?$/.exec(text(value));
  if (digits === null) throw new RangeError('column is not an amount of USD');
  return Number(digits[1]) * 1_000_000 + Number((digits[2] ?? '').padEnd(6, '0'));
}
const bool = (value: unknown): boolean => {
  if (typeof value !== 'boolean') throw new TypeError('column is not a boolean');
  return value;
};
const windowName = (value: unknown): WindowName => (value === 'current' ? 'current' : value === 'previous' ? 'previous' : fail('window'));
function fail(what: string): never {
  throw new RangeError(`unexpected ${what}`);
}

/** The code of a failure: an SQLSTATE, else the error's own name when it is a plain identifier, else a generic word. Never the message (it may quote data). */
export function failureCode(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
  const name = error instanceof Error ? error.name : '';
  if (name !== '' && name !== 'Error' && /^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(name)) return name;
  return 'query_failed';
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (a) counters
// ---------------------------------------------------------------------------------------------------------------------------------------

const COUNTERS_SQL = `
SELECT CASE WHEN day >= $1::date THEN 'current' ELSE 'previous' END AS win, kind,
       CASE WHEN kind = 'view' THEN key END AS region,
       sum(n)::text AS n, count(DISTINCT key)::int AS keys
  FROM counters
 WHERE day >= $2::date AND day < $3::date AND kind IN ('view', 'click', 'alert')
 GROUP BY 1, 2, 3
 ORDER BY 1, 2, 3`;
const MONTH_VIEWS_SQL = `SELECT coalesce(sum(n), 0)::text AS n, count(*)::int AS found FROM counters WHERE kind = 'view' AND day >= $1::date AND day < $2::date`;

async function loadEngagement(client: ReportClient, input: ReportInput['window']): Promise<EngagementRaw> {
  const rows = (await client.query(COUNTERS_SQL, [input.counterFrom, input.counterPreviousFrom, input.counterTo])).rows;
  const month = (await client.query(MONTH_VIEWS_SQL, [input.monthFrom, input.counterTo])).rows[0];
  return {
    rows: rows.map((row): CounterRow => ({ window: windowName(row.win), kind: text(row.kind), region: row.region === null ? null : text(row.region), n: count(row.n), keys: count(row.keys) })),
    monthViews: month === undefined || count(month.found) === 0 ? null : count(month.n),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (b) boards, fetches, postings
// ---------------------------------------------------------------------------------------------------------------------------------------

const TIERS_SQL = `
SELECT ats, tier, count(*)::int AS n, count(*) FILTER (WHERE last_healthy_fetch_at IS NULL)::int AS never_healthy, min(last_healthy_fetch_at) AS oldest
  FROM boards GROUP BY ats, tier ORDER BY ats, tier`;

/** The boards with a reason to be called unreachable; `age_s` counts from the last healthy fetch, or from the creation of a board that never had one. */
const REASON_BOARDS = `
SELECT id, ats, tier, blocked_by_robots, not_found_count, consecutive_failures, last_healthy_fetch_at,
       extract(epoch FROM ($1::timestamptz - coalesce(last_healthy_fetch_at, created_at)))::float8 AS age_s
  FROM boards WHERE tier = 'gone' OR blocked_by_robots OR not_found_count > 0 OR consecutive_failures > 0`;
const UNREACHABLE_SQL = `
SELECT ats, count(*)::int AS total,
       count(*) FILTER (WHERE tier = 'gone')::int AS gone,
       count(*) FILTER (WHERE tier <> 'gone' AND blocked_by_robots)::int AS robots_blocked,
       count(*) FILTER (WHERE tier <> 'gone' AND not_found_count > 0)::int AS not_found,
       count(*) FILTER (WHERE tier <> 'gone' AND consecutive_failures > 0)::int AS failing,
       count(*) FILTER (WHERE tier <> 'gone' AND age_s > $2::float8)::int AS over_24h,
       count(*) FILTER (WHERE tier <> 'gone' AND age_s > $3::float8)::int AS over_7d
  FROM (${REASON_BOARDS}) u GROUP BY ats ORDER BY ats`;
const UNREACHABLE_LIST_SQL = `
SELECT id::text AS board_id, ats, tier, blocked_by_robots, not_found_count, consecutive_failures, last_healthy_fetch_at IS NULL AS never_healthy, age_s
  FROM (${REASON_BOARDS}) u ORDER BY (tier = 'gone'), age_s DESC, id LIMIT $2::int`;
/** One statement for the overdue boards AND the window they are overdue by (`visibility_settings.board_max_age`): a missing settings row makes the cross join empty, which the loader refuses. */
const SETTINGS_SQL = `SELECT extract(epoch FROM board_max_age)::float8 AS secs FROM visibility_settings`;
/** A board of a source that is switched OFF (row D27a) is never due, so it is not overdue (row D27c): a deliberate stop has its own line. A source with no `ats_terms` row is on. The switch's SQL has one home (`sourceEnabledSql`). */
const OVERDUE_SQL = `
SELECT tier, count(*)::int AS n, max(extract(epoch FROM ($1::timestamptz - next_due_at)))::float8 AS worst
  FROM boards WHERE tier <> 'gone' AND next_due_at IS NOT NULL AND next_due_at < $1::timestamptz - make_interval(secs => $2::float8)
   AND ${sourceEnabledSql('boards')}
 GROUP BY tier ORDER BY tier`;

/** The switch of every source with an `ats_terms` row (row D27a): a handful of rows. */
const SWITCHES_SQL = `SELECT ats, enabled, disabled_at, disabled_reason FROM ats_terms ORDER BY ats`;
/**
 * The open postings on the boards of the sources that are OFF (`$1`), run ONLY when one is: each board is probed once through `postings_board_id_lifecycle_idx` (the LATERAL count fixes a nested loop; a plain join
 * with `GROUP BY` was planned as a hash join over a sequential read of `postings` at 100,000 rows, the shape `volume.db.test.ts` refuses).
 */
const OPEN_ON_OFF_SQL = `
SELECT b.ats, sum(c.n)::int AS n
  FROM boards b CROSS JOIN LATERAL (SELECT count(*)::int AS n FROM postings p WHERE p.board_id = b.id AND p.lifecycle = 'open') c
 WHERE b.ats = ANY($1::text[]) GROUP BY b.ats`;

/**
 * Row D27b, ONE statement for both lines (the loader's statement count has no room for a second one). `held`: the boards the fleet guard is holding: still in a not-found streak (not `gone`, `not_found_count >= 1`)
 * AND with a not-found fetch row since the streak began whose `error` starts with the guard's marker (the commit writes it on the fetch row it holds); a board that answered healthy since has its streak reset and drops
 * out. The streak boards are a handful, each probed once through `fetches_board_id_started_at_idx`; `n` is the boards and `oldest_s` the age of the oldest streak. `gone`: a `gone` board is never fetched again, so its
 * `last_fetch_at` is the observation that made it `gone` (a reinstated board leaves the tier); `n` is the boards that went `gone` between `$3` and `$1`.
 */
const FLEET_SQL = `
SELECT 'held' AS kind, b.ats, count(*)::int AS n, max(extract(epoch FROM ($1::timestamptz - b.first_not_found_at)))::float8 AS oldest_s
  FROM boards b
 WHERE b.tier <> 'gone' AND b.not_found_count >= 1 AND b.first_not_found_at IS NOT NULL
   AND EXISTS (SELECT 1 FROM fetches f WHERE f.board_id = b.id AND f.started_at >= b.first_not_found_at AND f.outcome = 'not_found' AND starts_with(f.error, $2::text))
 GROUP BY b.ats
UNION ALL
SELECT 'gone', ats, count(*)::int, NULL::float8 FROM boards WHERE tier = 'gone' AND last_fetch_at >= $3::timestamptz AND last_fetch_at <= $1::timestamptz GROUP BY ats
ORDER BY 1, 2`;

/**
 * Row D27d, ONE statement: the CONVERGING boards per source. A capped run writes its fetch row as `failed` with an `error` that starts with the classifier's marker and a fixed grammar (`constants.ts`): `$1` is the
 * report's `now`, `$2` the start of the window (a day back), `$3` the marker (cheap prefix test), `$4` the grammar, `$5` the runs that make a stall. `added` is the postings the run NEWLY completed; `owed` what is still
 * owed (`+` marks a floor: the list did not finish, so the number is unknown); `stored` the postings kept as presence only.
 *
 * PROGRESS means the board got closer to complete, not that a run fetched details: a capped run made progress when it added postings (`added > 0`) AND, when the window holds an earlier capped row, either `owed` fell or
 * `stored` grew between it and the run before (a run that re-fetches the same details, or whose details never match the list ids, can show `added > 0` once and then never moves `owed` or `stored`). When either of the two
 * rows has an unknown `owed` (a floor) the numbers cannot be compared, and `added > 0` alone decides. With one capped row `added > 0` is enough. A board with at least `$5` capped runs in the window whose LATEST TWO
 * both made no progress is STALLED (backlog 257 j: one zero run after progress is a busy shard, not a stall). A board counts only while it is not `gone`, its source is on, and it has had no healthy fetch since its last
 * capped run. The read is one range scan of `fetches_started_at_idx` over the window, filtered to `failed` rows.
 */
const CONVERGING_SQL = `
WITH parsed AS (
  SELECT f.board_id, f.started_at, regexp_match(f.error, $4::text) AS g
    FROM fetches f
   WHERE f.started_at >= $2::timestamptz AND f.started_at <= $1::timestamptz AND f.outcome = 'failed' AND starts_with(f.error, $3::text)
), capped AS (
  SELECT board_id, started_at, (g)[1]::int AS added, (g)[2]::bigint AS owed, ((g)[3] = '+') AS is_floor, (g)[4]::int AS stored FROM parsed WHERE g IS NOT NULL
), per_board AS (
  SELECT board_id, count(*)::int AS runs, max(started_at) AS last_at,
         (array_agg(added ORDER BY started_at DESC))[1] AS added, (array_agg(owed ORDER BY started_at DESC))[1] AS owed, (array_agg(is_floor ORDER BY started_at DESC))[1] AS is_floor, (array_agg(stored ORDER BY started_at DESC))[1] AS stored,
         (array_agg(owed ORDER BY started_at DESC))[2] AS prev_owed, (array_agg(is_floor ORDER BY started_at DESC))[2] AS prev_floor, (array_agg(stored ORDER BY started_at DESC))[2] AS prev_stored,
         (array_agg(added ORDER BY started_at DESC))[2] AS prev_added, (array_agg(owed ORDER BY started_at DESC))[3] AS prev2_owed, (array_agg(is_floor ORDER BY started_at DESC))[3] AS prev2_floor, (array_agg(stored ORDER BY started_at DESC))[3] AS prev2_stored
    FROM capped GROUP BY board_id
), judged AS (
  SELECT p.*,
         (p.added > 0 AND (p.runs < 2 OR p.is_floor OR p.prev_floor OR p.owed < p.prev_owed OR p.stored > p.prev_stored)) AS progress,
         (p.prev_added > 0 AND (p.runs < 3 OR p.prev_floor OR p.prev2_floor OR p.prev_owed < p.prev2_owed OR p.prev_stored > p.prev2_stored)) AS prev_progress
    FROM per_board p
)
SELECT b.ats, count(*)::int AS boards,
       count(*) FILTER (WHERE j.runs >= $5::int AND NOT j.progress AND NOT j.prev_progress)::int AS stalled,
       coalesce(sum(j.owed) FILTER (WHERE NOT j.is_floor), 0)::text AS owed,
       count(*) FILTER (WHERE j.is_floor)::int AS owed_unknown
  FROM judged j JOIN boards b ON b.id = j.board_id
 WHERE b.tier <> 'gone' AND (b.last_healthy_fetch_at IS NULL OR b.last_healthy_fetch_at < j.last_at) AND ${sourceEnabledSql('b')}
 GROUP BY b.ats ORDER BY b.ats`;

class MissingSettings extends Error {
  override name = 'visibility_settings_missing';
}

async function loadBoards(client: ReportClient, window: ReportInput['window']): Promise<BoardsRaw> {
  const settings = (await client.query(SETTINGS_SQL)).rows[0];
  if (settings === undefined) throw new MissingSettings('no visibility_settings row');
  const overdueAfterSeconds = seconds(settings.secs);
  const tiers = (await client.query(TIERS_SQL)).rows;
  const unreachable = (await client.query(UNREACHABLE_SQL, [window.now, UNREACHABLE_MS / 1000, UNREACHABLE_LONG_MS / 1000])).rows;
  const list = (await client.query(UNREACHABLE_LIST_SQL, [window.now, LIST_CAP])).rows;
  const overdue = (await client.query(OVERDUE_SQL, [window.now, overdueAfterSeconds])).rows;
  const switches = (await client.query(SWITCHES_SQL)).rows;
  const off = switches.filter((row) => row.enabled === false).map((row) => text(row.ats));
  const fleet = (await client.query(FLEET_SQL, [window.now, FLEET_HOLD_AUDIT_PREFIX, new Date(Date.parse(window.now) - WEEK_MS).toISOString()])).rows;
  const holds = fleet.filter((row) => row.kind === 'held');
  const goneRecent = fleet.filter((row) => row.kind === 'gone');
  const converging = (await client.query(CONVERGING_SQL, [window.now, new Date(Date.parse(window.now) - CONVERGING_WINDOW_MS).toISOString(), DETAILS_DEFERRED_MARKER, DETAILS_DEFERRED_GRAMMAR, STALLED_MIN_RUNS])).rows;
  const open = off.length === 0 ? [] : (await client.query(OPEN_ON_OFF_SQL, [off])).rows;
  return {
    tiers: tiers.map((row) => ({ ats: text(row.ats), tier: text(row.tier), n: count(row.n), neverHealthy: count(row.never_healthy), oldestHealthyAt: row.oldest === null ? null : instant(row.oldest) })),
    unreachable: unreachable.map((row) => ({ ats: text(row.ats), total: count(row.total), gone: count(row.gone), robotsBlocked: count(row.robots_blocked), notFound: count(row.not_found), failing: count(row.failing), over24h: count(row.over_24h), over7d: count(row.over_7d) })),
    unreachableList: list.map((row) => ({
      boardId: count(row.board_id),
      ats: text(row.ats),
      tier: text(row.tier),
      consecutiveFailures: count(row.consecutive_failures),
      notFoundCount: count(row.not_found_count),
      robotsBlocked: bool(row.blocked_by_robots),
      neverHealthy: bool(row.never_healthy),
      ageSeconds: seconds(row.age_s),
    })),
    overdue: overdue.map((row) => ({ tier: text(row.tier), n: count(row.n), worstLateSeconds: seconds(row.worst) })),
    overdueAfterSeconds,
    switches: switches.map((row) => ({ ats: text(row.ats), enabled: bool(row.enabled), disabledAt: row.disabled_at === null ? null : instant(row.disabled_at), disabledReason: row.disabled_reason === null ? null : text(row.disabled_reason), openPostings: row.enabled === true ? 0 : count(open.find((candidate) => candidate.ats === row.ats)?.n ?? 0) })),
    fleetHolds: holds.map((row) => ({ ats: text(row.ats), boards: count(row.n), oldestAgeSeconds: seconds(row.oldest_s) })),
    goneRecent: goneRecent.map((row) => ({ ats: text(row.ats), n: count(row.n) })),
    converging: converging.map((row): ConvergingRow => ({ ats: text(row.ats), boards: count(row.boards), stalled: count(row.stalled), owed: count(row.owed), owedUnknown: count(row.owed_unknown) })),
  };
}

/** Both weeks in one pass over the `fetches_started_at_idx` range; the day is the UTC date of `started_at`. */
const FETCHES_SQL = `
SELECT CASE WHEN f.started_at >= $2::timestamptz THEN 'current' ELSE 'previous' END AS win, b.ats,
       (f.started_at AT TIME ZONE 'UTC')::date::text AS day, f.outcome, f.http_status, count(*)::int AS n
  FROM fetches f JOIN boards b ON b.id = f.board_id
 WHERE f.started_at >= $1::timestamptz AND f.started_at < $3::timestamptz
 GROUP BY 1, 2, 3, 4, 5 ORDER BY 1, 2, 3, 4, 5`;
const HEALTHY_24H_SQL = `
SELECT b.ats, count(*)::int AS healthy
  FROM fetches f JOIN boards b ON b.id = f.board_id
 WHERE f.started_at >= $1::timestamptz AND f.started_at < $2::timestamptz AND f.outcome = 'healthy'
 GROUP BY b.ats ORDER BY b.ats`;

async function loadFetches(client: ReportClient, window: ReportInput['window']): Promise<FetchesRaw> {
  const rows = (await client.query(FETCHES_SQL, [window.previousStart, window.start, window.end])).rows;
  const nowMs = Date.parse(window.now);
  const since = new Date(nowMs - DAY_MS).toISOString();
  const healthy = (await client.query(HEALTHY_24H_SQL, [since, window.now])).rows;
  return {
    rows: rows.map((row): FetchRow => ({ window: windowName(row.win), ats: text(row.ats), day: text(row.day), outcome: text(row.outcome), httpStatus: row.http_status === null ? null : count(row.http_status), n: count(row.n) })),
    healthyLast24h: healthy.map((row) => ({ ats: text(row.ats), healthy: count(row.healthy) })),
  };
}

/** `countCards`' card id, from the same constant: the cluster key, else `u{posting_id}`. */
const VISIBLE_SQL = `
SELECT count(*)::int AS visible,
       count(DISTINCT coalesce(cluster_key, '${UNASSIGNED_KEY_PREFIX}' || posting_id::text))::int AS cards,
       count(*) FILTER (WHERE first_seen_at >= $1::timestamptz AND first_seen_at < $2::timestamptz)::int AS fresh
  FROM visible_postings`;
const POSTING_COUNTS_SQL = `
SELECT 'first_seen' AS what, (first_seen_at >= $2::timestamptz) AS is_current, count(*)::int AS n
  FROM postings WHERE first_seen_at >= $1::timestamptz AND first_seen_at < $3::timestamptz GROUP BY 2
UNION ALL
SELECT 'closed', (closed_at >= $2::timestamptz), count(*)::int
  FROM postings WHERE lifecycle = 'closed' AND closed_at >= $1::timestamptz AND closed_at < $3::timestamptz GROUP BY 2`;

async function loadPostings(client: ReportClient, window: ReportInput['window']): Promise<PostingsRaw> {
  const visible = (await client.query(VISIBLE_SQL, [window.start, window.end])).rows[0];
  if (visible === undefined) throw new RangeError('no visible row');
  const rows = (await client.query(POSTING_COUNTS_SQL, [window.previousStart, window.start, window.end])).rows;
  const pick = (what: string, current: boolean): number => count(rows.find((row) => row.what === what && row.is_current === current)?.n ?? 0);
  return {
    visible: count(visible.visible),
    cards: count(visible.cards),
    visibleFirstSeenInWindow: count(visible.fresh),
    firstSeen: { current: pick('first_seen', true), previous: pick('first_seen', false) },
    closedStillClosed: { current: pick('closed', true), previous: pick('closed', false) },
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (c) money
// ---------------------------------------------------------------------------------------------------------------------------------------

const PERIODS_SQL = `SELECT provider_period, billed_usd::text AS billed, reserved_usd::text AS reserved, unattributed_usd::text AS unattributed, calls FROM model_spend WHERE provider_period = ANY($1::text[]) ORDER BY provider_period`;
const HOLD_TOTALS_SQL = `
SELECT a.state, count(*)::int AS n, coalesce(sum(r.amount_usd), 0)::text AS usd
  FROM attempts a JOIN reservations r ON r.attempt_id = a.attempt_id
 WHERE r.released_at IS NULL AND a.state IN ('uncertain', 'sent') AND a.created_at <= $1::timestamptz - make_interval(secs => $2::float8)
 GROUP BY a.state`;
const HOLD_LIST_SQL = `
SELECT a.attempt_id::text AS attempt_id, a.kind, a.provider_period, r.amount_usd::text AS amount, extract(epoch FROM ($1::timestamptz - a.created_at))::float8 AS age_s
  FROM attempts a JOIN reservations r ON r.attempt_id = a.attempt_id
 WHERE r.released_at IS NULL AND a.state = 'uncertain' AND a.created_at <= $1::timestamptz - make_interval(secs => $2::float8)
 ORDER BY a.created_at, a.attempt_id LIMIT $3::int`;

/** The UTC month before the one of `now`, `YYYY-MM`. */
function previousPeriod(now: Date): string {
  return providerPeriod(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
}

async function loadMoney(client: ReportClient, window: ReportInput['window']): Promise<MoneyRaw> {
  const now = new Date(window.now);
  const period = providerPeriod(now);
  const periods = (await client.query(PERIODS_SQL, [[period, previousPeriod(now)]])).rows;
  const status = statusFromRows((await client.query(STATUS_SQL, [period, null])).rows, period);
  const totals = (await client.query(HOLD_TOTALS_SQL, [window.now, HOLD_MIN_AGE_MS / 1000])).rows;
  const list = (await client.query(HOLD_LIST_SQL, [window.now, HOLD_MIN_AGE_MS / 1000, LIST_CAP])).rows;
  const total = (state: string): { count: number; amountMicro: number } => {
    const row = totals.find((candidate) => candidate.state === state);
    return row === undefined ? { count: 0, amountMicro: 0 } : { count: count(row.n), amountMicro: micro(row.usd) };
  };
  const byKind: Record<string, KindSpend> = {};
  for (const kind of SPEND_KINDS) {
    const figures = status.byKind[kind];
    byKind[kind] = { billedMicro: Number(figures.billedMicro), reservedMicro: Number(figures.reservedMicro), headroomMicro: Number(status.headroomMicro[kind]) };
  }
  return {
    currentPeriod: period,
    periods: periods.map((row): PeriodRow => ({ period: text(row.provider_period), billedMicro: micro(row.billed), reservedMicro: micro(row.reserved), unattributedMicro: micro(row.unattributed), calls: count(row.calls) })),
    byKind,
    uncertainCount: status.uncertainCount,
    caps: { totalMicro: Number(status.caps.totalMicro), optionalMicro: Number(status.caps.optionalMicro), coreReserveMicro: Number(status.caps.coreReserveMicro), evalRunMicro: Number(status.caps.evalRunMicro) },
    holds: {
      count: total('uncertain').count,
      amountMicro: total('uncertain').amountMicro,
      rows: list.map((row): HoldRow => ({ attemptId: text(row.attempt_id), kind: text(row.kind), period: text(row.provider_period), amountMicro: micro(row.amount), ageSeconds: seconds(row.age_s) })),
    },
    staleSent: total('sent'),
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (d) retention and growth, policy
// ---------------------------------------------------------------------------------------------------------------------------------------

const BIGGEST_SQL = `
SELECT c.relname, c.reltuples::float8 AS estimated_rows, pg_total_relation_size(c.oid)::float8 AS bytes
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r' ORDER BY 3 DESC, 1 LIMIT $1::int`;
const DATABASE_SIZE_SQL = `SELECT pg_database_size(current_database())::float8 AS bytes`;

const tableSize = (row: Record<string, unknown>): TableSize => {
  const estimate = row.estimated_rows;
  if (typeof estimate !== 'number' || !Number.isFinite(estimate)) throw new RangeError('estimate is not a number');
  const bytes = row.bytes;
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) throw new RangeError('bytes is not a size');
  return { name: text(row.relname), estimatedRows: estimate < 0 ? null : Math.round(estimate), bytes: Math.round(bytes) };
};

async function loadRetention(client: ReportClient): Promise<RetentionRaw> {
  // The same two statements the purge reports as `growth` (`pipeline/retention/growth.ts`): catalog estimates, no table is scanned.
  const growthRows = (await client.query(GROWTH_TABLES_SQL, [[...GROWTH_TABLES]])).rows;
  const hosts = count((await client.query(GROWTH_HOSTS_SQL, [GROWTH_HOST_CAP + 1])).rows[0]?.n ?? 0);
  const biggest = (await client.query(BIGGEST_SQL, [BIGGEST_TABLES])).rows;
  const size = (await client.query(DATABASE_SIZE_SQL)).rows[0];
  if (size === undefined || typeof size.bytes !== 'number') throw new RangeError('no database size');
  return {
    growth: {
      tables: GROWTH_TABLES.flatMap((name) => {
        const row = growthRows.find((candidate) => candidate.relname === name);
        return row === undefined ? [] : [tableSize(row)];
      }),
      robotsCacheHosts: { count: Math.min(hosts, GROWTH_HOST_CAP), capped: hosts > GROWTH_HOST_CAP },
    },
    biggest: biggest.map(tableSize),
    databaseBytes: Math.round(size.bytes),
  };
}

const ACTIVE_POLICY_SQL = `SELECT version, activated_at FROM active_policy_version`;
const ACTIVATIONS_SQL = `
SELECT version, previous_version, kind, activated_at, (activated_at >= $2::timestamptz) AS is_current
  FROM policy_activations WHERE activated_at >= $1::timestamptz AND activated_at < $3::timestamptz ORDER BY activated_at, id LIMIT 200`;

async function loadPolicy(client: ReportClient, window: ReportInput['window']): Promise<PolicyRaw> {
  const active = (await client.query(ACTIVE_POLICY_SQL)).rows[0];
  if (active === undefined) throw new RangeError('no active_policy_version row');
  const rows = (await client.query(ACTIVATIONS_SQL, [window.previousStart, window.start, window.end])).rows;
  const current = rows.filter((row) => bool(row.is_current)).map((row): ActivationRow => ({ version: text(row.version), previousVersion: text(row.previous_version), kind: text(row.kind), activatedAt: instant(row.activated_at) }));
  return { activeVersion: text(active.version), activeSince: instant(active.activated_at), activations: { current, previousCount: rows.length - current.length } };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// (g) the Blob publication lines (row D14b-4): read-only, four statements, only when `LoadOptions.publication` is set
// ---------------------------------------------------------------------------------------------------------------------------------------

const PUBLICATION_OPS = ['put', 'list', 'del'] as const;

const publicationCount = (value: unknown): number => {
  const n = typeof value === 'bigint' ? Number(value) : typeof value === 'string' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) throw new RangeError('column is not a non-negative safe integer');
  return n;
};
const publicationInstant = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) throw new RangeError('column is not an instant');
  return date.toISOString();
};

const OPS_SQL = `
SELECT op, coalesce(sum(n) FILTER (WHERE "at" > $1::timestamptz AND "at" <= $2::timestamptz), 0)::text AS window_n,
          coalesce(sum(n) FILTER (WHERE "at" >= $3::timestamptz AND "at" < $4::timestamptz), 0)::text AS week_n,
          (count(*) FILTER (WHERE "at" > $1::timestamptz AND "at" <= $2::timestamptz AND outcome IN ('failed', 'quota')))::int AS failed,
          min("at") AS first_at
  FROM blob_ops GROUP BY op`;
const BLOBS_SQL = `
SELECT count(*)::int AS rows,
       (count(*) FILTER (WHERE state <> 'deleted'))::int AS live_blobs,
       coalesce(sum(bytes) FILTER (WHERE state <> 'deleted'), 0)::text AS live_bytes,
       (count(*) FILTER (WHERE uploaded_at >= $1::timestamptz AND uploaded_at < $2::timestamptz))::int AS up_blobs,
       coalesce(sum(bytes) FILTER (WHERE uploaded_at >= $1::timestamptz AND uploaded_at < $2::timestamptz), 0)::text AS up_bytes
  FROM snapshot_blobs`;
const GENERATIONS_SQL = `
SELECT count(*)::int AS rows,
       (count(*) FILTER (WHERE served_at IS NOT NULL AND served_at >= $1::timestamptz AND served_at < $2::timestamptz))::int AS served,
       (count(*) FILTER (WHERE state = 'abandoned' AND cut_at >= $1::timestamptz AND cut_at < $2::timestamptz))::int AS abandoned
  FROM snapshot_generations`;
const BLOBGET_SQL = `SELECT day::text AS day, sum(n)::text AS n FROM counters WHERE kind = 'blobget' AND day >= $1::date AND day < $2::date GROUP BY day ORDER BY day`;

/** The statements `loadPublication` runs: pinned by a test, like the loader's own. */
export const PUBLICATION_STATEMENTS = 4;

export async function loadPublication(client: ReportClient, window: ReportInput['window']): Promise<PublicationRaw> {
  const since = new Date(Date.parse(window.now) - BLOB_WINDOW_MS).toISOString();
  const ops = (await client.query(OPS_SQL, [since, window.now, window.start, window.end])).rows;
  const windowByOp = { put: 0, list: 0, del: 0 };
  const weekByOp = { put: 0, list: 0, del: 0 };
  let failedCalls = 0;
  let firstCallAt: string | null = null;
  for (const row of ops) {
    const op = String(row.op);
    if (!(PUBLICATION_OPS as readonly string[]).includes(op)) continue; // `head` and `get` are simple operations: not part of these lines
    windowByOp[op as (typeof PUBLICATION_OPS)[number]] = publicationCount(row.window_n);
    weekByOp[op as (typeof PUBLICATION_OPS)[number]] = publicationCount(row.week_n);
    failedCalls += publicationCount(row.failed);
  }
  for (const row of ops) {
    const first = publicationInstant(row.first_at);
    if (first !== null && (firstCallAt === null || first < firstCallAt)) firstCallAt = first;
  }
  const blobs = (await client.query(BLOBS_SQL, [window.start, window.end])).rows[0];
  const generations = (await client.query(GENERATIONS_SQL, [window.start, window.end])).rows[0];
  const blobget = (await client.query(BLOBGET_SQL, [window.counterFrom, window.counterTo])).rows;
  if (blobs === undefined || generations === undefined) throw new RangeError('an aggregate returned no row');
  return {
    firstCallAt,
    windowByOp,
    weekByOp,
    failedCalls,
    blobRows: publicationCount(blobs.rows),
    live: { blobs: publicationCount(blobs.live_blobs), bytes: publicationCount(blobs.live_bytes) },
    uploadedInWeek: { blobs: publicationCount(blobs.up_blobs), bytes: publicationCount(blobs.up_bytes) },
    blobgetDays: blobget.map((row) => ({ day: String(row.day), n: publicationCount(row.n) })),
    generationRows: publicationCount(generations.rows),
    servedInWeek: publicationCount(generations.served),
    abandonedInWeek: publicationCount(generations.abandoned),
  };
}


// ---------------------------------------------------------------------------------------------------------------------------------------

export async function loadReportInput(client: ReportClient, options: LoadOptions): Promise<ReportInput> {
  const window = computeWindow(options.now, options.weekStart);
  const monthlyCostEur = options.monthlyCostEur ?? null;
  if (monthlyCostEur !== null && (!Number.isFinite(monthlyCostEur) || monthlyCostEur < 0)) throw new RangeError('monthlyCostEur must be a non-negative number');
  let broken = false;
  const section = async <T>(load: () => Promise<T>): Promise<Loaded<T>> => {
    if (broken) return { ok: false, code: 'connection_lost' };
    try {
      await client.query('SAVEPOINT report_section');
    } catch {
      broken = true;
      return { ok: false, code: 'connection_lost' };
    }
    try {
      const data = await load();
      await client.query('RELEASE SAVEPOINT report_section');
      return { ok: true, data };
    } catch (error) {
      try {
        await client.query('ROLLBACK TO SAVEPOINT report_section');
        await client.query('RELEASE SAVEPOINT report_section');
      } catch {
        broken = true;
      }
      return { ok: false, code: failureCode(error) };
    }
  };
  try {
    // `now` came from a Date: `toISOString()` is digits, dashes, colons, `T`, `.` and `Z`, so it is safe in a `SET`. The BEGIN is inside the try: a failing SET after it must still be rolled back.
    await client.query(`BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL TIME ZONE 'UTC'; SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}; SET LOCAL lock_timeout = 2000; SET LOCAL jb.as_of = '${window.now}'`);
    const engagement = await section(() => loadEngagement(client, window));
    const boards = await section(() => loadBoards(client, window));
    const fetches = await section(() => loadFetches(client, window));
    const postings = await section(() => loadPostings(client, window));
    const money = await section(() => loadMoney(client, window));
    const retention = await section(() => loadRetention(client));
    const policy = await section(() => loadPolicy(client, window));
    const publication = options.publication === true ? await section(() => loadPublication(client, window)) : undefined;
    return { window, monthlyCostEur, ...(options.freshness === undefined ? {} : { freshness: options.freshness }), engagement, boards, fetches, postings, money, retention, policy, ...(publication === undefined ? {} : { publication }) };
  } finally {
    // A read-only transaction has nothing to commit; ROLLBACK is valid in any state, and drops the `SET LOCAL`s.
    await client.query('ROLLBACK').catch(() => undefined);
  }
}

/** Loads and builds: the one call the CLI makes. */
export async function generateReport(client: ReportClient, options: LoadOptions): Promise<WeeklyReport> {
  return buildReport(await loadReportInput(client, options));
}
