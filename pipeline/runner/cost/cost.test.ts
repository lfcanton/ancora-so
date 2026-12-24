// Row D15b (A): the cost model, the schedule model and the shard plan. Pure tables: no database, no clock, no network.
import { describe, expect, test } from 'vitest';
import { ADAPTER_ROWS } from '../registry.ts';
import { MAX_DETAILS_PER_RUN, MIN_REQUEST_GAP_MS } from '../../adapters/workday/adapter.ts';
import { WORKDAY_MAX_PAGES, WORKDAY_MAX_RERUNS, WORKDAY_MAX_TOTAL, WORKDAY_PAGE_SIZE } from '../../adapters/workday/paging.ts';
import { DEFAULT_ETIQUETTE } from '../../etiquette/policy.ts';
import { shardOf } from '../../claim/shard.ts';
import { DEFAULT_COST_TABLE, DEFAULT_SHARD_COUNT, FALLBACK_COST, MAX_BOARD_COST_FRACTION, MAX_SHARDS, MIN_BOARD_COST_MS, PERMITS_PER_HOST, WORKDAY_GAP_MS } from './constants.ts';
import { DEFAULT_COSTS, defaultCostOf, estimateBoardCost, NO_HISTORY, summariseDurations, type CostHistory } from './estimate.ts';
import { assignShards, planShards } from './plan.ts';
import { makespanMs, planWave, type PlannedBoard } from './schedule.ts';

const MINUTE = 60_000;
const board = (id: number, ats: string, costMs: number, host = `${ats}-${id}.example`): PlannedBoard => ({ id, ats, host, costMs });

describe('the default table is derived, not guessed', () => {
  test('every ATS the runner registers has a default row, and every row is a positive, ordered pair', () => {
    for (const row of ADAPTER_ROWS) expect(Object.keys(DEFAULT_COST_TABLE), row.ats).toContain(row.ats);
    for (const [ats, row] of Object.entries(DEFAULT_COST_TABLE)) {
      expect(row.repeatPollMs, ats).toBeGreaterThan(0);
      expect(row.firstPollMs, `${ats}: a first poll never costs less than a repeat poll`).toBeGreaterThanOrEqual(row.repeatPollMs);
    }
  });

  test('the Workday defaults are the adapter\'s own WORST case (D15b-1): the 2 s gap, the list walked twice up to 200 pages, 300 details', () => {
    expect(WORKDAY_GAP_MS).toBe(MIN_REQUEST_GAP_MS);
    expect(MAX_DETAILS_PER_RUN).toBe(300);
    expect(WORKDAY_PAGE_SIZE).toBe(20);
    // the 200-page maximum IS two walks of the largest accepted total at 20 per page
    expect((1 + WORKDAY_MAX_RERUNS) * Math.ceil(WORKDAY_MAX_TOTAL / WORKDAY_PAGE_SIZE)).toBe(WORKDAY_MAX_PAGES);
    expect(WORKDAY_MAX_PAGES).toBe(200);
    // robots + 200 pages + 300 details, 2 s apart, plus the overhead; the same for a tenant that re-stamps everything
    const worst = (1 + WORKDAY_MAX_PAGES + MAX_DETAILS_PER_RUN) * MIN_REQUEST_GAP_MS + 1_000;
    expect(DEFAULT_COST_TABLE.workday?.firstPollMs).toBe(worst);
    expect(DEFAULT_COST_TABLE.workday?.restampPollMs).toBe(worst);
    // the seeded tenant of 727 postings with a re-walk is what the Checker counted: 1 + 74 + 300 = 375 requests, below the default
    expect(1 + 2 * Math.ceil(727 / WORKDAY_PAGE_SIZE) + MAX_DETAILS_PER_RUN).toBe(375);
    expect((1 + 2 * Math.ceil(727 / WORKDAY_PAGE_SIZE) + MAX_DETAILS_PER_RUN) * MIN_REQUEST_GAP_MS + 1_000).toBeLessThan(worst);
    // repeat poll of a converged 727-posting tenant: two walks of 37 pages and about 5 new details
    expect(DEFAULT_COST_TABLE.workday?.repeatPollMs).toBe((2 * 37 + 5) * MIN_REQUEST_GAP_MS + 1_000);
  });

  test('the host permits per host are the etiquette policy\'s', () => {
    expect(PERMITS_PER_HOST).toBe(DEFAULT_ETIQUETTE.maxPermitsPerHost);
  });

  test('Greenhouse prices its first poll at the largest board RECORDED (docs/research.md §2.1a: 732 jobs): 750 jobs, 752 requests; a re-stamp of every job costs the same', () => {
    expect(DEFAULT_COST_TABLE.greenhouse?.firstPollMs).toBe((1 + 1 + 750) * 1_000 + 1_000);
    expect(DEFAULT_COST_TABLE.greenhouse?.firstPollMs).toBe(753_000);
    expect(DEFAULT_COST_TABLE.greenhouse?.restampPollMs).toBe(DEFAULT_COST_TABLE.greenhouse?.firstPollMs);
    expect(750).toBeGreaterThanOrEqual(732);
    expect(DEFAULT_COST_TABLE.greenhouse?.repeatPollMs).toBe(7_000);
    // a feed that returns everything in one request has no re-stamp case
    for (const ats of ['lever', 'ashby', 'recruitee', 'personio']) expect(DEFAULT_COST_TABLE[ats]?.restampPollMs, ats).toBeUndefined();
    expect(DEFAULT_COST_TABLE.lever?.repeatPollMs).toBe(2_000);
    expect(FALLBACK_COST.repeatPollMs).toBe(2_000);
  });

  test('host models: the shared API hosts, the per-company hosts, and Workday as serial', () => {
    expect(['greenhouse', 'lever', 'ashby'].map((ats) => defaultCostOf(ats).hostModel)).toEqual(['shared', 'shared', 'shared']);
    expect(['recruitee', 'personio'].map((ats) => defaultCostOf(ats).hostModel)).toEqual(['private', 'private']);
    expect(defaultCostOf('workday').hostModel).toBe('serial');
    expect(defaultCostOf('nobody').hostModel).toBe('private');
  });
});

