/**
 * The fetch-outcome classifier (D2, contracts C2, architecture §4.3): a PURE function from one
 * observation of one board to what that observation means. It encodes the C2 retry matrix
 * row by row (see `classifyFetch.test.ts`, one case per row).
 *
 * BOUNDARY with later rows (declared, not built here):
 * - D5b owns the multi-observation rules: accepting a suspect count (3 consecutive comparable
 *   observations spanning at least 6 h, a conflicting one resets the streak, the receipt then
 *   advances to the accepting observation) and the `gone` rule (two definitive not-found
 *   observations at least 24 h apart, reset by a healthy fetch). This function only reports
 *   what ONE observation says about them: `comparable` (board, pagination total, validation
 *   flag, count), `notFoundCountsTowardGone` and `resetsNotFoundCount`.
 * - D3 owns permits (D3a, `pipeline/etiquette`), the robots cache (D3b) and the real clock; D4 owns the board tier machine and
 *   `gone` itself; D5a owns the lifecycle machine that `applyMisses` feeds.
 * - Nothing here reads a clock, a random source or the network: time comes from the
 *   observation (`observedAt`), jitter from `policy.jitterFraction`.
 *
 * Precedence for a body that arrived (2xx): failed beats suspect, and suspect beats healthy.
 * A body that does not validate, a schema change, an incomplete or disagreeing pagination and
 * missing details are `failed` whatever the count says; only a complete, validated body is
 * compared with the previous count. Within `failed` the checks run in this order (so the reason
 * is the first thing that is wrong): the numbers, `details_failed`, validation, pagination
 * incomplete, the feed's total. The count of a body is its listed postings PLUS its `unchanged`
 * entries (presence-only listings of an index-then-detail feed).
 *
 * Nothing in this file knows what a posting is about: no role, no family (J17, J111).
 */
import type { BoardRef, FetchObservation, FetchResult } from './adapter.ts';
import { DEFAULT_POLICY, type FetchPolicy } from './policy.ts';
import { parseRetryAfter } from './retryAfter.ts';
import { listedPostings, validatePostings, type ValidationIssue } from './validate.ts';

/**
 * The four outcomes the `fetches` table stores, plus three that write NO fetch row: `defer`
 * (robots refresh failed, or the host is parked or its breaker is open), `blocked` (robots
 * disallows) and `aborted` (the shard budget or a caller's signal ended the fetch). The
 * `fetches` check constraint in `db/schema/boards.ts` is deliberately not widened for them.
 */
export const FETCH_OUTCOMES = ['healthy', 'suspect', 'failed', 'not_found', 'defer', 'blocked', 'aborted'] as const;
export type FetchOutcome = (typeof FETCH_OUTCOMES)[number];

export const REASONS = [
  'healthy',
  'suspect_drop_to_zero',
  'suspect_large_drop',
  'body_malformed',
  'schema_changed',
  'validation_failed',
  'pagination_incomplete',
  'pagination_total_mismatch',
  'details_failed',
  'inconsistent_result',
  'rate_limited',
  'rate_limited_parked',
  'rate_limited_no_retry_after',
  'service_unavailable_retry_after',
  'service_unavailable_parked',
  'server_error',
  'timeout',
  'network_error',
  'body_too_large',
  'unexpected_status',
  'not_found_definitive',
  'not_found_unconfirmed',
  'robots_refresh_failed',
  'robots_disallowed',
  'aborted',
  'host_parked',
  'host_breaker_open',
  'host_challenged',
  'details_deferred',
] as const;
export type Reason = (typeof REASONS)[number];

/**
 * D27d: how the `error` of a `details_deferred` fetch row starts: `details_deferred added=A owed=N stored=K` (`A` the postings the run NEWLY completed, `newlyCompleted`; `N` ends in `+` when it is only a floor; `K` the postings kept as presence only).
 * The weekly report (`pipeline/report`) reads the numbers back from `fetches.error` to tell a converging board from a stalled one; it copies the marker and a test pins the copy and the grammar against the classifier's own text.
 */
export const DETAILS_DEFERRED_MARKER = 'details_deferred';

/** What the classifier may know besides the observation. */
export interface ClassifyOptions {
  /** D27d: the board's stored postings that had a complete detail BEFORE this run (external id to `ats_revision`, `FetchContext.known`). Absent: the run started from nothing stored, so every posting it fetched is new. */
  readonly known?: ReadonlyMap<string, string>;
}

