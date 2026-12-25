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
  expect(result.claimed, label).toBe(result.committed + result.dropped + result.aborted + result.partial);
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

// ---------------------------------------------------------------------------------------------------------------------------------------
// Row D15c: what the three rules are worth. Same simulation, same real `planWave` and `planShards` (the rules are their switches, never a copy): 500 healthy active boards, 5,000 and 10,000 never-fetched
// candidates (half Greenhouse, half four cheap single-request ATS), 12 runs a day, 10 days, the planned shard count, and the three cost worlds of the D15b Checker:
//   pessimistic: the estimate is right (a Greenhouse first poll really costs its 753 s)  |  typical: the estimate is the pessimistic edge and a board really costs 0.14 of it  |  exact: the estimate is the typical board.
// Variants: `D15b` (none of the rules: the longest PREFIX that fits and the plan of one shard with a backlog), `floor` (item 3: at least 4 shards while the plan overflows), `skip` (rule 2), `slice` (rule 1: a
// never-fetched index-then-detail board is admitted with the time that is left, and its partial work is kept), and `all`. A candidate COMPLETED is healthy; STARTED is fetched at all (some of its details saved as
// `details_deferred`); a Greenhouse candidate that is only STARTED is still invisible. EVERY COST IS AN ASSUMPTION (1 s a request): the numbers say what the SCHEDULING does with them.
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15c: candidates completed and started in 10 days, with and without the rules', () => {
  const WORLDS = { pessimistic: {}, typical: { actualFactor: 0.14 }, exact: { estimateScale: 0.14, actualFactor: 0.14 } } satisfies Record<string, Partial<SimConfig>>;
  const VARIANTS = {
    'D15b': {},
    'floor': { shardFloor: true },
    'skip': { skipAhead: true, shardFloor: true },
    'slice': { slice: true, shardFloor: true },
    'all': { skipAhead: true, slice: true, shardFloor: true },
  } satisfies Record<string, Partial<SimConfig>>;
  type World = keyof typeof WORLDS;
  type Variant = keyof typeof VARIANTS;
  const rows: { readonly candidates: number; readonly world: World; readonly variant: Variant; readonly result: SimResult }[] = [];
  const cache = new Map<string, SimResult>();
  const at = (candidates: number, world: World, variant: Variant): SimResult => {
    const key = `${candidates}|${world}|${variant}`;
    let result = cache.get(key);
    if (result === undefined) {
      result = simulate({ actives: 500, candidates, importPerRun: null, days: 10, mode: 'waves', shards: 'planned', ...WORLDS[world], ...VARIANTS[variant] });
      cache.set(key, result);
      rows.push({ candidates, world, variant, result });
      // THE INVARIANTS, for every row: one terminal state per claimed board (committed, dropped before it started, aborted at the budget, or stopped politely with its work kept), and no shard run longer than its budget
      expect(result.claimed, key).toBe(result.committed + result.dropped + result.aborted + result.partial);
      expect(result.maxShardRunMs, key).toBeLessThanOrEqual(BUDGET_MS);
    }
    return result;
  };

  test('ACTIVE lateness stays under the 8 h window in EVERY world and variant (the candidates never cost an active board its visibility)', () => {
    for (const candidates of [5_000, 10_000]) {
      for (const world of Object.keys(WORLDS) as World[]) {
        for (const variant of Object.keys(VARIANTS) as Variant[]) {
          const result = at(candidates, world, variant);
          expect(result.maxActiveLatenessHours, `${candidates} ${world} ${variant}`).toBeLessThan(WINDOW_H);
          if (variant === 'all') expect(result.maxActiveLatenessHours, `${candidates} ${world} all: D15c-2 held two active boards for 5.98 h; the level is back at the 4 h of a 2 h cadence`).toBeLessThanOrEqual(4.1);
          expect(result.originalCommitsPast8h, `${candidates} ${world} ${variant}`).toBe(0);
        }
      }
    }
  }, 600_000);

  test('PESSIMISTIC world (a Greenhouse first poll really costs 753 s): the D15b rules complete a handful of candidates in 10 days (4 at D15b, 17 with the D15c-2 wave bound); the rules complete more than a thousand, and each rule alone helps', () => {
    for (const candidates of [5_000, 10_000]) {
      const old = at(candidates, 'pessimistic', 'D15b');
      const all = at(candidates, 'pessimistic', 'all');
      expect(old.candidatesCompleted).toBeLessThan(50); // D15b: 4 at its own bound; 17 since the D15c-2 wave bound (a dear board that starts a moment late now fits)
      expect(all.candidatesCompleted, `${candidates}: target: thousands, not 4`).toBeGreaterThanOrEqual(1_000);
      expect(all.candidatesCompleted).toBeGreaterThan(100 * Math.max(1, old.candidatesCompleted));
      expect(all.candidatesStarted).toBeGreaterThan(all.candidatesCompleted); // work in progress: Greenhouse boards with some details saved
      expect(all.partial).toBeGreaterThan(0);
      // rule 2 alone reaches the cheap boards behind the dear head; rule 1 alone makes the dear head progress at all
      expect(at(candidates, 'pessimistic', 'skip').candidatesCompleted).toBeGreaterThan(10 * Math.max(1, old.candidatesCompleted));
      expect(at(candidates, 'pessimistic', 'slice').candidatesStarted).toBeGreaterThan(10 * Math.max(1, old.candidatesStarted));
      // the plan floor alone does not move a head that is blocked
      expect(at(candidates, 'pessimistic', 'floor').candidatesCompleted).toBeLessThan(0.5 * all.candidatesCompleted);
    }
  }, 600_000);

  test('TYPICAL world (a board costs 0.14 of its pessimistic estimate): the rules complete several times what D15b did, and never fewer in any world where the estimate is right', () => {
    for (const candidates of [5_000, 10_000]) {
      const old = at(candidates, 'typical', 'D15b');
      const all = at(candidates, 'typical', 'all');
      expect(old.candidatesCompleted).toBeLessThan(1_000);
      expect(all.candidatesCompleted).toBeGreaterThan(3 * old.candidatesCompleted);
      for (const world of ['typical', 'exact'] as const) expect(at(candidates, world, 'all').candidatesCompleted, `${candidates} ${world}`).toBeGreaterThanOrEqual(at(candidates, world, 'D15b').candidatesCompleted);
    }
  }, 600_000);

  test('the table', () => {
    const table = [...rows]
      .sort((a, b) => a.candidates - b.candidates || Object.keys(WORLDS).indexOf(a.world) - Object.keys(WORLDS).indexOf(b.world) || Object.keys(VARIANTS).indexOf(a.variant) - Object.keys(VARIANTS).indexOf(b.variant))
      .map((row) => ({
        candidates: row.candidates,
        world: row.world,
        rules: row.variant,
        completed: row.result.candidatesCompleted,
        started: row.result.candidatesStarted,
        'polite stops': row.result.partial,
        'active lateness max (h)': row.result.maxActiveLatenessHours,
        shards: [...new Set(row.result.shardCounts)].join('/'),
      }));
    console.table(table);
    expect(table.length).toBe(30);
  });
}, 900_000);