describe('summariseDurations: the median and the 90th percentile', () => {
  test('odd, even and tiny sets', () => {
    expect(summariseDurations([])).toBeNull();
    expect(summariseDurations([5_000])).toEqual({ samples: 1, medianMs: 5_000, p90Ms: 5_000 });
    expect(summariseDurations([1_000, 3_000])).toEqual({ samples: 2, medianMs: 2_000, p90Ms: 3_000 });
    expect(summariseDurations([3, 1, 2].map((s) => s * 1_000))).toEqual({ samples: 3, medianMs: 2_000, p90Ms: 3_000 });
    const ten = Array.from({ length: 10 }, (_, index) => (index + 1) * 1_000);
    expect(summariseDurations(ten)).toEqual({ samples: 10, medianMs: 5_500, p90Ms: 9_000 });
  });

  test('values that are not durations are left out', () => {
    expect(summariseDurations([Number.NaN, -5, 2_000, Number.POSITIVE_INFINITY, 60 * MINUTE])).toEqual({ samples: 1, medianMs: 2_000, p90Ms: 2_000 });
  });
});

describe('estimateBoardCost', () => {
  const history = (ats: string, samples: number, medianMs: number, p90Ms: number): CostHistory => ({ [ats]: { samples, medianMs, p90Ms } });

  test('no history: the repeat default; never healthy: the first-poll default', () => {
    expect(estimateBoardCost(NO_HISTORY, 'greenhouse')).toBe(7_000);
    expect(estimateBoardCost(NO_HISTORY, 'greenhouse', DEFAULT_COSTS, { firstPoll: true })).toBe(753_000);
    expect(estimateBoardCost(NO_HISTORY, 'greenhouse', DEFAULT_COSTS, { restamp: true })).toBe(753_000);
    expect(estimateBoardCost(NO_HISTORY, 'lever', DEFAULT_COSTS, { restamp: true })).toBe(2_000);
    expect(estimateBoardCost(NO_HISTORY, 'lever', DEFAULT_COSTS, { firstPoll: true })).toBe(3_000);
    expect(estimateBoardCost(NO_HISTORY, 'workday', DEFAULT_COSTS, { firstPoll: true })).toBe(1_003_000);
    expect(estimateBoardCost(NO_HISTORY, 'workday')).toBe(159_000);
  });

  test('fewer than 5 samples is still the default table (a handful of samples is an anecdote)', () => {
    expect(estimateBoardCost(history('lever', 4, 90_000, 90_000), 'lever')).toBe(2_000);
    expect(estimateBoardCost(history('lever', 5, 9_000, 10_000), 'lever')).toBe(13_500);
  });

  test('from 5 samples: the larger of p90 and 1.5 x median', () => {
    expect(estimateBoardCost(history('lever', 50, 4_000, 5_000), 'lever')).toBe(6_000); // 1.5 x 4 s beats the p90
    expect(estimateBoardCost(history('lever', 50, 2_000, 9_000), 'lever')).toBe(9_000); // the p90 beats 1.5 x 2 s
  });

  test('a board that never had a healthy fetch is never below the ATS first-poll default, whatever the history says', () => {
    expect(estimateBoardCost(history('greenhouse', 50, 3_000, 4_000), 'greenhouse', DEFAULT_COSTS, { firstPoll: true })).toBe(753_000);
    expect(estimateBoardCost(history('greenhouse', 50, 90_000, 200_000), 'greenhouse', DEFAULT_COSTS, { firstPoll: true })).toBe(753_000);
    expect(estimateBoardCost(history('greenhouse', 50, 90_000, 900_000), 'greenhouse', DEFAULT_COSTS, { firstPoll: true })).toBe(900_000);
  });

  test('NEVER below the ATS\'s repeat-poll default, whatever the history says (D15b-1): quick failures do not make a board look cheap', () => {
    expect(estimateBoardCost(history('greenhouse', 50, 3_000, 4_000), 'greenhouse')).toBe(7_000);
    expect(estimateBoardCost(history('workday', 50, 10_000, 20_000), 'workday')).toBe(159_000);
    expect(estimateBoardCost(history('lever', 50, 1, 2), 'lever')).toBe(2_000);
    expect(estimateBoardCost(history('greenhouse', 50, 9_000, 20_000), 'greenhouse')).toBe(20_000); // above the default the history wins
  });

  test('an unknown ATS uses the fallback row, a prototype name is not a row, and the floor is MIN_BOARD_COST_MS', () => {
    expect(estimateBoardCost(NO_HISTORY, 'brand-new')).toBe(FALLBACK_COST.repeatPollMs);
    expect(estimateBoardCost(NO_HISTORY, 'constructor')).toBe(FALLBACK_COST.repeatPollMs);
    expect(MIN_BOARD_COST_MS).toBe(500);
    expect(estimateBoardCost(NO_HISTORY, 'lever', { ...DEFAULT_COSTS, table: { lever: { firstPollMs: 1, repeatPollMs: 1, hostModel: 'private' } } })).toBe(MIN_BOARD_COST_MS);
  });
});

