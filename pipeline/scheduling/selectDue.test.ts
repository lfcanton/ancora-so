/**
 * The tier scheduler (D4 decision 7, AC-P7): the due rule, the order on crafted cases, truncation
 * with carry-over, and determinism. The starvation property is in `starvation.test.ts`.
 */
import { describe, expect, it, test } from 'vitest';
import { classifyFetch } from '../core/classifyFetch.ts';
import { applyObservation } from './applyObservation.ts';
import { boardRefOf, fakeBoardState, fakeDueCandidate } from './fakes.ts';
import { DEFAULT_SCHEDULE_POLICY, makeSchedulePolicy } from './policy.ts';
import { CLASS_RANK, DUE_ORDER, isDue, overdueRatio, selectDueBoards, TIER_PRIORITY } from './selectDue.ts';
import type { BoardPatch, BoardState, BoardTier, DueCandidate } from './types.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW.getTime() + ms);
const LIMITS = { maxBoards: 100 };

/** A scheduled board of `tier` that is `lateMs` late (negative: not due yet). */
const late = (id: number, tier: BoardTier, lateMs: number, extra: Partial<DueCandidate> = {}): DueCandidate =>
  fakeDueCandidate({ id, tier, nextDueAt: at(-lateMs), lastFetchAt: at(-lateMs - HOUR), ...extra });

const ids = (boards: readonly DueCandidate[]) => boards.map((board) => board.id);
const order = (boards: DueCandidate[], limits = LIMITS) => ids(selectDueBoards(boards, NOW, limits).selected);

describe('what is due', () => {
  interface Row {
    readonly name: string;
    readonly board: DueCandidate;
    readonly due: boolean;
  }
  const rows: Row[] = [
    { name: 'next_due_at in the past', board: late(1, 'active', MINUTE), due: true },
    { name: 'next_due_at exactly now', board: late(1, 'active', 0), due: true },
    { name: 'next_due_at 1 ms in the future', board: late(1, 'active', -1), due: false },
    { name: 'a gone board, however late', board: late(1, 'gone', 30 * DAY), due: false },
    { name: 'a leased board (lease ends 1 ms from now)', board: late(1, 'active', HOUR, { leaseUntil: at(1) }), due: false },
    { name: 'a lease that ends exactly now is over', board: late(1, 'active', HOUR, { leaseUntil: at(0) }), due: true },
    { name: 'an expired lease', board: late(1, 'active', HOUR, { leaseUntil: at(-MINUTE) }), due: true },
    { name: 'never scheduled (next_due_at and last_fetch_at both null)', board: fakeDueCandidate({ id: 1, tier: 'candidate' }), due: true },
    { name: 'never scheduled but leased', board: fakeDueCandidate({ id: 1, tier: 'candidate', leaseUntil: at(HOUR) }), due: false },
    { name: 'PARKED: next_due_at null and last_fetch_at set', board: fakeDueCandidate({ id: 1, tier: 'candidate', lastFetchAt: at(-DAY) }), due: false },
    { name: 'a gone board that was never scheduled', board: fakeDueCandidate({ id: 1, tier: 'gone' }), due: false },
  ];

  it.each(rows.map((row) => [row.name, row] as const))('%s', (_name, row) => {
    expect(isDue(row.board, NOW)).toBe(row.due);
    const selection = selectDueBoards([row.board], NOW, LIMITS);
    expect(ids(selection.selected)).toEqual(row.due ? [1] : []);
    expect(selection.carriedOver).toEqual([]);
  });

  test('a board that is not due is neither selected nor carried over', () => {
    const selection = selectDueBoards([late(1, 'active', HOUR), late(2, 'active', -HOUR), late(3, 'gone', DAY)], NOW, { maxBoards: 1 });
    expect(ids(selection.selected)).toEqual([1]);
    expect(ids(selection.carriedOver)).toEqual([]);
  });

  test('a parked candidate produced by the tier machine is never selected, and neither is a gone board', () => {
    const healthyKey = (board: BoardState) => ({ board, ref: boardRefOf(board) });
    let board = fakeBoardState({ tier: 'candidate', nextDueAt: NOW });
    let time = NOW;
    for (let attempt = 0; attempt < 4; attempt++) {
      const { ref } = healthyKey(board);
      const classification = classifyFetch({ pollId: 'p', observedAt: time, result: { kind: 'http_error', status: 500, retryAfterRaw: null, definitiveNotFound: false } }, ref);
      const patch: BoardPatch = applyObservation(board, classification, { acceptedSuspect: false, possiblyInScopeSeen: false }, time);
      board = { ...board, ...patch } as BoardState;
      time = new Date(time.getTime() + DAY);
    }
    expect(board).toMatchObject({ nextDueAt: null, consecutiveFailures: 4 });
    const parked = fakeDueCandidate({ id: 7, tier: board.tier, nextDueAt: board.nextDueAt, lastFetchAt: board.lastFetchAt });
    expect(ids(selectDueBoards([parked], new Date(time.getTime() + 365 * DAY), LIMITS).selected)).toEqual([]);

    const definitive = classifyFetch({ pollId: 'p', observedAt: NOW, result: { kind: 'http_error', status: 404, retryAfterRaw: null, definitiveNotFound: true } }, boardRefOf(fakeBoardState()));
    let gone = fakeBoardState({ nextDueAt: NOW });
    gone = { ...gone, ...applyObservation(gone, definitive, { acceptedSuspect: false, possiblyInScopeSeen: false }, NOW) } as BoardState;
    gone = { ...gone, ...applyObservation(gone, definitive, { acceptedSuspect: false, possiblyInScopeSeen: false }, at(DAY)) } as BoardState;
    expect(gone.tier).toBe('gone');
    expect(selectDueBoards([fakeDueCandidate({ id: 8, tier: gone.tier, nextDueAt: gone.nextDueAt, lastFetchAt: gone.lastFetchAt })], at(400 * DAY), LIMITS).selected).toEqual([]);
  });
});

