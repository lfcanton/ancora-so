/**
 * `applyObservation` (D4, architecture §4.1, contracts C2, C7): ONE classified observation of ONE
 * board in, the `boards` columns that change out. PURE: no network, no database, no clock, no
 * randomness; `now` is the observation's `observedAt` and the jitter is the policy's injected
 * `cadenceJitterFraction`. D5b (suspect acceptance, lifecycle) and D15a (the runner) persist the
 * patch in their one transaction; D6 claims the boards.
 *
 * What it does NOT decide (declared, not built here): whether a suspect count is accepted
 * (`signals.acceptedSuspect` is D5b's verdict), leases and sharding (D6), poll ids (D6/D15a), the
 * posting lifecycle (D5a), recheck priority and the seed import (D18).
 *
 * One rule per outcome (decisions 1 to 6 of `docs/briefs/row-d4.md`):
 * - healthy, or a suspect observation D5b accepted: tier machine, cadence plus jitter, receipt and
 *   count advance, failure count and not-found count reset;
 * - suspect, not accepted: refetch after `suspectRefetchMs`, receipt and count untouched;
 * - failed and an unconfirmed 404 or 410: failure count + 1, the classifier's retry plan; a
 *   candidate waits at least a day between attempts and is parked after `candidateMaxRetries`;
 * - a definitive 404 or 410: the `gone` rule (two, at least 24 h apart), held by the fleet guard when a quarter of the source answers the same (D27b);
 * - blocked: `blockedByRobots`, recheck daily; defer and aborted change (almost) nothing.
 * A `gone` board is terminal here: its patch is empty.
 */
import type { FetchClassification } from '../core/classifyFetch.ts';
import { cadenceIntervalMs, DEFAULT_SCHEDULE_POLICY, type CadenceTier, type SchedulePolicy } from './policy.ts';
import { decideFleetHold, type FleetCounts } from './fleetGuard.ts';
import { countsAsHealthy, decideNotFound, decideTier } from './tier.ts';
import type { BoardPatch, BoardState, ParkedReason, PatchColumnKey, Signals } from './types.ts';

type Columns = { -readonly [K in PatchColumnKey]?: BoardState[K] };

interface Meta {
  readonly report?: true;
  readonly parkedReason?: ParkedReason;
  readonly heldByFleetGuard?: true;
  readonly fleetHoldNote?: string;
}

function same(a: unknown, b: unknown): boolean {
  return a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : a === b;
}

/** The patch: only the columns whose new value differs from the board's current one, plus the meta fields. */
function finish(board: BoardState, columns: Columns, reason: FetchClassification['reason'], meta: Meta = {}): BoardPatch {
  const changed: Columns = {};
  for (const key of Object.keys(columns) as PatchColumnKey[]) {
    const value = columns[key];
    if (value !== undefined && !same(value, board[key])) (changed as Record<string, unknown>)[key] = value;
  }
  return { ...changed, reason, ...meta };
}

const after = (now: Date, ms: number): Date => new Date(now.getTime() + ms);

/** When a failed observation's retry plan says to look again. Anything else on a failure is a caller bug. */
function plannedDue(classification: FetchClassification, now: Date): Date {
  const retry = classification.retry;
  switch (retry.kind) {
    case 'backoff':
      return after(now, retry.afterMs);
    case 'retry_after':
    case 'park_board':
      return retry.until;
    default:
      throw new RangeError(`a ${classification.outcome} observation (${classification.reason}) carries a "${retry.kind}" retry plan`);
  }
}