describe('makespanMs: the shard\'s workers and the host limits', () => {
  const model = { workers: 4, shardCount: 4 };

  test('nothing takes no time; one board takes its cost', () => {
    expect(makespanMs([], model)).toBe(0);
    expect(makespanMs([board(1, 'recruitee', 5_000)], model)).toBe(5_000);
  });

  test('private hosts run in parallel on the workers: 8 boards of 10 s on 4 workers take 20 s; on 1 worker 80 s', () => {
    const boards = Array.from({ length: 8 }, (_, index) => board(index + 1, 'recruitee', 10_000));
    expect(makespanMs(boards, model)).toBe(20_000);
    expect(makespanMs(boards, { workers: 1, shardCount: 4 })).toBe(80_000);
  });

  test('the pool takes the next board on the first free worker: one long board beside short ones', () => {
    const boards = [board(1, 'recruitee', 100_000), ...Array.from({ length: 9 }, (_, index) => board(index + 2, 'recruitee', 10_000))];
    expect(makespanMs(boards, model)).toBe(100_000); // the other three workers take nine boards of 10 s in 30 s
  });

  test('a shared host: with 4 shards one shard counts on ONE of the 4 permits, so its boards on the host run one after the other', () => {
    const boards = Array.from({ length: 4 }, (_, index) => board(index + 1, 'lever', 10_000, 'api.lever.co'));
    expect(makespanMs(boards, { workers: 4, shardCount: 4 })).toBe(40_000);
    expect(makespanMs(boards, { workers: 4, shardCount: 1 })).toBe(10_000); // alone, the shard has the 4 permits
    expect(makespanMs(boards, { workers: 4, shardCount: 2 })).toBe(20_000); // two permits
  });

  test('more shards than permits: every request on a shared host is slower in the same proportion', () => {
    const boards = [board(1, 'lever', 10_000, 'api.lever.co')];
    expect(makespanMs(boards, { workers: 4, shardCount: 8 })).toBe(20_000);
    expect(makespanMs(boards, { workers: 4, shardCount: 4 })).toBe(10_000);
  });

  test('a serial host (Workday): two boards of one tenant run one after the other, two tenants side by side', () => {
    const one = [board(1, 'workday', 60_000, 'a.wd3.myworkdayjobs.com'), board(2, 'workday', 60_000, 'a.wd3.myworkdayjobs.com')];
    expect(makespanMs(one, model)).toBe(120_000);
    const two = [board(1, 'workday', 60_000, 'a.wd3.myworkdayjobs.com'), board(2, 'workday', 60_000, 'b.wd3.myworkdayjobs.com')];
    expect(makespanMs(two, model)).toBe(60_000);
  });
});

