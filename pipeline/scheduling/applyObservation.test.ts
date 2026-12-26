/**
 * State-table tests for `applyObservation` (D4, contracts C2, architecture §4.1, AC-P6).
 * Every case is a row of data: a board, one fetch result (run through the REAL `classifyFetch`),
 * D5b's and D10a's signals, and the EXACT patch (`toStrictEqual`: a column that is not listed
 * must not be in the patch, so "fields that must NOT appear" are checked by every row).
 *
 * D4 decision  ->  case ids
 *   1 tiers (AC-P6)                H*, S*, T* (tier.test.ts has the 180 d boundary table)
 *   2 not-found and gone           N*, Q*
 *   3 backoff, counters, candidate F*, L*, C*
 *   4 cadence                      H*, cadence.test.ts
 *   5 receipt, count, timestamps   H*, S*, F*
 *   6 robots and defer             R*, D*, A1
 */
import { describe, expect, it, test } from 'vitest';
import type { FetchResult } from '../core/adapter.ts';
import { classifyFetch, REASONS, type FetchClassification } from '../core/classifyFetch.ts';
import { makePosting, parsedBody } from '../core/fixtures/postings.ts';
import type { FetchPolicy } from '../core/policy.ts';
import { applyObservation } from './applyObservation.ts';
import { boardRefOf, fakeBoardState } from './fakes.ts';
import { DEFAULT_SCHEDULE_POLICY, makeSchedulePolicy, type SchedulePolicyOverrides } from './policy.ts';
import type { BoardPatch, BoardState, Signals } from './types.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW.getTime() + ms);

const ok = (count: number): FetchResult => ({ kind: 'ok', status: 200, body: parsedBody(count) });
const okBody = (body: ReturnType<typeof parsedBody>, status = 200): FetchResult => ({ kind: 'ok', status, body });
const http = (status: number, extra: Partial<Extract<FetchResult, { kind: 'http_error' }>> = {}): FetchResult => ({
  kind: 'http_error',
  status,
  retryAfterRaw: null,
  definitiveNotFound: false,
  ...extra,
});
const secs = (ms: number) => String(ms / 1000);

/** An active board that was fetched two hours ago and is due now, with eight listed postings. */
const BASE: Partial<BoardState> = {
  tier: 'active',
  nextDueAt: NOW,
  lastFetchAt: at(-2 * HOUR),
  lastHealthyFetchAt: at(-2 * HOUR),
  lastJobCount: 8,
  lastInScopeSeenAt: at(-10 * DAY),
};
const INSCOPE: Partial<Signals> = { possiblyInScopeSeen: true };
const ACCEPTED: Partial<Signals> = { acceptedSuspect: true };

interface Case {
  readonly id: string;
  readonly name: string;
  readonly board?: Partial<BoardState>;
  readonly result: FetchResult;
  readonly signals?: Partial<Signals>;
  readonly fetchPolicy?: Partial<FetchPolicy>;
  readonly schedule?: SchedulePolicyOverrides;
  /** The whole patch. Anything not listed here must be absent. */
  readonly expect: BoardPatch;
}