/**
 * D27d: the postings a capped run NEWLY completed: distinct external ids among the postings it fetched in full that had no stored, complete detail before it (`known`: non-closed postings with a stamp). A run that fetched details
 * again for postings already stored, or whose details do not match the ids the list gave (so they are never stored as such), adds nothing: no progress, however many requests it made.
 */
export function newlyCompleted(postings: readonly { readonly externalId: string }[], known: ReadonlyMap<string, string> | undefined): number {
  const fresh = new Set<string>();
  for (const posting of postings) if (known === undefined || !known.has(posting.externalId)) fresh.add(posting.externalId);
  return fresh.size;
}

export type RetryPlan =
  /** Next scheduled poll of the board's tier. */
  | { readonly kind: 'cadence' }
  /** Suspect: refetch; D5b decides acceptance. */
  | { readonly kind: 'refetch_suspect'; readonly afterMs: number }
  /** The 2 h / 6 h / 24 h ladder, jitter included. `step` is 1, 2 or 3. */
  | { readonly kind: 'backoff'; readonly step: 1 | 2 | 3; readonly afterMs: number }
  /**
   * 429, or a 503 with a valid `Retry-After` (C2 amendment f): the larger of the ladder step
   * (jitter included) and the FULL header (floored, never capped). The host itself is parked for
   * the header window alone (`parkHost`).
   */
  | { readonly kind: 'retry_after'; readonly afterMs: number; readonly until: Date }
  /** The same with a `Retry-After` beyond 24 h: the board is parked and reported. */
  | { readonly kind: 'park_board'; readonly afterMs: number; readonly until: Date }
  /** The fetch was aborted (C2 amendment e): the board keeps its `next_due_at` and goes first next run. */
  | { readonly kind: 'keep_due' }
  /** The host is parked or its breaker is open: skip the board until the host is available again. */
  | { readonly kind: 'after_host'; readonly until: Date }
  /** A definitive 404 or 410: look again after the `gone` spacing. */
  | { readonly kind: 'recheck_not_found'; readonly afterMs: number }
  /** robots.txt refresh failed: no feed fetch until the refresh succeeds. */
  | { readonly kind: 'after_robots_refresh' }
  /** robots.txt disallows our path: recheck daily, without crawling. */
  | { readonly kind: 'recheck_robots'; readonly afterMs: number };

/**
 * What D5b compares across observations: two observations are comparable when they are the
 * same board, report the same pagination total, and both validated. `count` is what they must
 * then agree on. Only complete, validated bodies (healthy and suspect) carry one.
 */
export interface Comparable {
  readonly boardId: number | string;
  readonly totalReported: number | null;
  readonly validated: true;
  readonly count: number;
}

export function comparableKey(comparable: Comparable): string {
  return `${comparable.boardId}|${comparable.totalReported ?? 'none'}|validated`;
}

export interface FetchClassification {
  readonly outcome: FetchOutcome;
  readonly reason: Reason;
  /** One human sentence for the run summary and the `fetches.error` column. */
  readonly detail: string;
  /** Set `last_healthy_fetch_at` to this observation. Only a healthy outcome does. */
  readonly receiptAdvance: boolean;
  /** Apply miss counters to postings not seen. Only a healthy outcome does. */
  readonly applyMisses: boolean;
  readonly retry: RetryPlan;
  /** A definitive 404 or 410: D5b counts it toward `gone` (two, at least 24 h apart). */
  readonly notFoundCountsTowardGone: boolean;
  /** A complete, validated body (healthy or suspect) proves the board exists: D5b resets the not-found count. */
  readonly resetsNotFoundCount: boolean;
  /** robots now disallows our path: suppress the board's postings (`boards.blocked_by_robots`). */
  readonly suppressPostings: boolean;
  /** 429, or a 503 with a valid `Retry-After`: park the host for the header window (C2); the limiter releases its in-flight permits. */
  readonly parkHost: { readonly host: string; readonly until: Date } | null;
  /** 429 or 503 with `Retry-After` above 24 h: park the BOARD (C2). */
  readonly parkBoard: boolean;
  /** The caller must report this observation (a parked board). */
  readonly report: boolean;
  /** Listed postings in a body that validated; null when there is no usable body. */
  readonly count: number | null;
  /**
   * Backlog 257 a: set ONLY on a capped run (`failed` / `details_deferred`) whose list is whole and whose number of owed details is exact: the board's whole list in the units of a healthy `count`
   * (listed postings fetched in full, plus presence-only ones, plus the details still owed; never the adapter's `skippedByAdapter`). `applyObservation` stores it as `boards.last_job_count` ONLY when it raises the stored count (or none is stored), so the
   * planner can size the next slice and the suspect guard's baseline is never lowered by a capped run. A floor (the slice ended inside the list walk) or any other outcome leaves it null: nothing is recorded from an incomplete list.
   */
  readonly listTotal: number | null;
  readonly comparable: Comparable | null;
  /** Validation problems (only for `validation_failed`), duplicates named. */
  readonly issues: readonly ValidationIssue[];
}

