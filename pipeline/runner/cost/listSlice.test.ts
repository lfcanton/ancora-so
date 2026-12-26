// Row D27d (backlog 248 i): the minimum slice of a never-fetched board whose LIST is a walk of many requests (Workday) is `max(MIN_USEFUL_SLICE_MS, its list time + 20 s)`, and a board whose minimum is longer than a whole shard
// budget is named, never an endless candidate that silently never runs. Pure tables: no database, no clock, no network. Greenhouse and every other ATS keep today's rule exactly (the D15c tests of `cost.test.ts` are untouched).
import { describe, expect, test } from 'vitest';
import { MIN_REQUEST_GAP_MS } from '../../adapters/workday/adapter.ts';
import { WORKDAY_MAX_PAGES, WORKDAY_MAX_TOTAL, WORKDAY_PAGE_SIZE } from '../../adapters/workday/paging.ts';
import { DETAIL_TIME_MARGIN_MS } from '../../adapters/workday/slice.ts';
import { DEFAULT_COST_TABLE, MIN_USEFUL_SLICE_MS, SLICE_LIST_MARGIN_MS, SLICE_NEVER_FITS, WAVE_SAFETY_MS, WORKDAY_GAP_MS } from './constants.ts';
import { DEFAULT_COSTS, defaultCostOf, estimateListMs } from './estimate.ts';
import { planWave, type PlannedBoard } from './schedule.ts';
import { isIndexThenDetail } from '../testing/indexThenDetail.ts';

const SECOND = 1_000;
const MINUTE = 60_000;
const base = { workers: 4, shardCount: 2, budgetMs: 15 * MINUTE, maxBoards: 60, isIndexThenDetail };

describe('the list phase is the adapter\'s own, in data', () => {
  test('the Workday list numbers equal the adapter\'s: the 2 s gap, the 20 a page, the largest total and the two walks of it', () => {
    const list = DEFAULT_COST_TABLE.workday?.list;
    expect(list).toEqual({ gapMs: MIN_REQUEST_GAP_MS, pageSize: WORKDAY_PAGE_SIZE, maxTotal: WORKDAY_MAX_TOTAL, maxPages: WORKDAY_MAX_PAGES });
    expect(WORKDAY_GAP_MS).toBe(MIN_REQUEST_GAP_MS);
  });

  test('the margin after the list is the adapters\' own polite-stop margin', () => {
    expect(SLICE_LIST_MARGIN_MS).toBe(DETAIL_TIME_MARGIN_MS);
  });

  test('only Workday has a list phase: Greenhouse (one index request), Workable, BambooHR (one list request), Lever and the rest have none', () => {
    for (const [ats, row] of Object.entries(DEFAULT_COST_TABLE)) expect(row.list !== undefined, ats).toBe(ats === 'workday');
    for (const ats of ['greenhouse', 'workable', 'lever', 'ashby', 'recruitee', 'personio', 'teamtailor', 'pinpoint', 'bamboohr', 'breezy', 'nobody']) expect(estimateListMs(ats, 727)).toBeNull();
  });
});

describe('estimateListMs: from a KNOWN total only: the robots read and the pages, 2 s apart', () => {
  const TABLE: readonly { readonly total: number; readonly pages: number; readonly listS: number }[] = [
    { total: 727, pages: 37, listS: 76 }, // the seeded tenant (Philips): 1 + 37 requests
    { total: 1, pages: 1, listS: 4 },
    { total: 0, pages: 0, listS: 2 }, // an empty list is the robots read and no page
    { total: 20, pages: 1, listS: 4 },
    { total: 21, pages: 2, listS: 6 },
    { total: 1_600, pages: 80, listS: 162 },
    { total: 2_000, pages: 100, listS: 202 }, // the largest total the adapter walks, one walk
    { total: 9_999, pages: 100, listS: 202 }, // a bigger total is capped (the adapter calls it a partial run)
  ];
  test.each(TABLE.map((row) => [`total ${row.total}`, row] as const))('%s', (_name, row) => {
    expect(estimateListMs('workday', row.total)).toBe(row.listS * SECOND);
    expect(row.listS).toBe((1 + row.pages) * 2);
  });

  test('NO known total (a never-fetched board: last_job_count null) says nothing: null, so the board keeps the general minimum exactly; so does a total that is not a number', () => {
    expect(estimateListMs('workday', null)).toBeNull();
    expect(estimateListMs('workday', Number.NaN)).toBeNull();
    expect(estimateListMs('workday', -3)).toBeNull();
  });

  test('the cost table\'s pessimistic first poll still holds its two walks (200 pages), which the planner no longer prices an unknown total from', () => {
    const first = defaultCostOf('workday', DEFAULT_COSTS).firstPollMs;
    expect(first).toBe((1 + WORKDAY_MAX_PAGES + 300) * MIN_REQUEST_GAP_MS + 1_000);
  });
});