const cases: Case[] = [
  // ---- healthy (decisions 1, 4, 5) ----------------------------------------------------
  {
    id: 'H1', name: 'active, healthy, an in-scope title: the sighting is stamped, receipt and count advance, next look in 2 h',
    result: ok(10), signals: INSCOPE,
    expect: { nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 10, lastInScopeSeenAt: NOW, reason: 'healthy' },
  },
  {
    id: 'H2', name: 'active, healthy, nothing in scope: the last sighting is NOT touched',
    result: ok(10),
    expect: { nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 10, reason: 'healthy' },
  },
  {
    id: 'H3', name: 'a healthy fetch resets failures, the not-found count and the robots flag',
    board: { consecutiveFailures: 2, notFoundCount: 1, firstNotFoundAt: at(-30 * HOUR), blockedByRobots: true },
    result: ok(8),
    expect: {
      nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW,
      consecutiveFailures: 0, notFoundCount: 0, firstNotFoundAt: null, blockedByRobots: false, reason: 'healthy',
    },
  },
  {
    id: 'H4', name: 'a candidate never fetched, healthy and nothing in scope: becomes watching, daily',
    board: { tier: 'candidate', nextDueAt: null, lastFetchAt: null, lastHealthyFetchAt: null, lastJobCount: null, lastInScopeSeenAt: null },
    result: ok(5),
    expect: { tier: 'watching', nextDueAt: at(DAY), cadenceSeconds: 86400, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 5, reason: 'healthy' },
  },
  {
    id: 'H5', name: 'a candidate healthy with an in-scope title: straight to active, every 2 h',
    board: { tier: 'candidate', lastJobCount: null, lastInScopeSeenAt: null },
    result: ok(5), signals: INSCOPE,
    expect: { tier: 'active', nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 5, lastInScopeSeenAt: NOW, reason: 'healthy' },
  },
  {
    id: 'H6', name: 'watching with an in-scope title: promoted in the SAME observation',
    board: { tier: 'watching', lastInScopeSeenAt: null },
    result: ok(8), signals: INSCOPE,
    expect: { tier: 'active', nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastInScopeSeenAt: NOW, reason: 'healthy' },
  },
  {
    id: 'H7', name: 'dormant, healthy, nothing in scope: stays dormant (the diagram\'s "any job appears" arrow is not built), weekly',
    board: { tier: 'dormant', lastInScopeSeenAt: null },
    result: ok(12),
    expect: { nextDueAt: at(7 * DAY), cadenceSeconds: 604800, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 12, reason: 'healthy' },
  },
  {
    id: 'H8', name: 'dormant with an in-scope title: back to active',
    board: { tier: 'dormant', lastInScopeSeenAt: at(-400 * DAY) },
    result: ok(8), signals: INSCOPE,
    expect: { tier: 'active', nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastInScopeSeenAt: NOW, reason: 'healthy' },
  },
  {
    id: 'H9', name: 'a watching board with no in-scope title for 180 d from its creation: dormant, weekly',
    board: { tier: 'watching', lastInScopeSeenAt: null, createdAt: at(-181 * DAY) },
    result: ok(8),
    expect: { tier: 'dormant', nextDueAt: at(7 * DAY), cadenceSeconds: 604800, lastFetchAt: NOW, lastHealthyFetchAt: NOW, reason: 'healthy' },
  },
  {
    id: 'H10', name: 'an active board 181 d past its last in-scope sighting: dormant, and the cadence is the NEW tier\'s',
    board: { lastInScopeSeenAt: at(-181 * DAY) },
    result: ok(8),
    expect: { tier: 'dormant', nextDueAt: at(7 * DAY), cadenceSeconds: 604800, lastFetchAt: NOW, lastHealthyFetchAt: NOW, reason: 'healthy' },
  },

  // ---- suspect, with and without D5b's acceptance (decisions 3 and 5) -------------------
  {
    id: 'S1', name: 'suspect: a drop to zero, not accepted: look again in 3 h, receipt and count untouched',
    result: ok(0),
    expect: { lastFetchAt: NOW, nextDueAt: at(3 * HOUR), reason: 'suspect_drop_to_zero' },
  },
  {
    id: 'S2', name: 'suspect: a large drop (10 to 4), not accepted, a failing board keeps its failure count and the not-found count resets',
    board: { lastJobCount: 10, consecutiveFailures: 2, notFoundCount: 1, firstNotFoundAt: at(-30 * HOUR), blockedByRobots: true },
    result: ok(4),
    expect: { lastFetchAt: NOW, nextDueAt: at(3 * HOUR), notFoundCount: 0, firstNotFoundAt: null, blockedByRobots: false, reason: 'suspect_large_drop' },
  },
  {
    id: 'S3', name: 'suspect: a drop to zero, ACCEPTED: healthy for tier, count, receipt and cadence (the count is 0)',
    result: ok(0), signals: ACCEPTED,
    expect: { nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 0, reason: 'suspect_drop_to_zero' },
  },
  {
    id: 'S4', name: 'suspect: a large drop, ACCEPTED, with failures and the robots flag: they reset',
    board: { lastJobCount: 10, consecutiveFailures: 2, blockedByRobots: true },
    result: ok(4), signals: { ...ACCEPTED, ...INSCOPE },
    expect: {
      nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 4, lastInScopeSeenAt: NOW,
      consecutiveFailures: 0, blockedByRobots: false, reason: 'suspect_large_drop',
    },
  },
  {
    id: 'S5', name: 'an accepted suspect observation on a dormant board with an in-scope title promotes it',
    board: { tier: 'dormant' },
    result: ok(0), signals: { ...ACCEPTED, ...INSCOPE },
    expect: { tier: 'active', nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 0, lastInScopeSeenAt: NOW, reason: 'suspect_drop_to_zero' },
  },
  {
    id: 'S6', name: 'an in-scope title in a suspect observation that is NOT accepted changes no tier and no sighting',
    board: { tier: 'dormant' },
    result: ok(0), signals: INSCOPE,
    expect: { lastFetchAt: NOW, nextDueAt: at(3 * HOUR), reason: 'suspect_drop_to_zero' },
  },
  {
    id: 'S7', name: 'acceptedSuspect on a healthy observation is a no-op (same patch as H2)',
    result: ok(10), signals: ACCEPTED,
    expect: { nextDueAt: at(2 * HOUR), cadenceSeconds: 7200, lastFetchAt: NOW, lastHealthyFetchAt: NOW, lastJobCount: 10, reason: 'healthy' },
  },
  {
    id: 'S8', name: 'acceptedSuspect on a failed observation is ignored: it is still a failure',
    result: { kind: 'transport_error', error: 'timeout', message: 'slow' }, signals: ACCEPTED,
    expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'timeout' },
  },

  // ---- failed, one row per reason (decision 3) ------------------------------------------
  { id: 'F1', name: 'failed: malformed body', result: okBody({ kind: 'malformed', message: 'not json' }), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'body_malformed' } },
  { id: 'F2', name: 'failed: schema changed', result: okBody({ kind: 'schema_changed', message: 'jobs is gone' }), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'schema_changed' } },
  { id: 'F3', name: 'failed: validation (a duplicate external id)', result: okBody(parsedBody(0, { postings: [makePosting(1), makePosting(1)] })), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'validation_failed' } },
  { id: 'F4', name: 'failed: pagination incomplete', result: okBody(parsedBody(3, { pagination: { complete: false } })), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'pagination_incomplete' } },
  { id: 'F5', name: 'failed: the page total disagrees', result: okBody(parsedBody(3, { pagination: { totalReported: 5 } })), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'pagination_total_mismatch' } },
  { id: 'F6', name: 'failed: details missing for a new revision', result: okBody(parsedBody(3, { details: { required: 2, succeeded: 1 } })), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'details_failed' } },
  { id: 'F7', name: 'failed: an ok result with a non-2xx status', result: okBody(parsedBody(3), 500), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'inconsistent_result' } },
  {
    id: 'F8', name: 'failed: 500 never touches the not-found count and clears the robots flag',
    board: { notFoundCount: 1, firstNotFoundAt: at(-30 * HOUR), blockedByRobots: true },
    result: http(500),
    expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), blockedByRobots: false, reason: 'server_error' },
  },
  { id: 'F9', name: 'failed: timeout never touches the not-found count', board: { notFoundCount: 1, firstNotFoundAt: at(-30 * HOUR) }, result: { kind: 'transport_error', error: 'timeout', message: 'slow' }, expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'timeout' } },
  { id: 'F10', name: 'failed: network error', result: { kind: 'transport_error', error: 'network', message: 'reset' }, expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'network_error' } },
  { id: 'F11', name: 'failed: body too large', result: { kind: 'body_too_large', limitBytes: 5_242_880 }, expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'body_too_large' } },
  { id: 'F12', name: 'failed: 403 is not a not-found', result: http(403), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'unexpected_status' } },
  { id: 'F13', name: 'failed: 429 without a usable Retry-After stays on the ladder', result: http(429), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'rate_limited_no_retry_after' } },
  { id: 'F14', name: 'failed: 503 without Retry-After is an ordinary server error', result: http(503), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'server_error' } },
  { id: 'F15', name: 'ladder: the second failure waits 6 h', board: { consecutiveFailures: 1 }, result: http(500), expect: { lastFetchAt: NOW, consecutiveFailures: 2, nextDueAt: at(6 * HOUR), reason: 'server_error' } },
  { id: 'F16', name: 'ladder: the third failure waits 24 h', board: { consecutiveFailures: 2 }, result: http(500), expect: { lastFetchAt: NOW, consecutiveFailures: 3, nextDueAt: at(24 * HOUR), reason: 'server_error' } },
  { id: 'F17', name: 'ladder: later failures stay at 24 h', board: { consecutiveFailures: 7 }, result: http(500), expect: { lastFetchAt: NOW, consecutiveFailures: 8, nextDueAt: at(24 * HOUR), reason: 'server_error' } },
  { id: 'F18', name: 'ladder: the classifier\'s jitter is used as it is (+20 % of 2 h), not recomputed', fetchPolicy: { jitterFraction: 1 }, result: http(500), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(8_640_000), reason: 'server_error' } },
  { id: 'F19', name: '429 with Retry-After 10 h: wait the plan\'s `until`', result: http(429, { retryAfterRaw: secs(10 * HOUR) }), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(10 * HOUR), reason: 'rate_limited' } },
  { id: 'F20', name: '429 with Retry-After 1 h: the ladder step (2 h) is the larger', result: http(429, { retryAfterRaw: secs(HOUR) }), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'rate_limited' } },
  { id: 'F21', name: '429 with Retry-After 25 h: the board is PARKED until the plan\'s `until` and reported', result: http(429, { retryAfterRaw: secs(25 * HOUR) }), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(25 * HOUR), report: true, reason: 'rate_limited_parked' } },
  { id: 'F22', name: '503 with Retry-After 6 h', result: http(503, { retryAfterRaw: secs(6 * HOUR) }), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(6 * HOUR), reason: 'service_unavailable_retry_after' } },
  { id: 'F23', name: '503 with Retry-After 48 h: parked and reported', result: http(503, { retryAfterRaw: secs(48 * HOUR) }), expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(48 * HOUR), report: true, reason: 'service_unavailable_parked' } },
  { id: 'F24', name: 'a challenged host (D26d, W-AC3): a failure, and the board waits the 24 h hold, not the 2 h ladder step', result: { kind: 'challenged', status: 429, message: 'a bot challenge' }, expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(24 * HOUR), reason: 'host_challenged' } },
  { id: 'F25', name: 'D26d-3: a capped run (details deferred) is not a failure of the ladder: the failure count stays, the board waits the short retry, the receipt and the count do not move (the whole list, 7, is below the stored 8: a capped run never lowers the baseline, backlog 257 a)', board: { consecutiveFailures: 1 }, result: { kind: 'ok', status: 200, body: parsedBody(3, { details: { required: 3, succeeded: 3, deferred: 4 }, pagination: { totalReported: 7 } }) }, expect: { lastFetchAt: NOW, nextDueAt: at(15 * 60_000), reason: 'details_deferred' } },
  { id: 'F26', name: 'D26d-3: a candidate board is never parked by capped runs (a 2,000-posting tenant needs seven)', board: { tier: 'candidate', lastJobCount: null, consecutiveFailures: 0 }, result: { kind: 'ok', status: 200, body: parsedBody(3, { details: { required: 3, succeeded: 3, deferred: 4 }, pagination: { totalReported: 7 } }) }, expect: { lastFetchAt: NOW, lastJobCount: 7, nextDueAt: at(15 * 60_000), reason: 'details_deferred' } },

  // ---- not found and gone (decision 2) ---------------------------------------------------
  {
    id: 'N1', name: 'a definitive 404, the first: the count starts, next look in 24 h; no failure count, no receipt',
    result: http(404, { definitiveNotFound: true }),
    expect: { lastFetchAt: NOW, notFoundCount: 1, firstNotFoundAt: NOW, nextDueAt: at(DAY), reason: 'not_found_definitive' },
  },
  {
    id: 'N2', name: 'a definitive 410, the second, 25 h after the first: gone, never fetched again',
    board: { notFoundCount: 1, firstNotFoundAt: at(-25 * HOUR), nextDueAt: NOW },
    result: http(410, { definitiveNotFound: true }),
    expect: { tier: 'gone', lastFetchAt: NOW, notFoundCount: 2, nextDueAt: null, reason: 'not_found_definitive' },
  },
  {
    id: 'N3', name: 'a definitive 404 EXACTLY 24 h after the first counts: gone',
    board: { notFoundCount: 1, firstNotFoundAt: at(-DAY) },
    result: http(404, { definitiveNotFound: true }),
    expect: { tier: 'gone', lastFetchAt: NOW, notFoundCount: 2, nextDueAt: null, reason: 'not_found_definitive' },
  },
  {
    id: 'N4', name: 'a definitive 404 one millisecond under 24 h after the first is IGNORED: the count stays, the next look is the earliest counting moment',
    board: { notFoundCount: 1, firstNotFoundAt: at(-DAY + 1) },
    result: http(404, { definitiveNotFound: true }),
    expect: { lastFetchAt: NOW, nextDueAt: at(1), reason: 'not_found_definitive' },
  },
  {
    id: 'N5', name: 'a definitive 404 10 h after the first (an expedited recheck) is ignored; next look 24 h after the first',
    board: { notFoundCount: 1, firstNotFoundAt: at(-10 * HOUR) },
    result: http(404, { definitiveNotFound: true }),
    expect: { lastFetchAt: NOW, nextDueAt: at(14 * HOUR), reason: 'not_found_definitive' },
  },
  {
    id: 'N6', name: 'an UNCONFIRMED 404 behaves as a failed fetch and never counts toward gone',
    board: { notFoundCount: 1, firstNotFoundAt: at(-30 * HOUR) },
    result: http(404),
    expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(2 * HOUR), reason: 'not_found_unconfirmed' },
  },
  {
    id: 'N7', name: 'an unconfirmed 410 follows the ladder too (second step 6 h)',
    board: { consecutiveFailures: 1 },
    result: http(410),
    expect: { lastFetchAt: NOW, consecutiveFailures: 2, nextDueAt: at(6 * HOUR), reason: 'not_found_unconfirmed' },
  },
  {
    id: 'N8', name: 'a definitive not-found clears the robots flag (it got past robots)',
    board: { blockedByRobots: true },
    result: http(404, { definitiveNotFound: true }),
    expect: { lastFetchAt: NOW, notFoundCount: 1, firstNotFoundAt: NOW, nextDueAt: at(DAY), blockedByRobots: false, reason: 'not_found_definitive' },
  },
  {
    id: 'N9', name: 'a candidate that is definitively gone twice becomes gone too (any tier)',
    board: { tier: 'candidate', notFoundCount: 1, firstNotFoundAt: at(-2 * DAY) },
    result: http(404, { definitiveNotFound: true }),
    expect: { tier: 'gone', lastFetchAt: NOW, notFoundCount: 2, nextDueAt: null, reason: 'not_found_definitive' },
  },
  {
    id: 'N10', name: 'a policy asking for three observations: the second counts, the board is not gone yet; the third needs two spacings',
    board: { notFoundCount: 1, firstNotFoundAt: at(-25 * HOUR) },
    result: http(404, { definitiveNotFound: true }),
    schedule: { fetch: { notFoundGoneObservations: 3 } },
    expect: { lastFetchAt: NOW, notFoundCount: 2, nextDueAt: at(DAY), reason: 'not_found_definitive' },
  },
  {
    id: 'N11', name: 'a policy asking for one observation: the first definitive 404 is gone',
    result: http(404, { definitiveNotFound: true }),
    schedule: { fetch: { notFoundGoneObservations: 1 } },
    expect: { tier: 'gone', lastFetchAt: NOW, notFoundCount: 1, firstNotFoundAt: NOW, nextDueAt: null, reason: 'not_found_definitive' },
  },

  // ---- gone is terminal here -----------------------------------------------------------
  { id: 'Q1', name: 'a gone board: a healthy observation changes nothing', board: { tier: 'gone', nextDueAt: null }, result: ok(10), signals: INSCOPE, expect: {} },
  { id: 'Q2', name: 'a gone board: a failed observation changes nothing', board: { tier: 'gone', nextDueAt: null }, result: http(500), expect: {} },
  { id: 'Q3', name: 'a gone board: a not-found observation changes nothing', board: { tier: 'gone', nextDueAt: null, notFoundCount: 2 }, result: http(404, { definitiveNotFound: true }), expect: {} },
  { id: 'Q4', name: 'a gone board: robots blocked changes nothing', board: { tier: 'gone', nextDueAt: null }, result: { kind: 'robots_blocked' }, expect: {} },

  // ---- robots, defer, aborted (decision 6) ----------------------------------------------
  {
    id: 'R1', name: 'robots now disallows: the flag is set, recheck daily; no fetch time, no failure count',
    result: { kind: 'robots_blocked' },
    expect: { blockedByRobots: true, nextDueAt: at(DAY), reason: 'robots_disallowed' },
  },
  {
    id: 'R2', name: 'robots still disallows an already blocked board: only the next look moves',
    board: { blockedByRobots: true, nextDueAt: at(-HOUR) },
    result: { kind: 'robots_blocked' },
    expect: { nextDueAt: at(DAY), reason: 'robots_disallowed' },
  },
  {
    id: 'R3', name: 'a blocked candidate that was never fetched is still never fetched (no lastFetchAt) but is due in 24 h',
    board: { tier: 'candidate', lastFetchAt: null, nextDueAt: null },
    result: { kind: 'robots_blocked' },
    expect: { blockedByRobots: true, nextDueAt: at(DAY), reason: 'robots_disallowed' },
  },
  {
    id: 'D1', name: 'defer: the robots refresh failed: look again at the next shard run (15 min); nothing else changes',
    board: { consecutiveFailures: 1, blockedByRobots: true },
    result: { kind: 'robots_refresh_failed' },
    expect: { nextDueAt: at(15 * 60_000), reason: 'robots_refresh_failed' },
  },
  {
    id: 'D2', name: 'defer: the host is parked: next look at the end of the park',
    result: { kind: 'host_unavailable', reason: 'parked', until: at(3 * HOUR) },
    expect: { nextDueAt: at(3 * HOUR), reason: 'host_parked' },
  },
  {
    id: 'D3', name: 'defer: the host\'s breaker is open: next look when it closes; failures untouched',
    board: { consecutiveFailures: 2 },
    result: { kind: 'host_unavailable', reason: 'breaker_open', until: at(15 * 60_000) },
    expect: { nextDueAt: at(15 * 60_000), reason: 'host_breaker_open' },
  },
  {
    id: 'A1', name: 'aborted: an EMPTY patch, the board keeps its due time and goes first next run',
    board: { consecutiveFailures: 1 },
    result: { kind: 'aborted' },
    expect: {},
  },

  // ---- the candidate ladder (decision 3) ------------------------------------------------
  ...[0, 1, 2].map((failures): Case => ({
    id: `L${failures + 1}`, name: `candidate, failure ${failures + 1}: retried after at least a day (the ladder says ${[2, 6, 24][failures]} h)`,
    board: { tier: 'candidate', consecutiveFailures: failures, lastJobCount: null },
    result: http(500),
    expect: { lastFetchAt: NOW, consecutiveFailures: failures + 1, nextDueAt: at(DAY), reason: 'server_error' },
  })),
  {
    id: 'L4', name: 'candidate, the 4th failure parks it: no next look, reported, with the reason',
    board: { tier: 'candidate', consecutiveFailures: 3, lastJobCount: null },
    result: http(500),
    expect: { lastFetchAt: NOW, consecutiveFailures: 4, nextDueAt: null, report: true, parkedReason: 'candidate_retries_exhausted', reason: 'server_error' },
  },
  {
    id: 'L5', name: 'candidate, 429 with Retry-After 36 h (parked by the plan): the plan\'s wait is longer than a day, so it wins, and it is reported but not exhausted',
    board: { tier: 'candidate', lastJobCount: null },
    result: http(429, { retryAfterRaw: secs(36 * HOUR) }),
    expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(36 * HOUR), report: true, reason: 'rate_limited_parked' },
  },
  {
    id: 'L6', name: 'candidate, an unconfirmed 404 is a failure of the ladder too',
    board: { tier: 'candidate', consecutiveFailures: 1, lastJobCount: null },
    result: http(404),
    expect: { lastFetchAt: NOW, consecutiveFailures: 2, nextDueAt: at(DAY), reason: 'not_found_unconfirmed' },
  },
  {
    id: 'L7', name: 'candidate, 429 with Retry-After 3 h: the day floor wins over the plan',
    board: { tier: 'candidate', lastJobCount: null },
    result: http(429, { retryAfterRaw: secs(3 * HOUR) }),
    expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: at(DAY), reason: 'rate_limited' },
  },
  {
    id: 'L8', name: 'candidate with a policy of one retry: the second failure parks it',
    board: { tier: 'candidate', consecutiveFailures: 1, lastJobCount: null },
    result: http(500), schedule: { candidateMaxRetries: 1 },
    expect: { lastFetchAt: NOW, consecutiveFailures: 2, nextDueAt: null, report: true, parkedReason: 'candidate_retries_exhausted', reason: 'server_error' },
  },
  {
    id: 'L9', name: 'candidate with a policy of no retries: the first failure parks it',
    board: { tier: 'candidate', lastJobCount: null },
    result: http(500), schedule: { candidateMaxRetries: 0 },
    expect: { lastFetchAt: NOW, consecutiveFailures: 1, nextDueAt: null, report: true, parkedReason: 'candidate_retries_exhausted', reason: 'server_error' },
  },
  {
    id: 'L10', name: 'a non-candidate with many failures is never parked by the ladder (it keeps its 24 h step)',
    board: { tier: 'watching', consecutiveFailures: 10 },
    result: http(500),
    expect: { lastFetchAt: NOW, consecutiveFailures: 11, nextDueAt: at(24 * HOUR), reason: 'server_error' },
  },
];

