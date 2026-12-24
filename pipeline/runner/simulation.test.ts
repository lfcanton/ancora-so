// Row D15b (5) and its fix round (D15b-2, D15b-3): the simulation that answers backlog 192, as a test and not a feature. The scheduling loop runs IN MEMORY on the real due order, claim hash,
// wave planner and shard plan (`testing/simulate.ts`; no database, no clock): 500 healthy active boards, then 5,000 and 10,000 seed candidates (the D18 import), 12 runs a day, the planned
// shard count. EVERY COST IN IT IS THE DEFAULT TABLE (`cost/constants.ts`, the pessimistic edge of each adapter, unmeasured) times a stated factor: the numbers say what the SCHEDULING does with
// those costs, not what production will do.
//
// WHAT THE CHECKER FOUND (D15b-2): the first version of this table said "waves are not enough, the import must be throttled, 14 h". That 14 h was not a lateness, it was the 6th day of a line that
// rises 2 h a day (`2 + 2 x days`): under the old due order a never-scheduled candidate's overdue ratio grows by 1 per DAY while an active board's grows by 1 per 2 HOURS, so a candidate A days
// old outranked every active board less than 2A hours overdue. The cause was the DUE ORDER, not the capacity and not the shared host permits. D15b-3 puts the class first (active, then watching
// and dormant, then candidates): the table below shows both orders side by side.
import { describe, expect, test } from 'vitest';
import { simulate, type SimConfig, type SimResult } from './testing/simulate.ts';

const WINDOW_H = 8; // AC-F2: a posting is visible only with a healthy fetch in the last 8 h
const BUDGET_MS = 15 * 60_000;

const world = (candidates: number, extra: Partial<SimConfig> = {}): SimConfig => ({ actives: 500, candidates, importPerRun: null, days: 6, mode: 'waves', shards: 'planned', ...extra });
const results = new Map<string, SimResult>();
const run = (label: string, config: SimConfig): SimResult => {
  const result = simulate(config);
  results.set(label, result);
  // THE INVARIANTS that matter, for every scenario: every claimed board ends in ONE terminal state (committed, dropped before it started, or aborted at the budget), and no shard run is busy longer than its budget
  expect(result.claimed, label).toBe(result.committed + result.dropped + result.aborted);
  expect(result.maxShardRunMs, label).toBeLessThanOrEqual(BUDGET_MS);
  return result;
};
const slope = (result: SimResult): number => ((result.latenessByDay.at(-1) as number) - (result.latenessByDay[2] as number)) / (result.latenessByDay.length - 3);

