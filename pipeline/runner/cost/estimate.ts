/**
 * The cost model of a board's poll (row D15b), PURE: no clock, no database, no network. `estimateBoardCost` answers "how long will this board's poll take, at most, as far as we
 * can tell" in milliseconds, from the recent real durations of its ATS (`loadCostHistory` reads them) and, when there are too few, from the default table in `constants.ts`.
 *
 * The estimate is meant to be CONSERVATIVE (a wave admitted on an estimate that is too low is cut by the shard budget; one admitted on an estimate that is too high only leaves
 * time unused until the next wave): the larger of the 90th percentile and 1.5 x the median of the ATS's last 50 completed fetches; a board that has never had a healthy fetch
 * (the heavy first poll of an index-then-detail feed, or a Workday tenant that is still converging) is never estimated below the ATS's first-poll default.
 */
import { DEFAULT_COST_TABLE, FALLBACK_COST, MAX_SAMPLE_MS, MEDIAN_MULTIPLE, MIN_BOARD_COST_MS, MIN_HISTORY_SAMPLES, type AtsCostDefault } from './constants.ts';

/** What the last completed fetches of ONE ATS say. `medianMs` and `p90Ms` are whole milliseconds. */
export interface AtsHistory {
  readonly samples: number;
  readonly medianMs: number;
  readonly p90Ms: number;
}

/** ATS key to its history. An ATS with no entry has no samples. */
export type CostHistory = Readonly<Record<string, AtsHistory>>;

export interface CostDefaults {
  readonly table: Readonly<Record<string, AtsCostDefault>>;
  readonly fallback: AtsCostDefault;
  readonly minSamples: number;
  readonly medianMultiple: number;
}

export const DEFAULT_COSTS: CostDefaults = Object.freeze({ table: DEFAULT_COST_TABLE, fallback: FALLBACK_COST, minSamples: MIN_HISTORY_SAMPLES, medianMultiple: MEDIAN_MULTIPLE });

export const NO_HISTORY: CostHistory = Object.freeze({});

/** The default row of an ATS (the fallback row for one with none). */
export function defaultCostOf(ats: string, defaults: CostDefaults = DEFAULT_COSTS): AtsCostDefault {
  return Object.hasOwn(defaults.table, ats) ? (defaults.table[ats] as AtsCostDefault) : defaults.fallback;
}

/**
 * The median and the 90th percentile (nearest rank) of durations in milliseconds. A value that is not a finite number in `[0, MAX_SAMPLE_MS]` is not a duration and is left out
 * (the loader already bounds them in SQL; this keeps the arithmetic honest for any other caller). Returns null when nothing is left.
 */
export function summariseDurations(values: readonly number[]): AtsHistory | null {
  const sorted = values.filter((value) => Number.isFinite(value) && value >= 0 && value <= MAX_SAMPLE_MS).sort((a, b) => a - b);
  const n = sorted.length;
  if (n === 0) return null;
  const middle = n % 2 === 1 ? (sorted[(n - 1) / 2] as number) : ((sorted[n / 2 - 1] as number) + (sorted[n / 2] as number)) / 2;
  return { samples: n, medianMs: Math.round(middle), p90Ms: Math.round(sorted[Math.ceil(0.9 * n) - 1] as number) };
}

export interface EstimateOptions {
  /** The board has never had a healthy fetch: its next poll is the heavy first poll (or a retry of one). */
  readonly firstPoll?: boolean;
  /** The board's jobs were all re-stamped (the index says so): the ATS's re-stamp default, when it has one. */
  readonly restamp?: boolean;
}

/**
 * D27d: the time of the LIST phase of a board of an ATS whose list is a walk of many requests (`AtsCostDefault.list`), in whole milliseconds, FROM THE BOARD'S KNOWN TOTAL; null when there is nothing to say: an ATS without such a list
 * (its index is one request) or a board with NO known total (`last_job_count` null: a never-fetched board). A board with no known total keeps the general minimum slice exactly (the Lead's decision after the simulation: a pessimistic
 * list of 402 s held boards back longer than before). The robots.txt read, then `ceil(total / pageSize)` pages (the total capped at the adapter's largest accepted one), one walk, `gapMs` apart like every request of the host.
 */
export function estimateListMs(ats: string, knownTotal: number | null, defaults: CostDefaults = DEFAULT_COSTS): number | null {
  const list = defaultCostOf(ats, defaults).list;
  if (list === undefined || knownTotal === null || !Number.isFinite(knownTotal) || knownTotal < 0) return null;
  return Math.ceil((1 + Math.ceil(Math.min(Math.floor(knownTotal), list.maxTotal) / list.pageSize)) * list.gapMs);
}

/** The estimated duration of one board's poll in whole milliseconds, never below the ATS's repeat-poll default (and so never below `MIN_BOARD_COST_MS`). */
export function estimateBoardCost(history: CostHistory, ats: string, defaults: CostDefaults = DEFAULT_COSTS, options: EstimateOptions = {}): number {
  const row = defaultCostOf(ats, defaults);
  const seen = Object.hasOwn(history, ats) ? (history[ats] as AtsHistory) : undefined;
  // From enough samples the history wins (the larger of the p90 and 1.5 x the median), but NEVER below the ATS's repeat-poll default: a history of quick failures must not make a board look cheap (D15b-1).
  let cost = seen !== undefined && seen.samples >= defaults.minSamples ? Math.max(row.repeatPollMs, seen.p90Ms, defaults.medianMultiple * seen.medianMs) : row.repeatPollMs;
  if (options.firstPoll === true) cost = Math.max(cost, row.firstPollMs);
  if (options.restamp === true && row.restampPollMs !== undefined) cost = Math.max(cost, row.restampPollMs);
  return Math.max(MIN_BOARD_COST_MS, Math.ceil(cost));
}