describe('overdueRatio', () => {
  it.each([
    ['active 4 h late', late(1, 'active', 4 * HOUR), 2],
    ['active on time', late(1, 'active', 0), 0],
    ['watching 12 h late', late(1, 'watching', 12 * HOUR), 0.5],
    ['candidate 24 h late', late(1, 'candidate', DAY), 1],
    ['dormant 1 day late', late(1, 'dormant', DAY), 1 / 7],
    ['never scheduled, created just now: counts as 1', fakeDueCandidate({ id: 1, tier: 'dormant', createdAt: NOW }), 1],
    ['never scheduled, created half a cadence ago: still 1 (never below 1)', fakeDueCandidate({ id: 1, tier: 'candidate', createdAt: at(-12 * HOUR) }), 1],
    ['never scheduled, created in the future (clock skew): 1', fakeDueCandidate({ id: 1, tier: 'candidate', createdAt: at(HOUR) }), 1],
    ['never scheduled candidate, 3 days old: 3 cadences (backlog 178)', fakeDueCandidate({ id: 1, tier: 'candidate', createdAt: at(-3 * DAY) }), 3],
    ['never scheduled watching board, 36 h old: 1.5', fakeDueCandidate({ id: 1, tier: 'watching', createdAt: at(-36 * HOUR) }), 1.5],
    // D6 decision 3: the age is divided by the CANDIDATE cadence (1 day), whatever the board's own tier.
    ['never scheduled, an active board 10 h old: 1 (candidate cadence, not its own 2 h)', fakeDueCandidate({ id: 1, tier: 'active', createdAt: at(-10 * HOUR) }), 1],
    ['never scheduled, a candidate 48 h old: 2', fakeDueCandidate({ id: 1, tier: 'candidate', createdAt: at(-48 * HOUR) }), 2],
    ['never scheduled, an active board 48 h old: 2 (the same as a candidate of the same age)', fakeDueCandidate({ id: 1, tier: 'active', createdAt: at(-48 * HOUR) }), 2],
    ['never scheduled, a dormant board 48 h old: 2 (not 48 h / 7 d)', fakeDueCandidate({ id: 1, tier: 'dormant', createdAt: at(-48 * HOUR) }), 2],
    ['a gone board is 0', fakeDueCandidate({ id: 1, tier: 'gone', createdAt: at(-9 * DAY) }), 0],
  ] as const)('%s', (_name, board, ratio) => {
    expect(overdueRatio(board, NOW)).toBeCloseTo(ratio, 12);
  });

  test('the tier cadences come from the policy', () => {
    const policy = makeSchedulePolicy({ cadenceMs: { dormant: 14 * DAY } });
    expect(overdueRatio(late(1, 'dormant', 7 * DAY), NOW, policy)).toBe(0.5);
  });
});