describe('planWave: the boards of one wave, from the most overdue first', () => {
  const base = { workers: 4, shardCount: 4, budgetMs: 15 * MINUTE, maxBoards: 60 };

  test('cheap boards take 60 % of the budget that is left: 4 workers, 10 s boards, 15 minutes left', () => {
    const boards = Array.from({ length: 300 }, (_, index) => board(index + 1, 'recruitee', 10_000));
    const plan = planWave(boards, { ...base, remainingMs: 15 * MINUTE });
    // 60 % of 900 s is 540 s, which holds 216 boards on 4 workers: the cap of 60 boards stops it first
    expect(plan.admitted).toHaveLength(60);
    expect(plan.estimatedMs).toBe(150_000);
    const small = planWave(boards, { ...base, remainingMs: 15 * MINUTE, maxBoards: 1_000 });
    expect(small.estimatedMs).toBeLessThanOrEqual(0.6 * 15 * MINUTE);
    expect(small.admitted).toHaveLength(216); // 4 workers x 540 s / 10 s
  });

  test('the wave is always a PREFIX of the order: the claim takes the head of the due order', () => {
    const boards = [board(1, 'recruitee', 10_000), board(2, 'recruitee', 500_000), board(3, 'recruitee', 1_000)];
    const plan = planWave(boards, { ...base, remainingMs: 5 * MINUTE });
    expect(plan.admitted.map((b) => b.id)).toEqual([1]); // board 2 does not fit 270 s; board 3 is NOT taken ahead of it
  });

  test('a dear board that fits the limit is admitted, and the cheap ones go beside it on the other workers', () => {
    const boards = [board(1, 'workday', 677_000, 'a.wd3.myworkdayjobs.com'), ...Array.from({ length: 30 }, (_, index) => board(index + 2, 'recruitee', 10_000))];
    const plan = planWave(boards, { ...base, remainingMs: 15 * MINUTE });
    expect(plan.admitted[0]?.id).toBe(1);
    expect(plan.admitted.length).toBeGreaterThan(20);
    expect(plan.estimatedMs).toBeLessThanOrEqual(15 * MINUTE - 30_000);
  });

  test('the head that does not fit means nothing fits: an empty wave, the boards stay due', () => {
    const plan = planWave([board(1, 'workday', 677_000, 'a.wd3.myworkdayjobs.com')], { ...base, remainingMs: 5 * MINUTE });
    expect(plan.admitted).toEqual([]);
    expect(plan.estimatedMs).toBe(0);
  });

  test('a board dearer than the whole budget is capped at 90 % of it, so it is admitted first in a fresh run and never blocks the order', () => {
    const plan = planWave([board(1, 'workday', 5_000_000, 'a.wd3.myworkdayjobs.com')], { ...base, remainingMs: 15 * MINUTE });
    expect(plan.admitted).toHaveLength(1);
    expect(plan.admitted[0]?.costMs).toBe(MAX_BOARD_COST_FRACTION * 15 * MINUTE);
  });

  test('little time left: one cheap board still fits when the budget left minus the safety holds it', () => {
    const boards = [board(1, 'recruitee', 20_000)];
    expect(planWave(boards, { ...base, remainingMs: 49_000 }).admitted).toHaveLength(0);
    expect(planWave(boards, { ...base, remainingMs: 51_000 }).admitted).toHaveLength(1);
  });

  test('the per-wave cap (the claim policy\'s maxBoards) is a hard bound', () => {
    const boards = Array.from({ length: 10 }, (_, index) => board(index + 1, 'recruitee', 1_000));
    expect(planWave(boards, { ...base, remainingMs: 15 * MINUTE, maxBoards: 3 }).admitted).toHaveLength(3);
  });
});

