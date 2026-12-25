// Row D27d on a REAL local PostgreSQL (`npm run test:db`): what a capped run (`failed` / `details_deferred`) is called in the run summary and the weekly report, and the plan that names a board no slice can ever hold.
// The REAL Workday adapter, `guardedFetch`, `classifyFetch`, the commit, the claim, the wave planner and the report loader run over a generated tenant served by a fake `fetch` whose requests TAKE fake time (one worker). No network.
//   (a) CONVERGING: a capped run that saved details is on `convergence.converging`, NOT in the failed count of `outcomes`; its fetch row says what was saved and what is owed;
//   (b) STALLED: a capped run whose slice ended inside the list saved nothing: it stays in `outcomes.failed`, is on `convergence.stalled` with the number owed unknown, and says "no progress";
//   (c) the report reads the two back from the real `fetches` rows: converging boards, and a stalled one after two such runs;
//   (d) a tenant with a known total whose minimum slice no shard can give is NAMED by the plan (`convergence.neverFits`), never an endless candidate that silently never runs.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FetchLike } from '../core/adapter.ts';
import { fakeWorkday, generatedTenant, HOST as WORKDAY_HOST, SITE as WORKDAY_SITE } from '../adapters/workday/testing/support.ts';
import { buildReport } from '../report/build.ts';
import { loadReportInput } from '../report/load.ts';
import { MIN_USEFUL_SLICE_MS, SLICE_NEVER_FITS, WAVE_SAFETY_MS } from './cost/constants.ts';
import { createRig, LABEL, MINUTE, type Rig } from './testing/rig.ts';

let rig: Rig;
beforeAll(async () => {
  rig = await createRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});
afterEach(() => {
  expect(rig.pool.waitingCount).toBe(0);
  expect(rig.pool.idleCount).toBe(rig.pool.totalCount);
});

const TITLE = 'Senior Product Designer (m/f/d)';
const oneWorker = (shardBudgetMs: number) => ({ workers: 1, shardBudgetMs });
const taking = (ms: number, inner: FetchLike): FetchLike => async (input, init) => {
  rig.clock.advance(ms);
  return inner(input, init);
};
const fetchRows = async (): Promise<{ outcome: string; error: string }[]> => (await rig.rows(`SELECT outcome, error FROM fetches ORDER BY id`)) as { outcome: string; error: string }[];

async function tenant(postings: number, lastJobCount: number | null = null): Promise<ReturnType<typeof fakeWorkday>> {
  const generated = generatedTenant(postings, 20, () => ({ title: TITLE }));
  const workday = fakeWorkday({ list: generated.list, details: generated.details, now: rig.clock.now });
  await rig.addCompany(1);
  await rig.addBoard({ id: 1, feed: { ats: 'workday', slug: WORKDAY_SITE, host: WORKDAY_HOST }, tier: 'candidate', extra: { created_at: '2026-12-01T00:00:00Z', ...(lastJobCount === null ? {} : { last_job_count: lastJobCount }) } });
  await rig.setActive(LABEL);
  return workday;
}

describe('(a) a capped run that saved details is CONVERGING, not a failed board', () => {
  test('300 postings, no known total, a budget of exactly the general minimum slice: outcomes has no failed board, convergence says how many boards and how many postings were saved, and the fetch row says what is owed', async () => {
    const workday = await tenant(300);
    const budget = MIN_USEFUL_SLICE_MS + WAVE_SAFETY_MS;
    const summary = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(budget) }));
    const saved = workday.details().length;
    expect(saved).toBeGreaterThan(30);
    expect(saved).toBeLessThan(300);
    expect(summary).toMatchObject({ claimed: 1, committed: 1, failed: [], dropped: [] });
    expect(summary.outcomes).toEqual({});
    expect(summary.convergence).toEqual({ converging: { boards: 1, added: saved }, stalled: [], neverFits: [] });
    const [row] = await fetchRows();
    expect(row?.outcome).toBe('failed');
    expect(row?.error.startsWith(`details_deferred added=${saved} owed=${300 - saved} stored=0: `)).toBe(true);
    expect(row?.error).toContain(`${saved} added this run`);
    expect(JSON.stringify(summary)).not.toContain('https://');
  });
});

