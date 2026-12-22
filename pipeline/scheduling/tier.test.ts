/**
 * Tier machine tables (D4 decisions 1 and 2, AC-P6): the 180 d boundaries, every tier against
 * every signal, and the `gone` rule on its own (the full outcome table is in
 * `applyObservation.test.ts`).
 */
import { describe, expect, it, test } from 'vitest';
import { classifyFetch } from '../core/classifyFetch.ts';
import { parsedBody } from '../core/fixtures/postings.ts';
import { applyObservation } from './applyObservation.ts';
import { boardRefOf, fakeBoardState } from './fakes.ts';
import { DEFAULT_SCHEDULE_POLICY, makeSchedulePolicy } from './policy.ts';
import { countsAsHealthy, decideNotFound, decideTier } from './tier.ts';
import type { BoardState, BoardTier } from './types.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WINDOW = 180 * DAY;
const at = (ms: number) => new Date(NOW.getTime() + ms);

describe('AC-P6: the 180 d window (strict: exactly 180 d stays, 180 d + 1 ms goes dormant)', () => {
  interface Row {
    readonly name: string;
    readonly board: Partial<BoardState>;
    readonly inScope: boolean;
    readonly tier: BoardTier;
    readonly seen: boolean;
  }
  const rows: Row[] = [
    { name: 'active, last sighting 179 d 23 h ago: stays', board: { tier: 'active', lastInScopeSeenAt: at(-(WINDOW - HOUR)) }, inScope: false, tier: 'active', seen: false },
    { name: 'active, last sighting exactly 180 d ago: stays', board: { tier: 'active', lastInScopeSeenAt: at(-WINDOW) }, inScope: false, tier: 'active', seen: false },
    { name: 'active, last sighting 180 d + 1 ms ago: dormant', board: { tier: 'active', lastInScopeSeenAt: at(-WINDOW - 1) }, inScope: false, tier: 'dormant', seen: false },
    { name: 'active, long silence but a sighting NOW: stays active and the sighting is stamped', board: { tier: 'active', lastInScopeSeenAt: at(-WINDOW * 3) }, inScope: true, tier: 'active', seen: true },
    { name: 'active, no sighting ever, created 180 d ago: stays (created is the anchor)', board: { tier: 'active', lastInScopeSeenAt: null, createdAt: at(-WINDOW) }, inScope: false, tier: 'active', seen: false },
    { name: 'active, no sighting ever, created 180 d + 1 ms ago: dormant', board: { tier: 'active', lastInScopeSeenAt: null, createdAt: at(-WINDOW - 1) }, inScope: false, tier: 'dormant', seen: false },
    { name: 'watching, no in-scope title for 179 d from createdAt: stays', board: { tier: 'watching', lastInScopeSeenAt: null, createdAt: at(-(WINDOW - DAY)) }, inScope: false, tier: 'watching', seen: false },
    { name: 'watching, exactly 180 d from createdAt: stays', board: { tier: 'watching', lastInScopeSeenAt: null, createdAt: at(-WINDOW) }, inScope: false, tier: 'watching', seen: false },
    { name: 'watching, 180 d + 1 ms from createdAt: dormant', board: { tier: 'watching', lastInScopeSeenAt: null, createdAt: at(-WINDOW - 1) }, inScope: false, tier: 'dormant', seen: false },
    { name: 'watching, an old sighting beats createdAt as the anchor', board: { tier: 'watching', lastInScopeSeenAt: at(-DAY), createdAt: at(-WINDOW * 2) }, inScope: false, tier: 'watching', seen: false },
    { name: 'watching, an in-scope title after 10 years: active in the same observation', board: { tier: 'watching', lastInScopeSeenAt: null, createdAt: at(-3650 * DAY) }, inScope: true, tier: 'active', seen: true },
    { name: 'dormant, no sighting: stays dormant, whatever its age', board: { tier: 'dormant', lastInScopeSeenAt: null, createdAt: at(-3650 * DAY) }, inScope: false, tier: 'dormant', seen: false },
    { name: 'dormant, a sighting: active', board: { tier: 'dormant', lastInScopeSeenAt: at(-WINDOW * 2) }, inScope: true, tier: 'active', seen: true },
    { name: 'candidate, healthy, no sighting: watching', board: { tier: 'candidate', lastInScopeSeenAt: null }, inScope: false, tier: 'watching', seen: false },
    { name: 'candidate, healthy, a sighting: active', board: { tier: 'candidate', lastInScopeSeenAt: null }, inScope: true, tier: 'active', seen: true },
    { name: 'gone stays gone and never records a sighting', board: { tier: 'gone' }, inScope: true, tier: 'gone', seen: false },
  ];

  it.each(rows.map((row) => [row.name, row] as const))('%s', (_name, row) => {
    const decision = decideTier(fakeBoardState(row.board), row.inScope, NOW, DEFAULT_SCHEDULE_POLICY);
    expect(decision.tier).toBe(row.tier);
    expect(decision.lastInScopeSeenAt?.getTime() ?? null).toBe(row.seen ? NOW.getTime() : null);
  });

  test('the window is a policy value: a 10 d window moves the boundary', () => {
    const policy = makeSchedulePolicy({ inScopeWindowMs: 10 * DAY });
    expect(decideTier(fakeBoardState({ tier: 'active', lastInScopeSeenAt: at(-10 * DAY) }), false, NOW, policy).tier).toBe('active');
    expect(decideTier(fakeBoardState({ tier: 'active', lastInScopeSeenAt: at(-10 * DAY - 1) }), false, NOW, policy).tier).toBe('dormant');
  });

  test('lastInScopeSeenAt is set if and only if an in-scope title was seen (every tier, both signals)', () => {
    for (const tier of ['candidate', 'watching', 'active', 'dormant'] as const) {
      for (const inScope of [false, true]) {
        const decision = decideTier(fakeBoardState({ tier, lastInScopeSeenAt: at(-DAY) }), inScope, NOW, DEFAULT_SCHEDULE_POLICY);
        expect(decision.lastInScopeSeenAt !== null, `${tier} inScope=${inScope}`).toBe(inScope);
      }
    }
  });

  test('through applyObservation: an active board 180 d + 1 ms past its last sighting is dormant, 180 d exactly is not', () => {
    const run = (sinceSighting: number) => {
      const board = fakeBoardState({ tier: 'active', nextDueAt: NOW, lastInScopeSeenAt: at(-sinceSighting), lastJobCount: 3 });
      const classification = classifyFetch({ pollId: 'p', observedAt: NOW, result: { kind: 'ok', status: 200, body: parsedBody(3) } }, boardRefOf(board));
      return applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: false }, NOW);
    };
    expect(run(WINDOW).tier).toBeUndefined();
    expect(run(WINDOW + 1).tier).toBe('dormant');
  });

  test('a failed fetch never moves a tier, however old the last sighting is', () => {
    const board = fakeBoardState({ tier: 'active', nextDueAt: NOW, lastInScopeSeenAt: at(-WINDOW * 5) });
    const classification = classifyFetch({ pollId: 'p', observedAt: NOW, result: { kind: 'transport_error', error: 'network', message: 'x' } }, boardRefOf(board));
    expect(applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: true }, NOW).tier).toBeUndefined();
  });

  test('a candidate whose fetch fails stays a candidate (an in-scope signal on a failure is ignored)', () => {
    const board = fakeBoardState({ tier: 'candidate', nextDueAt: NOW });
    const classification = classifyFetch({ pollId: 'p', observedAt: NOW, result: { kind: 'transport_error', error: 'network', message: 'x' } }, boardRefOf(board));
    const patch = applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: true }, NOW);
    expect(patch.tier).toBeUndefined();
    expect(patch.lastInScopeSeenAt).toBeUndefined();
  });
});