function run(testCase: Case): { patch: BoardPatch; classification: FetchClassification; board: BoardState } {
  const board = fakeBoardState({ ...BASE, ...testCase.board });
  const policy = makeSchedulePolicy({ ...testCase.schedule, fetch: { ...testCase.schedule?.fetch, ...testCase.fetchPolicy } });
  const classification = classifyFetch({ pollId: 'poll-1', observedAt: NOW, result: testCase.result }, boardRefOf(board), policy.fetch);
  const signals: Signals = { acceptedSuspect: false, possiblyInScopeSeen: false, ...testCase.signals };
  return { patch: applyObservation(board, classification, signals, NOW, policy), classification, board };
}

describe('applyObservation: one row per outcome of the classifier table', () => {
  it.each(cases.map((c) => [`${c.id} ${c.name}`, c] as const))('%s', (_name, testCase) => {
    expect(run(testCase).patch).toStrictEqual(testCase.expect);
  });

  test('the table covers every reason the classifier can give', () => {
    const covered = new Set(cases.map((c) => run(c).classification.reason));
    expect([...REASONS].filter((reason) => !covered.has(reason))).toEqual([]);
  });

  test('the table has unique ids', () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });
});

/** The board as the persister would leave it: the patch's columns written over the old row. */
function persist(board: BoardState, patch: BoardPatch): BoardState {
  const next: Record<string, unknown> = { ...board };
  for (const [key, value] of Object.entries(patch)) if (key !== 'report' && key !== 'reason' && key !== 'parkedReason') next[key] = value;
  return next as unknown as BoardState;
}

