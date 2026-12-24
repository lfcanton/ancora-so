/**
 * The starvation property (D4 decision 7, AC-P7): 1,000 boards across the tiers, a fake clock, a
 * run every 15 minutes for 14 simulated days, `maxBoards` per run, every selected board
 * "succeeds" (a healthy observation, nothing in scope changes, no jitter) through the REAL
 * `selectDueBoards` and `applyObservation`.
 *
 *  - Below capacity: nothing is ever more than a small fraction of its cadence late, and the
 *    order is work-conserving: a candidate is claimed in every run that has room for it.
 *  - Above capacity (`maxBoards` shrunk), D15b-3: the order is CLASS first (active, then watching
 *    and dormant, then candidates), and the ratio inside the class. The active boards keep their
 *    cadence while any capacity is left for them; the lower classes absorb the overload, and under
 *    PERMANENT overload the candidates wait (the intended product behaviour: the boards that show
 *    postings come first). There is no quota, so nothing is reserved for the candidates.
 *
 * The measured maximum lateness per tier is printed once (see the test output).
 */
import { describe, expect, test } from 'vitest';
import { classifyFetch, type FetchClassification } from '../core/classifyFetch.ts';
import { parsedBody } from '../core/fixtures/postings.ts';
import { applyObservation } from './applyObservation.ts';
import { boardRefOf, fakeBoardState } from './fakes.ts';
import { CADENCE_TIERS, DEFAULT_SCHEDULE_POLICY, type CadenceTier } from './policy.ts';
import { selectDueBoards } from './selectDue.ts';
import type { BoardState, DueCandidate } from './types.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const START = new Date('2026-12-22T00:00:00.000Z');
const RUN_EVERY = 15 * MINUTE;
const runsFor = (days: number) => (days * DAY) / RUN_EVERY;
const POLICY = DEFAULT_SCHEDULE_POLICY;

/** mulberry32: a fixed pseudo-random sequence (the tests never use Math.random). */
function mulberry32(seed: number) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 1,000 boards: 100 active, 100 candidates (never scheduled), 300 watching, 500 dormant. */
function makeBoards(): BoardState[] {
  const rand = mulberry32(2026);
  const boards: BoardState[] = [];
  const add = (count: number, tier: BoardState['tier']) => {
    for (let n = 0; n < count; n++) {
      const id = boards.length + 1;
      const scheduled = tier !== 'candidate';
      boards.push(
        fakeBoardState({
          id,
          tier,
          // Spread over one cadence, so the load does not arrive in one wave.
          nextDueAt: scheduled ? new Date(START.getTime() + Math.floor(rand() * POLICY.cadenceMs[tier as CadenceTier])) : null,
          lastFetchAt: scheduled ? new Date(START.getTime() - HOUR) : null,
          lastJobCount: scheduled ? 3 : null,
          lastInScopeSeenAt: tier === 'active' ? new Date(START.getTime() - DAY) : null,
          createdAt: new Date(START.getTime() - DAY),
        }),
      );
    }
  };
  add(100, 'active');
  add(100, 'candidate');
  add(300, 'watching');
  add(500, 'dormant');
  return boards;
}

/** Everything a healthy fetch of a 3-posting board says; the same classification serves every board. */
const HEALTHY: FetchClassification = classifyFetch(
  { pollId: 'p', observedAt: START, result: { kind: 'ok', status: 200, body: parsedBody(3) } },
  boardRefOf(fakeBoardState({ lastJobCount: 3 })),
);

type Select = (candidates: DueCandidate[], now: Date, maxBoards: number) => DueCandidate[];

const fairSelect: Select = (candidates, now, maxBoards) => [...selectDueBoards(candidates, now, { maxBoards }, POLICY).selected];

interface TierStats {
  /** The largest `now - next_due_at` seen when a board was selected, or still waiting at the end. */
  maxLateMs: number;
  /** The same, in cadences of the tier. */
  maxRatio: number;
  served: number;
}
type Measure = Record<CadenceTier, TierStats>;