describe('the order (DUE_ORDER)', () => {
  test('DUE_ORDER is data, most significant first', () => {
    expect(DUE_ORDER.map((term) => `${term.key} ${term.direction}`)).toEqual(['class_rank asc', 'overdue_ratio desc', 'tier_priority asc', 'next_due_at asc', 'id asc']);
    expect(CLASS_RANK).toEqual({ active: 0, watching: 1, dormant: 1, candidate: 2 });
    expect(TIER_PRIORITY).toEqual(['active', 'watching', 'candidate', 'dormant']);
  });

  test('a weekly board one day late does NOT outrank a 2 h board four hours late', () => {
    expect(order([late(1, 'dormant', DAY), late(2, 'active', 4 * HOUR)])).toEqual([2, 1]);
  });

  test('...and however long a weekly board has waited it NEVER outranks an active board (class rank, D15b-3); inside its class the ratio serves it', () => {
    expect(order([late(1, 'dormant', 100 * DAY), late(2, 'active', HOUR)])).toEqual([2, 1]);
    expect(order([late(1, 'dormant', 15 * DAY), late(2, 'watching', DAY)])).toEqual([1, 2]); // class 1: ratio 2.14 against 1
    expect(order([late(1, 'dormant', 14 * DAY), late(2, 'watching', 2 * DAY)])).toEqual([2, 1]); // ratio 2 each: the tier priority puts watching first
  });

  test('class rank beats the ratio: an active board 1 h late is ahead of a watching board 3 days late, which is ahead of a candidate 30 days old', () => {
    expect(order([late(2, 'watching', 3 * DAY), late(1, 'active', HOUR), fakeDueCandidate({ id: 3, tier: 'candidate', createdAt: at(-30 * DAY) })])).toEqual([1, 2, 3]);
  });

  test('equal ratio: the class decides first, then the tier priority (active, watching, dormant; the candidate is last)', () => {
    const boards = [late(1, 'dormant', 7 * DAY), late(2, 'candidate', DAY), late(3, 'watching', DAY), late(4, 'active', 2 * HOUR)];
    expect(order(boards)).toEqual([4, 3, 1, 2]);
  });

  test('equal ratio and tier: a never-scheduled board (ratio 1, oldest) goes before a scheduled one exactly one cadence late', () => {
    expect(order([late(1, 'active', 2 * HOUR), fakeDueCandidate({ id: 2, tier: 'active', createdAt: NOW })])).toEqual([2, 1]);
  });

  test('a candidate NEVER outranks an active board, however long it has waited (D15b-3; before it a candidate 3 days old outranked an active board 4 h late)', () => {
    expect(order([late(1, 'active', 4 * HOUR), fakeDueCandidate({ id: 2, tier: 'candidate', createdAt: at(-3 * DAY) })])).toEqual([1, 2]);
    expect(order([late(1, 'active', 4 * HOUR), fakeDueCandidate({ id: 2, tier: 'candidate', createdAt: at(-400 * DAY) })])).toEqual([1, 2]);
    expect(order([late(1, 'active', 4 * HOUR), fakeDueCandidate({ id: 2, tier: 'candidate', createdAt: NOW })])).toEqual([1, 2]);
  });

  test('among candidates the one that has waited longest is first (backlog 178 still holds inside the class)', () => {
    const young = fakeDueCandidate({ id: 1, tier: 'candidate', createdAt: at(-DAY) });
    const old = fakeDueCandidate({ id: 2, tier: 'candidate', createdAt: at(-5 * DAY) });
    expect(order([young, old])).toEqual([2, 1]);
  });

  test('everything equal: the lower id first', () => {
    expect(order([late(5, 'watching', HOUR), late(2, 'watching', HOUR), late(9, 'watching', HOUR), late(1, 'watching', HOUR)])).toEqual([1, 2, 5, 9]);
  });

  test('a longer-waiting board is ahead of a shorter-waiting one of the same tier', () => {
    expect(order([late(1, 'active', 3 * HOUR), late(2, 'active', 5 * HOUR), late(3, 'active', 4 * HOUR)])).toEqual([2, 3, 1]);
  });

  test('an older next_due_at beats a younger one when the ratio ties across a cadence change (policy)', () => {
    // Same tier cannot tie in ratio with different dates, so the third key only ever separates
    // a never-scheduled board from a scheduled one; this pins that it sorts FIRST.
    expect(order([late(2, 'watching', DAY), fakeDueCandidate({ id: 9, tier: 'watching', createdAt: NOW })])).toEqual([9, 2]);
  });

  test('a policy with another cadence changes the ratio: a 14 d dormant cadence makes a week-late dormant board half as urgent', () => {
    const policy = makeSchedulePolicy({ cadenceMs: { dormant: 14 * DAY } });
    const boards = [late(1, 'dormant', 7 * DAY), late(2, 'watching', 0.75 * DAY)];
    expect(ids(selectDueBoards(boards, NOW, LIMITS).selected)).toEqual([1, 2]);
    expect(ids(selectDueBoards(boards, NOW, LIMITS, policy).selected)).toEqual([2, 1]);
  });

  test('the never-scheduled ratio follows the CANDIDATE cadence of the policy, not the board\'s own tier', () => {
    const policy = makeSchedulePolicy({ cadenceMs: { candidate: 2 * DAY, active: HOUR } });
    const board = fakeDueCandidate({ id: 1, tier: 'active', createdAt: at(-4 * DAY) });
    expect(overdueRatio(board, NOW)).toBeCloseTo(4, 12);
    expect(overdueRatio(board, NOW, policy)).toBeCloseTo(2, 12);
  });
});

