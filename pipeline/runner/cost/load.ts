/**
 * The READ-ONLY statements of the cost model, the waves and the shard plan (row D15b). Each is ONE statement over the structural `CostDb` (a `pg.Pool` or `pg.Client`
 * satisfies it; nothing here imports `pg`), parameterised, bounded, and writes nothing. The clock is an argument.
 *
 *  - `loadCostHistory`  the median and the 90th percentile of the last `HISTORY_SAMPLES` completed fetches of each ATS (one statement, a few probes per ATS: see `HISTORY_SQL`). THERE IS NO DURATION COLUMN in `fetches` (it has `started_at` and
 *                       nothing for the end), so a duration is derived from what the commit writes: `boards.last_fetch_at` is the observation's `observedAt` (the instant the result was
 *                       complete) and `fetches.started_at` is the instant the fetch started, so `last_fetch_at - started_at` IS that poll's duration for the board's NEWEST fetch. An older
 *                       fetch of a board is at least one cadence (2 h) before `last_fetch_at`, longer than any lease (30 min), so the bound `0 <= diff <= MAX_SAMPLE_MS` keeps exactly the
 *                       newest fetch of each board and nothing else. One probe of `fetches_board_id_started_at_idx` per board read, newest board first, stopping at the 50th row.
 *  - `peekDue`          the next boards of this shard in `DUE_ORDER`, WITHOUT the lock the claim takes: the wave planner reads their ATS and host to size the claim. The text is built from
 *                       the claim's own exported pieces (`DUE_WHERE_SQL`, `dueOrderTerms`, `shardExpressionSql`) and a test pins it against `buildDueQuery`.
 *  - `loadPlanBoards`   the boards due now or within the look-ahead, for `planShards`.
 *  - `readCarryOver`    how many boards of this shard are still due after the run, and how many of them are more than 8 h overdue.
 */
import { buildDueQuery, DUE_PLACEHOLDERS, DUE_WHERE_SQL, dueOrderTerms } from '../../claim/dueSql.ts';
import { shardExpressionSql } from '../../claim/shard.ts';
import { VISIBILITY_WINDOW_MS, type SchedulePolicy } from '../../scheduling/policy.ts';
import { DEFAULT_COST_TABLE, HISTORY_SAMPLES, HISTORY_WINDOW_MS, MAX_SAMPLE_MS, PLAN_LOOKAHEAD_MS, PLAN_MAX_BOARDS } from './constants.ts';
import { summariseDurations, type AtsHistory, type CostHistory } from './estimate.ts';