function simulate(maxBoards: number, select: Select, days = 14): { measure: Measure; fetchesPerBoard: Map<number, number>; firstServedRun: Map<number, number> } {
  const runs = runsFor(days);
  const firstServedRun = new Map<number, number>();
  const boards = makeBoards();
  const measure = Object.fromEntries(CADENCE_TIERS.map((tier) => [tier, { maxLateMs: 0, maxRatio: 0, served: 0 }])) as Measure;
  const fetchesPerBoard = new Map<number, number>();
  const note = (tier: CadenceTier, lateMs: number) => {
    measure[tier].maxLateMs = Math.max(measure[tier].maxLateMs, lateMs);
    measure[tier].maxRatio = Math.max(measure[tier].maxRatio, lateMs / POLICY.cadenceMs[tier]);
  };

  for (let run = 0; run <= runs; run++) {
    const now = new Date(START.getTime() + run * RUN_EVERY);
    const candidates: DueCandidate[] = boards.map((board) => ({
      id: board.id,
      tier: board.tier,
      nextDueAt: board.nextDueAt,
      lastFetchAt: board.lastFetchAt,
      leaseUntil: null,
      createdAt: board.createdAt,
    }));
    for (const taken of select(candidates, now, maxBoards)) {
      const board = boards[taken.id - 1];
      // A never-scheduled candidate has no due time to be late against.
      if (board.nextDueAt !== null && board.tier !== 'gone') note(board.tier, now.getTime() - board.nextDueAt.getTime());
      if (board.tier !== 'gone') measure[board.tier].served++;
      fetchesPerBoard.set(board.id, (fetchesPerBoard.get(board.id) ?? 0) + 1);
      if (!firstServedRun.has(board.id)) firstServedRun.set(board.id, run);
      const patch = applyObservation(board, HEALTHY, { acceptedSuspect: false, possiblyInScopeSeen: board.tier === 'active' }, now, POLICY);
      boards[taken.id - 1] = { ...board, ...patch } as BoardState;
    }
  }
  // Boards still waiting at the end have been late for at least this long.
  const end = new Date(START.getTime() + runs * RUN_EVERY);
  for (const board of boards) {
    if (board.nextDueAt !== null && board.tier !== 'gone' && board.nextDueAt.getTime() < end.getTime()) {
      note(board.tier, end.getTime() - board.nextDueAt.getTime());
    }
  }
  return { measure, fetchesPerBoard, firstServedRun };
}

const fmt = (ms: number) => (ms >= DAY ? `${(ms / DAY).toFixed(2)} d` : `${(ms / HOUR).toFixed(2)} h`);
function table(title: string, measure: Measure): string {
  const rows = CADENCE_TIERS.map(
    (tier) => `  ${tier.padEnd(9)} max late ${fmt(measure[tier].maxLateMs).padStart(8)}   = ${measure[tier].maxRatio.toFixed(3)} cadences   (${measure[tier].served} fetches)`,
  );
  return [title, ...rows].join('\n');
}

describe('starvation property: 1,000 boards, a run every 15 min, 14 simulated days', () => {
  const below = simulate(60, fairSelect);
  const above = simulate(15, fairSelect);

  test('measured maximum lateness (printed)', () => {
    console.info(
      [
        'D4 starvation test, measured (class order, D15b-3):',
        table('below capacity (maxBoards 60: about 29 % load)', below.measure),
        table('above capacity (maxBoards 15: the active boards use 12.5 of the 15 slots of a run)', above.measure),
      ].join('\n'),
    );
    expect(true).toBe(true);
  });

  test('below capacity every tier stays within a small fraction of its own cadence', () => {
    // The first runs absorb the 100 never-scheduled candidates (60 + 40); after that a board waits at most for the next 15 min run.
    for (const tier of CADENCE_TIERS) expect(below.measure[tier].maxRatio, tier).toBeLessThanOrEqual(0.25);
    expect(below.measure.active.maxLateMs).toBeLessThanOrEqual(30 * MINUTE);
  });

  test('below capacity every board is fetched at its cadence (no board is skipped for a whole cadence)', () => {
    const initial = makeBoards();
    for (const [id, count] of below.fetchesPerBoard) {
      const tier = initial[id - 1].tier as CadenceTier;
      // 14 days of cadence, minus the first offset (up to one cadence) and the last partial one.
      const expected = Math.floor((14 * DAY) / POLICY.cadenceMs[tier]) - 1;
      expect(count, `board ${id} (${tier})`).toBeGreaterThanOrEqual(Math.max(1, expected));
    }
  });

  test('above capacity the ACTIVE boards keep their cadence (within a quarter of it), served first; the lower classes take the overload', () => {
    expect(above.measure.active.maxRatio).toBeLessThanOrEqual(0.25);
    expect(above.measure.active.maxLateMs).toBeLessThanOrEqual(30 * MINUTE);
    const lower = Math.max(above.measure.watching.maxRatio, above.measure.dormant.maxRatio);
    expect(lower).toBeGreaterThan(above.measure.active.maxRatio * 4);
  });

  test('above capacity the order is class first: inside the lower class the ratio still spreads the wait (watching and dormant are both served)', () => {
    expect(above.measure.watching.served).toBeGreaterThan(0);
    expect(above.measure.dormant.served).toBeGreaterThan(0);
  });
});