describe('maxBoards and the carry-over', () => {
  const boards = [late(1, 'active', 2 * HOUR), late(2, 'active', 6 * HOUR), late(3, 'watching', DAY), late(4, 'dormant', 8 * DAY), late(5, 'active', 3 * HOUR)];
  // ratios: 1 -> 1, 2 -> 3, 3 -> 1, 4 -> 8/7, 5 -> 1.5.  Class 0 (active): 2, 5, 1; class 1 (watching, dormant): 4, 3.  Order: 2, 5, 1, 4, 3.

  it.each([
    [0, [], [2, 5, 1, 4, 3]],
    [1, [2], [5, 1, 4, 3]],
    [2, [2, 5], [1, 4, 3]],
    [4, [2, 5, 1, 4], [3]],
    [5, [2, 5, 1, 4, 3], []],
    [60, [2, 5, 1, 4, 3], []],
  ] as const)('maxBoards %s selects %j and carries over %j, both in order', (maxBoards, selected, carried) => {
    const selection = selectDueBoards(boards, NOW, { maxBoards });
    expect(ids(selection.selected)).toEqual(selected);
    expect(ids(selection.carriedOver)).toEqual(carried);
  });

  test('a carried-over board is unchanged: it keeps its own next_due_at', () => {
    const selection = selectDueBoards(boards, NOW, { maxBoards: 1 });
    for (const board of selection.carriedOver) expect(board).toBe(boards.find((candidate) => candidate.id === board.id));
  });

  test('the next run picks the carried-over boards FIRST (their ratio only grew)', () => {
    const first = selectDueBoards(boards, NOW, { maxBoards: 2 });
    const next = selectDueBoards([...first.carriedOver, late(10, 'watching', 0)], at(15 * MINUTE), { maxBoards: 2 });
    expect(ids(next.selected)).toEqual([1, 4]);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('maxBoards %s is refused', (maxBoards) => {
    expect(() => selectDueBoards(boards, NOW, { maxBoards })).toThrow(RangeError);
  });

  test('an invalid now is refused', () => {
    expect(() => selectDueBoards(boards, new Date('x'), LIMITS)).toThrow(RangeError);
  });
});

describe('determinism', () => {
  /** A fixed pseudo-random sequence (mulberry32): the tests never use Math.random. */
  function mulberry32(seed: number) {
    let state = seed;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const tiers: BoardTier[] = ['active', 'watching', 'candidate', 'dormant', 'gone'];
  const rand = mulberry32(7);
  // Many ties on purpose: only five distinct lateness values, so the id breaks most of them.
  const boards = Array.from({ length: 300 }, (_, index) =>
    late(index + 1, tiers[Math.floor(rand() * tiers.length)], [0, HOUR, 2 * HOUR, DAY, 8 * DAY][Math.floor(rand() * 5)], {
      leaseUntil: rand() < 0.1 ? at(HOUR) : null,
    }),
  );

  test('the same boards in any order give the same selection and carry-over', () => {
    const expected = selectDueBoards(boards, NOW, { maxBoards: 40 });
    const shuffle = mulberry32(99);
    for (let round = 0; round < 25; round++) {
      const copy = [...boards];
      for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(shuffle() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
      }
      const selection = selectDueBoards(copy, NOW, { maxBoards: 40 });
      expect(ids(selection.selected)).toEqual(ids(expected.selected));
      expect(ids(selection.carriedOver)).toEqual(ids(expected.carriedOver));
    }
  });

  test('the input is not changed and the same call twice gives the same answer', () => {
    const copy = [...boards];
    const first = selectDueBoards(copy, NOW, { maxBoards: 40 });
    expect(copy).toEqual(boards);
    expect(selectDueBoards(copy, NOW, { maxBoards: 40 })).toEqual(first);
  });

  test('the order is the documented total order: class rank, ratio desc, tier priority, due date, id (checked pairwise)', () => {
    const { selected, carriedOver } = selectDueBoards(boards, NOW, { maxBoards: 100 });
    const all = [...selected, ...carriedOver];
    const rank = (board: DueCandidate) => [
      CLASS_RANK[board.tier as keyof typeof CLASS_RANK],
      -overdueRatio(board, NOW, DEFAULT_SCHEDULE_POLICY),
      TIER_PRIORITY.indexOf(board.tier as (typeof TIER_PRIORITY)[number]),
      board.nextDueAt === null ? Number.NEGATIVE_INFINITY : board.nextDueAt.getTime(),
      board.id,
    ];
    for (let i = 1; i < all.length; i++) {
      const a = rank(all[i - 1]);
      const b = rank(all[i]);
      const firstDifference = a.findIndex((value, index) => value !== b[index]);
      expect(firstDifference).toBeGreaterThanOrEqual(0);
      expect(a[firstDifference]).toBeLessThan(b[firstDifference]);
    }
    expect(all.length).toBe(boards.filter((board) => isDue(board, NOW)).length);
  });
});
