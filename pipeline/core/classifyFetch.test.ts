/**
 * State-table tests for `classifyFetch` (contracts C2, architecture §4.3).
 *
 * C2 row  ->  case ids in this file
 *   1  2xx, valid, not suspect            healthy        -> R1-*, B-* (boundaries that stay healthy)
 *   2  2xx, count drop                    suspect        -> R2-*, B-* (boundaries that suspect)
 *   3  2xx, invalid / schema / details    failed         -> R3-*
 *   4  429                                failed         -> R4-* (Retry-After table)
 *   5  5xx, timeout, network              failed         -> R5-*
 *   6  404 / 410 on the board URL         not_found      -> R6-*
 *   7  board becomes gone                 (D4 / D5b)     -> R7: only the single-observation signal is tested here
 *   8  robots refresh failed, expired     defer          -> R8
 *   9  robots now disallows               blocked        -> R9
 *  D3a (C2 amendments e, f): aborted -> R10; host parked or breaker open -> R11;
 *      429 and 503 with Retry-After: max(ladder, header) -> R4 and R12
 */
import { describe, expect, test } from 'vitest';
import type { BoardRef, FetchResult } from './adapter.ts';
import {
  classifyFetch,
  comparableKey,
  DETAILS_DEFERRED_MARKER,
  FETCH_OUTCOMES,
  newlyCompleted,
  REASONS,
  suspectReason,
  type FetchClassification,
} from './classifyFetch.ts';
import { FETCH_OUTCOMES as STORED_OUTCOMES } from '../../db/schema/boards.ts';
import { fakeBoard } from './fakes.ts';
import { makePosting, makePostings, parsedBody } from './fixtures/postings.ts';
import { DEFAULT_POLICY, makePolicy, type FetchPolicy } from './policy.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const HOUR = 3_600_000;
const at = (ms: number) => new Date(NOW.getTime() + ms);
const observation = (result: FetchResult) => ({ pollId: 'poll-1', observedAt: NOW, result });
const ok = (body: ReturnType<typeof parsedBody>, status = 200): FetchResult => ({ kind: 'ok', status, body });
const httpError = (status: number, extra: Partial<Extract<FetchResult, { kind: 'http_error' }>> = {}): FetchResult => ({
  kind: 'http_error',
  status,
  retryAfterRaw: null,
  definitiveNotFound: false,
  ...extra,
});

/** What a healthy result is, flag by flag. */
const HEALTHY = { outcome: 'healthy', receiptAdvance: true, applyMisses: true, resetsNotFoundCount: true, notFoundCountsTowardGone: false, parkBoard: false, suppressPostings: false } as const;
const SUSPECT = { outcome: 'suspect', receiptAdvance: false, applyMisses: false, resetsNotFoundCount: true, notFoundCountsTowardGone: false } as const;
const FAILED = { outcome: 'failed', receiptAdvance: false, applyMisses: false, notFoundCountsTowardGone: false, resetsNotFoundCount: false, suppressPostings: false } as const;

interface Case {
  readonly id: string;
  readonly name: string;
  readonly board?: Partial<BoardRef>;
  readonly result: FetchResult;
  readonly policy?: Partial<FetchPolicy>;
  readonly expect: Partial<Record<keyof FetchClassification, unknown>>;
}