describe('planWave: the minimum slice of a never-fetched board, per board', () => {
  const never = (id: number, ats: string, listMs: number | null, costMs = 810_000): PlannedBoard => ({
    id,
    ats,
    host: ats === 'workday' ? `t${id}.wd3.myworkdayjobs.com` : 'boards-api.greenhouse.io',
    costMs,
    rank: 2,
    neverHealthy: true,
    ...(listMs === null ? {} : { listMs }),
  });
  /** The least time left (to the second) at which the board is admitted as a SLICE, found by trying: the plan is the only judge. */
  const leastRemainingS = (board: PlannedBoard, input: Partial<Parameters<typeof planWave>[1]> = {}): number | null => {
    for (let seconds = 30; seconds <= 899; seconds += 1) {
      const plan = planWave([board], { ...base, remainingMs: seconds * SECOND, ...input });
      if (plan.slicedIds.includes(board.id)) return seconds;
    }
    return null;
  };

  // [what the board knows of its list, the slice it needs]: max(180 s, list + 20 s). The wave must have the slice PLUS the 30 s safety margin left.
  const TABLE: readonly { readonly name: string; readonly board: PlannedBoard; readonly minSliceS: number }[] = [
    { name: 'Workday, total 727 known: the list is 76 s, 96 s is below the general minimum: 180 s (unchanged)', board: never(1, 'workday', estimateListMs('workday', 727)), minSliceS: 180 },
    { name: 'Workday, total 1,000 known: 102 s + 20 s is still below 180 s', board: never(1, 'workday', estimateListMs('workday', 1_000)), minSliceS: 180 },
    { name: 'Workday, total 1,600 known: 162 s + 20 s = 182 s, just above the general minimum', board: never(1, 'workday', estimateListMs('workday', 1_600)), minSliceS: 182 },
    { name: 'Workday, total 2,000 known (the largest walked): 202 s + 20 s', board: never(1, 'workday', estimateListMs('workday', 2_000)), minSliceS: 222 },
    { name: 'Workday, total 5,000 known: capped at the largest walked, the same 222 s', board: never(1, 'workday', estimateListMs('workday', 5_000)), minSliceS: 222 },
    { name: 'Workday, total UNKNOWN (a never-fetched board: last_job_count null): NO list time, the general 180 s exactly as before', board: never(1, 'workday', estimateListMs('workday', null)), minSliceS: 180 },
    { name: 'Greenhouse, never fetched: no list phase, the general 180 s exactly as before', board: never(1, 'greenhouse', null, 753_000), minSliceS: 180 },
  ];

  test.each(TABLE.map((row) => [row.name, row] as const))('%s', (_name, row) => {
    // the board needs `minSliceS` of room plus the safety margin of the wave: it is admitted at that time left and not one second less
    expect(leastRemainingS(row.board)).toBe(row.minSliceS + WAVE_SAFETY_MS / SECOND);
    const plan = planWave([row.board], { ...base, remainingMs: (row.minSliceS + WAVE_SAFETY_MS / SECOND) * SECOND });
    expect(plan.slicedIds).toEqual([1]);
    expect(plan.admitted[0]?.costMs).toBe(row.minSliceS * SECOND); // priced at the time it gets
    expect(plan.sliceMinimums.get(1)).toBe(row.minSliceS * SECOND);
    expect(plan.neverFits).toEqual([]);
  });

  test('Greenhouse is today\'s rule exactly: the minimum is MIN_USEFUL_SLICE_MS whatever a list time says elsewhere', () => {
    expect(MIN_USEFUL_SLICE_MS).toBe(180 * SECOND);
    const gh = never(1, 'greenhouse', null, 753_000);
    expect(leastRemainingS(gh)).toBe(210);
    // even a board of ANOTHER ats with no list phase and a stray listMs of 0 is the general minimum
    expect(leastRemainingS(never(1, 'greenhouse', 0, 753_000))).toBe(210);
  });

  test('a board that has been healthy before is not a slice at all (its list phase changes nothing)', () => {
    const board: PlannedBoard = { ...never(1, 'workday', 300 * SECOND), neverHealthy: false };
    expect(planWave([board], { ...base, remainingMs: 15 * MINUTE - 100 * SECOND }).admitted).toEqual([]);
  });

  test('an unknown total is admitted exactly like Greenhouse: with 3.5 minutes left (180 s and the safety margin), and not with a second less', () => {
    const board = never(1, 'workday', estimateListMs('workday', null));
    expect(planWave([board], { ...base, remainingMs: 3.5 * MINUTE }).slicedIds).toEqual([1]);
    expect(planWave([board], { ...base, remainingMs: 3.5 * MINUTE - SECOND }).admitted).toEqual([]);
  });

  test('the rule off (the D15b behaviour): a minimum of infinity admits no slice and names no board that never fits', () => {
    const board = never(1, 'workday', estimateListMs('workday', 5_000));
    const plan = planWave([board], { ...base, remainingMs: 8 * MINUTE, minSliceMs: Number.POSITIVE_INFINITY });
    expect(plan.admitted).toEqual([]);
    expect(plan.neverFits).toEqual([]);
  });

  test('a fresh run gives it its FULL price when that fits (the estimate, capped at 90 % of the budget): no slice, nothing named', () => {
    const plan = planWave([never(1, 'workday', estimateListMs('workday', 727))], { ...base, remainingMs: 15 * MINUTE });
    expect(plan.admitted).toHaveLength(1);
    expect(plan.slicedIds).toEqual([]);
    expect(plan.neverFits).toEqual([]);
  });
});

