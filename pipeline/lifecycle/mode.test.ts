/**
 * AC-F3 through the lifecycle machine (D5a decision 1): every `classifyFetch` outcome goes through
 * `lifecycleMode`, using REAL classifications built with `classifyFetch` on small fixtures (never
 * hand-written ones), and the scenarios of the acceptance criterion run end to end:
 * a partial Workday-style pagination, an empty 200 from a 10-job board for 4 h, a 1-job board
 * returning 0 once, the accepted-suspect path, and every outcome that must leave lifecycle alone.
 * Every entry of `REASONS` has a real fixture below (`reasonCases`), so a new reason cannot be added unmapped.
 */
import { describe, expect, test } from 'vitest';
import type { BodyOutcome, FetchResult } from '../core/adapter.ts';
import { classifyFetch, FETCH_OUTCOMES, REASONS, type FetchClassification, type Reason } from '../core/classifyFetch.ts';
import { fakeBoard } from '../core/fakes.ts';
import { makePosting, parsedBody } from '../core/fixtures/postings.ts';
import { applyPlan, fakePosting, FIRST_SEEN, type StoredPosting } from './fakes.ts';
import { lifecycleMode } from './mode.ts';
import { isEmptyPlan, planLifecycle } from './plan.ts';
import type { LifecycleMode, SeenPosting } from './types.ts';

const HOUR = 3_600_000;
const T0 = new Date(FIRST_SEEN.getTime());
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);

const ok = (body: BodyOutcome): FetchResult => ({ kind: 'ok', status: 200, body });
const httpError = (status: number, extra: Partial<Extract<FetchResult, { kind: 'http_error' }>> = {}): FetchResult => ({
  kind: 'http_error',
  status,
  retryAfterRaw: null,
  definitiveNotFound: false,
  ...extra,
});

function classify(result: FetchResult, lastJobCount: number | null, observedAt: Date = at(1)): FetchClassification {
  return classifyFetch({ pollId: 'poll-1', observedAt, result }, fakeBoard({ lastJobCount }));
}

/** What the runner passes as `seen`: the validated body's postings, if the body arrived. */
function seenOf(result: FetchResult): SeenPosting[] {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') return [];
  return result.body.postings.map((posting) => ({ externalId: posting.externalId, listed: posting.listed }));
}

const openBoard = (count: number): StoredPosting[] => Array.from({ length: count }, (_, index) => fakePosting(`job-${index + 1}`));

interface Case {
  readonly id: string;
  readonly name: string;
  readonly lastJobCount: number | null;
  readonly result: FetchResult;
  readonly outcome: FetchClassification['outcome'];
  readonly acceptedMode: LifecycleMode; // with acceptedSuspect = true
  readonly plainMode: LifecycleMode; // with acceptedSuspect = false
}

