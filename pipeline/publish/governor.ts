/**
 * The budget governor (row D14b-3, `docs/briefs/d14b-design.md` 4.5 with the S2b corrections): decides, BEFORE any upload, whether this run may publish. Pure: the window and the
 * plan arrive as numbers, the answer is data.
 *
 * Window = the rolling 31-day sum of advanced operations in `blob_ops` (`put` and `list`; `del` is NOT advanced, S2b correction 1; failed and unfinished calls count). Lines:
 *   - above 1,200: alert;
 *   - above 1,450: degrade. A run publishes only when the served generation is at least 3 h 50 min old, and the sweep and the audit are paused (`sweepPaused`);
 *   - window + planned above 1,600: STOP. No upload, outcome `budget_stop`, exit code 3.
 * `planned` is the packer's `1 + new packs`, with `deletesDue = 0`: deletes are free, so they never enter the sum (backlog from D14b-2).
 */
export const GOVERNOR_LINES = Object.freeze({ alert: 1_200, degrade: 1_450, hardCap: 1_600 });
/** The served generation must be at least this old for a degraded run to publish: 3 h 50 min (a 4 h cadence with ten minutes of slack for the run itself). */
export const DEGRADED_MIN_AGE_MS = (3 * 60 + 50) * 60_000;
/** The exit code of a run stopped by the hard cap (the CLI row, D14b-5, returns it). */
export const BUDGET_STOP_EXIT_CODE = 3;

export interface GovernorInput {
  /** The advanced operations in the rolling 31 days (`blobWindow().advanced`). */
  readonly window: number;
  /** The operations this run would add: `1 + new packs`. */
  readonly planned: number;
  /** Age of the served generation in ms, or `null` when nothing was ever served (a first publish is never held back by the cadence rule). */
  readonly servedAgeMs: number | null;
}

export type GovernorAction = 'publish' | 'wait_cadence' | 'stop';

export interface GovernorDecision {
  readonly action: GovernorAction;
  readonly window: number;
  readonly planned: number;
  /** Window above 1,200: the run alerts. */
  readonly alert: boolean;
  /** Window above 1,450: the publish cadence is 4 h and the sweep and the audit are paused. */
  readonly degraded: boolean;
  /** The flag D14b-4 reads: the sweep and the audit do not run this run. */
  readonly sweepPaused: boolean;
  readonly hardCap: number;
  /** 3 for a hard stop, 0 otherwise. */
  readonly exitCode: 0 | 3;
}

export function decideGovernor(input: GovernorInput): GovernorDecision {
  const { window, planned, servedAgeMs } = input;
  const degraded = window > GOVERNOR_LINES.degrade;
  const base = { window, planned, alert: window > GOVERNOR_LINES.alert, degraded, sweepPaused: degraded, hardCap: GOVERNOR_LINES.hardCap };
  if (window + planned > GOVERNOR_LINES.hardCap) return { ...base, action: 'stop', exitCode: BUDGET_STOP_EXIT_CODE };
  if (degraded && servedAgeMs !== null && servedAgeMs < DEGRADED_MIN_AGE_MS) return { ...base, action: 'wait_cadence', exitCode: 0 };
  return { ...base, action: 'publish', exitCode: 0 };
}