const HEALTHY_RETRY: RetryPlan = { kind: 'cadence' };

interface Parts extends Partial<Omit<FetchClassification, 'outcome' | 'reason' | 'detail' | 'retry'>> {
  readonly outcome: FetchOutcome;
  readonly reason: Reason;
  readonly detail: string;
  readonly retry: RetryPlan;
}

function build(parts: Parts): FetchClassification {
  return {
    receiptAdvance: false,
    applyMisses: false,
    notFoundCountsTowardGone: false,
    resetsNotFoundCount: false,
    suppressPostings: false,
    parkHost: null,
    parkBoard: false,
    report: false,
    count: null,
    listTotal: null,
    comparable: null,
    issues: [],
    ...parts,
  };
}

function jittered(baseMs: number, policy: FetchPolicy): number {
  return Math.round(baseMs * (1 + policy.jitterMaxRatio * policy.jitterFraction));
}

function backoff(board: BoardRef, policy: FetchPolicy): Extract<RetryPlan, { kind: 'backoff' }> {
  const failures = Number.isFinite(board.consecutiveFailures) ? Math.max(0, Math.floor(board.consecutiveFailures)) : 0;
  const index = Math.min(failures, policy.backoffMs.length - 1);
  return { kind: 'backoff', step: (index + 1) as 1 | 2 | 3, afterMs: jittered(policy.backoffMs[index], policy) };
}

function failed(reason: Reason, detail: string, board: BoardRef, policy: FetchPolicy, extra: Partial<Parts> = {}): FetchClassification {
  return build({ outcome: 'failed', reason, detail, retry: backoff(board, policy), ...extra });
}

/**
 * Is a count of `count` suspect against the previous accepted count? (C2, architecture §4.3.)
 * Pure and exported so D5b can reuse it. `previous` null (never fetched) is never suspect.
 */
export function suspectReason(
  previous: number | null,
  count: number,
  policy: FetchPolicy = DEFAULT_POLICY,
): 'suspect_drop_to_zero' | 'suspect_large_drop' | null {
  if (previous === null || !Number.isFinite(previous) || previous <= 0 || count >= previous) return null;
  if (count === 0) return 'suspect_drop_to_zero';
  if (previous >= policy.suspectMinPreviousCount && (previous - count) / previous > policy.suspectDropFraction) {
    return 'suspect_large_drop';
  }
  return null;
}