const none = { acceptedMode: 'none', plainMode: 'none' } as const;
const cases: Case[] = [
  { id: 'healthy', name: 'a healthy body', lastJobCount: 10, result: ok(parsedBody(10)), outcome: 'healthy', acceptedMode: 'full', plainMode: 'full' },
  { id: 'healthy-empty', name: 'a healthy empty board', lastJobCount: 0, result: ok(parsedBody(0)), outcome: 'healthy', acceptedMode: 'full', plainMode: 'full' },
  { id: 'suspect-zero', name: 'an empty 200 from a 10-job board', lastJobCount: 10, result: ok(parsedBody(0)), outcome: 'suspect', acceptedMode: 'full', plainMode: 'seen_only' },
  { id: 'suspect-large-drop', name: '10 jobs to 2', lastJobCount: 10, result: ok(parsedBody(2)), outcome: 'suspect', acceptedMode: 'full', plainMode: 'seen_only' },
  { id: 'suspect-one-to-zero', name: 'a 1-job board returning 0', lastJobCount: 1, result: ok(parsedBody(0)), outcome: 'suspect', acceptedMode: 'full', plainMode: 'seen_only' },
  { id: 'workday-partial', name: 'partial Workday-style pagination (page 2 failed)', lastJobCount: 20, result: ok(parsedBody(10, { pagination: { pagesFetched: 1, totalReported: 20, complete: false } })), outcome: 'failed', ...none },
  { id: 'total-mismatch', name: 'complete pagination whose total disagrees', lastJobCount: 20, result: ok(parsedBody(10, { pagination: { totalReported: 20 } })), outcome: 'failed', ...none },
  { id: 'details-failed', name: 'details failed for new revisions', lastJobCount: 3, result: ok(parsedBody(3, { details: { required: 2, succeeded: 1 } })), outcome: 'failed', ...none },
  { id: 'malformed', name: 'a malformed body', lastJobCount: 3, result: ok({ kind: 'malformed', message: 'x' }), outcome: 'failed', ...none },
  { id: 'duplicate-ids', name: 'a body with a duplicate id fails validation', lastJobCount: 3, result: ok(parsedBody(0, { postings: [makePosting(1), makePosting(2, { externalId: 'job-1' })] })), outcome: 'failed', ...none },
  { id: 'timeout', name: 'a timeout', lastJobCount: 10, result: { kind: 'transport_error', error: 'timeout', message: 'x' }, outcome: 'failed', ...none },
  { id: '500', name: 'a 500', lastJobCount: 10, result: httpError(500), outcome: 'failed', ...none },
  { id: '429', name: 'a 429 with Retry-After', lastJobCount: 10, result: httpError(429, { retryAfterRaw: '600' }), outcome: 'failed', ...none },
  { id: '429-parked', name: 'a 429 with a Retry-After beyond 24 h', lastJobCount: 10, result: httpError(429, { retryAfterRaw: String(3 * 24 * 3600) }), outcome: 'failed', ...none },
  { id: '404-definitive', name: 'a definitive 404', lastJobCount: 10, result: httpError(404, { definitiveNotFound: true }), outcome: 'not_found', ...none },
  { id: '410-unconfirmed', name: 'an unconfirmed 410', lastJobCount: 10, result: httpError(410), outcome: 'not_found', ...none },
  { id: 'robots-refresh', name: 'robots refresh failed with expired rules', lastJobCount: 10, result: { kind: 'robots_refresh_failed' }, outcome: 'defer', ...none },
  { id: 'host-parked', name: 'the host is parked', lastJobCount: 10, result: { kind: 'host_unavailable', reason: 'parked', until: at(5) }, outcome: 'defer', ...none },
  { id: 'breaker-open', name: 'the circuit breaker is open', lastJobCount: 10, result: { kind: 'host_unavailable', reason: 'breaker_open', until: at(5) }, outcome: 'defer', ...none },
  { id: 'blocked', name: 'robots now disallows our path', lastJobCount: 10, result: { kind: 'robots_blocked' }, outcome: 'blocked', ...none },
  { id: 'aborted', name: 'the shard budget aborted the fetch', lastJobCount: 10, result: { kind: 'aborted' }, outcome: 'aborted', ...none },
];

describe('lifecycleMode over real classifyFetch results (AC-F3)', () => {
  test.each(cases)('$id: $name -> $plainMode (accepted: $acceptedMode)', ({ lastJobCount, result, outcome, acceptedMode, plainMode }) => {
    const classification = classify(result, lastJobCount);
    expect(classification.outcome).toBe(outcome);
    expect(lifecycleMode(classification, false)).toBe(plainMode);
    expect(lifecycleMode(classification, true)).toBe(acceptedMode);
  });

  test('the table covers every fetch outcome there is', () => {
    expect(new Set(cases.map((c) => c.outcome))).toEqual(new Set(FETCH_OUTCOMES));
  });

  test('acceptedSuspect counts only on a suspect outcome: it never turns a failure into a miss', () => {
    for (const c of cases.filter((candidate) => candidate.outcome !== 'suspect')) {
      expect(lifecycleMode(classify(c.result, c.lastJobCount), true), c.id).toBe(c.plainMode);
    }
  });

  test('only a healthy classification (applyMisses) or an accepted suspect is full', () => {
    const full = cases.filter((c) => lifecycleMode(classify(c.result, c.lastJobCount), true) === 'full').map((c) => c.id);
    expect(full).toEqual(['healthy', 'healthy-empty', 'suspect-zero', 'suspect-large-drop', 'suspect-one-to-zero']);
  });
});