const cases: Case[] = [
  // ---- Row 1: healthy ------------------------------------------------------------------
  { id: 'R1-first', name: 'first fetch of a board with 3 postings', board: { lastJobCount: null }, result: ok(parsedBody(3)), expect: { ...HEALTHY, reason: 'healthy', count: 3, retry: { kind: 'cadence' } } },
  { id: 'R1-same', name: 'same count again', board: { lastJobCount: 10 }, result: ok(parsedBody(10)), expect: { ...HEALTHY, count: 10 } },
  { id: 'R1-up', name: 'count grows', board: { lastJobCount: 4 }, result: ok(parsedBody(40)), expect: { ...HEALTHY, count: 40 } },
  { id: 'R1-empty-first', name: 'a board that has never had a posting, still empty', board: { lastJobCount: null }, result: ok(parsedBody(0)), expect: { ...HEALTHY, count: 0 } },
  { id: 'R1-empty-twice', name: '0 to 0', board: { lastJobCount: 0 }, result: ok(parsedBody(0)), expect: { ...HEALTHY, count: 0 } },
  { id: 'R1-pages', name: 'several pages, complete, total agrees', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { pagination: { pagesFetched: 4, totalReported: 3 } })), expect: { ...HEALTHY } },
  { id: 'R1-details', name: 'details present for every new or changed revision', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { details: { required: 2, succeeded: 2 } })), expect: { ...HEALTHY } },
  { id: 'R1-no-total', name: 'the feed reports no total', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { pagination: { totalReported: null } })), expect: { ...HEALTHY } },
  { id: 'R1-skipped', name: 'the adapter skipped 2 unlisted postings that the feed counted', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { pagination: { totalReported: 5, skippedByAdapter: 2 } })), expect: { ...HEALTHY, count: 3 } },
  { id: 'R1-unlisted', name: 'unlisted postings are returned but are not on the board', board: { lastJobCount: 2 }, result: ok(parsedBody(0, { postings: [makePosting(1), makePosting(2, { listed: false }), makePosting(3)] })), expect: { ...HEALTHY, count: 2 } },
  { id: 'R1-201', name: 'any 2xx carries a body', board: { lastJobCount: 1 }, result: ok(parsedBody(1), 203), expect: { ...HEALTHY } },

  // ---- Boundaries of row 2 (suspect takes precedence over healthy) -----------------------
  { id: 'B-4-2', name: '4 to 2 is exactly 50 %: healthy', board: { lastJobCount: 4 }, result: ok(parsedBody(2)), expect: { ...HEALTHY, count: 2 } },
  { id: 'B-4-1', name: '4 to 1 is a 75 % drop: suspect', board: { lastJobCount: 4 }, result: ok(parsedBody(1)), expect: { ...SUSPECT, reason: 'suspect_large_drop' } },
  { id: 'B-6-3', name: '6 to 3 exactly 50 %: healthy', board: { lastJobCount: 6 }, result: ok(parsedBody(3)), expect: { ...HEALTHY } },
  { id: 'B-6-2', name: '6 to 2 is 66 %: suspect', board: { lastJobCount: 6 }, result: ok(parsedBody(2)), expect: { ...SUSPECT, reason: 'suspect_large_drop' } },
  { id: 'B-100-50', name: '100 to 50 exactly 50 %: healthy', board: { lastJobCount: 100 }, result: ok(parsedBody(50)), expect: { ...HEALTHY } },
  { id: 'B-100-49', name: '100 to 49: suspect', board: { lastJobCount: 100 }, result: ok(parsedBody(49)), expect: { ...SUSPECT, reason: 'suspect_large_drop' } },
  { id: 'B-5-3', name: '5 to 3 (40 %): healthy', board: { lastJobCount: 5 }, result: ok(parsedBody(3)), expect: { ...HEALTHY } },
  { id: 'B-5-2', name: '5 to 2 (60 %): suspect', board: { lastJobCount: 5 }, result: ok(parsedBody(2)), expect: { ...SUSPECT, reason: 'suspect_large_drop' } },
  { id: 'B-3-1', name: '3 to 1 is 66 % but from a count under 4: healthy', board: { lastJobCount: 3 }, result: ok(parsedBody(1)), expect: { ...HEALTHY } },
  { id: 'B-2-1', name: '2 to 1: healthy', board: { lastJobCount: 2 }, result: ok(parsedBody(1)), expect: { ...HEALTHY } },
  { id: 'B-10-0', name: '10 to 0: suspect, drop to zero', board: { lastJobCount: 10 }, result: ok(parsedBody(0)), expect: { ...SUSPECT, reason: 'suspect_drop_to_zero', count: 0 } },
  { id: 'B-4-0', name: '4 to 0: suspect', board: { lastJobCount: 4 }, result: ok(parsedBody(0)), expect: { ...SUSPECT, reason: 'suspect_drop_to_zero' } },
  { id: 'B-3-0', name: '3 to 0: suspect (architecture §4.3; C2 wording is ambiguous, see the report)', board: { lastJobCount: 3 }, result: ok(parsedBody(0)), expect: { ...SUSPECT, reason: 'suspect_drop_to_zero' } },
  { id: 'B-2-0', name: '2 to 0: suspect (same note)', board: { lastJobCount: 2 }, result: ok(parsedBody(0)), expect: { ...SUSPECT, reason: 'suspect_drop_to_zero' } },
  { id: 'B-1-0', name: '1 to 0: suspect (AC-F3: a 1-job board returning 0 once)', board: { lastJobCount: 1 }, result: ok(parsedBody(0)), expect: { ...SUSPECT, reason: 'suspect_drop_to_zero' } },
  { id: 'B-0-0', name: '0 to 0: healthy', board: { lastJobCount: 0 }, result: ok(parsedBody(0)), expect: { ...HEALTHY } },
  { id: 'B-null-0', name: 'no previous count: nothing to compare, healthy', board: { lastJobCount: null }, result: ok(parsedBody(0)), expect: { ...HEALTHY } },
  { id: 'B-unlisted-0', name: 'only unlisted postings left on a 10-job board: suspect (listed count is 0)', board: { lastJobCount: 10 }, result: ok(parsedBody(0, { postings: [makePosting(1, { listed: false })] })), expect: { ...SUSPECT, reason: 'suspect_drop_to_zero', count: 0 } },

  // ---- Row 2: the suspect result in full -----------------------------------------------
  { id: 'R2-flags', name: 'suspect: no misses, receipt not advanced, refetch in 3 h', board: { lastJobCount: 10 }, result: ok(parsedBody(2)), expect: { ...SUSPECT, retry: { kind: 'refetch_suspect', afterMs: 3 * HOUR }, count: 2, comparable: { boardId: 1, totalReported: 2, validated: true, count: 2 } } },
  { id: 'R2-over-validation', name: 'a drop with a body that does not validate is failed, not suspect', board: { lastJobCount: 10 }, result: ok(parsedBody(0, { postings: [makePosting(1), makePosting(1)] })), expect: { ...FAILED, reason: 'validation_failed' } },

  // ---- Row 3: 2xx but failed ------------------------------------------------------------
  { id: 'R3-malformed', name: 'body is not the expected format', board: { lastJobCount: 3 }, result: ok({ kind: 'malformed', message: 'Unexpected token <' }), expect: { ...FAILED, reason: 'body_malformed', retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR }, count: null, comparable: null } },
  { id: 'R3-schema', name: 'schema changed', board: { lastJobCount: 3 }, result: ok({ kind: 'schema_changed', message: 'no "jobs" key' }), expect: { ...FAILED, reason: 'schema_changed' } },
  { id: 'R3-dup', name: 'a duplicate id inside one feed, named', board: { lastJobCount: 3 }, result: ok(parsedBody(0, { postings: [makePosting(1), makePosting(2), makePosting(3, { externalId: 'job-2' })] })), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'duplicate_external_id', externalId: 'job-2', indexes: [1, 2] }] } },
  { id: 'R3-bad-url', name: 'one posting with an http apply url fails the observation', board: { lastJobCount: 3 }, result: ok(parsedBody(0, { postings: [makePosting(1), makePosting(2, { applyUrl: 'http://boards.example.com/2' })] })), expect: { ...FAILED, reason: 'validation_failed' } },
  { id: 'R3-wrong-source', name: 'a posting from another source', board: { lastJobCount: 3 }, result: ok(parsedBody(0, { postings: [makePosting(1, { source: 'other' })] })), expect: { ...FAILED, reason: 'validation_failed' } },
  { id: 'R3-page', name: 'a page failed in a paginated feed', board: { lastJobCount: 20 }, result: ok(parsedBody(10, { pagination: { pagesFetched: 1, totalReported: 20, complete: false } })), expect: { ...FAILED, reason: 'pagination_incomplete' } },
  { id: 'R3-total', name: 'complete but the feed total disagrees (Workday, SmartRecruiters)', board: { lastJobCount: 20 }, result: ok(parsedBody(10, { pagination: { totalReported: 20 } })), expect: { ...FAILED, reason: 'pagination_total_mismatch' } },
  { id: 'R3-total-over', name: 'the adapter returned more than the feed counted', board: { lastJobCount: 2 }, result: ok(parsedBody(3, { pagination: { totalReported: 2 } })), expect: { ...FAILED, reason: 'pagination_total_mismatch' } },
  { id: 'R3-details', name: 'index valid, details failed for new or changed revisions', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { details: { required: 2, succeeded: 1 } })), expect: { ...FAILED, reason: 'details_failed' } },
  { id: 'R3-details-all', name: 'all details failed', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { details: { required: 3, succeeded: 0 } })), expect: { ...FAILED, reason: 'details_failed' } },
  { id: 'R3-details-bad-facts', name: 'details facts that cannot be (succeeded above required)', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { details: { required: 1, succeeded: 2 } })), expect: { ...FAILED, reason: 'inconsistent_result' } },
  { id: 'R3-pagination-bad-facts', name: 'a negative page count', board: { lastJobCount: 3 }, result: ok(parsedBody(3, { pagination: { pagesFetched: -1 } })), expect: { ...FAILED, reason: 'inconsistent_result' } },
  { id: 'R3-status', name: 'an ok result with a non-2xx status', board: { lastJobCount: 3 }, result: ok(parsedBody(3), 302), expect: { ...FAILED, reason: 'inconsistent_result' } },
  { id: 'R3-backoff-2', name: 'second failure in a row waits 6 h', board: { lastJobCount: 3, consecutiveFailures: 1 }, result: ok({ kind: 'malformed', message: 'x' }), expect: { ...FAILED, retry: { kind: 'backoff', step: 2, afterMs: 6 * HOUR } } },
  { id: 'R3-backoff-3', name: 'third failure waits 24 h', board: { lastJobCount: 3, consecutiveFailures: 2 }, result: ok({ kind: 'malformed', message: 'x' }), expect: { ...FAILED, retry: { kind: 'backoff', step: 3, afterMs: 24 * HOUR } } },

  // ---- Row 5: 5xx, timeout, network ----------------------------------------------------
  { id: 'R5-500', name: '500', result: httpError(500), expect: { ...FAILED, reason: 'server_error', retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR } } },
  { id: 'R5-502', name: '502', result: httpError(502), expect: { ...FAILED, reason: 'server_error' } },
  { id: 'R5-503-bare', name: '503 without a Retry-After is the ordinary ladder', result: httpError(503), expect: { ...FAILED, reason: 'server_error', retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR }, parkHost: null } },
  { id: 'R5-503-invalid-header', name: '503 with an unusable Retry-After is the ordinary ladder, and parks nothing', result: httpError(503, { retryAfterRaw: 'soon' }), expect: { ...FAILED, reason: 'server_error', retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR }, parkHost: null } },
  { id: 'R5-500-with-header', name: '500 with a Retry-After ignores it (only 429 and 503 honour it)', result: httpError(500, { retryAfterRaw: '600' }), expect: { ...FAILED, reason: 'server_error', retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR }, parkHost: null } },
  { id: 'R5-502-with-header', name: '502 with a Retry-After is the ordinary ladder', result: httpError(502, { retryAfterRaw: '600' }), expect: { ...FAILED, reason: 'server_error', parkHost: null } },
  { id: 'R5-599', name: '599', result: httpError(599), expect: { ...FAILED, reason: 'server_error' } },
  { id: 'R5-timeout', name: 'timeout', result: { kind: 'transport_error', error: 'timeout', message: '20 s' }, expect: { ...FAILED, reason: 'timeout' } },
  { id: 'R5-network', name: 'network error', result: { kind: 'transport_error', error: 'network', message: 'ECONNRESET' }, expect: { ...FAILED, reason: 'network_error' } },
  { id: 'R5-too-large', name: 'a body above the byte cap (D3b): failed on the ladder, nothing about the board changed', result: { kind: 'body_too_large', limitBytes: 5_242_880 }, expect: { ...FAILED, reason: 'body_too_large', retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR } } },
  { id: 'R5-too-large-ladder-2', name: 'an oversize body on the second failure in a row waits 6 h', board: { consecutiveFailures: 1 }, result: { kind: 'body_too_large', limitBytes: 5_242_880 }, expect: { ...FAILED, reason: 'body_too_large', retry: { kind: 'backoff', step: 2, afterMs: 6 * HOUR } } },
  { id: 'R5-500-ladder-3', name: '500 on the third failure in a row', board: { consecutiveFailures: 2 }, result: httpError(500), expect: { ...FAILED, retry: { kind: 'backoff', step: 3, afterMs: 24 * HOUR } } },
  { id: 'R5-500-ladder-9', name: '500 after many failures stays at 24 h', board: { consecutiveFailures: 9 }, result: httpError(500), expect: { ...FAILED, retry: { kind: 'backoff', step: 3, afterMs: 24 * HOUR } } },
  { id: 'R5-nan-failures', name: 'a nonsense failure counter reads as 0', board: { consecutiveFailures: Number.NaN }, result: httpError(500), expect: { ...FAILED, retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR } } },
  { id: 'R5-403', name: '403 is not in C2: failed, never a not-found (reported)', result: httpError(403), expect: { ...FAILED, reason: 'unexpected_status' } },
  { id: 'R5-401', name: '401', result: httpError(401), expect: { ...FAILED, reason: 'unexpected_status' } },
  { id: 'R5-400', name: '400', result: httpError(400), expect: { ...FAILED, reason: 'unexpected_status' } },
  { id: 'R5-301', name: 'a redirect that was not followed', result: httpError(301), expect: { ...FAILED, reason: 'unexpected_status' } },
  { id: 'R5-2xx-as-error', name: 'an error result carrying 200', result: httpError(200), expect: { ...FAILED, reason: 'inconsistent_result' } },
  { id: 'R5-206', name: 'an error result carrying 206 Partial Content (D8a-3): not a complete body, never a miss', board: { lastJobCount: 4 }, result: httpError(206), expect: { ...FAILED, reason: 'unexpected_status', applyMisses: false, receiptAdvance: false } },
  { id: 'R5-203', name: 'an error result carrying 203', result: httpError(203), expect: { ...FAILED, reason: 'unexpected_status' } },
  { id: 'R5-204', name: 'an error result carrying 204', result: httpError(204), expect: { ...FAILED, reason: 'unexpected_status' } },
  { id: 'R5-205', name: 'an error result carrying 205', result: httpError(205), expect: { ...FAILED, reason: 'unexpected_status' } },
  { id: 'R5-unknown-kind', name: 'a result kind nobody knows', result: { kind: 'wat' } as unknown as FetchResult, expect: { ...FAILED, reason: 'inconsistent_result' } },

  // ---- Row 6: 404 / 410 ------------------------------------------------------------------
  { id: 'R6-404-definitive', name: '404 in the ATS board-level shape counts toward gone', result: httpError(404, { definitiveNotFound: true }), expect: { outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true, receiptAdvance: false, applyMisses: false, retry: { kind: 'recheck_not_found', afterMs: 24 * HOUR }, resetsNotFoundCount: false } },
  { id: 'R6-410-definitive', name: '410 in that shape', result: httpError(410, { definitiveNotFound: true }), expect: { outcome: 'not_found', notFoundCountsTowardGone: true } },
  { id: 'R6-404-generic', name: 'a generic 404 does not count', result: httpError(404), expect: { outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false, receiptAdvance: false, applyMisses: false, retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR } } },
  { id: 'R6-410-generic', name: 'a generic 410 does not count', result: httpError(410), expect: { outcome: 'not_found', notFoundCountsTowardGone: false } },
  { id: 'R6-422-definitive', name: 'D26d: a 422 in the ATS\'s own "no such board" shape counts toward gone like a 404 (Workday: a wrong tenant, UNVERIFIED)', result: httpError(422, { definitiveNotFound: true }), expect: { outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true, receiptAdvance: false, applyMisses: false, retry: { kind: 'recheck_not_found', afterMs: 24 * HOUR } } },
  { id: 'R6-422-generic', name: 'D26d: a 422 without that shape is an unexpected status, never a not-found', result: httpError(422), expect: { ...FAILED, reason: 'unexpected_status', notFoundCountsTowardGone: false, retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR } } },
  { id: 'R6-definitive-flag-on-400', name: 'D26d: the definitive flag is read for 404, 410 and 422 only: not for a 400', result: httpError(400, { definitiveNotFound: true }), expect: { ...FAILED, reason: 'unexpected_status', notFoundCountsTowardGone: false } },
  { id: 'R6-definitive-flag-on-500', name: 'the definitive flag is ignored on a 500', result: httpError(500, { definitiveNotFound: true }), expect: { ...FAILED, notFoundCountsTowardGone: false } },
  { id: 'R6-definitive-flag-on-403', name: 'and on a 403', result: httpError(403, { definitiveNotFound: true }), expect: { ...FAILED, notFoundCountsTowardGone: false } },
  { id: 'R6-5xx-never', name: '5xx, timeout and network never touch the not-found count', result: httpError(502, { definitiveNotFound: true }), expect: { notFoundCountsTowardGone: false, resetsNotFoundCount: false } },

  // ---- Row 7: gone (D4 / D5b): one observation only signals ------------------------------
  { id: 'R7-signal-only', name: 'one definitive 404 only signals; "gone" needs two, 24 h apart (D5b)', result: httpError(404, { definitiveNotFound: true }), expect: { outcome: 'not_found', suppressPostings: false, parkBoard: false } },
  { id: 'R7-healthy-resets', name: 'a healthy fetch tells D5b to reset the count', board: { lastJobCount: 3 }, result: ok(parsedBody(3)), expect: { resetsNotFoundCount: true } },
  { id: 'R7-suspect-resets', name: 'a suspect fetch proves the board exists too', board: { lastJobCount: 10 }, result: ok(parsedBody(0)), expect: { resetsNotFoundCount: true } },
  { id: 'R7-failed-no-reset', name: 'a failed fetch does not', result: httpError(500), expect: { resetsNotFoundCount: false } },

  // ---- Rows 8 and 9: robots -------------------------------------------------------------
  { id: 'R8-defer', name: 'robots refresh failed and cached rules expired', result: { kind: 'robots_refresh_failed' }, expect: { outcome: 'defer', reason: 'robots_refresh_failed', receiptAdvance: false, applyMisses: false, retry: { kind: 'after_robots_refresh' }, notFoundCountsTowardGone: false, suppressPostings: false, resetsNotFoundCount: false } },
  { id: 'R9-blocked', name: 'robots now disallows our path', result: { kind: 'robots_blocked' }, expect: { outcome: 'blocked', reason: 'robots_disallowed', receiptAdvance: false, applyMisses: false, suppressPostings: true, retry: { kind: 'recheck_robots', afterMs: 24 * HOUR }, notFoundCountsTowardGone: false } },

  // ---- Row 10 (D3a, amendment e): aborted ----------------------------------------------------
  { id: 'R10-aborted', name: 'the signal aborted: no backoff, no miss, no receipt, the board keeps its due time', board: { consecutiveFailures: 2 }, result: { kind: 'aborted' }, expect: { outcome: 'aborted', reason: 'aborted', receiptAdvance: false, applyMisses: false, notFoundCountsTowardGone: false, resetsNotFoundCount: false, suppressPostings: false, parkHost: null, parkBoard: false, report: false, retry: { kind: 'keep_due' }, count: null, comparable: null } },

  // ---- Row 11 (D3a): the host is not available -------------------------------------------------
  { id: 'R11-parked', name: 'the host is parked (a 429 or 503 window set by any shard): defer, no failure', board: { consecutiveFailures: 2 }, result: { kind: 'host_unavailable', reason: 'parked', until: at(2 * HOUR) }, expect: { outcome: 'defer', reason: 'host_parked', receiptAdvance: false, applyMisses: false, notFoundCountsTowardGone: false, resetsNotFoundCount: false, suppressPostings: false, parkHost: null, parkBoard: false, retry: { kind: 'after_host', until: at(2 * HOUR) } } },
  { id: 'R11-breaker', name: 'the circuit breaker of the host is open: defer, no failure', result: { kind: 'host_unavailable', reason: 'breaker_open', until: at(15 * 60_000) }, expect: { outcome: 'defer', reason: 'host_breaker_open', receiptAdvance: false, applyMisses: false, parkHost: null, retry: { kind: 'after_host', until: at(15 * 60_000) } } },
  { id: 'R11-bad-until', name: 'a host_unavailable result with no valid end is an inconsistent result, not a crash', result: { kind: 'host_unavailable', reason: 'parked', until: new Date('nope') }, expect: { ...FAILED, reason: 'inconsistent_result' } },

  // ---- Row 12 (D3a, amendment f): 503 ------------------------------------------------------------
  { id: 'R12-503-seconds', name: '503 with Retry-After 120: the ladder (2 h) is larger, the host is parked for the 120 s', result: httpError(503, { retryAfterRaw: '120' }), expect: { ...FAILED, reason: 'service_unavailable_retry_after', retry: { kind: 'retry_after', afterMs: 2 * HOUR, until: at(2 * HOUR) }, parkHost: { host: 'boards.example.com', until: at(120_000) }, parkBoard: false, report: false } },
  { id: 'R12-503-long', name: '503 with Retry-After 5.5 h: the header is larger and honoured in full', result: httpError(503, { retryAfterRaw: '19800' }), expect: { ...FAILED, reason: 'service_unavailable_retry_after', retry: { kind: 'retry_after', afterMs: 19_800_000, until: at(19_800_000) }, parkHost: { host: 'boards.example.com', until: at(19_800_000) } } },
  { id: 'R12-503-date', name: '503 with an HTTP date four hours ahead', result: httpError(503, { retryAfterRaw: 'Tue, 22 Dec 2026 14:00:00 GMT' }), expect: { ...FAILED, reason: 'service_unavailable_retry_after', retry: { kind: 'retry_after', afterMs: 4 * HOUR } } },
  { id: 'R12-503-past', name: '503 with an HTTP date already past waits the floor on the host', result: httpError(503, { retryAfterRaw: 'Mon, 21 Dec 2026 09:00:00 GMT' }), expect: { ...FAILED, reason: 'service_unavailable_retry_after', retry: { kind: 'retry_after', afterMs: 2 * HOUR }, parkHost: { host: 'boards.example.com', until: at(60_000) } } },
  { id: 'R12-503-zero', name: '503 with Retry-After 0 parks the host for the floor, not zero', result: httpError(503, { retryAfterRaw: '0' }), expect: { ...FAILED, reason: 'service_unavailable_retry_after', parkHost: { host: 'boards.example.com', until: at(60_000) } } },
  { id: 'R12-503-parked', name: '503 with Retry-After beyond 24 h parks the board and reports it', result: httpError(503, { retryAfterRaw: '86401' }), expect: { ...FAILED, reason: 'service_unavailable_parked', parkBoard: true, report: true, retry: { kind: 'park_board', afterMs: 86_401_000, until: at(86_401_000) }, parkHost: { host: 'boards.example.com', until: at(86_401_000) } } },
  { id: 'R12-503-absurd', name: '503 with an absurdly large Retry-After parks, clamped to what a Date can hold', result: httpError(503, { retryAfterRaw: '1000000000000' }), expect: { ...FAILED, reason: 'service_unavailable_parked', parkBoard: true, retry: { kind: 'park_board', afterMs: DEFAULT_POLICY.maxDelayMs } } },
  { id: 'R12-503-third-failure', name: '503 on the third failure in a row: the 24 h ladder step beats a 1 h header', board: { consecutiveFailures: 2 }, result: httpError(503, { retryAfterRaw: '3600' }), expect: { ...FAILED, reason: 'service_unavailable_retry_after', retry: { kind: 'retry_after', afterMs: 24 * HOUR }, parkHost: { host: 'boards.example.com', until: at(HOUR) } } },
];