describe('countsAsHealthy', () => {
  const classify = (result: Parameters<typeof classifyFetch>[0]['result'], lastJobCount: number | null) =>
    classifyFetch({ pollId: 'p', observedAt: NOW, result }, boardRefOf(fakeBoardState({ lastJobCount })));
  const healthy = classify({ kind: 'ok', status: 200, body: parsedBody(5) }, 5);
  const suspect = classify({ kind: 'ok', status: 200, body: parsedBody(0) }, 5);
  const failed = classify({ kind: 'http_error', status: 500, retryAfterRaw: null, definitiveNotFound: false }, 5);

  it.each([
    ['healthy', healthy, false, true],
    ['healthy, accepted flag ignored', healthy, true, true],
    ['suspect, not accepted', suspect, false, false],
    ['suspect, accepted', suspect, true, true],
    ['failed, accepted flag ignored', failed, true, false],
  ] as const)('%s', (_name, classification, acceptedSuspect, expected) => {
    expect(countsAsHealthy(classification, { acceptedSuspect, possiblyInScopeSeen: false })).toBe(expected);
  });
});

describe('the gone rule on its own (decision 2)', () => {
  const policy = DEFAULT_SCHEDULE_POLICY;

  interface Row {
    readonly name: string;
    readonly board: Partial<BoardState>;
    readonly policy?: Parameters<typeof makeSchedulePolicy>[0];
    readonly expect: { counted: boolean; gone: boolean; notFoundCount: number; firstNotFoundAt: Date; nextDueAt: Date | null };
  }
  const rows: Row[] = [
    { name: 'the first one starts the count and the clock', board: {}, expect: { counted: true, gone: false, notFoundCount: 1, firstNotFoundAt: NOW, nextDueAt: at(DAY) } },
    { name: 'a count with no first time (inconsistent row) restarts as a first one', board: { notFoundCount: 1, firstNotFoundAt: null }, expect: { counted: true, gone: false, notFoundCount: 1, firstNotFoundAt: NOW, nextDueAt: at(DAY) } },
    { name: 'a first time with a zero count restarts as a first one', board: { notFoundCount: 0, firstNotFoundAt: at(-5 * DAY) }, expect: { counted: true, gone: false, notFoundCount: 1, firstNotFoundAt: NOW, nextDueAt: at(DAY) } },
    { name: 'the second, 24 h after the first: gone', board: { notFoundCount: 1, firstNotFoundAt: at(-DAY) }, expect: { counted: true, gone: true, notFoundCount: 2, firstNotFoundAt: at(-DAY), nextDueAt: null } },
    { name: 'the second, 24 h - 1 ms after the first: ignored', board: { notFoundCount: 1, firstNotFoundAt: at(-DAY + 1) }, expect: { counted: false, gone: false, notFoundCount: 1, firstNotFoundAt: at(-DAY + 1), nextDueAt: at(1) } },
    { name: 'the second, 3 weeks after the first: gone', board: { notFoundCount: 1, firstNotFoundAt: at(-21 * DAY) }, expect: { counted: true, gone: true, notFoundCount: 2, firstNotFoundAt: at(-21 * DAY), nextDueAt: null } },
    {
      name: 'three needed: the second counts at 24 h but is not enough',
      board: { notFoundCount: 1, firstNotFoundAt: at(-DAY) }, policy: { fetch: { notFoundGoneObservations: 3 } },
      expect: { counted: true, gone: false, notFoundCount: 2, firstNotFoundAt: at(-DAY), nextDueAt: at(DAY) },
    },
    {
      name: 'three needed: the third needs 48 h after the first (47 h: ignored)',
      board: { notFoundCount: 2, firstNotFoundAt: at(-47 * HOUR) }, policy: { fetch: { notFoundGoneObservations: 3 } },
      expect: { counted: false, gone: false, notFoundCount: 2, firstNotFoundAt: at(-47 * HOUR), nextDueAt: at(HOUR) },
    },
    {
      name: 'three needed: the third at 48 h: gone',
      board: { notFoundCount: 2, firstNotFoundAt: at(-48 * HOUR) }, policy: { fetch: { notFoundGoneObservations: 3 } },
      expect: { counted: true, gone: true, notFoundCount: 3, firstNotFoundAt: at(-48 * HOUR), nextDueAt: null },
    },
  ];

  it.each(rows.map((row) => [row.name, row] as const))('%s', (_name, row) => {
    expect(decideNotFound(fakeBoardState(row.board), NOW, row.policy ? makeSchedulePolicy(row.policy) : policy)).toStrictEqual(row.expect);
  });
});