/**
 * One real fixture per `REASONS` entry. The type is `Record<Reason, ...>`: adding a reason to
 * `classifyFetch.ts` without a fixture here is a typecheck error, and the test below also fails at runtime.
 * No reason is skipped: each one is produced by a real `classifyFetch` call.
 */
const reasonCases: Record<Reason, { readonly result: FetchResult; readonly lastJobCount: number | null; readonly plainMode: LifecycleMode; readonly acceptedMode: LifecycleMode }> = {
  healthy: { result: ok(parsedBody(10)), lastJobCount: 10, plainMode: 'full', acceptedMode: 'full' },
  suspect_drop_to_zero: { result: ok(parsedBody(0)), lastJobCount: 10, plainMode: 'seen_only', acceptedMode: 'full' },
  suspect_large_drop: { result: ok(parsedBody(2)), lastJobCount: 10, plainMode: 'seen_only', acceptedMode: 'full' },
  body_malformed: { result: ok({ kind: 'malformed', message: 'x' }), lastJobCount: 3, ...none },
  schema_changed: { result: ok({ kind: 'schema_changed', message: 'no "jobs" key' }), lastJobCount: 3, ...none },
  validation_failed: { result: ok(parsedBody(0, { postings: [makePosting(1), makePosting(2, { externalId: 'job-1' })] })), lastJobCount: 3, ...none },
  pagination_incomplete: { result: ok(parsedBody(10, { pagination: { pagesFetched: 1, totalReported: 20, complete: false } })), lastJobCount: 20, ...none },
  pagination_total_mismatch: { result: ok(parsedBody(10, { pagination: { totalReported: 20 } })), lastJobCount: 20, ...none },
  details_failed: { result: ok(parsedBody(3, { details: { required: 2, succeeded: 1 } })), lastJobCount: 3, ...none },
  inconsistent_result: { result: ok(parsedBody(3, { details: { required: 1, succeeded: 2 } })), lastJobCount: 3, ...none },
  rate_limited: { result: httpError(429, { retryAfterRaw: '600' }), lastJobCount: 10, ...none },
  rate_limited_parked: { result: httpError(429, { retryAfterRaw: String(3 * 24 * 3600) }), lastJobCount: 10, ...none },
  rate_limited_no_retry_after: { result: httpError(429), lastJobCount: 10, ...none },
  service_unavailable_retry_after: { result: httpError(503, { retryAfterRaw: '120' }), lastJobCount: 10, ...none },
  service_unavailable_parked: { result: httpError(503, { retryAfterRaw: '86401' }), lastJobCount: 10, ...none },
  server_error: { result: httpError(500), lastJobCount: 10, ...none },
  timeout: { result: { kind: 'transport_error', error: 'timeout', message: 'x' }, lastJobCount: 10, ...none },
  network_error: { result: { kind: 'transport_error', error: 'network', message: 'ECONNRESET' }, lastJobCount: 10, ...none },
  body_too_large: { result: { kind: 'body_too_large', limitBytes: 5_242_880 }, lastJobCount: 10, ...none },
  unexpected_status: { result: httpError(403), lastJobCount: 10, ...none },
  not_found_definitive: { result: httpError(404, { definitiveNotFound: true }), lastJobCount: 10, ...none },
  not_found_unconfirmed: { result: httpError(410), lastJobCount: 10, ...none },
  robots_refresh_failed: { result: { kind: 'robots_refresh_failed' }, lastJobCount: 10, ...none },
  robots_disallowed: { result: { kind: 'robots_blocked' }, lastJobCount: 10, ...none },
  aborted: { result: { kind: 'aborted' }, lastJobCount: 10, ...none },
  host_parked: { result: { kind: 'host_unavailable', reason: 'parked', until: at(5) }, lastJobCount: 10, ...none },
  host_breaker_open: { result: { kind: 'host_unavailable', reason: 'breaker_open', until: at(5) }, lastJobCount: 10, ...none },
  host_challenged: { result: { kind: 'challenged', status: 429, message: 'a bot challenge' }, lastJobCount: 10, ...none },
  details_deferred: { result: ok(parsedBody(3, { details: { required: 3, succeeded: 3, deferred: 4 }, pagination: { totalReported: 7 } })), lastJobCount: null, plainMode: 'seen_only', acceptedMode: 'seen_only' },
};