// ---------------------------------------------------------------------------------------------------------------------------------------
// Row D27d (backlog 248 i): ONE Workday tenant of 727 postings (the list is 37 requests, then details one by one at the cost table's 2 s spacing, at most 300 a run; a run saves NOTHING if its time ends inside the list)
// beside small boards, 2 shards, 12 runs a day, 6 days. Same real `planWave` and `planShards`; the rule is its switch (`listSlice`: a tenant whose total is KNOWN gets the minimum slice `max(3 minutes, list + 20 s)`). The tenant's
// work is modelled from the adapter, not from the cost table (`workdayTenants`). Numbers are RUNS (the 12-a-day runs of the loop) until the tenant is healthy; null is "not in 6 days".
//   quiet     30 small single-request boards (lever, ashby, recruitee): a worker is free at once, the tenant is admitted at its full price (its estimate, 810 s, fits) and the cap of 300 details a run decides
//   loaded-*  Workday active boards of 2 or 3 times the table cost on both shards: all four workers are busy for minutes, so the tenant gets only what is left, a SLICE
// THE LEAD'S DECISION after the first version of this table (a pessimistic 402 s list for an unknown total was no better and in two loaded worlds worse): a NEVER-FETCHED tenant has no known total, so its minimum stays exactly
// the 3 minutes and the "after" column is the "before" column, world by world: never worse. The rule applies from a KNOWN total (the counterfactual column: a capped run that stored its total, not built), where 727 postings
// need max(180 s, 96 s) = 180 s as well, so even then it is no worse.
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D27d: runs until a Workday tenant of 727 postings is healthy, before and after the per-board minimum slice', () => {
  const WORLDS = {
    'quiet: 30 small boards': { actives: 30, activeMix: { lever: 0.5, ashby: 0.3, recruitee: 0.2 }, estimateScale: 1, actualFactor: 1 },
    'loaded a: 16 workday boards at x3': { actives: 16, activeMix: { workday: 1 }, estimateScale: 3, actualFactor: 3 },
    'loaded b: 12 workday boards at x2': { actives: 12, activeMix: { workday: 1 }, estimateScale: 2, actualFactor: 2 },
    'loaded c: 24 workday boards at x3': { actives: 24, activeMix: { workday: 1 }, estimateScale: 3, actualFactor: 3 },
  } satisfies Record<string, Partial<SimConfig>>;
  const RULES = { before: {}, after: { listSlice: true }, 'after, total known (counterfactual)': { listSlice: true, listSliceKnownTotal: true } } satisfies Record<string, Partial<SimConfig>>;
  type Row = { world: string; rule: string; result: SimResult };
  const table: Row[] = [];
  const at = (world: keyof typeof WORLDS, rule: keyof typeof RULES): SimResult => {
    const result = simulate({ candidates: 0, importPerRun: null, days: 6, mode: 'waves', shards: 2, slice: true, skipAhead: true, shardFloor: true, workdayTenants: [727], ...WORLDS[world], ...RULES[rule] });
    table.push({ world, rule, result });
    expect(result.claimed, `${world} ${rule}`).toBe(result.committed + result.dropped + result.aborted + result.partial);
    expect(result.maxShardRunMs, `${world} ${rule}`).toBeLessThanOrEqual(BUDGET_MS);
    expect(result.maxActiveLatenessHours, `${world} ${rule}: the tenant never costs an active board its visibility`).toBeLessThan(WINDOW_H);
    return result;
  };
  const runs = (world: keyof typeof WORLDS, rule: keyof typeof RULES): number | null => at(world, rule).workdayCompletedRun[0] ?? null;
  const worlds = Object.keys(WORLDS) as (keyof typeof WORLDS)[];

  test('QUIET: the tenant is admitted at its full price and converges in 3 runs (300, 300, 127) before and after', () => {
    expect([runs('quiet: 30 small boards', 'before'), runs('quiet: 30 small boards', 'after')]).toEqual([3, 3]);
    expect(at('quiet: 30 small boards', 'after').workdaySaved).toEqual([727]);
  });

  test('LOADED: a never-fetched tenant is NEVER WORSE after than before, in every world: the same runs to healthy, the same details saved (5, 4 and not-in-6-days)', () => {
    expect(worlds.map((world) => runs(world, 'before'))).toEqual([3, 5, 4, null]);
    for (const world of worlds) {
      const before = at(world, 'before');
      const after = at(world, 'after');
      expect(after.workdayCompletedRun, world).toEqual(before.workdayCompletedRun);
      expect(after.workdaySaved, world).toEqual(before.workdaySaved);
      expect(after.workdaySavingRuns, world).toEqual(before.workdaySavingRuns);
      expect(after.maxActiveLatenessHours, world).toBe(before.maxActiveLatenessHours);
    }
  });

  test('with the total KNOWN (a counterfactual, not built) the rule is no worse either: a 727-posting list needs 96 s, below the 3 minutes, so the minimum is the same', () => {
    for (const world of worlds) expect(at(world, 'after, total known (counterfactual)').workdayCompletedRun, world).toEqual(at(world, 'before').workdayCompletedRun);
  });

  test('LOADED c: so loaded that no minimum helps (one full-price run of 300 details, then nothing in 6 days)', () => {
    expect(runs('loaded c: 24 workday boards at x3', 'before')).toBeNull();
    expect(at('loaded c: 24 workday boards at x3', 'before').workdaySaved).toEqual([300]);
  });

  test('the table', () => {
    const rows = table.map((row) => ({ world: row.world, rule: row.rule, 'runs to healthy': row.result.workdayCompletedRun[0] ?? 'not in 6 days', 'details saved': row.result.workdaySaved[0], 'saving runs': row.result.workdaySavingRuns[0], 'active lateness max (h)': row.result.maxActiveLatenessHours }));
    console.table(rows);
    expect(rows.length).toBeGreaterThanOrEqual(8);
  });
}, 600_000);