describe('classifyFetch: C2 state table', () => {
  test.each(cases)('$id: $name', ({ board, result, policy, expect: expected }) => {
    const classification = classifyFetch(observation(result), fakeBoard(board), policy ? makePolicy(policy) : DEFAULT_POLICY);
    expect(classification).toMatchObject(expected);
  });

  test('the four outcomes the fetches table stores are all outcomes of the classifier; defer, blocked and aborted write no fetch row', () => {
    for (const stored of STORED_OUTCOMES) expect(FETCH_OUTCOMES).toContain(stored);
    expect(FETCH_OUTCOMES.filter((outcome) => !STORED_OUTCOMES.includes(outcome as never))).toEqual(['defer', 'blocked', 'aborted']);
  });

  test('an ok result with no body is an inconsistent result, not a crash', () => {
    const broken = { kind: 'ok', status: 200 } as unknown as FetchResult;
    expect(classifyFetch(observation(broken), fakeBoard())).toMatchObject({ outcome: 'failed', reason: 'inconsistent_result' });
  });

  test('case ids are unique', () => {
    expect(new Set(cases.map((c) => c.id)).size).toBe(cases.length);
  });

  test('every outcome and every reason is produced by some case or test', () => {
    const produced = new Set(cases.flatMap((c) => [c.expect.outcome as string | undefined]).filter(Boolean));
    for (const outcome of FETCH_OUTCOMES) if (outcome !== 'failed') expect(produced.has(outcome)).toBe(true);
    expect(new Set(REASONS).size).toBe(REASONS.length);
  });

  test('only a healthy outcome advances the receipt or applies misses', () => {
    for (const c of cases) {
      const r = classifyFetch(observation(c.result), fakeBoard(c.board));
      expect(r.receiptAdvance).toBe(r.outcome === 'healthy');
      expect(r.applyMisses).toBe(r.outcome === 'healthy');
      expect(r.notFoundCountsTowardGone).toBe(r.reason === 'not_found_definitive');
      expect(REASONS).toContain(r.reason);
      expect(FETCH_OUTCOMES).toContain(r.outcome);
    }
  });
});