/** failed, and an unconfirmed 404 or 410: failure count + 1 and the retry plan (decision 3). */
function failure(board: BoardState, classification: FetchClassification, now: Date, policy: SchedulePolicy): BoardPatch {
  const consecutiveFailures = board.consecutiveFailures + 1;
  const columns: Columns = { lastFetchAt: now, blockedByRobots: false, consecutiveFailures };
  const planned = plannedDue(classification, now);
  const parkedByPlan = classification.parkBoard || classification.retry.kind === 'park_board';
  const meta: { report?: true; parkedReason?: ParkedReason } = {};

  if (board.tier === 'candidate') {
    if (consecutiveFailures > policy.candidateMaxRetries) {
      // Parked: no more fetches until a human or discovery re-arms it. `next_due_at` null with
      // `last_fetch_at` set is the marker the scheduler reads (no new column).
      columns.nextDueAt = null;
      meta.report = true;
      meta.parkedReason = 'candidate_retries_exhausted';
      return finish(board, columns, classification.reason, meta);
    }
    const daily = after(now, policy.candidateRetryMinMs);
    columns.nextDueAt = planned.getTime() >= daily.getTime() ? planned : daily;
  } else {
    columns.nextDueAt = planned;
  }
  if (parkedByPlan || classification.report) meta.report = true;
  return finish(board, columns, classification.reason, meta);
}

/**
 * A CAPPED run (`failed` / `details_deferred`, D26d-3): the board is not healthy (no receipt) but it is not failing either: the failure count does not
 * move and the board is looked at again after the classifier's short wait, so a big tenant converges in a few runs instead of climbing the 2 h / 6 h / 24 h ladder or
 * being parked as a candidate that kept failing.
 *
 * Backlog 257 a (row BK2, rule fixed after the check): when the run's whole list is known (`listTotal`, set by the classifier only for a whole list and an exact number of owed details) it is stored as
 * `last_job_count` ONLY when the board has no count yet or the total is GREATER than the stored one. A capped run can only RAISE the baseline, which is all the planner needs (it prices the next slice from
 * the total: `max(180 s, list time + 20 s)`, so a tenant above about 1,600 postings can finish). It never lowers the baseline the suspect guard compares a complete run against, so a capped run can neither
 * hide a real drop from the guard nor invent one: a complete run that follows a raised baseline is judged exactly like one that follows a healthy count of that size (healthy 10, capped 710, complete 10 is a
 * 98 % drop and is suspect, as healthy 710 then complete 10 is). It is NOT a healthy fetch: no `last_healthy_fetch_at`, no receipt, no misses, no failure count. The suspect check never runs on a capped run.
 */
function deferredDetails(board: BoardState, classification: FetchClassification, now: Date): BoardPatch {
  const columns: Columns = { lastFetchAt: now, blockedByRobots: false, nextDueAt: plannedDue(classification, now) };
  if (classification.listTotal !== null && (board.lastJobCount === null || classification.listTotal > board.lastJobCount)) columns.lastJobCount = classification.listTotal;
  return finish(board, columns, classification.reason);
}

/** healthy, or a suspect observation D5b accepted (decisions 1, 4, 5). */
function healthy(board: BoardState, classification: FetchClassification, signals: Signals, now: Date, policy: SchedulePolicy): BoardPatch {
  const decision = decideTier(board, signals.possiblyInScopeSeen, now, policy);
  const interval = cadenceIntervalMs(decision.tier as CadenceTier, policy);
  const columns: Columns = {
    tier: decision.tier,
    nextDueAt: after(now, interval),
    cadenceSeconds: Math.round(interval / 1000),
    lastFetchAt: now,
    lastHealthyFetchAt: now,
    consecutiveFailures: 0,
    blockedByRobots: false,
    notFoundCount: 0,
    firstNotFoundAt: null,
  };
  if (classification.count !== null) columns.lastJobCount = classification.count;
  // Only a sighting sets `lastInScopeSeenAt`: the decision carries it only when `possiblyInScopeSeen`.
  if (decision.lastInScopeSeenAt !== null) columns.lastInScopeSeenAt = decision.lastInScopeSeenAt;
  return finish(board, columns, classification.reason);
}

/** suspect, not accepted: the receipt, the count and the failure count stay as they were. */
function suspect(board: BoardState, classification: FetchClassification, now: Date, policy: SchedulePolicy): BoardPatch {
  const columns: Columns = {
    lastFetchAt: now,
    blockedByRobots: false,
    nextDueAt: after(now, policy.fetch.suspectRefetchMs),
  };
  // A complete validated body proves the board exists, so the not-found count resets (C2 amendment b).
  if (classification.resetsNotFoundCount) {
    columns.notFoundCount = 0;
    columns.firstNotFoundAt = null;
  }
  return finish(board, columns, classification.reason);
}