describe('planShards', () => {
  const budgetMs = 15 * MINUTE;
  const world = (count: number, costMs: number, ats = 'recruitee'): PlannedBoard[] => Array.from({ length: count }, (_, index) => board(index + 1, ats, costMs));

  test('no due board: the architecture default of 4', () => {
    expect(planShards({ boards: [], budgetMs, workers: 4 })).toEqual({ shardCount: DEFAULT_SHARD_COUNT, matrix: [0, 1, 2, 3], overflow: false, worstLatenessHours: 0, limitedBy: null, shardMs: [0, 0, 0, 0] });
  });

  test('a light world fits ONE shard', () => {
    const plan = planShards({ boards: world(100, 2_000), budgetMs, workers: 4 });
    expect(plan).toMatchObject({ shardCount: 1, matrix: [0], overflow: false, worstLatenessHours: 0 });
  });

  test('the smallest N whose busiest shard fits 80 % of the budget', () => {
    // 4 workers: a shard of k boards of 100 s takes ceil(k / 4) x 100 s; 80 % of 900 s is 720 s, so a shard holds at most 28 boards
    const boards = world(100, 100_000);
    const plan = planShards({ boards, budgetMs, workers: 4 });
    expect(plan.overflow).toBe(false);
    expect(Math.max(...plan.shardMs)).toBeLessThanOrEqual(0.8 * budgetMs);
    expect(plan.shardCount).toBeGreaterThan(1);
    const smaller = planShards({ boards, budgetMs, workers: 4, maxShards: plan.shardCount - 1 });
    expect(smaller.overflow).toBe(true); // N - 1 does not fit: the answer is the smallest
    expect(plan.matrix).toEqual(Array.from({ length: plan.shardCount }, (_, index) => index));
  });

  test('the assignment is the claim\'s own hash: boards[i] is in shard shardOf(id, N)', () => {
    const boards = world(200, 1_000);
    for (const count of [1, 3, 4, 7]) {
      const shards = assignShards(boards, count);
      expect(shards.reduce((sum, shard) => sum + shard.length, 0)).toBe(200);
      shards.forEach((shard, index) => shard.forEach((b) => expect(shardOf(b.id, count)).toBe(index)));
    }
  });

  test('no count fits and more shards still help (private hosts): the plan says so (`limitedBy: budget`), flags the overflow and estimates the lateness of the worst board', () => {
    const plan = planShards({ boards: world(2_000, 100_000), budgetMs, workers: 4 });
    expect(plan.shardCount).toBeGreaterThanOrEqual(7);
    expect(plan.overflow).toBe(true);
    expect(plan.limitedBy).toBe('budget');
    // the busiest of the 8 shards holds about 250 boards: 63 x 100 s = 6,250 s, 7.2 runs of 870 s: 7 cycles of 2 h waiting
    expect(plan.worstLatenessHours).toBeGreaterThan(8);
    expect(plan.worstLatenessHours % 2).toBe(0);
  });

  test('D15b-4: on a SHARED host more shards add nothing, and the plan says so instead of answering 8: 600 Lever boards of 10 s need the 4 permits of one host', () => {
    const boards = Array.from({ length: 600 }, (_, index) => board(index + 1, 'lever', 10_000, 'api.lever.co'));
    const plan = planShards({ boards, budgetMs, workers: 4 });
    expect(plan.limitedBy).toBe('shared_host_permits');
    expect(plan.shardCount).toBeLessThanOrEqual(4); // the 4 permits are the limit: a fifth shard buys nothing
    expect(plan.shardCount).toBeLessThan(MAX_SHARDS);
    expect(plan.overflow).toBe(true);
    expect(plan.worstLatenessHours).toBeGreaterThan(0);
    // without the shared host the same boards would fit: that is how the plan knows it is the host and not the budget
    const privateBoards = boards.map((one) => ({ ...one, ats: 'recruitee', host: `h${one.id}.example` }));
    expect(planShards({ boards: privateBoards, budgetMs, workers: 4 })).toMatchObject({ overflow: false, limitedBy: null });
  });

  test('overflow and a lateness of 0 never go together; a plan that does not fit 80 % but fits one run is not an overflow', () => {
    for (const [count, cost] of [[10, 500_000], [40, 300_000], [200, 100_000], [800, 40_000], [3_000, 20_000], [60, 800_000]] as const) {
      for (const ats of ['recruitee', 'lever', 'workday']) {
        const plan = planShards({ boards: Array.from({ length: count }, (_, index) => board(index + 1, ats, cost, ats === 'recruitee' ? `h${index}.example` : `${ats}.example`)), budgetMs, workers: 4 });
        expect(plan.overflow && plan.worstLatenessHours === 0, `${count} x ${cost} ${ats}`).toBe(false);
        if (!plan.overflow) expect(plan.worstLatenessHours).toBe(0);
        if (plan.limitedBy === null) expect(plan.overflow).toBe(false);
      }
    }
    // between 80 % of the budget and one full run: not an overflow, but limited
    const tight = planShards({ boards: [board(1, 'recruitee', 800_000)], budgetMs, workers: 4 });
    expect(tight).toMatchObject({ shardCount: 1, overflow: false, worstLatenessHours: 0, limitedBy: 'budget' });
  });

  test('the shards take their boards in the claim\'s class order: a candidate heavy poll after the active boards, the dearest first inside a class', () => {
    // 2 workers: the two active boards (rank 0) go first, one on each worker, and the 700 s candidate (rank 2) starts after them: 800 s. LPT alone would start it first and say 700 s.
    const boards = [{ ...board(1, 'recruitee', 700_000), rank: 2 }, { ...board(2, 'recruitee', 100_000), rank: 0 }, { ...board(3, 'recruitee', 100_000), rank: 0 }];
    expect(planShards({ boards, budgetMs, workers: 2, maxShards: 1 }).shardMs).toEqual([800_000]);
    expect(planShards({ boards: boards.map((one) => ({ ...one, rank: 0 })), budgetMs, workers: 2, maxShards: 1 }).shardMs).toEqual([700_000]);
  });

  test('a Workday board dearer than the shard\'s share cannot be split: one tenant\'s boards stay in a shard and serialise', () => {
    const boards = [board(1, 'workday', 600_000, 'a.wd3.myworkdayjobs.com'), board(2, 'workday', 600_000, 'a.wd3.myworkdayjobs.com')];
    const plan = planShards({ boards, budgetMs, workers: 4 });
    // two boards of one host in ONE shard take 1,200 s (does not fit 720 s); in two shards each takes 600 s
    expect(plan.shardCount).toBeGreaterThanOrEqual(2);
    expect(plan.overflow).toBe(false);
  });
});