describe('classifyFetch: validation detail', () => {
  test('the duplicate ids are named in the detail and the issues', () => {
    const postings = [makePosting(1), makePosting(2, { externalId: 'job-1' }), makePosting(3), makePosting(4, { externalId: 'job-3' })];
    const r = classifyFetch(observation(ok(parsedBody(0, { postings }))), fakeBoard({ lastJobCount: 3 }));
    expect(r.reason).toBe('validation_failed');
    expect(r.detail).toContain('job-1');
    expect(r.detail).toContain('job-3');
    expect(r.issues.filter((i) => i.code === 'duplicate_external_id')).toHaveLength(2);
  });

  test('a validation failure beats a count drop and beats pagination problems', () => {
    const r = classifyFetch(
      observation(ok(parsedBody(0, { postings: [makePosting(1), makePosting(1)], pagination: { complete: false } }))),
      fakeBoard({ lastJobCount: 50 }),
    );
    expect(r).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('the comparable key is the board, the pagination total and the validation flag', () => {
    const a = classifyFetch(observation(ok(parsedBody(5, { pagination: { totalReported: 5 } }))), fakeBoard({ id: 7 }));
    const b = classifyFetch(observation(ok(parsedBody(3, { pagination: { totalReported: 5, skippedByAdapter: 2 } }))), fakeBoard({ id: 7 }));
    const c = classifyFetch(observation(ok(parsedBody(5, { pagination: { totalReported: null } }))), fakeBoard({ id: 7 }));
    const d = classifyFetch(observation(ok(parsedBody(5, { pagination: { totalReported: 5 } }))), fakeBoard({ id: 8 }));
    expect(comparableKey(a.comparable!)).toBe('7|5|validated');
    expect(comparableKey(b.comparable!)).toBe(comparableKey(a.comparable!));
    expect(comparableKey(c.comparable!)).toBe('7|none|validated');
    expect(comparableKey(d.comparable!)).not.toBe(comparableKey(a.comparable!));
    expect(a.comparable?.count).toBe(5);
    expect(b.comparable?.count).toBe(3);
  });

  test('only complete validated bodies carry a comparable key', () => {
    expect(classifyFetch(observation(httpError(500)), fakeBoard()).comparable).toBeNull();
    expect(classifyFetch(observation(ok(parsedBody(2, { pagination: { complete: false } }))), fakeBoard()).comparable).toBeNull();
  });

  test('no board field, posting field or reason mentions a role family', () => {
    for (const reason of REASONS) expect(reason).not.toMatch(/design|role|family/i);
    expect(JSON.stringify(classifyFetch(observation(ok(parsedBody(2))), fakeBoard()))).not.toMatch(/design/i);
  });
});

describe('suspectReason (pure helper for D5b)', () => {
  test.each([
    [null, 0, null],
    [0, 0, null],
    [4, 4, null],
    [4, 7, null],
    [4, 2, null],
    [4, 1, 'suspect_large_drop'],
    [1, 0, 'suspect_drop_to_zero'],
    [3, 0, 'suspect_drop_to_zero'],
  ] as const)('%s -> %s is %s', (previous, count, expected) => {
    expect(suspectReason(previous, count)).toBe(expected);
  });

  test('the thresholds come from the policy object', () => {
    const strict = makePolicy({ suspectDropFraction: 0.25 });
    expect(suspectReason(4, 3, strict)).toBeNull();
    expect(suspectReason(4, 2, strict)).toBe('suspect_large_drop');
    const bigBoards = makePolicy({ suspectMinPreviousCount: 10 });
    expect(suspectReason(6, 1, bigBoards)).toBeNull();
    expect(suspectReason(10, 1, bigBoards)).toBe('suspect_large_drop');
  });
});

describe('R4: 429 and Retry-After (C2 amendment f: max(ladder, header), the host parked for the header)', () => {
  // Ladder at 0 failures is 2 h. `host` is the header window itself, floored, the park of the HOST.
  const retryCases: { name: string; raw: string | null; failures?: number; host: number; expected: Record<string, unknown> }[] = [
    { name: 'seconds: the ladder step (2 h) is larger than 120 s, so the board waits it; the host is parked 120 s', raw: '120', host: 120_000, expected: { reason: 'rate_limited', retry: { kind: 'retry_after', afterMs: 2 * HOUR, until: at(2 * HOUR) }, parkBoard: false, report: false } },
    { name: 'a long but not parked wait (5.5 h) is honoured in full, never capped', raw: '19800', host: 19_800_000, expected: { reason: 'rate_limited', retry: { kind: 'retry_after', afterMs: 19_800_000, until: at(19_800_000) } } },
    { name: 'exactly 24 h is not parked', raw: '86400', host: 86_400_000, expected: { reason: 'rate_limited', parkBoard: false, report: false, retry: { kind: 'retry_after', afterMs: 86_400_000, until: at(86_400_000) } } },
    { name: '24 h and one second parks the board and reports it', raw: '86401', host: 86_401_000, expected: { reason: 'rate_limited_parked', parkBoard: true, report: true, retry: { kind: 'park_board', afterMs: 86_401_000, until: at(86_401_000) } } },
    { name: 'an HTTP date in the future', raw: 'Tue, 22 Dec 2026 14:00:00 GMT', host: 4 * HOUR, expected: { reason: 'rate_limited', retry: { kind: 'retry_after', afterMs: 4 * HOUR, until: at(4 * HOUR) } } },
    { name: 'an HTTP date two days ahead parks', raw: 'Thu, 24 Dec 2026 10:00:00 GMT', host: 48 * HOUR, expected: { reason: 'rate_limited_parked', parkBoard: true, report: true, retry: { kind: 'park_board', afterMs: 48 * HOUR, until: at(48 * HOUR) } } },
    { name: 'an HTTP date in the past: the host waits the floor, the board the ladder', raw: 'Mon, 21 Dec 2026 09:00:00 GMT', host: 60_000, expected: { reason: 'rate_limited', retry: { kind: 'retry_after', afterMs: 2 * HOUR, until: at(2 * HOUR) } } },
    { name: 'zero seconds: the host waits the floor, not zero', raw: '0', host: 60_000, expected: { reason: 'rate_limited', retry: { kind: 'retry_after', afterMs: 2 * HOUR, until: at(2 * HOUR) } } },
    { name: 'absurdly large (10^12 s) parks, clamped to what a Date can hold', raw: '1000000000000', host: DEFAULT_POLICY.maxDelayMs, expected: { reason: 'rate_limited_parked', parkBoard: true, report: true, retry: { kind: 'park_board', afterMs: DEFAULT_POLICY.maxDelayMs, until: at(DEFAULT_POLICY.maxDelayMs) } } },
    { name: 'a 400-digit header parks', raw: '9'.repeat(400), host: DEFAULT_POLICY.maxDelayMs, expected: { reason: 'rate_limited_parked', parkBoard: true, retry: { kind: 'park_board', afterMs: DEFAULT_POLICY.maxDelayMs } } },
    { name: 'missing header falls back to backoff step 1 (and the host waits that step, as before)', raw: null, host: 2 * HOUR, expected: { reason: 'rate_limited_no_retry_after', parkBoard: false, report: false, retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR } } },
    { name: 'missing header, third failure: 24 h', raw: null, failures: 2, host: 24 * HOUR, expected: { reason: 'rate_limited_no_retry_after', retry: { kind: 'backoff', step: 3, afterMs: 24 * HOUR } } },
    { name: 'an unusable header falls back to backoff too', raw: 'soon', host: 2 * HOUR, expected: { reason: 'rate_limited_no_retry_after', retry: { kind: 'backoff', step: 1, afterMs: 2 * HOUR } } },
    { name: 'a negative number is unusable', raw: '-1', host: 2 * HOUR, expected: { reason: 'rate_limited_no_retry_after' } },
  ];

  test.each(retryCases)('429, $name', ({ raw, failures, expected }) => {
    const r = classifyFetch(observation(httpError(429, { retryAfterRaw: raw })), fakeBoard({ consecutiveFailures: failures ?? 0 }));
    expect(r).toMatchObject({ ...FAILED, ...expected });
  });

  test.each(retryCases)('429, $name: the host is parked for the header window itself', ({ raw, failures, host }) => {
    const r = classifyFetch(observation(httpError(429, { retryAfterRaw: raw })), fakeBoard({ host: 'api.example.com', consecutiveFailures: failures ?? 0 }));
    expect(r.parkHost).toEqual({ host: 'api.example.com', until: at(host) });
  });

  test('429 never advances the receipt, applies misses or touches the not-found count', () => {
    const r = classifyFetch(observation(httpError(429, { retryAfterRaw: '5', definitiveNotFound: true })), fakeBoard());
    expect(r).toMatchObject({ outcome: 'failed', receiptAdvance: false, applyMisses: false, notFoundCountsTowardGone: false, resetsNotFoundCount: false });
  });

  test('only a 429, or a 503 with a valid Retry-After, parks a host', () => {
    const parks = (c: Case) =>
      c.result.kind === 'http_error' &&
      (c.result.status === 429 || (c.result.status === 503 && /^\d+$|GMT$/.test(c.result.retryAfterRaw ?? '')));
    for (const c of cases.filter((x) => !parks(x))) {
      expect(classifyFetch(observation(c.result), fakeBoard(c.board)).parkHost, c.id).toBeNull();
    }
    for (const c of cases.filter(parks)) {
      expect(classifyFetch(observation(c.result), fakeBoard(c.board)).parkHost, c.id).not.toBeNull();
    }
  });

  // [failures before, jitterFraction, header seconds] -> board afterMs. Ladder 2 h / 6 h / 24 h, jitter +20 % at 1.
  const maxRows: [number, number, string, number][] = [
    [0, 0, '3600', 7_200_000],
    [0, 1, '3600', 8_640_000],
    [0, 0, '14400', 14_400_000],
    [0, 1, '14400', 14_400_000],
    [0, 1, '28800', 28_800_000],
    [1, 0, '14400', 21_600_000],
    [1, 1, '14400', 25_920_000],
    [1, 0, '43200', 43_200_000],
    [1, 1, '43200', 43_200_000],
    [2, 0, '43200', 86_400_000],
    [2, 1, '43200', 103_680_000],
    [2, 0, '86400', 86_400_000],
    [2, 1, '86400', 103_680_000],
    [2, 1, '90000', 103_680_000],
    [2, 0, '90000', 90_000_000],
  ];
  test.each(maxRows)('%s failures, jitter %s, header %s s: the board waits max(ladder, header) = %s ms', (failures, jitterFraction, raw, afterMs) => {
    const policy = makePolicy({ jitterFraction });
    for (const status of [429, 503]) {
      const r = classifyFetch(observation(httpError(status, { retryAfterRaw: raw })), fakeBoard({ consecutiveFailures: failures }), policy);
      expect((r.retry as { afterMs: number }).afterMs, `status ${status}`).toBe(afterMs);
      // The host is parked for the header alone, never lengthened by the ladder or by jitter.
      expect(r.parkHost?.until, `status ${status}`).toEqual(at(Number(raw) * 1000));
    }
  });

  test('the board never waits less than the header or less than the ladder step', () => {
    for (const jitterFraction of [0, 0.5, 1]) {
      for (const failures of [0, 1, 2]) {
        for (const raw of ['0', '60', '3600', '21600', '86400']) {
          const r = classifyFetch(observation(httpError(429, { retryAfterRaw: raw })), fakeBoard({ consecutiveFailures: failures }), makePolicy({ jitterFraction }));
          const afterMs = (r.retry as { afterMs: number }).afterMs;
          const ladder = Math.round(DEFAULT_POLICY.backoffMs[failures] * (1 + 0.2 * jitterFraction));
          expect(afterMs).toBeGreaterThanOrEqual(Math.max(ladder, Number(raw) * 1000));
        }
      }
    }
  });

  test('the park threshold and the floor are policy, not constants in the code', () => {
    const policy = makePolicy({ parkAfterMs: 10 * 60_000, minRateLimitWaitMs: 5_000 });
    expect(classifyFetch(observation(httpError(429, { retryAfterRaw: '601' })), fakeBoard(), policy)).toMatchObject({ parkBoard: true });
    expect(classifyFetch(observation(httpError(429, { retryAfterRaw: '600' })), fakeBoard(), policy)).toMatchObject({ parkBoard: false });
    expect(classifyFetch(observation(httpError(429, { retryAfterRaw: '0' })), fakeBoard(), policy).parkHost?.until).toEqual(at(5_000));
    expect(classifyFetch(observation(httpError(503, { retryAfterRaw: '0' })), fakeBoard(), policy).parkHost?.until).toEqual(at(5_000));
  });
});

describe('backoff and injected jitter', () => {
  const rows: [number, number, 1 | 2 | 3, number][] = [
    // failures, jitterFraction, step, afterMs
    [0, 0, 1, 7_200_000],
    [0, 0.5, 1, 7_920_000],
    [0, 1, 1, 8_640_000],
    [1, 0, 2, 21_600_000],
    [1, 0.5, 2, 23_760_000],
    [1, 1, 2, 25_920_000],
    [2, 0, 3, 86_400_000],
    [2, 0.5, 3, 95_040_000],
    [2, 1, 3, 103_680_000],
    [7, 1, 3, 103_680_000],
  ];
  test.each(rows)('%s failures before, jitterFraction %s: step %s waits %s ms', (failures, jitterFraction, step, afterMs) => {
    const policy = makePolicy({ jitterFraction });
    for (const result of [httpError(500), { kind: 'transport_error', error: 'timeout', message: 'x' } as FetchResult, ok({ kind: 'malformed', message: 'x' })]) {
      expect(classifyFetch(observation(result), fakeBoard({ consecutiveFailures: failures }), policy).retry).toEqual({ kind: 'backoff', step, afterMs });
    }
  });

  test('jitter only lengthens: the 2 h, 6 h and 24 h floors always hold', () => {
    for (const jitterFraction of [0, 0.01, 0.37, 0.99, 1]) {
      for (const failures of [0, 1, 2]) {
        const r = classifyFetch(observation(httpError(500)), fakeBoard({ consecutiveFailures: failures }), makePolicy({ jitterFraction }));
        expect((r.retry as { afterMs: number }).afterMs).toBeGreaterThanOrEqual(DEFAULT_POLICY.backoffMs[failures]);
      }
    }
  });

  test('the default policy has no jitter and the same input gives the same output', () => {
    expect(DEFAULT_POLICY.jitterFraction).toBe(0);
    const a = classifyFetch(observation(httpError(500)), fakeBoard());
    const b = classifyFetch(observation(httpError(500)), fakeBoard());
    expect(a).toEqual(b);
  });

  test('a non-definitive 404 uses the same jittered ladder', () => {
    const r = classifyFetch(observation(httpError(404)), fakeBoard({ consecutiveFailures: 1 }), makePolicy({ jitterFraction: 0.5 }));
    expect(r.retry).toEqual({ kind: 'backoff', step: 2, afterMs: 23_760_000 });
  });

  test('a definitive 404 recheck is exactly the gone spacing, with no jitter (it must be >= 24 h)', () => {
    const r = classifyFetch(observation(httpError(404, { definitiveNotFound: true })), fakeBoard(), makePolicy({ jitterFraction: 1 }));
    expect(r.retry).toEqual({ kind: 'recheck_not_found', afterMs: 24 * HOUR });
  });
});

describe('makePolicy', () => {
  test('the defaults are the C2 numbers, in one frozen object', () => {
    expect(DEFAULT_POLICY).toMatchObject({
      suspectMinPreviousCount: 4,
      suspectDropFraction: 0.5,
      suspectAcceptObservations: 3,
      suspectAcceptSpanMs: 6 * HOUR,
      backoffMs: [2 * HOUR, 6 * HOUR, 24 * HOUR],
      parkAfterMs: 24 * HOUR,
      notFoundGoneObservations: 2,
      notFoundGoneSpacingMs: 24 * HOUR,
      robotsRecheckMs: 24 * HOUR,
    });
    expect(Object.isFrozen(DEFAULT_POLICY)).toBe(true);
    expect(Object.isFrozen(makePolicy())).toBe(true);
  });

  test.each([
    ['jitterFraction above 1', { jitterFraction: 1.5 }],
    ['jitterFraction negative', { jitterFraction: -0.1 }],
    ['jitterFraction NaN', { jitterFraction: Number.NaN }],
    ['suspectDropFraction above 1', { suspectDropFraction: 2 }],
    ['suspectMinPreviousCount 0', { suspectMinPreviousCount: 0 }],
    ['parkAfterMs Infinity', { parkAfterMs: Number.POSITIVE_INFINITY }],
    ['backoff going down', { backoffMs: [6 * HOUR, 2 * HOUR, 24 * HOUR] as const }],
    ['backoff with a zero step', { backoffMs: [0, HOUR, 2 * HOUR] as const }],
  ])('rejects %s', (_name, overrides) => {
    expect(() => makePolicy(overrides as Partial<FetchPolicy>)).toThrow(RangeError);
  });

  test('an invalid observation time is a programmer error, not a classification', () => {
    expect(() => classifyFetch({ pollId: 'p', observedAt: new Date('nope'), result: httpError(500) }, fakeBoard())).toThrow(RangeError);
  });

  test('the classifier does not mutate its inputs', () => {
    const board = Object.freeze(fakeBoard({ lastJobCount: 4 }));
    const result = ok(parsedBody(1));
    const frozen = JSON.stringify(result);
    classifyFetch(observation(result), board);
    expect(JSON.stringify(result)).toBe(frozen);
  });

  test('a big feed classifies without trouble', () => {
    const r = classifyFetch(observation(ok(parsedBody(0, { postings: makePostings(2000) }))), fakeBoard({ lastJobCount: 1990 }));
    expect(r).toMatchObject({ outcome: 'healthy', count: 2000 });
  });
});

// ---------------------------------------------------------------------------------------
// D7a (C2 amendment ae): index-then-detail. An `unchanged` entry is a listed posting that travels as
// presence only. It counts for the count and for the feed's total, ids are unique across both lists,
// and `details_failed` is decided BEFORE validation, pagination and the total.
// ---------------------------------------------------------------------------------------

const unchangedOf = (from: number, to: number) =>
  Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => ({ externalId: `job-${from + index}`, revision: `2026-12-0${(index % 9) + 1}T10:00:00Z` }));