function notFound(board: BoardState, classification: FetchClassification, now: Date, policy: SchedulePolicy, fleet: FleetCounts | null): BoardPatch {
  // An unconfirmed 404 or 410 behaves as a failed fetch and never counts toward `gone`.
  if (!classification.notFoundCountsTowardGone) return failure(board, classification, now, policy);
  const decision = decideNotFound(board, now, policy);
  // D27b: the fleet guard. A counted observation that WOULD make the board `gone`, while a quarter of the source (at least three boards) answers not-found, is held: the count stays
  // one below the threshold (the board's own), the first sighting is kept, and the board is looked at again after the normal spacing. The hold expires `FLEET_HOLD_MAX_MS` after the first sighting.
  if (decision.gone) {
    const hold = decideFleetHold(board, classification, fleet, now, policy);
    if (hold.held) {
      const columns: Columns = { lastFetchAt: now, blockedByRobots: false, nextDueAt: after(now, policy.fetch.notFoundGoneSpacingMs) };
      return finish(board, columns, classification.reason, { heldByFleetGuard: true, fleetHoldNote: hold.note });
    }
  }
  const columns: Columns = { lastFetchAt: now, blockedByRobots: false, nextDueAt: decision.nextDueAt };
  if (decision.counted) {
    columns.notFoundCount = decision.notFoundCount;
    columns.firstNotFoundAt = decision.firstNotFoundAt;
  }
  // `gone`: never fetched again (`next_due_at` null). Its postings are suppressed by the view, not closed (C2).
  if (decision.gone) columns.tier = 'gone';
  return finish(board, columns, classification.reason);
}

/**
 * The patch for one observation. `now` is the observation's `observedAt`; `policy` defaults to
 * `DEFAULT_SCHEDULE_POLICY` (build another with `makeSchedulePolicy`, the only place its numbers
 * are checked). `fleet` (row D27b) is the commit's count of the source's boards, or null: only a definitive not-found that would reach `gone` reads it (`fleetGuard.ts`). Throws RangeError on an invalid `now` or a classification that contradicts itself
 * (a failure without a retry plan); every other input has an answer.
 */
export function applyObservation(
  board: BoardState,
  classification: FetchClassification,
  signals: Signals,
  now: Date,
  policy: SchedulePolicy = DEFAULT_SCHEDULE_POLICY,
  fleet: FleetCounts | null = null,
): BoardPatch {
  if (!Number.isFinite(now.getTime())) throw new RangeError('now must be a valid Date');
  // Terminal here: a human reinstates a `gone` board (`npm run board -- reinstate`, D27b).
  if (board.tier === 'gone') return {};

  switch (classification.outcome) {
    case 'healthy':
      return healthy(board, classification, signals, now, policy);
    case 'suspect':
      return countsAsHealthy(classification, signals)
        ? healthy(board, classification, signals, now, policy)
        : suspect(board, classification, now, policy);
    case 'failed':
      return classification.reason === 'details_deferred' ? deferredDetails(board, classification, now) : failure(board, classification, now, policy);
    case 'not_found':
      return notFound(board, classification, now, policy, fleet);
    case 'blocked':
      // Got as far as robots.txt, not as far as the board: no `lastFetchAt`, no failure count.
      return finish(board, { blockedByRobots: true, nextDueAt: after(now, policy.fetch.robotsRecheckMs) }, classification.reason);
    case 'defer': {
      const retry = classification.retry;
      if (retry.kind === 'after_host') return finish(board, { nextDueAt: retry.until }, classification.reason);
      if (retry.kind === 'after_robots_refresh') return finish(board, { nextDueAt: after(now, policy.deferRetryMs) }, classification.reason);
      throw new RangeError(`a defer observation (${classification.reason}) carries a "${retry.kind}" retry plan`);
    }
    case 'aborted':
      // C2 amendment e: not a failure. The board keeps its `next_due_at` and goes first next run.
      return {};
    default:
      throw new RangeError(`unknown fetch outcome "${(classification as { outcome: string }).outcome}"`);
  }
}