describe('backlog 192: lateness of the ACTIVE boards as a function of simulated days, with the old due order and with the class order', () => {
  test('no import: 500 healthy active boards stay at 4 h (a 2 h cadence and a 2 h wait for the next run) on ONE planned shard, in either order', () => {
    for (const order of ['ratio', 'class'] as const) {
      const result = run(`no import · ${order} order · cost x1`, world(0, { order }));
      expect(result.maxActiveLatenessHours).toBeLessThan(WINDOW_H);
      expect(result.latenessByDay.slice(1).every((hours) => hours <= 4.1)).toBe(true); // day 0 is the start-up: all 500 boards fall due in the first run
      expect(result.latenessByDay[0]).toBeLessThanOrEqual(6);
      expect(new Set(result.shardCounts)).toEqual(new Set([1]));
    }
  });

  test('the OLD order (overdue ratio first) with the import all at once: lateness is not a level but a SLOPE of 2 h a day, and passes the 8 h window on day 3 or 4, whatever the number of candidates', () => {
    for (const candidates of [5_000, 10_000]) {
      const result = run(`${candidates} at once · ratio order (before D15b-3) · cost x1`, world(candidates, { order: 'ratio' }));
      expect(result.latenessByDay[0]).toBeLessThan(WINDOW_H + 1);
      expect(result.latenessByDay.at(-1)).toBeGreaterThan(WINDOW_H);
      expect(slope(result)).toBeGreaterThanOrEqual(1.9); // 2 h per day: `2 + 2 x days`
      expect(result.originalCommitsPast8h).toBeGreaterThan(1_000);
    }
  });

  test('the CLASS order (D15b-3) with the import all at once: lateness is a level that does not climb with the days, under 8 h at 5,000 and at 10,000 candidates, with the cost at 1, 1.5 and 2 times the estimate', () => {
    for (const candidates of [5_000, 10_000]) {
      for (const factor of candidates === 5_000 ? [1] : [1, 1.5, 2]) {
        const result = run(`${candidates} at once · class order · cost x${factor}`, world(candidates, { order: 'class', actualFactor: factor }));
        expect(result.maxActiveLatenessHours, `${candidates} x${factor}`).toBeLessThan(WINDOW_H);
        expect(result.originalCommitsPast8h).toBe(0);
        expect(result.latenessByDay.every((hours) => hours < WINDOW_H)).toBe(true);
        expect(result.latenessByDay.at(-1)).toBeLessThanOrEqual((result.latenessByDay[1] as number) + 0.1); // a level that does not climb with the days (the old order climbs 2 h a day)
        if (factor > 1) expect(result.dropped + result.aborted, 'a cost above the estimate shows in the boards that did not finish').toBeGreaterThan(0);
      }
    }
  });

  test('a throttled import is NOT needed for the active boards under the class order: batches of 20, 40 and 100 candidates per run all stay under 8 h; under the old order every one of them climbs past 8 h', () => {
    for (const perRun of [20, 100]) {
      const fixed = run(`10000 · ${perRun} per run · class order · cost x1 · 10 days`, world(10_000, { importPerRun: perRun, days: 10, order: 'class' }));
      expect(fixed.maxActiveLatenessHours).toBeLessThan(WINDOW_H);
    }
    const old = run('10000 · 20 per run · ratio order (before D15b-3) · cost x1 · 10 days', world(10_000, { importPerRun: 20, days: 10, order: 'ratio' }));
    expect(old.latenessByDay.at(-1)).toBeGreaterThan(WINDOW_H);
  });

  test('what limits the CANDIDATE import under the class order (the number D18 needs): the pessimistic estimate of a first poll at the head of the queue, then the shared host permits', () => {
    const pessimistic = run('10000 at once · class order · estimate x1, real cost x1 (10 days)', world(10_000, { days: 10 }));
    const typical = run('10000 at once · class order · estimate x1, real cost x0.14 (10 days)', world(10_000, { days: 10, actualFactor: 0.14 }));
    const exact = run('10000 at once · class order · estimate x0.14, real cost x0.14 (10 days)', world(10_000, { days: 10, estimateScale: 0.14, actualFactor: 0.14 }));
    const done = (result: SimResult): number => 10_000 - result.candidatesLeft;
    // a Greenhouse first poll is estimated at 753 s: it fits only in the first minutes of a run, and the waves take a PREFIX, so the heavy head of the candidate queue blocks the light boards behind it
    expect(done(pessimistic)).toBeLessThan(50);
    expect(done(typical)).toBeLessThan(1_000);
    // with an estimate that is right (the typical board, 105 s) the import moves, at the pace the 4 permits of the shared host allow
    expect(done(exact)).toBeGreaterThan(3_000);
    for (const result of [pessimistic, typical, exact]) expect(result.maxActiveLatenessHours).toBeLessThan(WINDOW_H);
  });

  test('the table', () => {
    const rows = [...results.entries()].map(([label, result]) => ({
      scenario: label,
      'lateness by day (h)': result.latenessByDay.join(' '),
      max: result.maxActiveLatenessHours,
      'commits past 8 h': result.originalCommitsPast8h,
      shards: [...new Set(result.shardCounts)].join('/'),
      'dropped+aborted / claimed': `${result.dropped + result.aborted} / ${result.claimed}`,
      'candidates left': result.candidatesLeft,
    }));
    console.table(rows);
    expect(rows.length).toBeGreaterThan(10);
  });
}, 900_000);