interface UnchangedCase {
  readonly id: string;
  readonly name: string;
  readonly board?: Partial<BoardRef>;
  readonly body: ReturnType<typeof parsedBody>;
  readonly expect: Partial<Record<keyof FetchClassification, unknown>>;
}

const unchangedCases: UnchangedCase[] = [
  { id: 'U-healthy', name: '2 full + 3 unchanged, the feed counts 5: healthy, count 5, comparable counts them', board: { lastJobCount: 5 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(2)], unchanged: unchangedOf(3, 5) }), expect: { ...HEALTHY, reason: 'healthy', count: 5, comparable: { boardId: 1, totalReported: 5, validated: true, count: 5 } } },
  { id: 'U-all-unchanged', name: 'nothing changed: 0 full + 4 unchanged is a healthy 4', board: { lastJobCount: 4 }, body: parsedBody(0, { postings: [], unchanged: unchangedOf(1, 4) }), expect: { ...HEALTHY, count: 4 } },
  { id: 'U-empty', name: 'an empty unchanged list changes nothing about a plain feed', board: { lastJobCount: 3 }, body: parsedBody(3, { unchanged: [] }), expect: { ...HEALTHY, count: 3 } },
  { id: 'U-unlisted-full', name: 'a full posting with listed false does not count, an unchanged one always does', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(2, { listed: false })], unchanged: unchangedOf(3, 4), pagination: { totalReported: 4 } }), expect: { ...HEALTHY, count: 3 } },
  { id: 'U-suspect-drop', name: 'the drop is measured on full plus unchanged: 20 to 8 (2 full + 6 unchanged) is a large drop', board: { lastJobCount: 20 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(2)], unchanged: unchangedOf(3, 8) }), expect: { ...SUSPECT, reason: 'suspect_large_drop', count: 8, comparable: { boardId: 1, totalReported: 8, validated: true, count: 8 } } },
  { id: 'U-no-suspect', name: 'the same 8 listed against a previous 9 is not suspect: unchanged entries are not "dropped" postings', board: { lastJobCount: 9 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(2)], unchanged: unchangedOf(3, 8) }), expect: { ...HEALTHY, count: 8 } },
  { id: 'U-suspect-zero', name: 'a 12 job board that lists nothing at all (no full, no unchanged) is still a drop to zero', board: { lastJobCount: 12 }, body: parsedBody(0, { postings: [], unchanged: [] }), expect: { ...SUSPECT, reason: 'suspect_drop_to_zero', count: 0 } },
  { id: 'U-total-ok', name: 'the feed total is full + unchanged + skipped', board: { lastJobCount: 6 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: unchangedOf(2, 5), pagination: { totalReported: 7, skippedByAdapter: 2 } }), expect: { ...HEALTHY, count: 5 } },
  { id: 'U-total-mismatch', name: 'the total counts the unchanged ones: the feed says 9, the adapter returned 2 + 4', board: { lastJobCount: 6 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(2)], unchanged: unchangedOf(3, 6), pagination: { totalReported: 9 } }), expect: { ...FAILED, reason: 'pagination_total_mismatch' } },
  { id: 'U-total-forgot-unchanged', name: 'a total that is only the full postings does not agree: unchanged ones are listed too', board: { lastJobCount: 6 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(2)], unchanged: unchangedOf(3, 6), pagination: { totalReported: 2 } }), expect: { ...FAILED, reason: 'pagination_total_mismatch' } },
  { id: 'U-dup-across', name: 'an id in both lists is a duplicate, named, with the unchanged index after the postings', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(2)], unchanged: [{ externalId: 'job-2', revision: 'r1' }, { externalId: 'job-3', revision: 'r1' }] }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'duplicate_external_id', externalId: 'job-2', indexes: [1, 2] }] } },
  { id: 'U-dup-within', name: 'an id twice in the unchanged list is a duplicate too', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: [{ externalId: 'job-2', revision: 'r1' }, { externalId: 'job-2', revision: 'r2' }] }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'duplicate_external_id', externalId: 'job-2', indexes: [1, 2] }] } },
  { id: 'U-malformed-blank-revision', name: 'an unchanged entry with a blank revision is invalid', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: [{ externalId: 'job-2', revision: ' ' }] }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'invalid_unchanged', index: 0, externalId: 'job-2', path: 'revision' }] } },
  { id: 'U-malformed-extra-key', name: 'an unchanged entry that carries content (a title) is refused: presence only', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: [{ externalId: 'job-2', revision: 'r1', titleRaw: 'Brand Manager' } as never] }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'invalid_unchanged', index: 0, externalId: 'job-2', path: '' }] } },
  { id: 'U-malformed-missing-revision', name: 'an unchanged entry without a revision is invalid', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: [{ externalId: 'job-2' } as never] }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'invalid_unchanged', index: 0, externalId: 'job-2', path: 'revision' }] } },
  { id: 'U-malformed-not-object', name: 'an unchanged entry that is not an object is invalid, not a crash', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: ['job-2' as never] }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'invalid_unchanged', index: 0, externalId: null }] } },
  { id: 'U-malformed-long-revision', name: 'a 257 character revision is invalid, 256 is fine', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: [{ externalId: 'job-2', revision: 'r'.repeat(257) }] }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'invalid_unchanged', index: 0, externalId: 'job-2', path: 'revision' }] } },
  { id: 'U-revision-256', name: 'a 256 character revision on an unchanged entry and on a full posting is valid', board: { lastJobCount: 2 }, body: parsedBody(0, { postings: [makePosting(1, { revision: 'r'.repeat(256) })], unchanged: [{ externalId: 'job-2', revision: 'r'.repeat(256) }] }), expect: { ...HEALTHY, count: 2 } },
  { id: 'U-order-details-vs-total', name: 'details failed with an incomplete postings list: the reason is details_failed, not a total mismatch', board: { lastJobCount: 6 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: unchangedOf(2, 4), pagination: { totalReported: 6 }, details: { required: 3, succeeded: 1 } }), expect: { ...FAILED, reason: 'details_failed' } },
  { id: 'U-order-details-vs-validation', name: 'details failed and a duplicate: details_failed comes first', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(1)], details: { required: 2, succeeded: 0 } }), expect: { ...FAILED, reason: 'details_failed' } },
  { id: 'U-order-details-vs-pagination', name: 'details failed and an incomplete walk: details_failed comes first', board: { lastJobCount: 3 }, body: parsedBody(2, { details: { required: 1, succeeded: 0 }, pagination: { complete: false } }), expect: { ...FAILED, reason: 'details_failed' } },
  { id: 'U-order-validation-vs-pagination', name: 'validation still beats pagination and the total (unchanged order of the rest)', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1), makePosting(1)], pagination: { complete: false, totalReported: 99 } }), expect: { ...FAILED, reason: 'validation_failed' } },
  { id: 'U-order-pagination-vs-total', name: 'an incomplete walk still beats the total', board: { lastJobCount: 3 }, body: parsedBody(2, { pagination: { complete: false, totalReported: 99 } }), expect: { ...FAILED, reason: 'pagination_incomplete' } },
  { id: 'U-hole-postings-total-0', name: 'a one-slot sparse `postings` array with a reported total of 0 is NOT healthy (D7a-3): the hole is an invalid posting, never an empty list', board: { lastJobCount: 0 }, body: parsedBody(0, { postings: new Array(1) as never, pagination: { totalReported: 0 } }), expect: { ...FAILED, reason: 'validation_failed', count: null, issues: [{ code: 'invalid_posting', index: 0, externalId: null }] } },
  { id: 'U-hole-postings-among-valid', name: 'a hole between two valid postings is reported at its index', board: { lastJobCount: 3 }, body: parsedBody(0, { postings: [makePosting(1), , makePosting(3)] as never, pagination: { totalReported: 2 } }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'invalid_posting', index: 1, externalId: null }] } },
  { id: 'U-hole-unchanged', name: 'a one-slot sparse `unchanged` array is not an empty list (D7a-3)', board: { lastJobCount: 1 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: new Array(1) as never, pagination: { totalReported: 1 } }), expect: { ...FAILED, reason: 'validation_failed', issues: [{ code: 'invalid_unchanged', index: 0, externalId: null }] } },
  { id: 'U-details-ok', name: 'every owed detail succeeded: healthy', board: { lastJobCount: 4 }, body: parsedBody(0, { postings: [makePosting(1)], unchanged: unchangedOf(2, 4), details: { required: 1, succeeded: 1 } }), expect: { ...HEALTHY, count: 4 } },
];