function classifyBody(
  result: Extract<FetchResult, { kind: 'ok' }>,
  board: BoardRef,
  policy: FetchPolicy,
  observedAt: Date,
  known: ReadonlyMap<string, string> | undefined,
): FetchClassification {
  const body = result.body;
  if (typeof body !== 'object' || body === null) return failed('inconsistent_result', 'an ok result has no body', board, policy);
  if (!Number.isInteger(result.status) || result.status < 200 || result.status > 299) {
    return failed('inconsistent_result', `an ok result carries status ${result.status}`, board, policy);
  }
  if (body.kind === 'malformed') return failed('body_malformed', `body is malformed: ${body.message}`, board, policy);
  if (body.kind === 'schema_changed') return failed('schema_changed', `schema changed: ${body.message}`, board, policy);
  if (body.kind !== 'parsed') return failed('inconsistent_result', 'unknown body outcome', board, policy);

  const { pagination, details } = body;
  const factsOk =
    Number.isInteger(pagination.pagesFetched) && pagination.pagesFetched >= 0 &&
    Number.isInteger(pagination.skippedByAdapter) && pagination.skippedByAdapter >= 0 &&
    (pagination.totalReported === null || (Number.isInteger(pagination.totalReported) && pagination.totalReported >= 0)) &&
    Number.isInteger(details.required) && details.required >= 0 &&
    Number.isInteger(details.succeeded) && details.succeeded >= 0 && details.succeeded <= details.required &&
    (details.deferred === undefined || (Number.isInteger(details.deferred) && details.deferred >= 0));
  if (!factsOk) return failed('inconsistent_result', 'pagination or details facts are not valid numbers', board, policy);

  // `postings` must be a REAL array (D7a-7): an array-like object or a non-array never reaches row validation.
  if (!Array.isArray(body.postings)) {
    return failed('inconsistent_result', 'a parsed body carries a `postings` list that is not an array', board, policy);
  }
  if (!Array.isArray(body.unchanged)) {
    return failed('inconsistent_result', 'a parsed body carries no `unchanged` list (use [] for a feed that is not index-then-detail)', board, policy);
  }
  // Details first (C2 amendment ae): a failed detail means the postings list is incomplete BY
  // DEFINITION, so the feed's total can never agree with it. The outcome is `failed` either way;
  // checking the details first only makes the reason true.
  if (details.succeeded < details.required) {
    return failed('details_failed', `details failed for ${details.required - details.succeeded} of ${details.required} revision(s)`, board, policy);
  }

  const validation = validatePostings(body.postings, { source: board.ats }, body.unchanged);
  if (!validation.ok) {
    const duplicates = validation.issues.filter((issue) => issue.code === 'duplicate_external_id');
    const named = duplicates.length > 0 ? `; duplicate ids: ${duplicates.map((d) => (d as { externalId: string }).externalId).join(', ')}` : '';
    return failed('validation_failed', `${validation.issueCount} validation issue(s)${named}`, board, policy, {
      issues: validation.issues,
    });
  }
  if (!pagination.complete) {
    return failed('pagination_incomplete', `pagination stopped after ${pagination.pagesFetched} page(s)`, board, policy);
  }
  // Every unchanged entry is a listed posting the adapter chose not to fetch in full: it counts for the feed's total and for the count.
  // The INPUT lengths, never the validated copies' (D7a-3): a body that validated is as long as it came, and
  // the total must be computed from what the adapter returned.
  const returned = body.postings.length + body.unchanged.length;
  const deferred = details.deferred ?? 0;
  if (pagination.totalReported !== null && pagination.totalReported !== returned + pagination.skippedByAdapter + deferred) {
    return failed(
      'pagination_total_mismatch',
      `feed reports ${pagination.totalReported}, adapter returned ${returned} (${validation.unchanged.length} of them unchanged; +${pagination.skippedByAdapter} skipped${deferred > 0 ? `; +${deferred} deferred` : ''})`,
      board,
      policy,
    );
  }
  if (deferred > 0) {
    // D26d-3: a CAPPED run. The list is complete and agrees with its total, every detail it asked for arrived, and `deferred` more are owed to a later run.
    // It is a failure for the board (no receipt, no misses, not healthy, never counted toward suspect acceptance: `comparable` is null) but it carries its
    // validated postings and its presence-only ones, which the commit saves in `seen_only` mode (`lifecycle/mode.ts`). The next slice comes after
    // `deferredDetailsRetryMs`, and the failure count does not move (`applyObservation`): a big tenant needs several runs and must not be parked for it.
    const count = listedPostings(validation.postings).length + validation.unchanged.length;
    const added = newlyCompleted(validation.postings, known);
    const floor = details.deferredIsFloor === true;
    // D27d: the text starts with a stable, machine-readable marker (`DETAILS_DEFERRED_MARKER`: the weekly report reads it back from `fetches.error`, a test pins both) and says what a run that added nothing means: no progress.
    const owed = `${deferred}${floor ? '+' : ''}`;
    const marker = `${DETAILS_DEFERRED_MARKER} added=${added} owed=${owed} stored=${validation.unchanged.length}`;
    const words = `${floor ? 'at least ' : ''}${deferred} detail(s) deferred to the next run; ${added === 0 ? '0 added this run: no progress' : `${added} added this run`}, ${validation.unchanged.length} already stored: the board is not healthy yet`;
    return failed('details_deferred', `${marker}: ${words}`, board, policy, {
      retry: { kind: 'retry_after', afterMs: policy.deferredDetailsRetryMs, until: until(observedAt, policy.deferredDetailsRetryMs) },
      count,
      listTotal: floor ? null : count + deferred,
    });
  }

  const count = listedPostings(validation.postings).length + validation.unchanged.length;
  const comparable: Comparable = { boardId: board.id, totalReported: pagination.totalReported, validated: true, count };
  const suspect = suspectReason(board.lastJobCount, count, policy);
  if (suspect !== null) {
    return build({
      outcome: 'suspect',
      reason: suspect,
      detail: `count went from ${board.lastJobCount} to ${count}`,
      retry: { kind: 'refetch_suspect', afterMs: policy.suspectRefetchMs },
      resetsNotFoundCount: true,
      count,
      comparable,
    });
  }
  return build({
    outcome: 'healthy',
    reason: 'healthy',
    detail: `${count} listed posting(s)`,
    retry: HEALTHY_RETRY,
    receiptAdvance: true,
    applyMisses: true,
    resetsNotFoundCount: true,
    count,
    comparable,
  });
}

