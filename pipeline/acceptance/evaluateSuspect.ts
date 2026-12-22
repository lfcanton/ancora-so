/**
 * Suspect acceptance (D5b, contracts C2 row 2, architecture §4.3). PURE: injected data only, no
 * clock, no database, no randomness. The commit (`pipeline/commit`) reads the board's recent
 * `fetches` rows inside its transaction and calls this once per suspect observation.
 *
 * The rule (C2): a suspect count is accepted when THREE consecutive complete, comparable
 * observations (same board, same pagination total, validated) agree on the count AND span at
 * least 6 h. The source of truth is the `fetches` rows themselves: `boards.suspect_streak` and
 * `boards.suspect_since` are a derived cache of this function's answer, so a lost or stale cache
 * can never change a decision.
 *
 * Walking the previous rows from the newest (`previous` is newest first):
 * - a `failed` row is SKIPPED: a transient error does not restart the clock;
 * - a `suspect` row with the same `jobCount` and `reportedTotal` as `current` extends the streak;
 * - anything else ends it: a `healthy` row, a `not_found` row, a `suspect` row with a different
 *   count or total (a conflicting observation resets), a gap of more than `suspectStreakMaxGapMs`
 *   between two consecutive COUNTED observations (the current one included), or a row that lies
 *   in the future of the one after it (a disordered history is never trusted to accept).
 *
 * TIME. Every observation carries ONE instant, `at`, and the commit passes the START of the fetch
 * for all of them (`fetches.started_at` is the only time the table keeps): the span is then a
 * start-to-start measure, the same kind at both ends, never inflated by the duration of the
 * current fetch.
 *
 * Nothing here knows what a posting is about (J17, J111).
 */
import type { FetchPolicy } from '../core/policy.ts';

/** What the current observation says: its count, the feed's own total (null when it reports none) and when it was made. */
export interface CurrentSuspect {
  readonly count: number;
  readonly totalReported: number | null;
  readonly at: Date;
}

/** The outcomes `fetches.outcome` stores. */
export type StoredOutcome = 'healthy' | 'suspect' | 'failed' | 'not_found';

/** One stored `fetches` row, as far as acceptance reads it. */
export interface PreviousFetch {
  readonly outcome: StoredOutcome;
  readonly jobCount: number | null;
  readonly reportedTotal: number | null;
  /** `fetches.started_at`. */
  readonly at: Date;
}

export interface SuspectVerdict {
  /** The streak including the current observation reached the count and the span of the policy. */
  readonly accepted: boolean;
  /**
   * What `boards.suspect_streak` becomes: the length of the streak including the current
   * observation, or 0 once it is accepted (the accepted count is now the board's count).
   */
  readonly streak: number;
  /** What `boards.suspect_since` becomes: the oldest observation of the streak, or null once accepted. */
  readonly suspectSince: Date | null;
}

export type AcceptancePolicy = Pick<FetchPolicy, 'suspectAcceptObservations' | 'suspectAcceptSpanMs' | 'suspectStreakMaxGapMs'>;

function assertDate(name: string, value: Date): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) throw new RangeError(`${name} must be a valid Date`);
}

export function evaluateSuspect(current: CurrentSuspect, previous: readonly PreviousFetch[], policy: AcceptancePolicy): SuspectVerdict {
  assertDate('current.at', current.at);
  for (const row of previous) assertDate('previous[].at', row.at);

  // Newest first, whatever order the caller used (a stable sort: equal instants keep their order).
  const newestFirst = previous
    .map((row, index) => ({ row, index }))
    .sort((a, b) => b.row.at.getTime() - a.row.at.getTime() || a.index - b.index)
    .map(({ row }) => row);

  let oldest = current.at.getTime();
  let length = 1;
  for (const row of newestFirst) {
    if (row.outcome === 'failed') continue;
    if (row.outcome !== 'suspect' || row.jobCount !== current.count || row.reportedTotal !== current.totalReported) break;
    const at = row.at.getTime();
    // A row after the current one is a disordered history: it cannot extend the streak.
    if (at > oldest) break;
    if (oldest - at > policy.suspectStreakMaxGapMs) break;
    oldest = at;
    length += 1;
  }

  const accepted = length >= policy.suspectAcceptObservations && current.at.getTime() - oldest >= policy.suspectAcceptSpanMs;
  return accepted ? { accepted: true, streak: 0, suspectSince: null } : { accepted: false, streak: length, suspectSince: new Date(oldest) };
}