describe('classifyFetch: unchanged entries and the details-first order (D7a, C2 amendment ae)', () => {
  test.each(unchangedCases)('$id: $name', ({ board, body, expect: expected }) => {
    expect(classifyFetch(observation(ok(body)), fakeBoard(board))).toMatchObject(expected);
  });

  test('case ids are unique', () => {
    expect(new Set(unchangedCases.map((c) => c.id)).size).toBe(unchangedCases.length);
  });

  test('the total mismatch detail says how many of the returned postings were unchanged', () => {
    const body = parsedBody(0, { postings: [makePosting(1)], unchanged: unchangedOf(2, 4), pagination: { totalReported: 9, skippedByAdapter: 1 } });
    const r = classifyFetch(observation(ok(body)), fakeBoard({ lastJobCount: 5 }));
    expect(r.detail).toBe('feed reports 9, adapter returned 4 (3 of them unchanged; +1 skipped)');
  });

  test('a body with no `unchanged` list at all (an adapter written before D7a) is an inconsistent result, never read as "nothing unchanged"', () => {
    const legacy: Record<string, unknown> = { ...parsedBody(3) };
    delete legacy.unchanged;
    const r = classifyFetch(observation(ok(legacy as never)), fakeBoard({ lastJobCount: 3 }));
    expect(r).toMatchObject({ ...FAILED, reason: 'inconsistent_result', count: null });
  });

  // D7a-3 / D7a-7: the Checker's probes. None of these may ever classify as healthy.
  const withInheritedEntry = (value: unknown): never => {
    const list: unknown[] = new Array(1);
    Object.setPrototypeOf(list, Object.assign(Object.create(Array.prototype) as object, { 0: value }));
    return list as never;
  };

  test('a one-slot postings array with its valid candidate only on the prototype is not healthy, total 1 (D7a-3)', () => {
    const body = parsedBody(0, { postings: withInheritedEntry(makePosting(1)), pagination: { totalReported: 1 } });
    const r = classifyFetch(observation(ok(body)), fakeBoard({ lastJobCount: 1 }));
    expect(r).toMatchObject({ ...FAILED, reason: 'validation_failed', count: null });
  });

  test('a one-slot unchanged array with its valid entry only on the prototype is not healthy, total 1 (D7a-3)', () => {
    const body = parsedBody(0, { postings: [], unchanged: withInheritedEntry({ externalId: 'job-1', revision: 'r1' }), pagination: { totalReported: 1 } });
    const r = classifyFetch(observation(ok(body)), fakeBoard({ lastJobCount: 1 }));
    expect(r).toMatchObject({ ...FAILED, reason: 'validation_failed', count: null });
  });

  test('an array-like `postings` object ({0: posting, length: 1}) with total 1 is an inconsistent result, never healthy (D7a-7)', () => {
    const body = parsedBody(0, { postings: { 0: makePosting(1), length: 1 } as never, pagination: { totalReported: 1 } });
    const r = classifyFetch(observation(ok(body)), fakeBoard({ lastJobCount: 1 }));
    expect(r).toMatchObject({ ...FAILED, reason: 'inconsistent_result', count: null });
  });

  test('an empty object as `postings` with one valid unchanged entry and no total is an inconsistent result, never healthy (D7a-7)', () => {
    const body = parsedBody(0, { postings: {} as never, unchanged: [{ externalId: 'job-1', revision: 'r1' }], pagination: { totalReported: null } });
    const r = classifyFetch(observation(ok(body)), fakeBoard({ lastJobCount: 1 }));
    expect(r).toMatchObject({ ...FAILED, reason: 'inconsistent_result', count: null });
  });

  test('the same comparable key whether a posting travels in full or as unchanged: the count is what D5b compares', () => {
    const full = classifyFetch(observation(ok(parsedBody(5))), fakeBoard({ id: 7 }));
    const mixed = classifyFetch(observation(ok(parsedBody(0, { postings: [makePosting(1)], unchanged: unchangedOf(2, 5) }))), fakeBoard({ id: 7 }));
    expect(comparableKey(mixed.comparable!)).toBe(comparableKey(full.comparable!));
    expect(mixed.comparable?.count).toBe(full.comparable?.count);
  });
});