function observe(board: BoardState, result: FetchResult, now: Date, signals: Partial<Signals> = {}): BoardState {
  const classification = classifyFetch({ pollId: 'p', observedAt: now, result }, boardRefOf(board));
  return persist(board, applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: false, ...signals }, now));
}

describe('sequences (the patch is written back, the next observation reads it)', () => {
  const definitive = http(404, { definitiveNotFound: true });

  test('two definitive not-founds 24 h apart make the board gone', () => {
    let board = fakeBoardState({ ...BASE });
    board = observe(board, definitive, NOW);
    expect(board).toMatchObject({ tier: 'active', notFoundCount: 1, nextDueAt: at(DAY) });
    board = observe(board, definitive, at(DAY));
    expect(board).toMatchObject({ tier: 'gone', notFoundCount: 2, nextDueAt: null });
  });

  test('a healthy fetch between two definitive not-founds resets the count: the next one is the FIRST again', () => {
    let board = fakeBoardState({ ...BASE });
    board = observe(board, definitive, NOW);
    board = observe(board, ok(8), at(12 * HOUR));
    expect(board).toMatchObject({ notFoundCount: 0, firstNotFoundAt: null });
    board = observe(board, definitive, at(DAY + HOUR));
    expect(board).toMatchObject({ tier: 'active', notFoundCount: 1, firstNotFoundAt: at(DAY + HOUR) });
    board = observe(board, definitive, at(2 * DAY + HOUR));
    expect(board.tier).toBe('gone');
  });

  test('a suspect 2xx between two definitive not-founds resets the count too (C2 amendment b)', () => {
    let board = fakeBoardState({ ...BASE });
    board = observe(board, definitive, NOW);
    board = observe(board, ok(0), at(12 * HOUR));
    expect(board).toMatchObject({ notFoundCount: 0, firstNotFoundAt: null, lastJobCount: 8 });
  });

  test('an unconfirmed 404 or a 5xx between two definitive ones does not reset or advance the count', () => {
    let board = fakeBoardState({ ...BASE });
    board = observe(board, definitive, NOW);
    board = observe(board, http(404), at(10 * HOUR));
    board = observe(board, http(500), at(12 * HOUR));
    expect(board).toMatchObject({ notFoundCount: 1, firstNotFoundAt: NOW, consecutiveFailures: 2 });
    board = observe(board, definitive, at(DAY));
    expect(board.tier).toBe('gone');
  });

  test('robots blocked, then a healthy fetch: blocked then unblocked', () => {
    let board = fakeBoardState({ ...BASE });
    board = observe(board, { kind: 'robots_blocked' }, NOW);
    expect(board).toMatchObject({ blockedByRobots: true, nextDueAt: at(DAY) });
    board = observe(board, ok(8), at(DAY));
    expect(board).toMatchObject({ blockedByRobots: false, lastHealthyFetchAt: at(DAY) });
  });

  test('a suspect board is looked at again every 3 h and the receipt stays old until D5b accepts', () => {
    let board = fakeBoardState({ ...BASE });
    board = observe(board, ok(0), NOW);
    board = observe(board, ok(0), at(3 * HOUR));
    board = observe(board, ok(0), at(6 * HOUR));
    expect(board).toMatchObject({ lastJobCount: 8, lastHealthyFetchAt: at(-2 * HOUR), nextDueAt: at(9 * HOUR), lastFetchAt: at(6 * HOUR) });
    board = observe(board, ok(0), at(6 * HOUR), { acceptedSuspect: true });
    expect(board).toMatchObject({ lastJobCount: 0, lastHealthyFetchAt: at(6 * HOUR), nextDueAt: at(8 * HOUR) });
  });

  test('a candidate fails four times and is parked; a parked board is never due (lastFetchAt set, nextDueAt null)', () => {
    let board = fakeBoardState({ tier: 'candidate', nextDueAt: NOW });
    const times = [0, 1, 2, 3].map((n) => at(n * DAY));
    const nextDue: (Date | null)[] = [];
    for (const time of times) {
      board = observe(board, http(500), time);
      nextDue.push(board.nextDueAt);
    }
    expect(nextDue).toEqual([at(DAY), at(2 * DAY), at(3 * DAY), null]);
    expect(board).toMatchObject({ tier: 'candidate', consecutiveFailures: 4, nextDueAt: null, lastFetchAt: times[3] });
  });
});