describe('lifecycleMode over every classifyFetch reason (completeness)', () => {
  test('the fixtures cover exactly the entries of REASONS', () => {
    expect(Object.keys(reasonCases).sort()).toEqual([...REASONS].sort());
  });

  test.each(REASONS.map((reason) => [reason] as const))('%s: a real classifyFetch result gives that reason and the expected mode', (reason) => {
    const { result, lastJobCount, plainMode, acceptedMode } = reasonCases[reason];
    const classification = classify(result, lastJobCount);
    expect(classification.reason).toBe(reason);
    expect(lifecycleMode(classification, false)).toBe(plainMode);
    expect(lifecycleMode(classification, true)).toBe(acceptedMode);
  });
});

describe('AC-F3 scenarios, end to end (classify, mode, plan)', () => {
  function run(store: StoredPosting[], result: FetchResult, lastJobCount: number | null, observedAt: Date, acceptedSuspect = false) {
    const classification = classify(result, lastJobCount, observedAt);
    const mode = lifecycleMode(classification, acceptedSuspect);
    const plan = planLifecycle(store, seenOf(result), mode, observedAt);
    return { mode, plan, next: applyPlan(store, plan) };
  }

  test('a partial Workday pagination (10 of 20 postings): nothing changes, whatever the 10 are', () => {
    const store = openBoard(20);
    const partial = ok(parsedBody(10, { pagination: { pagesFetched: 1, totalReported: 20, complete: false } }));
    const { mode, plan, next } = run(store, partial, 20, at(2));
    expect(mode).toBe('none');
    expect(isEmptyPlan(plan)).toBe(true);
    expect(next).toEqual(store);
  });

  test('an empty 200 from a 10-job board, repeated for 4 h (every hour): nothing closes, nothing is missed', () => {
    let store = openBoard(10);
    for (const hours of [0, 1, 2, 3, 4]) {
      const { mode, plan, next } = run(store, ok(parsedBody(0)), 10, at(hours));
      expect(mode, `h${hours}`).toBe('seen_only');
      expect(isEmptyPlan(plan), `h${hours}`).toBe(true);
      store = next;
    }
    expect(store.map((posting) => [posting.lifecycle, posting.missCount, posting.closedAt])).toEqual(Array.from({ length: 10 }, () => ['open', 0, null]));
    expect(store.every((posting) => posting.lastSeenAt.getTime() === T0.getTime())).toBe(true);
  });

  test('a 1-job board returning 0 once: the posting stays open and visible-eligible, and the next healthy fetch refreshes it', () => {
    const once = run(openBoard(1), ok(parsedBody(0)), 1, at(1));
    expect(once.mode).toBe('seen_only');
    expect(once.next[0]).toMatchObject({ lifecycle: 'open', missCount: 0 });
    const back = run(once.next, ok(parsedBody(1)), 1, at(3));
    expect(back.mode).toBe('full');
    expect(back.next[0]).toMatchObject({ lifecycle: 'open', missCount: 0, lastSeenAt: at(3) });
  });

  test('a suspect body that is not accepted never reopens a missing or closed posting; the next full observation does', () => {
    const closed = fakePosting('job-2', { lifecycle: 'closed', missCount: 2, lastSeenAt: at(-6), closedAt: at(-4), descExcerpt: null });
    const store = [fakePosting('job-1', { lifecycle: 'missing', missCount: 1, lastSeenAt: at(-2) }), closed];
    const stale = ok(parsedBody(0, { postings: [makePosting(1), makePosting(2)] }));
    const suspect = run(store, stale, 10, at(2));
    expect(suspect.mode).toBe('seen_only');
    expect(isEmptyPlan(suspect.plan)).toBe(true);
    expect(suspect.next).toEqual(store);
    const healthy = run(suspect.next, ok(parsedBody(2)), 2, at(4));
    expect(healthy.mode).toBe('full');
    expect(healthy.plan.events.map((event) => [event.kind, event.externalId, event.previous])).toEqual([['reopened', 'job-1', 'missing'], ['reopened', 'job-2', 'closed']]);
    expect(healthy.next.map((posting) => posting.lifecycle)).toEqual(['open', 'open']);
  });

  test('a suspect body is still real: its new postings are inserted and its seen ones refreshed, the 8 absent ones are not missed', () => {
    const store = openBoard(10);
    const body = ok(parsedBody(0, { postings: [makePosting(1), makePosting(99)] }));
    const { mode, plan, next } = run(store, body, 10, at(2));
    expect(mode).toBe('seen_only');
    expect(plan.counts).toEqual({ opened: 1, missing: 0, closed: 0, reopened: 0 });
    expect(next.filter((posting) => posting.lifecycle !== 'open')).toEqual([]);
    expect(next.find((posting) => posting.externalId === 'job-1')?.lastSeenAt).toEqual(at(2));
    expect(next.find((posting) => posting.externalId === 'job-5')?.lastSeenAt).toEqual(T0);
  });

  test('the accepted-suspect path closes only after two applied misses', () => {
    // 10 postings, the board really emptied. D5b accepts the count at the third comparable
    // observation (0 h, 3 h, 6 h): the first two are `seen_only`, the third applies ONE miss.
    // On acceptance the board's last count becomes 0, so the fourth empty body is plainly healthy.
    const empty = ok(parsedBody(0));
    const sequence: { hours: number; lastJobCount: number; accepted: boolean; mode: LifecycleMode; lifecycle: string; missCount: number }[] = [
      { hours: 0, lastJobCount: 10, accepted: false, mode: 'seen_only', lifecycle: 'open', missCount: 0 },
      { hours: 3, lastJobCount: 10, accepted: false, mode: 'seen_only', lifecycle: 'open', missCount: 0 },
      { hours: 6, lastJobCount: 10, accepted: true, mode: 'full', lifecycle: 'missing', missCount: 1 },
      { hours: 9, lastJobCount: 0, accepted: false, mode: 'full', lifecycle: 'closed', missCount: 2 },
    ];
    let store = openBoard(10);
    for (const step of sequence) {
      const { mode, next } = run(store, empty, step.lastJobCount, at(step.hours), step.accepted);
      expect(mode, `h${step.hours}`).toBe(step.mode);
      expect(new Set(next.map((posting) => `${posting.lifecycle}/${posting.missCount}`)), `h${step.hours}`).toEqual(new Set([`${step.lifecycle}/${step.missCount}`]));
      store = next;
    }
    expect(store.every((posting) => posting.closedAt?.getTime() === at(9).getTime() && posting.descExcerpt === null)).toBe(true);
  });

  test('an accepted suspect applies its miss like a healthy one and no more: one miss per observation', () => {
    const { plan, next } = run(openBoard(3), ok(parsedBody(0)), 3, at(6), true);
    expect(plan.counts).toEqual({ opened: 0, missing: 3, closed: 0, reopened: 0 });
    expect(next.every((posting) => posting.lifecycle === 'missing' && posting.missCount === 1)).toBe(true);
  });

  // (`duplicate-ids` is left out: a body that fails validation reaches no plan, and a duplicate in `seen` throws, see plan.test.ts.)
  test.each(cases.filter((c) => c.plainMode === 'none' && c.id !== 'duplicate-ids'))('$id leaves a board with every state untouched, even when the body lists postings', ({ lastJobCount, result }) => {
    const store = [fakePosting('job-1'), fakePosting('job-2', { lifecycle: 'missing', missCount: 1 }), fakePosting('job-3', { lifecycle: 'closed', missCount: 2, closedAt: at(-2), descExcerpt: null })];
    const { mode, plan, next } = run(store, result, lastJobCount, at(4), true);
    expect(mode).toBe('none');
    expect(isEmptyPlan(plan)).toBe(true);
    expect(next).toEqual(store);
  });
});