describe('(b) and (c) a capped run that saved nothing is STALLED: it stays failed, says "no progress", and the report reads both back', () => {
  test('a budget that ends inside the 37-page list: nothing is saved, the number owed is unknown; after two such runs the weekly report has one stalled board and one needs-a-human line', async () => {
    const workday = await tenant(727);
    const deps = () => rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(30_000) }); // the planner cannot plan with 30 s: the board runs at the claim cap and the budget ends inside its list
    const one = await rig.shard({ runId: 'run-1' }, deps());
    expect(workday.details()).toHaveLength(0);
    expect(workday.lists().length).toBeLessThan(37);
    expect(one).toMatchObject({ claimed: 1, committed: 1, failed: [] });
    expect(one.outcomes).toEqual({ failed: 1 }); // no progress: it IS a problem of the board, it stays in the headline
    expect(one.convergence).toEqual({ converging: { boards: 0, added: 0 }, stalled: [{ boardId: 1, owed: null }], neverFits: [] });
    const [row] = await fetchRows();
    expect(row?.error).toMatch(/^details_deferred added=0 owed=1\+ stored=0: at least 1 detail\(s\) deferred to the next run; 0 added this run: no progress/);

    rig.clock.advance(20 * MINUTE);
    await rig.shard({ runId: 'run-2' }, deps());
    const client = await rig.pool.connect();
    try {
      const input = await loadReportInput(client, { now: new Date(rig.clock.now().getTime() + MINUTE) });
      if (!input.boards.ok) throw new Error(`boards failed: ${input.boards.code}`);
      expect(input.boards.data.converging).toEqual([{ ats: 'workday', boards: 1, stalled: 1, owed: 0, owedUnknown: 1 }]);
      const lines = buildReport(input).needsHuman.filter((item) => item.code === 'converging_stalled:workday');
      expect(lines.map((line) => [line.state, line.count])).toEqual([['attention', 1]]);
    } finally {
      client.release();
    }
  });

  test('a board that makes progress is a converging line in the report and NO needs-a-human line', async () => {
    const workday = await tenant(300);
    const budget = MIN_USEFUL_SLICE_MS + WAVE_SAFETY_MS;
    await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(budget) }));
    const client = await rig.pool.connect();
    try {
      const input = await loadReportInput(client, { now: new Date(rig.clock.now().getTime() + MINUTE) });
      if (!input.boards.ok) throw new Error(`boards failed: ${input.boards.code}`);
      const saved = workday.details().length;
      expect(input.boards.data.converging).toEqual([{ ats: 'workday', boards: 1, stalled: 0, owed: 300 - saved, owedUnknown: 0 }]);
      expect(buildReport(input).needsHuman.filter((item) => item.code.startsWith('converging_stalled:'))).toEqual([]);
    } finally {
      client.release();
    }
  });
});

describe('(d) a tenant with a KNOWN total whose minimum slice no shard can give is named', () => {
  test('a 2-minute shard (90 s after the safety margin) cannot hold the 222 s a known 2,000-posting tenant needs: nothing runs, and the summary names the board and the reason', async () => {
    const workday = await tenant(300, 2_000);
    const summary = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(2 * MINUTE) }));
    expect(summary).toMatchObject({ claimed: 0, committed: 0 });
    expect(workday.lists()).toHaveLength(0);
    expect(summary.convergence.neverFits).toEqual([{ boardId: 1, requiredMs: 222_000, reason: SLICE_NEVER_FITS }]);
    expect(await fetchRows()).toEqual([]);
  });

  test('the same tenant with NO known total is not named: it gets the general minimum like any never-fetched board (here the shard is too short for that too, and nothing is said)', async () => {
    const workday = await tenant(300);
    const summary = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(2 * MINUTE) }));
    expect(summary.convergence.neverFits).toEqual([]);
    expect(workday.lists()).toHaveLength(0);
  });
});