describe('applyObservation: input checks and purity', () => {
  const board = fakeBoardState({ ...BASE });
  const healthy = classifyFetch({ pollId: 'p', observedAt: NOW, result: ok(8) }, boardRefOf(board));
  const signals: Signals = { acceptedSuspect: false, possiblyInScopeSeen: false };

  test('an invalid now throws', () => {
    expect(() => applyObservation(board, healthy, signals, new Date('nope'))).toThrow(RangeError);
  });

  test('a failure whose retry plan is a cadence (a contradiction) throws instead of guessing', () => {
    const failed = classifyFetch({ pollId: 'p', observedAt: NOW, result: http(500) }, boardRefOf(board));
    expect(() => applyObservation(board, { ...failed, retry: { kind: 'cadence' } }, signals, NOW)).toThrow(/carries a "cadence" retry plan/);
  });

  test('a defer whose retry plan is a cadence throws too', () => {
    const defer = classifyFetch({ pollId: 'p', observedAt: NOW, result: { kind: 'robots_refresh_failed' } }, boardRefOf(board));
    expect(() => applyObservation(board, { ...defer, retry: { kind: 'cadence' } }, signals, NOW)).toThrow(RangeError);
  });

  test('an unknown outcome throws', () => {
    expect(() => applyObservation(board, { ...healthy, outcome: 'wat' as never }, signals, NOW)).toThrow(/unknown fetch outcome/);
  });

  test('it never changes the board or the classification, and gives the same answer twice', () => {
    const frozen = Object.freeze({ ...board });
    const before = JSON.stringify(frozen);
    const first = applyObservation(frozen, healthy, signals, NOW);
    expect(JSON.stringify(frozen)).toBe(before);
    expect(applyObservation(frozen, healthy, signals, NOW)).toStrictEqual(first);
  });

  test('the default policy is what the tests above assumed', () => {
    expect(DEFAULT_SCHEDULE_POLICY.cadenceMs).toEqual({ candidate: DAY, watching: DAY, active: 2 * HOUR, dormant: 7 * DAY });
    expect(DEFAULT_SCHEDULE_POLICY.candidateMaxRetries).toBe(3);
  });
});