function until(observedAt: Date, afterMs: number): Date {
  return new Date(observedAt.getTime() + afterMs);
}

/**
 * 429, and a 503 that carries a VALID `Retry-After` (C2 amendments e/f). The board's retry is
 * `max(ladder step with jitter, header)` where the header is floored at `minRateLimitWaitMs`;
 * the HOST is parked for the header window itself (floored). A header above `parkAfterMs` parks
 * the board and reports it. A 429 without a usable header keeps the ladder; so does a 503
 * (handled by the caller, which only comes here for a valid header).
 */
function classifyRetryAfter(
  status: 429 | 503,
  result: Extract<FetchResult, { kind: 'http_error' }>,
  obs: FetchObservation,
  board: BoardRef,
  policy: FetchPolicy,
): FetchClassification {
  const retryAfter = parseRetryAfter(result.retryAfterRaw, obs.observedAt);
  const plan = backoff(board, policy);
  if (retryAfter.kind !== 'delay') {
    // Only a 429 gets here (a 503 without a valid header is an ordinary server error).
    return build({
      outcome: 'failed',
      reason: 'rate_limited_no_retry_after',
      detail: retryAfter.kind === 'invalid' ? `429 with an unusable Retry-After "${retryAfter.raw}"` : '429 with no Retry-After',
      retry: plan,
      parkHost: { host: board.host, until: until(obs.observedAt, plan.afterMs) },
    });
  }
  // The FULL header is honoured: floored, and clamped only so the date is representable.
  const headerMs = Math.min(Math.max(retryAfter.ms, policy.minRateLimitWaitMs), policy.maxDelayMs);
  const afterMs = Math.max(plan.afterMs, headerMs);
  const wakeAt = until(obs.observedAt, afterMs);
  const hostUntil = until(obs.observedAt, headerMs);
  const parked = retryAfter.ms > policy.parkAfterMs;
  const reason: Reason =
    status === 429 ? (parked ? 'rate_limited_parked' : 'rate_limited') : parked ? 'service_unavailable_parked' : 'service_unavailable_retry_after';
  return build({
    outcome: 'failed',
    reason,
    detail: parked
      ? `${status} with Retry-After beyond ${policy.parkAfterMs} ms: board parked until ${wakeAt.toISOString()}`
      : `${status}: wait the larger of the ladder step (${plan.afterMs} ms) and the full Retry-After (${headerMs} ms)`,
    retry: parked ? { kind: 'park_board', afterMs, until: wakeAt } : { kind: 'retry_after', afterMs, until: wakeAt },
    parkHost: { host: board.host, until: hostUntil },
    parkBoard: parked,
    report: parked,
  });
}

function classifyHttpError(
  result: Extract<FetchResult, { kind: 'http_error' }>,
  obs: FetchObservation,
  board: BoardRef,
  policy: FetchPolicy,
): FetchClassification {
  const status = result.status;
  if (status === 429) return classifyRetryAfter(429, result, obs, board, policy);
  if (status === 503 && parseRetryAfter(result.retryAfterRaw, obs.observedAt).kind === 'delay') {
    return classifyRetryAfter(503, result, obs, board, policy);
  }
  // D26d: a 422 is read like a 404 ONLY when the adapter says it is its ATS's own "no such board" answer (Workday: a wrong tenant,
  // secondary-sourced, UNVERIFIED); an unconfirmed 422 stays an unexpected status below, never a not-found.
  if (status === 404 || status === 410 || (status === 422 && result.definitiveNotFound === true)) {
    if (result.definitiveNotFound === true) {
      return build({
        outcome: 'not_found',
        reason: 'not_found_definitive',
        detail: `${status} with the ATS's own "no such board" answer`,
        retry: { kind: 'recheck_not_found', afterMs: policy.notFoundGoneSpacingMs },
        notFoundCountsTowardGone: true,
      });
    }
    return build({
      outcome: 'not_found',
      reason: 'not_found_unconfirmed',
      detail: `${status} without the ATS's "no such board" shape: does not count toward gone`,
      retry: backoff(board, policy),
    });
  }
  if (Number.isInteger(status) && status >= 500 && status <= 599) {
    return failed('server_error', `server error ${status}`, board, policy);
  }
  if (status === 200) {
    return failed('inconsistent_result', `an error result carries status ${status}`, board, policy);
  }
  // D8a-3: any other 2xx (206 Partial Content, 203, 204, 205...) is not a complete body, so it is no body at all:
  // `guardedFetch` hands it back as an `http_error`. A failure of the unexpected-status kind, on the ladder.
  if (Number.isInteger(status) && status >= 201 && status <= 299) {
    return failed('unexpected_status', `unexpected status ${status}: not a complete body`, board, policy);
  }
  // 3xx that was not followed, 400, 401, 403, 408 ...: not in the C2 table, so never a not-found.
  return failed('unexpected_status', `unexpected status ${status}`, board, policy);
}