/**
 * D15b-3: a candidate never outranks an active board, and there is no quota. Two measured facts, one per side:
 *  - WITH SPARE CAPACITY candidates ARE claimed: the order only decides who goes first, so every run that has room takes the candidates too (work-conserving), in the first runs;
 *  - UNDER PERMANENT OVERLOAD (more active boards due than the run holds) the candidates WAIT. That is the intended product behaviour, not a defect: the boards that show postings come first.
 */
describe('candidates in the class order (D15b-3)', () => {
  const candidateIds = makeBoards().filter((board) => board.tier === 'candidate').map((board) => board.id);
  const spare = simulate(60, fairSelect, 3);
  const overload = simulate(5, fairSelect, 45);
  const served = (result: ReturnType<typeof simulate>) => candidateIds.filter((id) => result.fetchesPerBoard.has(id)).length;
  const firstDay = (result: ReturnType<typeof simulate>) => Math.max(...candidateIds.map((id) => (result.firstServedRun.get(id) ?? Number.POSITIVE_INFINITY) * RUN_EVERY)) / DAY;

  test('with spare capacity every candidate is claimed in the first runs, next to the boards that are due (60 per run, 29 % load)', () => {
    expect(candidateIds).toHaveLength(100);
    expect(served(spare)).toBe(100);
    expect(firstDay(spare)).toBeLessThanOrEqual(0.25); // within the first 6 hours: the due boards of the first runs leave room
  });

  test('work-conserving: in EVERY run a candidate is left unclaimed only when the run is full; a run with room takes it', () => {
    let candidates = makeBoards().filter((board) => board.tier === 'candidate').map((board) => ({ id: board.id, tier: board.tier, nextDueAt: null, lastFetchAt: null, leaseUntil: null, createdAt: board.createdAt }) satisfies DueCandidate);
    const others = makeBoards().filter((board) => board.tier !== 'candidate').map((board) => ({ id: board.id, tier: board.tier, nextDueAt: board.nextDueAt, lastFetchAt: board.lastFetchAt, leaseUntil: null, createdAt: board.createdAt }) satisfies DueCandidate);
    for (let run = 0; run < 40 && candidates.length > 0; run += 1) {
      const now = new Date(START.getTime() + run * RUN_EVERY);
      const selection = selectDueBoards([...others, ...candidates], now, { maxBoards: 60 }, POLICY);
      const takenCandidates = selection.selected.filter((board) => board.tier === 'candidate').length;
      if (candidates.length > takenCandidates) expect(selection.selected.length, `run ${run}`).toBe(60); // a candidate left behind means the run was full
      candidates = candidates.filter((board) => !selection.selected.some((taken) => taken.id === board.id));
    }
    expect(candidates).toHaveLength(0);
  });

  test('under PERMANENT overload (5 per run, 100 active boards due every 2 h) the candidates wait: only the few of the start-up runs (when almost nothing else is due yet) are claimed in 45 days, while every active board is', () => {
    expect(served(overload)).toBeLessThanOrEqual(10);
    expect(candidateIds.length - served(overload)).toBeGreaterThanOrEqual(90);
    const activeIds = makeBoards().filter((board) => board.tier === 'active').map((board) => board.id);
    expect(activeIds.every((id) => overload.fetchesPerBoard.has(id))).toBe(true);
  });
});