describe('R13: a challenged host (D26d, W-AC3: a bot challenge reads "not checked", never zero jobs)', () => {
  const challenged = (status = 429): FetchResult => ({ kind: 'challenged', status, message: 'the host answered with a bot challenge' });

  test.each([
    { name: 'first failure: the board waits the 24 h hold, longer than the 2 h ladder step', failures: 0, retryAfterMs: 24 * HOUR },
    { name: 'second failure: still 24 h (the ladder step is 6 h)', failures: 1, retryAfterMs: 24 * HOUR },
    { name: 'third failure: the ladder step (24 h) equals the hold', failures: 2, retryAfterMs: 24 * HOUR },
  ])('$name', ({ failures, retryAfterMs }) => {
    const r = classifyFetch(observation(challenged()), fakeBoard({ consecutiveFailures: failures, lastJobCount: 12, host: 'acme.wd3.myworkdayjobs.com' }));
    expect(r).toMatchObject({ ...FAILED, reason: 'host_challenged', count: null, comparable: null, parkBoard: false, report: false });
    expect(r.retry).toEqual({ kind: 'retry_after', afterMs: retryAfterMs, until: at(retryAfterMs) });
    expect(r.parkHost).toEqual({ host: 'acme.wd3.myworkdayjobs.com', until: at(24 * HOUR) });
    expect(r.detail).toContain('bot challenge');
    expect(r.detail).toContain('not checked');
  });

  test('the hold is the policy\'s, and a jittered ladder step above it wins for the board only', () => {
    const board = fakeBoard({ consecutiveFailures: 2 });
    const r = classifyFetch(observation(challenged(403)), board, makePolicy({ challengeHoldMs: 12 * HOUR, jitterFraction: 1 }));
    expect(r.retry).toEqual({ kind: 'retry_after', afterMs: Math.round(24 * HOUR * 1.2), until: at(Math.round(24 * HOUR * 1.2)) });
    expect(r.parkHost?.until).toEqual(at(12 * HOUR));
  });

  test('it is never healthy, never empty, never a not-found, whatever the status says', () => {
    for (const status of [200, 403, 429]) {
      const r = classifyFetch(observation(challenged(status)), fakeBoard({ lastJobCount: 3 }));
      expect(r.outcome).toBe('failed');
      expect(r.receiptAdvance).toBe(false);
      expect(r.applyMisses).toBe(false);
      expect(r.notFoundCountsTowardGone).toBe(false);
      expect(r.resetsNotFoundCount).toBe(false);
      expect(r.suppressPostings).toBe(false);
    }
  });

  test('the hold must be a positive number', () => {
    expect(() => makePolicy({ challengeHoldMs: 0 })).toThrow(RangeError);
    expect(DEFAULT_POLICY.challengeHoldMs).toBe(24 * HOUR);
  });
});