/**
 * Classifies one observation of one board (C2). `policy` defaults to `DEFAULT_POLICY`; build
 * another with `makePolicy` (the only place its numbers are checked).
 */
export function classifyFetch(
  observation: FetchObservation,
  board: BoardRef,
  policy: FetchPolicy = DEFAULT_POLICY,
  options: ClassifyOptions = {},
): FetchClassification {
  if (!Number.isFinite(observation.observedAt.getTime())) {
    throw new RangeError('observation.observedAt must be a valid Date');
  }
  const result = observation.result;
  switch (result.kind) {
    case 'robots_refresh_failed':
      return build({
        outcome: 'defer',
        reason: 'robots_refresh_failed',
        detail: 'robots.txt refresh failed and the cached rules are expired: no feed fetch until it succeeds',
        retry: { kind: 'after_robots_refresh' },
      });
    case 'aborted':
      return build({
        outcome: 'aborted',
        reason: 'aborted',
        detail: 'the fetch was aborted (shard budget or caller): not a failure, the board keeps its due time',
        retry: { kind: 'keep_due' },
      });
    case 'host_unavailable':
      if (!(result.until instanceof Date) || !Number.isFinite(result.until.getTime())) {
        return failed('inconsistent_result', 'a host_unavailable result without a valid end time', board, policy);
      }
      return build({
        outcome: 'defer',
        reason: result.reason === 'breaker_open' ? 'host_breaker_open' : 'host_parked',
        detail:
          result.reason === 'breaker_open'
            ? `the circuit breaker of ${board.host} is open until ${result.until.toISOString()}: the board is skipped, nothing about it changed`
            : `${board.host} is parked until ${result.until.toISOString()}: the board is skipped, nothing about it changed`,
        retry: { kind: 'after_host', until: result.until },
      });
    case 'robots_blocked':
      return build({
        outcome: 'blocked',
        reason: 'robots_disallowed',
        detail: 'robots.txt now disallows our path: postings suppressed, recheck daily',
        retry: { kind: 'recheck_robots', afterMs: policy.robotsRecheckMs },
        suppressPostings: true,
      });
    case 'challenged': {
      // D26d (W-AC3): a bot challenge, a 403 or an HTML page where JSON was asked for. A failure like any other (no receipt,
      // no misses, nothing counted toward `gone`), but the HOST is held for `challengeHoldMs` (24 h) and the board is not
      // retried before that: the larger of the ladder step and the hold. Nothing here says the board is empty.
      const holdMs = Math.min(Math.max(policy.challengeHoldMs, 1), policy.maxDelayMs);
      const plan = backoff(board, policy);
      const afterMs = Math.max(plan.afterMs, holdMs);
      const wakeAt = until(observation.observedAt, afterMs);
      return failed('host_challenged', `${result.message} (HTTP ${result.status}): the host is held for ${holdMs} ms and the board reads "not checked"`, board, policy, {
        retry: { kind: 'retry_after', afterMs, until: wakeAt },
        parkHost: { host: board.host, until: until(observation.observedAt, holdMs) },
      });
    }
    case 'transport_error':
      return failed(
        result.error === 'timeout' ? 'timeout' : 'network_error',
        `${result.error}: ${result.message}`,
        board,
        policy,
      );
    case 'body_too_large':
      return failed('body_too_large', `the response body is larger than ${result.limitBytes} bytes`, board, policy);
    case 'http_error':
      return classifyHttpError(result, observation, board, policy);
    case 'ok':
      return classifyBody(result, board, policy, observation.observedAt, options.known);
    default:
      return failed('inconsistent_result', 'unknown fetch result kind', board, policy);
  }
}
