/**
 * Row D27b, the fleet guard on definitive not-found, as pure tables: the Lead's numbers at their boundaries, the hold itself (what the patch carries and what it leaves alone), the 7-day
 * expiry, and "every other outcome is unchanged" (the whole tier table of `applyObservation.test.ts` runs without a fleet and stays untouched).
 */
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../core/adapter.ts';
import { classifyFetch } from '../core/classifyFetch.ts';
import { parsedBody } from '../core/fixtures/postings.ts';
import { applyObservation } from './applyObservation.ts';
import { boardRefOf, fakeBoardState } from './fakes.ts';
import {
  decideFleetHold,
  FLEET_HOLD_AUDIT_PREFIX,
  FLEET_HOLD_MAX_MS,
  FLEET_MIN,
  FLEET_SHARE_DIVISOR,
  FLEET_WINDOW_MS,
  fleetIsDown,
  holdStillRuns,
  needsFleetCounts,
  reachesGone,
  type FleetCounts,
} from './fleetGuard.ts';
import { DEFAULT_SCHEDULE_POLICY } from './policy.ts';
import type { BoardState } from './types.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW.getTime() + ms);

const definitive: FetchResult = { kind: 'http_error', status: 404, retryAfterRaw: null, definitiveNotFound: true };
const unconfirmed: FetchResult = { kind: 'http_error', status: 404, retryAfterRaw: null, definitiveNotFound: false };
const healthy: FetchResult = { kind: 'ok', status: 200, body: parsedBody(8) };
const classify = (board: BoardState, result: FetchResult, now = NOW) => classifyFetch({ pollId: 'p', observedAt: now, result }, boardRefOf(board));
const fleet = (notFoundBoards: number, liveBoards: number): FleetCounts => ({ source: 'ashby', notFoundBoards, liveBoards });

/** An active board with its first definitive not-found 25 h ago: the next one is the counted second. */
const second = (overrides: Partial<BoardState> = {}): BoardState => fakeBoardState({ tier: 'active', nextDueAt: NOW, notFoundCount: 1, firstNotFoundAt: at(-25 * HOUR), lastHealthyFetchAt: at(-30 * HOUR), lastJobCount: 8, ...overrides });

describe('the constants are the Lead\'s numbers, and a change of them is a decision', () => {
  test('three boards, a quarter, 48 h, 7 days', () => {
    expect(FLEET_MIN).toBe(3);
    expect(FLEET_SHARE_DIVISOR).toBe(4);
    expect(FLEET_WINDOW_MS).toBe(2 * DAY);
    expect(FLEET_HOLD_MAX_MS).toBe(7 * DAY);
  });
});

describe('fleetIsDown: at least three boards AND at least a quarter of the live boards', () => {
  test.each<[string, number, number, boolean]>([
    ['2 of 100: below the minimum', 2, 100, false],
    ['3 of 100: the minimum, but far below a quarter', 3, 100, false],
    ['24 of 100: one board short of a quarter', 24, 100, false],
    ['25 of 100: exactly a quarter', 25, 100, true],
    ['3 of 12: three boards and exactly a quarter', 3, 12, true],
    ['3 of 13: three boards, below a quarter', 3, 13, false],
    ['4 of 13: a quarter and a little more', 4, 13, true],
    ['1 of 1: a single-board source is judged board by board', 1, 1, false],
    ['2 of 2: a two-board source too', 2, 2, false],
    ['3 of 3: a source of three boards that all answer', 3, 3, true],
    ['3 of 4: more than a quarter', 3, 4, true],
  ])('%s', (_name, notFound, live, down) => {
    expect(fleetIsDown(fleet(notFound, live))).toBe(down);
  });
});

