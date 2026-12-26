// Row D15b (A): the cost model, the schedule model and the shard plan. Pure tables: no database, no clock, no network.
import { describe, expect, test } from 'vitest';
import { ADAPTER_ROWS } from '../registry.ts';
import { MAX_DETAILS_PER_RUN, MIN_REQUEST_GAP_MS } from '../../adapters/workday/adapter.ts';
import { WORKDAY_MAX_PAGES, WORKDAY_MAX_RERUNS, WORKDAY_MAX_TOTAL, WORKDAY_PAGE_SIZE } from '../../adapters/workday/paging.ts';
import { DEFAULT_ETIQUETTE } from '../../etiquette/policy.ts';
import { shardOf } from '../../claim/shard.ts';
import { ASSUMED_REQUEST_MS, BAMBOOHR_GAP_MS, DEFAULT_COST_TABLE, DEFAULT_SHARD_COUNT, FALLBACK_COST, MAX_BOARD_COST_FRACTION, MAX_SHARDS, MIN_BOARD_COST_MS, MIN_SHARDS_WHILE_OVERFLOW, MIN_USEFUL_SLICE_MS, PERMITS_PER_HOST, PROCESSING_OVERHEAD_MS, SKIP_AHEAD_WINDOW, WORKDAY_GAP_MS } from './constants.ts';
import { isIndexThenDetail } from '../testing/indexThenDetail.ts';
import { DETAIL_TIME_MARGIN_MS } from '../../adapters/workday/slice.ts';
import { MAX_PAGES as TEAMTAILOR_MAX_PAGES } from '../../adapters/teamtailor/adapter.ts';
import { ASSUMED_DETAIL_REQUEST_MS as WORKABLE_DETAIL_MS, MAX_DETAILS_PER_RUN as WORKABLE_MAX_DETAILS } from '../../adapters/workable/adapter.ts';
import { MAX_DETAILS_PER_RUN as BAMBOOHR_MAX_DETAILS, MIN_REQUEST_GAP_MS as BAMBOOHR_REQUEST_GAP_MS } from '../../adapters/bamboohr/adapter.ts';
import { DETAIL_TIME_MARGIN_MS as GREENHOUSE_MARGIN_MS } from '../../adapters/greenhouse/adapter.ts';
import { SLICE_GRACE_MS } from '../constants.ts';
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

  test('Workable prices its first poll at the adapter\'s own worst case (D26a): robots + list + 100 details at the assumed 1 s each; a re-stamp costs the same; a repeat is the list and about 5 details', () => {
    expect(WORKABLE_MAX_DETAILS).toBe(100);
    expect(WORKABLE_DETAIL_MS).toBe(ASSUMED_REQUEST_MS);
    const worst = (1 + 1 + WORKABLE_MAX_DETAILS) * WORKABLE_DETAIL_MS + PROCESSING_OVERHEAD_MS;
    expect(DEFAULT_COST_TABLE.workable).toEqual({ firstPollMs: worst, repeatPollMs: (1 + 5) * ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS, restampPollMs: worst, hostModel: 'shared' });
    expect(worst).toBe(103_000);
    // the cap is what the planner's minimum slice always holds: a never-fetched Workable board is never cut by the slice end
    expect(Math.floor((MIN_USEFUL_SLICE_MS - DETAIL_TIME_MARGIN_MS) / WORKABLE_DETAIL_MS)).toBeGreaterThanOrEqual(WORKABLE_MAX_DETAILS);
  });

  test('Teamtailor prices its first poll at the adapter\'s own worst case (D26b): robots + MAX_PAGES (30 requests: pages and the confirming one) at the assumed 1 s; a repeat is 3 pages + the confirming request; no re-stamp; one private host per company', () => {
    expect(TEAMTAILOR_MAX_PAGES).toBe(30);
    const worst = (1 + TEAMTAILOR_MAX_PAGES) * ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS;
    expect(DEFAULT_COST_TABLE.teamtailor).toEqual({ firstPollMs: worst, repeatPollMs: (3 + 1) * ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS, hostModel: 'private' });
    expect(DEFAULT_COST_TABLE.teamtailor?.restampPollMs).toBeUndefined();
    expect(worst).toBe(32_000);
    // far below what a wave may hold for one board, and below the first poll of a Workable board
    expect(worst).toBeLessThan(DEFAULT_COST_TABLE.workable.firstPollMs);
  });

  test('BambooHR prices its first poll at the adapter\'s own worst case (D28b): robots + list + 75 details at the adapter\'s 2 s gap; a re-stamp costs the same; a repeat is the list and about 5 details; one private host per company', () => {
    expect(BAMBOOHR_MAX_DETAILS).toBe(75);
    expect(BAMBOOHR_GAP_MS).toBe(BAMBOOHR_REQUEST_GAP_MS);
    expect(BAMBOOHR_GAP_MS).toBe(2_000);
    const worst = (1 + 1 + BAMBOOHR_MAX_DETAILS) * BAMBOOHR_REQUEST_GAP_MS + PROCESSING_OVERHEAD_MS;
    expect(DEFAULT_COST_TABLE.bamboohr).toEqual({ firstPollMs: worst, repeatPollMs: (1 + 5) * BAMBOOHR_REQUEST_GAP_MS + PROCESSING_OVERHEAD_MS, restampPollMs: worst, hostModel: 'private' });
    expect(worst).toBe(155_000);
    expect(DEFAULT_COST_TABLE.bamboohr?.list).toBeUndefined(); // the list is ONE request: the minimum slice is MIN_USEFUL_SLICE_MS alone
    // the cap is what the planner's minimum slice always holds, after the robots.txt read and the list: a never-fetched BambooHR board is never cut by the slice end
    expect(Math.floor((MIN_USEFUL_SLICE_MS - DETAIL_TIME_MARGIN_MS - 2 * BAMBOOHR_REQUEST_GAP_MS) / BAMBOOHR_REQUEST_GAP_MS)).toBeGreaterThanOrEqual(BAMBOOHR_MAX_DETAILS);
    expect(Math.floor((MIN_USEFUL_SLICE_MS - DETAIL_TIME_MARGIN_MS) / BAMBOOHR_REQUEST_GAP_MS)).toBe(80);
  });

  test('Pinpoint prices one request a poll (D28a): robots + the feed first, the feed alone after; the same numbers as the other single-request feeds; no re-stamp; one private host per company', () => {
    expect(DEFAULT_COST_TABLE.pinpoint).toEqual({ firstPollMs: 2 * ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS, repeatPollMs: ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS, hostModel: 'private' });
    expect(DEFAULT_COST_TABLE.pinpoint?.restampPollMs).toBeUndefined();
    expect(DEFAULT_COST_TABLE.pinpoint).toEqual(DEFAULT_COST_TABLE.recruitee);
    expect(DEFAULT_COST_TABLE.pinpoint?.firstPollMs).toBe(3_000);
  });

  test('Breezy prices one request a poll (D28c): robots + the list first, the list alone after; the same numbers as the other single-request feeds; no re-stamp; one private host per company', () => {
    expect(DEFAULT_COST_TABLE.breezy).toEqual({ firstPollMs: 2 * ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS, repeatPollMs: 2_000, hostModel: 'private' });
    expect(DEFAULT_COST_TABLE.breezy).toEqual({ firstPollMs: 3_000, repeatPollMs: 2_000, hostModel: 'private' });
    expect(DEFAULT_COST_TABLE.breezy?.restampPollMs).toBeUndefined();
    expect(DEFAULT_COST_TABLE.breezy).toEqual(DEFAULT_COST_TABLE.pinpoint);
    expect(DEFAULT_COST_TABLE.breezy).toEqual(DEFAULT_COST_TABLE.recruitee);
    expect(DEFAULT_COST_TABLE.breezy?.firstPollMs).toBe(3_000);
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

  test('D15c: a board that does not fit no longer ends the wave: the cheap boards of ITS OWN CLASS behind it are admitted, and it stays due (its place is kept: it is held, not run)', () => {
    const boards = [board(1, 'recruitee', 10_000), board(2, 'recruitee', 500_000), board(3, 'recruitee', 1_000)];
    const plan = planWave(boards, { ...base, remainingMs: 5 * MINUTE });
    expect(plan.admitted.map((b) => b.id)).toEqual([1, 3]); // board 2 does not fit 270 s: board 3, of the same class, goes past it
    expect(plan.claimCount).toBe(3); // the claim takes the PREFIX of 3: board 2 is inside it and is HELD
    // the D15b rule is still there behind the switch (the simulation compares with it): the longest prefix
    const old = planWave(boards, { ...base, remainingMs: 5 * MINUTE, skipAheadWindow: 0, minSliceMs: Number.POSITIVE_INFINITY });
    expect(old.admitted.map((b) => b.id)).toEqual([1]);
    expect(old.claimCount).toBe(1);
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

describe('planWave, D15c: skip ahead over a bounded window and admit a never-fetched index-then-detail board with the time that is left', () => {
  const base = { workers: 4, shardCount: 4, budgetMs: 15 * MINUTE, maxBoards: 60, isIndexThenDetail };
  const ranked = (id: number, ats: string, costMs: number, rank: number, extra: Partial<PlannedBoard> = {}): PlannedBoard => ({ ...board(id, ats, costMs), rank, ...extra });
  const candidate = (id: number, ats: string, costMs: number, host = `${ats}-${id}.example`): PlannedBoard => ({ ...board(id, ats, costMs, host), rank: 2, neverHealthy: true });

  test('STARVATION: a dear ACTIVE board at the head that does not fit is NOT overtaken by a candidate; a dear CANDIDATE at the head does not block the cheap candidates behind it', () => {
    // 5 minutes left: the dear active board (500 s) does not fit 270 s. The cheap candidates behind it must wait: it goes first in the next run (a fresh budget holds it).
    const activeHead = [ranked(1, 'recruitee', 500_000, 0), ranked(2, 'recruitee', 1_000, 2), ranked(3, 'recruitee', 1_000, 2)];
    expect(planWave(activeHead, { ...base, remainingMs: 5 * MINUTE }).admitted).toEqual([]);
    // a cheap board of its own class behind it may go past it
    const sameClass = [ranked(1, 'recruitee', 500_000, 0), ranked(2, 'recruitee', 1_000, 0), ranked(3, 'recruitee', 1_000, 2)];
    expect(planWave(sameClass, { ...base, remainingMs: 5 * MINUTE }).admitted.map((b) => b.id)).toEqual([2]);
    // a dear CANDIDATE (not an index-then-detail one, so no slice) does not block the cheap candidates behind it
    const candidateHead = [ranked(1, 'recruitee', 500_000, 2), ranked(2, 'recruitee', 1_000, 2), ranked(3, 'recruitee', 1_000, 2)];
    const plan = planWave(candidateHead, { ...base, remainingMs: 5 * MINUTE });
    expect(plan.admitted.map((b) => b.id)).toEqual([2, 3]);
    expect(plan.claimCount).toBe(3);
    // and in a FRESH run the dear head fits (capped at 90 % of the budget): no board starves
    expect(planWave(activeHead, { ...base, remainingMs: 15 * MINUTE }).admitted[0]?.id).toBe(1);
  });

  test('a never-fetched index-then-detail board that is not admitted blocks nobody, whatever its class; a dear board of another kind in a lower class still blocks the classes after it', () => {
    const itdWatching = [{ ...ranked(1, 'greenhouse', 753_000, 1), neverHealthy: true }, ranked(2, 'recruitee', 1_000, 2)];
    expect(planWave(itdWatching, { ...base, remainingMs: 100_000 }).admitted.map((b) => b.id)).toEqual([2]); // 70 s of limit: below the minimum slice
    const dearWatching = [ranked(1, 'recruitee', 753_000, 1), ranked(2, 'recruitee', 1_000, 2)];
    expect(planWave(dearWatching, { ...base, remainingMs: 100_000 }).admitted).toEqual([]);
  });

  test('the window is bounded: after the first board that does not fit, only SKIP_AHEAD_WINDOW boards are looked at', () => {
    expect(SKIP_AHEAD_WINDOW).toBe(25);
    const boards = [ranked(1, 'recruitee', 500_000, 0), ...Array.from({ length: 40 }, (_, index) => ranked(index + 2, 'recruitee', 1_000, 0))];
    const plan = planWave(boards, { ...base, remainingMs: 5 * MINUTE });
    expect(plan.admitted.map((b) => b.id)).toEqual(Array.from({ length: 25 }, (_, index) => index + 2));
    expect(plan.claimCount).toBe(26);
    expect(planWave(boards, { ...base, remainingMs: 5 * MINUTE, skipAheadWindow: 3 }).admitted).toHaveLength(3);
  });

  test('the registry flag decides what is index-then-detail: Greenhouse and Workday, never a retyped list', () => {
    expect(['greenhouse', 'workday'].map(isIndexThenDetail)).toEqual([true, true]);
    expect(['lever', 'ashby', 'recruitee', 'personio', 'nobody'].map(isIndexThenDetail)).toEqual([false, false, false, false, false]);
    // a never-fetched Lever board that does not fit is NOT sliced: one request returns everything, there is nothing to stop politely
    const lever: PlannedBoard = { ...candidate(1, 'lever', 600_000, 'api.lever.co') };
    expect(planWave([lever], { ...base, remainingMs: 5 * MINUTE }).admitted).toEqual([]);
  });

  test('SLICE: a never-fetched Greenhouse board that does not fit its 753 s is admitted with the time that is left, priced at that time, once the minimum slice is there', () => {
    const gh = candidate(1, 'greenhouse', 753_000, 'boards-api.greenhouse.io');
    const at = (remainingMs: number) => planWave([gh], { ...base, remainingMs });
    // 3.5 minutes left: the limit is 210 s - 30 s = 180 s = exactly the minimum slice
    const plan = at(3.5 * MINUTE);
    expect(plan.admitted).toHaveLength(1);
    expect(plan.admitted[0]?.costMs).toBe(180_000);
    expect(plan.slicedIds).toEqual([1]);
    expect(plan.sliceEndMs).toBe(180_000);
    expect(plan.estimatedMs).toBe(180_000);
    expect(plan.estimatedMs).toBeLessThanOrEqual(plan.limitMs);
    // one second less: not admitted
    expect(at(3.5 * MINUTE - 1_000).admitted).toEqual([]);
    // 10 minutes left: priced at the time left (570 s), below its 753 s estimate
    expect(at(10 * MINUTE).admitted[0]?.costMs).toBe(10 * MINUTE - 30_000);
    // a fresh run: it fits at its full price (753 s of 870 s), so it is NOT a slice
    const fresh = at(15 * MINUTE);
    expect(fresh.admitted[0]?.costMs).toBe(753_000);
    expect(fresh.slicedIds).toEqual([]);
    // a Greenhouse board with a history (healthy before) keeps the old rule: it fits or it waits
    expect(planWave([{ ...gh, neverHealthy: false }], { ...base, remainingMs: 5 * MINUTE }).admitted).toEqual([]);
    // the rule is switched off with the minimum at infinity (the D15b behaviour the simulation compares with)
    expect(planWave([gh], { ...base, remainingMs: 5 * MINUTE, minSliceMs: Number.POSITIVE_INFINITY }).admitted).toEqual([]);
  });

  test('SLICE: the slice is placed AFTER the boards at full price and ends with THEIR wave: it takes no worker slot from a board the wave could finish and never makes the wave longer', () => {
    const gh = candidate(1, 'greenhouse', 753_000, 'boards-api.greenhouse.io');
    // three 10-minute Workday active boards (three tenants) and one 100 s board, 12 minutes left: the fourth worker is free from 100 s. The candidate does not fit at its full price there (100 + 753 s is more than the
    // 12 minutes less the safety margin that the wave may take), so it rides that worker as a SLICE, priced at the time until the wave of the others ends (600 - 100 s), and the wave is no longer than it was.
    const wd = (id: number): PlannedBoard => ranked(id, 'workday', 600_000, 0, { host: `t${id}.wd3.myworkdayjobs.com` });
    const plan = planWave([wd(2), wd(3), wd(4), ranked(5, 'recruitee', 100_000, 0), gh], { ...base, remainingMs: 12 * MINUTE });
    expect(plan.admitted.map((b) => b.id)).toEqual([2, 3, 4, 5, 1]);
    expect(plan.slicedIds).toEqual([1]);
    expect(plan.admitted[4]?.costMs).toBe(500_000);
    expect(plan.sliceEndMs).toBe(600_000);
    expect(plan.estimatedMs).toBe(600_000);
    // first in the due order it starts at 0 and fits at its full price: it is not a slice
    const first = planWave([gh, wd(2)], { ...base, remainingMs: 15 * MINUTE });
    expect(first.admitted.map((b) => b.id)).toEqual([1, 2]);
    expect(first.slicedIds).toEqual([]);
    // behind enough cheap boards to keep every worker busy until the end of the wave there is NO room for a slice: they finish first, the next wave decides
    const busy = [...Array.from({ length: 8 }, (_, index) => ranked(index + 10, 'recruitee', 100_000, 0)), { ...gh, id: 1 }];
    const busyPlan = planWave(busy, { ...base, remainingMs: 15 * MINUTE });
    expect(busyPlan.slicedIds).toEqual([]);
    expect(busyPlan.admitted).toHaveLength(8);
    // a wave with NO board at full price: the slice runs until the limit (the budget left minus the safety)
    const alone = planWave([candidate(1, 'greenhouse', 753_000, 'boards-api.greenhouse.io'), candidate(2, 'greenhouse', 753_000, 'boards-api.greenhouse.io')], { ...base, remainingMs: 8 * MINUTE });
    expect(alone.admitted.map((b) => b.id)).toEqual([1]); // ONE Greenhouse board at a time per shard (the shared host's permit, 4 shards): the second would start at the limit
    expect(alone.sliceEndMs).toBe(8 * MINUTE - 30_000);
  });

  test('SLICE: the shared host is in the price: with 8 shards a Greenhouse request takes twice as long, so the same time holds half the work and the board ends AT the end of its slice, not after it', () => {
    const gh = candidate(1, 'greenhouse', 753_000, 'boards-api.greenhouse.io');
    const plan = planWave([gh], { ...base, shardCount: 8, remainingMs: 10 * MINUTE });
    expect(plan.admitted[0]?.costMs).toBe((10 * MINUTE - 30_000) / 2);
    expect(plan.estimatedMs).toBe(10 * MINUTE - 30_000);
  });

  test('a slice and a held board together: the claim takes the prefix up to the last admitted board', () => {
    const boards = [candidate(1, 'recruitee', 700_000), candidate(2, 'greenhouse', 753_000, 'boards-api.greenhouse.io'), candidate(3, 'recruitee', 700_000)];
    const plan = planWave(boards, { ...base, remainingMs: 8 * MINUTE });
    expect(plan.admitted.map((b) => b.id)).toEqual([2]);
    expect(plan.claimCount).toBe(2); // board 1 is held, board 3 is beyond the claim
  });

  test('D15c-2: a DEAR board that fits the limit is admitted even when cheap boards in front of it start first (the wave may take as long as the END of its dearest board), so it is not passed over and held', () => {
    // 4 workers: four cheap boards start at 0 on the four workers, the 660 s Workday board starts at 2 s on the first free one and ends at 662 s: under the old bound (its cost, 660 s) it never fitted
    const boards = [...[1, 2, 3, 4].map((id) => ranked(id, 'lever', 2_000, 0, { host: 'api.lever.co' })), ranked(5, 'workday', 660_000, 0, { host: 'a.wd3.myworkdayjobs.com' }), ...[6, 7, 8, 9].map((id) => ranked(id, 'lever', 2_000, 0, { host: 'api.lever.co' }))];
    const plan = planWave(boards, { ...base, remainingMs: 15 * MINUTE });
    expect(plan.admitted.map((one) => one.id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(plan.claimCount).toBe(9); // nothing is held
    expect(plan.estimatedMs).toBeLessThanOrEqual(plan.limitMs);
    // and a dear board whose END would pass the limit is still not admitted
    expect(planWave(boards, { ...base, remainingMs: 11 * MINUTE }).admitted.map((one) => one.id)).not.toContain(5);
  });

  test('D15c-2: held boards are offered again at the head of the next wave: a dear ACTIVE board that still does not fit keeps every board of a lower class out, and the one that now fits goes first', () => {
    const dear = ranked(5, 'workday', 660_000, 0, { host: 'a.wd3.myworkdayjobs.com' });
    const cheapActive = ranked(6, 'lever', 2_000, 0, { host: 'api.lever.co' });
    const cheapCandidate = ranked(21, 'lever', 2_000, 2, { host: 'api.lever.co' });
    // 5 minutes left: the dear board does not fit; the cheap active of its class goes on, the candidate does not
    const later = planWave([dear, cheapActive, cheapCandidate], { ...base, remainingMs: 5 * MINUTE });
    expect(later.admitted.map((one) => one.id)).toEqual([6]);
    // the held board comes back in front of the next peek: with the time it needs it is admitted FIRST, then the candidate behind it
    const fresh = planWave([dear, cheapCandidate], { ...base, remainingMs: 15 * MINUTE });
    expect(fresh.admitted.map((one) => one.id)).toEqual([5, 21]);
  });

  test('D15c-1: the grace of a request in flight at the end of a slice is the adapters\' own polite-stop margin', () => {
    expect(SLICE_GRACE_MS).toBe(DETAIL_TIME_MARGIN_MS);
    expect(SLICE_GRACE_MS).toBe(GREENHOUSE_MARGIN_MS);
  });

  test('the minimum slice is derived from the adapters: the list and the polite-stop margin of a typical Workday tenant, and the 2 requests and the margin of Greenhouse, leave a useful number of details', () => {
    expect(MIN_USEFUL_SLICE_MS).toBe(3 * MINUTE);
    // Workday, the seeded tenant of 727 postings: the robots read and 37 list pages, 2 s apart, then the 20 s margin; the rest is details at 2 s
    const workdayList = (1 + Math.ceil(727 / 20)) * WORKDAY_GAP_MS;
    expect(Math.floor((MIN_USEFUL_SLICE_MS - workdayList - DETAIL_TIME_MARGIN_MS) / WORKDAY_GAP_MS)).toBeGreaterThanOrEqual(40);
    // Greenhouse: the robots read and the index, the margin and the overhead; the rest is details at the assumed second a request
    const greenhouseList = 2 * ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS;
    expect(Math.floor((MIN_USEFUL_SLICE_MS - greenhouseList - DETAIL_TIME_MARGIN_MS) / ASSUMED_REQUEST_MS)).toBeGreaterThanOrEqual(150);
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

  test('D15c (backlog 245 a): while the plan overflows it never answers fewer than 4 shards (the table), and never more than maxShards', () => {
    expect(MIN_SHARDS_WHILE_OVERFLOW).toBe(4);
    // a shared host: 1 shard and 4 shards reach the same busiest shard (the permits are the limit), so the plan used to answer ONE shard with a backlog
    const lever = (count: number): PlannedBoard[] => Array.from({ length: count }, (_, index) => board(index + 1, 'lever', 10_000, 'api.lever.co'));
    const rows = [
      { boards: lever(2_000), expectShards: 4, overflow: true },
      { boards: lever(600), expectShards: 4, overflow: true },
      { boards: lever(300), expectShards: 1, overflow: false }, // fits one run: no backlog, no lift
      { boards: world(5, 1_000_000, 'lever'), expectShards: 4, overflow: true },
    ];
    for (const row of rows) {
      const plan = planShards({ boards: row.boards, budgetMs, workers: 4 });
      expect(plan.overflow, `${row.boards.length} boards`).toBe(row.overflow);
      expect(plan.shardCount, `${row.boards.length} boards`).toBe(row.expectShards);
      expect(plan.matrix).toHaveLength(plan.shardCount);
      expect(plan.shardMs).toHaveLength(plan.shardCount);
      if (plan.overflow) expect(plan.worstLatenessHours).toBeGreaterThan(0);
      else expect(plan.worstLatenessHours).toBe(0);
    }
    // the answer never exceeds the caller's own bound
    expect(planShards({ boards: lever(2_000), budgetMs, workers: 4, maxShards: 2 }).shardCount).toBeLessThanOrEqual(2);
    // and a plan that overflows with MORE than 4 shards keeps its count
    expect(planShards({ boards: world(2_000, 100_000), budgetMs, workers: 4 }).shardCount).toBeGreaterThanOrEqual(7);
  });

  test('a Workday board dearer than the shard\'s share cannot be split: one tenant\'s boards stay in a shard and serialise', () => {
    const boards = [board(1, 'workday', 600_000, 'a.wd3.myworkdayjobs.com'), board(2, 'workday', 600_000, 'a.wd3.myworkdayjobs.com')];
    const plan = planShards({ boards, budgetMs, workers: 4 });
    // two boards of one host in ONE shard take 1,200 s (does not fit 720 s); in two shards each takes 600 s
    expect(plan.shardCount).toBeGreaterThanOrEqual(2);
    expect(plan.overflow).toBe(false);
  });
});