describe('a board that can NEVER fit a slice is named, by reason, and never an endless candidate that silently never runs', () => {
  const board = (id: number, listMs: number): PlannedBoard => ({ id, ats: 'workday', host: `t${id}.wd3.myworkdayjobs.com`, costMs: 810_000, rank: 2, neverHealthy: true, listMs });

  test('a shard budget of 5 minutes holds at most 270 s: a tenant with a KNOWN total whose list takes 300 s needs 320 s and is named `slice_longer_than_shard_budget`; with 200 s left it is not admitted', () => {
    const small = { ...base, budgetMs: 5 * MINUTE };
    const plan = planWave([board(7, 300 * SECOND)], { ...small, remainingMs: 200 * SECOND });
    expect(plan.admitted).toEqual([]);
    expect(plan.neverFits).toEqual([{ id: 7, requiredMs: 320 * SECOND, reason: SLICE_NEVER_FITS }]);
    expect(SLICE_NEVER_FITS).toBe('slice_longer_than_shard_budget');
  });

  test('a board with NO known total is never named: its minimum is the general 180 s, whatever the budget (Greenhouse the same)', () => {
    const small = { ...base, budgetMs: 3 * MINUTE };
    for (const ats of ['workday', 'greenhouse']) {
      const plan = planWave([{ id: 1, ats, host: `${ats}.example`, costMs: 810_000, rank: 2, neverHealthy: true }], { ...small, remainingMs: 100 * SECOND });
      expect(plan.admitted).toEqual([]);
      expect(plan.neverFits).toEqual([]);
    }
  });

  test('exactly what a whole shard budget can offer: budget minus the 30 s safety margin. 270 s required fits a 5-minute budget, 271 s never does', () => {
    const small = { ...base, budgetMs: 5 * MINUTE };
    const fits = planWave([board(1, 250 * SECOND)], { ...small, remainingMs: 5 * MINUTE - 5 * SECOND }); // needs 270 s; the wave has the limit of 265 s: not YET, but it can in a fresh run (not named)
    expect(fits.neverFits).toEqual([]);
    const never = planWave([board(1, 251 * SECOND)], { ...small, remainingMs: 5 * MINUTE - 5 * SECOND });
    expect(never.neverFits).toEqual([{ id: 1, requiredMs: 271 * SECOND, reason: SLICE_NEVER_FITS }]);
  });

  test('it blocks nobody: the cheap board behind it is admitted, the named board stays due', () => {
    const cheap: PlannedBoard = { id: 2, ats: 'lever', host: 'api.lever.co', costMs: 10_000, rank: 2 };
    const plan = planWave([board(1, 300 * SECOND), cheap], { ...base, budgetMs: 5 * MINUTE, remainingMs: 200 * SECOND });
    expect(plan.admitted.map((one) => one.id)).toEqual([2]);
    expect(plan.neverFits.map((one) => one.id)).toEqual([1]);
  });

  test('with the default 15-minute budget even the largest known list never fits only on a stated Crawl-delay: a 10 s gap makes the 2,000-posting list 1,010 s, longer than the 870 s a shard offers', () => {
    const slow = { ...DEFAULT_COSTS, table: { ...DEFAULT_COSTS.table, workday: { ...(DEFAULT_COSTS.table.workday as NonNullable<typeof DEFAULT_COSTS.table.workday>), list: { gapMs: 10 * SECOND, pageSize: 20, maxTotal: 2_000, maxPages: 200 } } } };
    const listMs = estimateListMs('workday', 2_000, slow) as number;
    expect(listMs).toBe(1_010 * SECOND);
    const plan = planWave([board(1, listMs)], { ...base, remainingMs: 10 * MINUTE });
    expect(plan.neverFits).toEqual([{ id: 1, requiredMs: 1_030 * SECOND, reason: SLICE_NEVER_FITS }]);
  });
});