describe('the hold', () => {
  test('a counted second not-found in a fleet that is down is held: the board is NOT gone, its count stays at one, the first sighting stays, it is looked at again in 24 h', () => {
    const board = second();
    const patch = applyObservation(board, classify(board, definitive), { acceptedSuspect: false, possiblyInScopeSeen: false }, NOW, DEFAULT_SCHEDULE_POLICY, fleet(4, 12));
    expect(patch).toStrictEqual({
      lastFetchAt: NOW,
      nextDueAt: at(DAY),
      reason: 'not_found_definitive',
      heldByFleetGuard: true,
      fleetHoldNote: `${FLEET_HOLD_AUDIT_PREFIX} 4 of 12 live ashby boards were in a not-found streak and looked at within 48 h (at least 3 and a quarter): gone withheld, looked at again in 24 h, the hold ends ${at(-25 * HOUR + 7 * DAY).toISOString()}`,
    });
    expect('tier' in patch).toBe(false);
    expect('notFoundCount' in patch).toBe(false);
    expect('firstNotFoundAt' in patch).toBe(false);
  });

  test('the same observation with no fleet, or a fleet that is not down, goes gone as before', () => {
    const board = second();
    const c = classify(board, definitive);
    const signals = { acceptedSuspect: false, possiblyInScopeSeen: false };
    const expected = { tier: 'gone', lastFetchAt: NOW, notFoundCount: 2, nextDueAt: null, reason: 'not_found_definitive' };
    expect(applyObservation(board, c, signals, NOW)).toStrictEqual(expected);
    expect(applyObservation(board, c, signals, NOW, DEFAULT_SCHEDULE_POLICY, null)).toStrictEqual(expected);
    expect(applyObservation(board, c, signals, NOW, DEFAULT_SCHEDULE_POLICY, fleet(2, 100))).toStrictEqual(expected);
    expect(applyObservation(board, c, signals, NOW, DEFAULT_SCHEDULE_POLICY, fleet(3, 13))).toStrictEqual(expected);
  });

  test('a held board seen again 24 h later is held again (the count is still one below the threshold) and its first sighting is the same', () => {
    let board = second();
    const signals = { acceptedSuspect: false, possiblyInScopeSeen: false };
    const first = board.firstNotFoundAt;
    for (let day = 0; day < 5; day += 1) {
      const now = at(day * DAY);
      const patch = applyObservation(board, classify(board, definitive, now), signals, now, DEFAULT_SCHEDULE_POLICY, fleet(5, 10));
      expect(patch.heldByFleetGuard, `day ${day}`).toBe(true);
      board = { ...board, lastFetchAt: patch.lastFetchAt ?? board.lastFetchAt, nextDueAt: patch.nextDueAt ?? board.nextDueAt };
      expect(board).toMatchObject({ tier: 'active', notFoundCount: 1, firstNotFoundAt: first });
    }
  });

  test('a hold lasts at most 7 days from the first sighting: just under it still holds, exactly 7 days (and after) goes gone whatever the fleet looks like', () => {
    const board = second({ firstNotFoundAt: new Date(NOW.getTime() - FLEET_HOLD_MAX_MS + 1) });
    const signals = { acceptedSuspect: false, possiblyInScopeSeen: false };
    expect(applyObservation(board, classify(board, definitive), signals, NOW, DEFAULT_SCHEDULE_POLICY, fleet(50, 50)).heldByFleetGuard).toBe(true);
    for (const age of [FLEET_HOLD_MAX_MS, FLEET_HOLD_MAX_MS + 1, 10 * DAY]) {
      const old = second({ firstNotFoundAt: new Date(NOW.getTime() - age) });
      const patch = applyObservation(old, classify(old, definitive), signals, NOW, DEFAULT_SCHEDULE_POLICY, fleet(50, 50));
      expect(patch, String(age)).toStrictEqual({ tier: 'gone', lastFetchAt: NOW, notFoundCount: 2, nextDueAt: null, reason: 'not_found_definitive' });
    }
  });

  test('a held board that then answers healthy resets as any board does: count 0, no first sighting, a receipt, its cadence', () => {
    const board = second();
    const signals = { acceptedSuspect: false, possiblyInScopeSeen: false };
    const patch = applyObservation(board, classify(board, healthy), signals, NOW, DEFAULT_SCHEDULE_POLICY, fleet(50, 50));
    expect(patch).toMatchObject({ notFoundCount: 0, firstNotFoundAt: null, lastHealthyFetchAt: NOW, reason: 'healthy' });
    expect(patch.heldByFleetGuard).toBeUndefined();
  });
});

