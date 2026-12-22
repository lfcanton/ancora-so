/**
 * The starvation property (D4 decision 7, AC-P7): 1,000 boards across the tiers, a fake clock, a
 * run every 15 minutes for 14 simulated days, `maxBoards` per run, every selected board
 * "succeeds" (a healthy observation, nothing in scope changes, no jitter) through the REAL
 * `selectDueBoards` and `applyObservation`.
 *
 *  - Below capacity: nothing is ever more than a small fraction of its cadence late.
 *  - Above capacity (`maxBoards` shrunk): lateness spreads over the tiers in proportion to their
 *    cadence (the ratio order), instead of one tier starving. A counterfactual run with a strict
 *    "tier first, oldest first" order is measured next to it to show the difference.
 *
 * The measured maximum lateness per tier is printed once (see the test output).
 */
import { describe, expect, test } from 'vitest';
import { classifyFetch, type FetchClassification } from '../core/classifyFetch.ts';
import { parsedBody } from '../core/fixtures/postings.ts';
import { applyObservation } from './applyObservation.ts';
import { boardRefOf, fakeBoardState } from './fakes.ts';
import { CADENCE_TIERS, DEFAULT_SCHEDULE_POLICY, type CadenceTier } from './policy.ts';
import { selectDueBoards, TIER_PRIORITY } from './selectDue.ts';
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

/** The order the scheduler must NOT have: tier first, oldest first. Only the counterfactual run uses it. */
const strictTierSelect: Select = (candidates, now, maxBoards) =>
  candidates
    .filter((board) => board.tier !== 'gone' && (board.nextDueAt === null ? board.lastFetchAt === null : board.nextDueAt.getTime() <= now.getTime()))
    .sort(
      (a, b) =>
        TIER_PRIORITY.indexOf(a.tier as CadenceTier) - TIER_PRIORITY.indexOf(b.tier as CadenceTier) ||
        (a.nextDueAt?.getTime() ?? Number.NEGATIVE_INFINITY) - (b.nextDueAt?.getTime() ?? Number.NEGATIVE_INFINITY) ||
        a.id - b.id,
    )
    .slice(0, maxBoards);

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

/** Candidates are left out: a never-scheduled board has no due time, and the first healthy fetch makes it a watching board. */
const ratios = (measure: Measure) => (['active', 'watching', 'dormant'] as const).map((tier) => measure[tier].maxRatio);

describe('starvation property: 1,000 boards, a run every 15 min, 14 simulated days', () => {
  const below = simulate(60, fairSelect);
  const above = simulate(12, fairSelect);
  const aboveStrict = simulate(12, strictTierSelect);

  test('measured maximum lateness (printed)', () => {
    console.info(
      [
        'D4 starvation test, measured:',
        table('below capacity (maxBoards 60: about 29 % load)', below.measure),
        table('above capacity, ratio order (maxBoards 12: about 145 % load)', above.measure),
        table('above capacity, strict tier-first order (counterfactual, NOT the scheduler)', aboveStrict.measure),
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

  test('above capacity every tier is still served: nothing starves', () => {
    for (const tier of CADENCE_TIERS) expect(above.measure[tier].served, tier).toBeGreaterThan(0);
    // Every one of the 1,000 boards was fetched at least once in 14 days (the dormant ones too).
    expect(above.fetchesPerBoard.size).toBe(1000);
  });

  test('above capacity lateness is spread over the tiers by ratio: no tier is more than 3x another in cadences', () => {
    const [low, high] = [Math.min(...ratios(above.measure)), Math.max(...ratios(above.measure))];
    expect(high / low).toBeLessThanOrEqual(3);
  });

  test('the ratio order beats the strict tier-first order where it matters: the worst tier is better off', () => {
    expect(Math.max(...ratios(above.measure))).toBeLessThan(Math.max(...ratios(aboveStrict.measure)));
  });
});

/**
 * Backlog 178 (fixed in D6): a never-scheduled board's ratio is `max(1, age / candidate cadence)`, not the
 * constant 1. Under sustained overload the scheduled boards' steady-state ratio sits above 1, so
 * under the old constant a new candidate never reached the front. The counterfactual below is the
 * OLD rule expressed with the new code (a never-scheduled board is given `createdAt = now`, which
 * makes its ratio exactly 1 at every run).
 */
describe('never-scheduled candidates under sustained overload (backlog 178), 45 simulated days', () => {
  const DAYS = 45;
  const isCandidate = (id: number) => makeBoards()[id - 1].tier === 'candidate';
  const candidateIds = makeBoards().filter((board) => board.tier === 'candidate').map((board) => board.id);

  /** The previous rule: a never-scheduled board counts as ratio 1 forever. */
  const constantRatioSelect: Select = (candidates, now, maxBoards) =>
    [...selectDueBoards(candidates.map((board) => (board.nextDueAt === null && board.lastFetchAt === null ? { ...board, createdAt: now } : board)), now, { maxBoards }, POLICY).selected];

  const fixed = simulate(5, fairSelect, DAYS);
  const previous = simulate(5, constantRatioSelect, DAYS);
  const unserved = (result: ReturnType<typeof simulate>) => candidateIds.filter((id) => !result.fetchesPerBoard.has(id)).length;
  const lastServedDay = (result: ReturnType<typeof simulate>) => Math.max(...candidateIds.map((id) => (result.firstServedRun.get(id) ?? Number.POSITIVE_INFINITY) * RUN_EVERY)) / DAY;

  test('measured (printed): candidates never served out of 100, at 5 boards per run (about 350 % load)', () => {
    console.info(
      [
        'D6 backlog 178, measured over 45 simulated days, 1,000 boards, 5 per 15-min run:',
        `  previous rule (never-scheduled ratio constant 1): ${unserved(previous)} of ${candidateIds.length} candidates never served`,
        `  new rule (ratio max(1, age / candidate cadence)): ${unserved(fixed)} of ${candidateIds.length} candidates never served; the last one was first served on day ${lastServedDay(fixed).toFixed(1)}`,
        table('  per-tier maximum lateness, new rule (5 per run):', fixed.measure),
      ].join('\n'),
    );
    expect(candidateIds).toHaveLength(100);
  });

  test('under the new rule every candidate is served at least once; under the previous constant some starve', () => {
    expect(isCandidate(candidateIds[0])).toBe(true);
    expect(unserved(fixed)).toBe(0);
    expect(unserved(previous)).toBeGreaterThan(0);
  });

  test('no other tier starves under the new rule either (every board of the 1,000 is fetched at least once in 45 days)', () => {
    expect(fixed.fetchesPerBoard.size).toBe(1000);
  });

  test('a candidate waits a bounded time to its first fetch: the last of the 100 is served within 3 days at this extreme load (measured: day 1.1)', () => {
    expect(lastServedDay(fixed)).toBeLessThanOrEqual(3);
  });
});