export interface CostDb {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

const finite = (value: unknown): number | null => {
  const number = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : Number.NaN;
  return Number.isFinite(number) ? number : null;
};

// ---------------------------------------------------------------------------------------------------------------------------------------
// the history of real durations
// ---------------------------------------------------------------------------------------------------------------------------------------

/**
 * `$1` the ATS keys, `$2` the oldest `last_fetch_at` read, `$3` the samples per ATS, `$4` the longest duration kept (ms). PER ATS: the `$3` boards of the ATS fetched most recently
 * (newest `last_fetch_at` first, a LIMIT inside the LATERAL), each probed ONCE for its newest fetch through `fetches_board_id_started_at_idx` (a second LATERAL with LIMIT 1); a row that is
 * not a duration is dropped. So the probes are at most `$3` per ATS, and a rare ATS costs one probe per board it has: never a walk over the fetches of the window, which cost 288,000 probes
 * and 437 ms at 72,000 fetches in the first version of this statement (D15b-4). A sample is "the newest fetch of one of the 50 boards of the ATS fetched last": one per board, never two from one.
 */
export const HISTORY_SQL = `SELECT a.ats AS ats, d.ms AS ms
  FROM unnest($1::text[]) AS a(ats)
 CROSS JOIN LATERAL (
   SELECT floor(extract(epoch FROM (b.last_fetch_at - f.started_at)) * 1000)::float8 AS ms
     FROM (SELECT recent.id, recent.last_fetch_at FROM boards recent
            WHERE recent.ats = a.ats AND recent.last_fetch_at >= $2::timestamptz
            ORDER BY recent.last_fetch_at DESC
            LIMIT $3::int) b
     CROSS JOIN LATERAL (SELECT fx.started_at FROM fetches fx WHERE fx.board_id = b.id ORDER BY fx.started_at DESC LIMIT 1) f
    WHERE b.last_fetch_at >= f.started_at
      AND b.last_fetch_at - f.started_at <= ($4::float8 * interval '1 millisecond')
 ) AS d`;

export interface HistoryInput {
  /** The instant of the read (the window ends here). */
  readonly now: Date;
  /** The ATS keys to read; default: the keys of the default table. */
  readonly ats?: readonly string[];
}

export async function loadCostHistory(db: CostDb, input: HistoryInput): Promise<CostHistory> {
  const ats = input.ats ?? Object.keys(DEFAULT_COST_TABLE);
  const since = new Date(input.now.getTime() - HISTORY_WINDOW_MS);
  const result = await db.query(HISTORY_SQL, [[...ats], since.toISOString(), HISTORY_SAMPLES, MAX_SAMPLE_MS]);
  const byAts = new Map<string, number[]>();
  for (const row of result.rows) {
    const key = row.ats;
    const ms = finite(row.ms);
    if (typeof key !== 'string' || ms === null) continue;
    const list = byAts.get(key);
    if (list === undefined) byAts.set(key, [ms]);
    else list.push(ms);
  }
  const history: Record<string, AtsHistory> = {};
  for (const [key, values] of byAts) {
    const summary = summariseDurations(values);
    if (summary !== null) history[key] = summary;
  }
  return history;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// the next due boards of a shard (no lock)
// ---------------------------------------------------------------------------------------------------------------------------------------

export interface PeekInput {
  readonly now: Date;
  readonly shardCount: number;
  readonly shardIndex: number;
  readonly limit: number;
  readonly schedulePolicy?: SchedulePolicy;
}

export interface PeekedBoard {
  readonly id: number;
  readonly ats: string;
  readonly host: string;
  readonly tier: string;
  /** The board has never had a healthy fetch: its next poll is a first poll (or a retry of one). */
  readonly neverHealthy: boolean;
  /** The total the board's last observation reported (`boards.last_job_count`), null when it never had one (D27d: the list walk of a Workday board is priced from it). The plan's own read leaves it out. */
  readonly lastJobCount?: number | null;
}

/** The statement text of the peek and its values (the same values, in the same order, as the claim's due query). */
export function buildPeekQuery(input: PeekInput): { readonly text: string; readonly values: unknown[] } {
  const due = buildDueQuery({ now: input.now, shardCount: input.shardCount, shardIndex: input.shardIndex, maxBoards: input.limit, ...(input.schedulePolicy === undefined ? {} : { schedulePolicy: input.schedulePolicy }) });
  const shard = shardExpressionSql('boards.id', `$${DUE_PLACEHOLDERS.shardCount}`);
  const text = [
    'SELECT boards.id::text AS id, boards.ats AS ats, boards.host AS host, boards.tier AS tier, (boards.last_healthy_fetch_at IS NULL) AS never_healthy, boards.last_job_count AS last_job_count FROM boards',
    ` WHERE ${DUE_WHERE_SQL}`,
    `   AND ${shard} = $${DUE_PLACEHOLDERS.shardIndex}::numeric`,
    ` ORDER BY ${dueOrderTerms().map((term) => term.sql).join(',\n          ')}`,
    ` LIMIT $${DUE_PLACEHOLDERS.limit}::int`,
  ].join('\n');
  return { text, values: due.values };
}

export async function peekDue(db: CostDb, input: PeekInput): Promise<PeekedBoard[]> {
  const query = buildPeekQuery(input);
  const result = await db.query(query.text, query.values);
  const boards: PeekedBoard[] = [];
  for (const row of result.rows) {
    const id = finite(row.id);
    if (id === null || !Number.isSafeInteger(id) || typeof row.ats !== 'string' || typeof row.host !== 'string') continue;
    boards.push({ id, ats: row.ats, host: row.host, tier: String(row.tier), neverHealthy: row.never_healthy === true, lastJobCount: finite(row.last_job_count) });
  }
  return boards;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// the plan's input and the carry-over
// ---------------------------------------------------------------------------------------------------------------------------------------

/**
 * `$1` is the end of the look-ahead window (the due rule at that instant is "due now or by then"; a lease that ends by then counts as free), `$2` the most rows read plus one. The plan
 * needs EVERY due board with its id (the claim's hash of each id decides its shard for every shard count from 1 to 8, which no aggregate by ATS and bucket can reproduce), so the read is
 * rows, with a hard cap that FAILS LOUDLY (`PlanTooLargeError`) instead of silently planning from a truncated list.
 */
export const PLAN_BOARDS_SQL = `SELECT boards.id::text AS id, boards.ats AS ats, boards.host AS host, boards.tier AS tier, (boards.last_healthy_fetch_at IS NULL) AS never_healthy
  FROM boards
 WHERE ${DUE_WHERE_SQL}
 ORDER BY boards.id
 LIMIT $2::int`;

export class PlanTooLargeError extends Error {
  readonly limit: number;
  constructor(limit: number) {
    super(`more than ${limit} boards are due within the look-ahead: the shard plan reads at most that many`);
    this.name = 'PlanTooLargeError';
    this.limit = limit;
  }
}

export async function loadPlanBoards(db: CostDb, input: { readonly now: Date; readonly lookaheadMs?: number; readonly maxBoards?: number }): Promise<PeekedBoard[]> {
  const until = new Date(input.now.getTime() + (input.lookaheadMs ?? PLAN_LOOKAHEAD_MS));
  const max = input.maxBoards ?? PLAN_MAX_BOARDS;
  const result = await db.query(PLAN_BOARDS_SQL, [until.toISOString(), max + 1]);
  if (result.rows.length > max) throw new PlanTooLargeError(max);
  const boards: PeekedBoard[] = [];
  for (const row of result.rows) {
    const id = finite(row.id);
    if (id === null || !Number.isSafeInteger(id) || typeof row.ats !== 'string' || typeof row.host !== 'string') continue;
    boards.push({ id, ats: row.ats, host: row.host, tier: String(row.tier), neverHealthy: row.never_healthy === true });
  }
  return boards;
}

export interface CarryOver {
  /** Boards of this shard that are due after the run. */
  readonly due: number;
  /** Of them, the boards more than 8 h overdue (`next_due_at`, or the creation time of a board never scheduled). */
  readonly overdue8h: number;
}

/** `$1` now (the due rule), `$2` the shard count, `$3` the shard index, `$4` the overdue window in milliseconds (the 8 h visibility window). The due rule is the claim's own text. */
export const CARRY_OVER_SQL = `SELECT count(*)::int AS due,
       (count(*) FILTER (WHERE COALESCE(boards.next_due_at, boards.created_at) < $1::timestamptz - ($4::float8 * interval '1 millisecond')))::int AS overdue
  FROM boards
 WHERE ${DUE_WHERE_SQL}
   AND ${shardExpressionSql('boards.id', '$2')} = $3::numeric`;

export async function readCarryOver(db: CostDb, input: { readonly now: Date; readonly shardCount: number; readonly shardIndex: number }): Promise<CarryOver> {
  const result = await db.query(CARRY_OVER_SQL, [input.now.toISOString(), input.shardCount, input.shardIndex, VISIBILITY_WINDOW_MS]);
  const row = result.rows[0];
  const due = finite(row?.due);
  const overdue = finite(row?.overdue);
  if (due === null || overdue === null) throw new Error('the carry-over statement returned no counts');
  return { due, overdue8h: overdue };
}