// Backlog 257 a (row BK2): a capped run stores the whole list as `last_job_count`, and nothing else of a healthy fetch.
describe('a capped run (details deferred) and the stored list total', () => {
  const capped = (saved: number, owed: number, extra: { floor?: boolean; total?: number | null } = {}): FetchResult =>
    extra.floor === true
      ? okBody(parsedBody(0, { details: { required: 0, succeeded: 0, deferred: 1, deferredIsFloor: true }, pagination: { totalReported: null } }))
      : okBody(parsedBody(saved, { details: { required: saved, succeeded: saved, deferred: owed }, pagination: { totalReported: extra.total === undefined ? saved + owed : extra.total } }));

  test('it stores the total, and is never a healthy fetch: no receipt, no failure count, no tier move, no not-found reset, a short retry', () => {
    const board = fakeBoardState({ ...BASE, tier: 'candidate', lastHealthyFetchAt: null, lastJobCount: null, consecutiveFailures: 1, notFoundCount: 1, firstNotFoundAt: at(-HOUR) });
    const next = observe(board, capped(30, 2_970), NOW, INSCOPE);
    expect(next.lastJobCount).toBe(3_000);
    expect(next.lastHealthyFetchAt).toBeNull();
    expect(next).toMatchObject({ tier: 'candidate', consecutiveFailures: 1, notFoundCount: 1, nextDueAt: at(15 * 60_000), lastFetchAt: NOW, cadenceSeconds: board.cadenceSeconds, lastInScopeSeenAt: board.lastInScopeSeenAt });
  });

  test('a total that is absent or incomplete records nothing: the stored count stays as it was', () => {
    for (const stored of [null, 120]) {
      const board = fakeBoardState({ ...BASE, lastJobCount: stored });
      expect(observe(board, capped(0, 0, { floor: true }), NOW).lastJobCount).toBe(stored);
      const incomplete = okBody(parsedBody(0, { details: { required: 0, succeeded: 0 }, pagination: { totalReported: 40, complete: false } }));
      expect(observe(board, incomplete, NOW).lastJobCount).toBe(stored);
    }
  });

  test('a capped run only RAISES the stored count: a smaller or equal total changes nothing, a larger one (or a null count) is stored', () => {
    let board = fakeBoardState({ ...BASE, tier: 'candidate', lastHealthyFetchAt: null, lastJobCount: null });
    board = observe(board, capped(30, 2_970), NOW);
    expect(board.lastJobCount).toBe(3_000);
    const classification = classifyFetch({ pollId: 'p', observedAt: at(HOUR), result: capped(30, 970) }, boardRefOf(board));
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', listTotal: 1_000, comparable: null });
    board = observe(board, capped(30, 970), at(HOUR));
    expect(board.lastJobCount).toBe(3_000); // 3,000 to 1,000 would be a 67 % drop: the baseline is not lowered by a capped run
    board = observe(board, capped(30, 2_970), at(2 * HOUR));
    expect(board.lastJobCount).toBe(3_000); // equal: nothing to write
    board = observe(board, capped(30, 3_970), at(3 * HOUR));
    expect(board.lastJobCount).toBe(4_000);
    expect(board.consecutiveFailures).toBe(0);
  });

  test('healthy 10, capped 710, complete 10: the guard judges 10 against 710 exactly as it would after a healthy 710 (a 98 % drop is suspect), and a board with a healthy 402 then a capped 152 keeps 402 so 152 stays suspect', () => {
    let board = fakeBoardState({ ...BASE, lastJobCount: 10 });
    board = observe(board, capped(10, 700), NOW);
    expect(board.lastJobCount).toBe(710);
    expect(classifyFetch({ pollId: 'p', observedAt: at(HOUR), result: ok(10) }, boardRefOf(board)).reason).toBe('suspect_large_drop');
    const afterHealthy710 = fakeBoardState({ ...BASE, lastJobCount: 710 });
    expect(classifyFetch({ pollId: 'p', observedAt: at(HOUR), result: ok(10) }, boardRefOf(afterHealthy710)).reason).toBe('suspect_large_drop'); // the same logic, no new failure mode

    let shrunk = fakeBoardState({ ...BASE, lastJobCount: 402 });
    shrunk = observe(shrunk, capped(50, 102), NOW);
    expect(shrunk.lastJobCount).toBe(402);
    for (let i = 1; i <= 2; i += 1) {
      expect(classifyFetch({ pollId: 'p', observedAt: at(i * HOUR), result: ok(152) }, boardRefOf(shrunk)).reason).toBe('suspect_large_drop');
    }
  });

  test('a later healthy run still behaves as before: it compares its count with the stored total (same units: no false trip), and its patch is the healthy one', () => {
    let board = fakeBoardState({ ...BASE, tier: 'candidate', lastHealthyFetchAt: null, lastJobCount: null });
    board = observe(board, capped(30, 70), NOW); // 100 listed in all
    expect(board.lastJobCount).toBe(100);
    // the board completes with the same 100 listed postings: healthy, receipt advances, count unchanged, no suspect
    const done = classifyFetch({ pollId: 'p', observedAt: at(HOUR), result: ok(100) }, boardRefOf(board));
    expect(done).toMatchObject({ outcome: 'healthy', applyMisses: true, receiptAdvance: true, listTotal: null });
    board = observe(board, ok(100), at(HOUR), INSCOPE);
    expect(board).toMatchObject({ lastJobCount: 100, lastHealthyFetchAt: at(HOUR), consecutiveFailures: 0 });
    // a list that really collapsed after a capped total is still suspect, exactly like after a healthy count
    const stored = fakeBoardState({ ...BASE, lastHealthyFetchAt: null, lastJobCount: 100 });
    expect(classifyFetch({ pollId: 'p', observedAt: NOW, result: ok(10) }, boardRefOf(stored)).reason).toBe('suspect_large_drop');
  });
});