describe('R14: a capped run (D26d-3): details deferred to the next run, the list complete', () => {
  const capped = (deferred: number, extra: { postings?: number; unchanged?: number; total?: number } = {}): FetchResult => {
    const postings = makePostings(extra.postings ?? 3);
    const unchanged = Array.from({ length: extra.unchanged ?? 0 }, (_, i) => ({ externalId: `known-${i}`, revision: 'r' }));
    return ok(parsedBody(0, { postings, unchanged, details: { required: postings.length, succeeded: postings.length, deferred }, pagination: { totalReported: extra.total ?? postings.length + unchanged.length + deferred } }));
  };

  test('failed / details_deferred, with the count of what the run saved and a short retry; no receipt, no misses, not comparable, never a failure of the ladder', () => {
    const r = classifyFetch(observation(capped(4, { unchanged: 2 })), fakeBoard({ lastJobCount: null }));
    expect(r).toMatchObject({ ...FAILED, reason: 'details_deferred', count: 5, comparable: null, parkHost: null, parkBoard: false });
    expect(r.retry).toEqual({ kind: 'retry_after', afterMs: 15 * 60_000, until: at(15 * 60_000) });
    expect(r.detail).toContain('4 detail(s) deferred');
  });

  // D27d: the operator text says what a capped run came to, and starts with the machine-readable marker the weekly report reads back from `fetches.error`
  test('the text: a marker with what was saved, what is owed and what was stored, then words; a run that saved nothing says "no progress"', () => {
    const progress = classifyFetch(observation(capped(4, { unchanged: 2 })), fakeBoard({ lastJobCount: null }));
    expect(progress.detail).toBe(`${DETAILS_DEFERRED_MARKER} added=3 owed=4 stored=2: 4 detail(s) deferred to the next run; 3 added this run, 2 already stored: the board is not healthy yet`);
    const none = classifyFetch(observation(capped(4, { postings: 0, unchanged: 2 })), fakeBoard({ lastJobCount: null }));
    expect(none).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
    expect(none.detail).toBe(`${DETAILS_DEFERRED_MARKER} added=0 owed=4 stored=2: 4 detail(s) deferred to the next run; 0 added this run: no progress, 2 already stored: the board is not healthy yet`);
  });

  // D27d-1: PROGRESS is postings newly completed, not details fetched
  test('postings already stored with a complete detail are NOT added: a run that fetched them again made no progress; only ids new to the store count, and an id twice counts once', () => {
    const postings = makePostings(3);
    const ids = postings.map((posting) => posting.externalId);
    const body = (known?: Map<string, string>) => {
      const result = capped(4, { postings: 3 });
      return classifyFetch(observation(result), fakeBoard({ lastJobCount: null }), DEFAULT_POLICY, known === undefined ? {} : { known });
    };
    expect(body().detail).toContain('details_deferred added=3 owed=4 stored=0'); // nothing stored before: all new
    expect(body(new Map()).detail).toContain('added=3 ');
    expect(body(new Map(ids.map((id) => [id, 'r']))).detail).toBe(`${DETAILS_DEFERRED_MARKER} added=0 owed=4 stored=0: 4 detail(s) deferred to the next run; 0 added this run: no progress, 0 already stored: the board is not healthy yet`);
    expect(body(new Map([[ids[0] as string, 'r']])).detail).toContain('added=2 ');
    expect(newlyCompleted([{ externalId: 'a' }, { externalId: 'a' }, { externalId: 'b' }], new Map([['b', 'r']]))).toBe(1);
    expect(newlyCompleted([], undefined)).toBe(0);
  });

  test('a floor (the list did not finish, so the number owed is not known) says "at least" and ends the number in a plus', () => {
    const postings = makePostings(0);
    const floor = ok(parsedBody(0, { postings, unchanged: [], details: { required: 0, succeeded: 0, deferred: 1, deferredIsFloor: true }, pagination: { totalReported: null } }));
    const r = classifyFetch(observation(floor), fakeBoard({ lastJobCount: null }));
    expect(r).toMatchObject({ outcome: 'failed', reason: 'details_deferred', retry: { kind: 'retry_after', afterMs: 15 * 60_000 } });
    expect(r.detail).toBe(`${DETAILS_DEFERRED_MARKER} added=0 owed=1+ stored=0: at least 1 detail(s) deferred to the next run; 0 added this run: no progress, 0 already stored: the board is not healthy yet`);
  });

  test('the wait is the policy\'s deferredDetailsRetryMs', () => {
    const r = classifyFetch(observation(capped(1)), fakeBoard(), makePolicy({ deferredDetailsRetryMs: 60_000 }));
    expect(r.retry).toEqual({ kind: 'retry_after', afterMs: 60_000, until: at(60_000) });
    expect(() => makePolicy({ deferredDetailsRetryMs: 0 })).toThrow(RangeError);
    expect(DEFAULT_POLICY.deferredDetailsRetryMs).toBe(15 * 60_000);
  });

  test('the deferred ones count for the feed\'s total (reported 7 = 3 + 0 + 4), and a total that does not add up is pagination_total_mismatch', () => {
    expect(classifyFetch(observation(capped(4)), fakeBoard()).reason).toBe('details_deferred');
    expect(classifyFetch(observation(capped(4, { total: 8 })), fakeBoard()).reason).toBe('pagination_total_mismatch');
    expect(classifyFetch(observation(capped(4, { total: 6 })), fakeBoard()).reason).toBe('pagination_total_mismatch');
  });

  test('it is never healthy or suspect, whatever the stored count says (a count of 3 against 50 is NOT a suspect drop: the run is capped)', () => {
    for (const lastJobCount of [null, 0, 3, 50]) {
      const r = classifyFetch(observation(capped(4)), fakeBoard({ lastJobCount }));
      expect(r.outcome).toBe('failed');
      expect(r.applyMisses).toBe(false);
      expect(r.receiptAdvance).toBe(false);
    }
  });

  // Backlog 257 a: the whole list of a capped run, in the units of a healthy count, for `applyObservation` to store
  test('listTotal is the whole list (saved + presence-only + owed), never the adapter\'s skipped ones; it is the same with or without a reported total', () => {
    expect(classifyFetch(observation(capped(4, { unchanged: 2 })), fakeBoard()).listTotal).toBe(9); // 3 + 2 + 4
    expect(classifyFetch(observation(capped(4, { postings: 0, unchanged: 2 })), fakeBoard()).listTotal).toBe(6);
    const noTotal = ok(parsedBody(0, { postings: makePostings(3), unchanged: [], details: { required: 3, succeeded: 3, deferred: 4 }, pagination: { totalReported: null } }));
    expect(classifyFetch(observation(noTotal), fakeBoard()).listTotal).toBe(7); // a complete list without a reported total: the list length
    const skipped = ok(parsedBody(0, { postings: makePostings(3), unchanged: [], details: { required: 3, succeeded: 3, deferred: 4 }, pagination: { totalReported: 9, skippedByAdapter: 2 } }));
    expect(classifyFetch(observation(skipped), fakeBoard()).listTotal).toBe(7); // the 2 skipped are in the feed's total, not in a healthy count
  });

  test('listTotal is null for a floor (the list did not finish), for an incomplete list, and for every outcome that is not a capped run', () => {
    const floor = ok(parsedBody(0, { postings: makePostings(0), unchanged: [], details: { required: 0, succeeded: 0, deferred: 1, deferredIsFloor: true }, pagination: { totalReported: null } }));
    expect(classifyFetch(observation(floor), fakeBoard()).listTotal).toBeNull();
    const incomplete = ok(parsedBody(0, { postings: makePostings(0), unchanged: [], details: { required: 0, succeeded: 0 }, pagination: { totalReported: 40, complete: false } }));
    const incompleteResult = classifyFetch(observation(incomplete), fakeBoard());
    expect(incompleteResult.reason).toBe('pagination_incomplete');
    expect(incompleteResult.listTotal).toBeNull();
    const mismatch = classifyFetch(observation(capped(4, { total: 8 })), fakeBoard());
    expect(mismatch.reason).toBe('pagination_total_mismatch');
    expect(mismatch.listTotal).toBeNull();
    const healthy = classifyFetch(observation(ok(parsedBody(5))), fakeBoard());
    expect(healthy.outcome).toBe('healthy');
    expect(healthy.listTotal).toBeNull();
  });

  test('a detail that FAILED wins: details_failed, even when more are deferred', () => {
    const body = parsedBody(3, { details: { required: 3, succeeded: 2, deferred: 4 }, pagination: { totalReported: 7 } });
    expect(classifyFetch(observation(ok(body)), fakeBoard()).reason).toBe('details_failed');
  });

  test('an incomplete pagination wins over the deferral', () => {
    const body = parsedBody(3, { details: { required: 3, succeeded: 3, deferred: 4 }, pagination: { complete: false, totalReported: 7 } });
    expect(classifyFetch(observation(ok(body)), fakeBoard()).reason).toBe('pagination_incomplete');
  });

  test('an invalid posting still fails validation (a capped run saves only what validates)', () => {
    const body = parsedBody(0, { postings: [makePosting(1), makePosting(1)], details: { required: 2, succeeded: 2, deferred: 1 }, pagination: { totalReported: 3 } });
    expect(classifyFetch(observation(ok(body)), fakeBoard()).reason).toBe('validation_failed');
  });

  test.each([-1, 1.5, Number.NaN])('a deferred count of %s is an inconsistent result', (deferred) => {
    const body = parsedBody(3, { details: { required: 3, succeeded: 3, deferred }, pagination: { totalReported: 3 } });
    expect(classifyFetch(observation(ok(body)), fakeBoard()).reason).toBe('inconsistent_result');
  });

  test('an absent deferred is 0: every adapter that does not set it is unchanged', () => {
    expect(classifyFetch(observation(ok(parsedBody(3))), fakeBoard()).reason).toBe('healthy');
  });
});