describe('every other outcome is unchanged by a fleet that is down', () => {
  const signals = { acceptedSuspect: false, possiblyInScopeSeen: false };
  const down = fleet(50, 50);
  test.each<[string, FetchResult, Partial<BoardState>]>([
    ['the FIRST definitive not-found (it starts the count: nothing to hold)', definitive, { notFoundCount: 0, firstNotFoundAt: null }],
    ['a definitive not-found that arrives too early (ignored)', definitive, { notFoundCount: 1, firstNotFoundAt: at(-10 * HOUR) }],
    ['an unconfirmed 404 (a failure, never counted)', unconfirmed, { notFoundCount: 1, firstNotFoundAt: at(-25 * HOUR) }],
    ['a healthy fetch', healthy, {}],
    ['a timeout', { kind: 'transport_error', error: 'timeout', message: 'slow' }, {}],
  ])('%s', (_name, result, overrides) => {
    const board = second(overrides);
    const c = classify(board, result);
    expect(applyObservation(board, c, signals, NOW, DEFAULT_SCHEDULE_POLICY, down)).toStrictEqual(applyObservation(board, c, signals, NOW));
  });

  test('a gone board stays an empty patch', () => {
    const board = second({ tier: 'gone' });
    expect(applyObservation(board, classify(board, definitive), signals, NOW, DEFAULT_SCHEDULE_POLICY, down)).toStrictEqual({});
  });

  test('every tier that can reach gone is held the same way (candidate, watching, dormant too)', () => {
    for (const tier of ['candidate', 'watching', 'active', 'dormant'] as const) {
      const board = second({ tier });
      expect(applyObservation(board, classify(board, definitive), signals, NOW, DEFAULT_SCHEDULE_POLICY, down).heldByFleetGuard, tier).toBe(true);
    }
  });
});

describe('what the commit asks before it reads the counts', () => {
  test('reachesGone and needsFleetCounts are true only for the counted definitive second observation whose hold has not expired', () => {
    const board = second();
    const policy = DEFAULT_SCHEDULE_POLICY;
    expect(reachesGone(board, classify(board, definitive), NOW, policy)).toBe(true);
    expect(needsFleetCounts(board, classify(board, definitive), NOW, policy)).toBe(true);
    const first = fakeBoardState({ tier: 'active' });
    expect(reachesGone(first, classify(first, definitive), NOW, policy)).toBe(false);
    expect(needsFleetCounts(board, classify(board, unconfirmed), NOW, policy)).toBe(false);
    expect(needsFleetCounts(board, classify(board, healthy), NOW, policy)).toBe(false);
    const tooEarly = second({ firstNotFoundAt: at(-10 * HOUR) });
    expect(needsFleetCounts(tooEarly, classify(tooEarly, definitive), NOW, policy)).toBe(false);
    const expired = second({ firstNotFoundAt: at(-8 * DAY) });
    expect(reachesGone(expired, classify(expired, definitive), NOW, policy)).toBe(true);
    expect(needsFleetCounts(expired, classify(expired, definitive), NOW, policy)).toBe(false);
    const gone = second({ tier: 'gone' });
    expect(needsFleetCounts(gone, classify(gone, definitive), NOW, policy)).toBe(false);
  });

  test('holdStillRuns: no first sighting is no hold; strictly under 7 days runs', () => {
    expect(holdStillRuns(null, NOW)).toBe(false);
    expect(holdStillRuns(new Date(NOW.getTime() - FLEET_HOLD_MAX_MS + 1), NOW)).toBe(true);
    expect(holdStillRuns(new Date(NOW.getTime() - FLEET_HOLD_MAX_MS), NOW)).toBe(false);
  });

  test('decideFleetHold with no counts is never a hold', () => {
    const board = second();
    expect(decideFleetHold(board, classify(board, definitive), null, NOW, DEFAULT_SCHEDULE_POLICY)).toEqual({ held: false });
  });
});
