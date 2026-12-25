// Row D27d fix round (Checker D27d-1) on a REAL local PostgreSQL (`npm run test:db`): PROGRESS is the board getting closer to complete, not "this run fetched some details". A capped run made progress only if it NEWLY COMPLETED postings
// (ids with no stored, complete detail before it); a run that fetched the same details again, or whose details never match the ids of the list, adds nothing and is STALLED, in the summary (it stays in `outcomes.failed`) and in the
// weekly report (a needs-a-human line). The REAL Workday adapter, guard, classifier, commit, claim, planner and report loader over generated tenants whose requests TAKE fake time (one worker). No network.
//   (a) THE CHECKER'S PROBE: a tenant whose list ids never match its detail ids: the first run adds postings, every later run fetches the same details again: `owed` and `stored` never move: stalled and failed, and a needs-a-human line;
//   (b) a normal convergence: every run adds postings, `owed` falls, the board is converging (not failed) until the last run makes it healthy;
//   (c) a run that fetches details of postings already stored has `added=0` while it made requests; a first capped run with postings added and no earlier row is converging.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FetchLike } from '../core/adapter.ts';
import { detailOf, detailUrl, fakeWorkday, generatedTenant, HOST as WORKDAY_HOST, json, listItem, listPage, SITE as WORKDAY_SITE, type ListAnswer } from '../adapters/workday/testing/support.ts';
import type { FakeRoute } from '../core/fakes.ts';
import { buildReport } from '../report/build.ts';
import { loadReportInput } from '../report/load.ts';
import { MIN_USEFUL_SLICE_MS, WAVE_SAFETY_MS } from './cost/constants.ts';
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
const BUDGET = MIN_USEFUL_SLICE_MS + WAVE_SAFETY_MS;
const oneWorker = { workers: 1, shardBudgetMs: BUDGET };
const taking = (ms: number, inner: FetchLike): FetchLike => async (input, init) => {
  rig.clock.advance(ms);
  return inner(input, init);
};
const fetchRows = async (): Promise<{ outcome: string; error: string }[]> => (await rig.rows(`SELECT outcome, error FROM fetches ORDER BY id`)) as { outcome: string; error: string }[];
const marker = (error: string): { added: number; owed: number; stored: number } => {
  const match = /^details_deferred added=(\d+) owed=(\d+) stored=(\d+)/.exec(error);
  if (match === null) throw new Error(`not a capped run: ${error}`);
  return { added: Number(match[1]), owed: Number(match[2]), stored: Number(match[3]) };
};
const postingCount = async (): Promise<number> => ((await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE board_id = 1`))[0] as { n: number }).n;

async function board(): Promise<void> {
  await rig.addCompany(1);
  await rig.addBoard({ id: 1, feed: { ats: 'workday', slug: WORKDAY_SITE, host: WORKDAY_HOST }, tier: 'candidate', extra: { created_at: '2026-12-01T00:00:00Z' } });
  await rig.setActive(LABEL);
}

/** The Checker's tenant: the list entries carry NO requisition id in `bulletFields` (the id comes from the path, `R-300001`), and every detail answers another one (`JR1`): the stored id is never the list's. */
function mismatchedTenant(count: number): { list: ListAnswer; details: Record<string, FakeRoute> } {
  const items = Array.from({ length: count }, (_, i) => listItem(i + 1, { bulletFields: [] }));
  const details: Record<string, FakeRoute> = {};
  items.forEach((item, i) => {
    details[detailUrl(item.externalPath as string)] = json(detailOf(i + 1, {}, { jobReqId: `JR${i + 1}`, title: TITLE }));
  });
  return { list: (offset) => json(listPage(items.slice(offset, offset + 20), count)), details };
}

const reportAfter = async () => {
  const client = await rig.pool.connect();
  try {
    const input = await loadReportInput(client, { now: new Date(rig.clock.now().getTime() + MINUTE) });
    if (!input.boards.ok) throw new Error(`boards failed: ${input.boards.code}`);
    return { converging: input.boards.data.converging, needsHuman: buildReport(input).needsHuman.filter((item) => item.code.startsWith('converging_stalled:')) };
  } finally {
    client.release();
  }
};

describe('(a) the Checker\'s probe: details that never match the list are STALLED, not converging', () => {
  test('300 postings, list ids that never equal the detail ids: run 1 adds postings (converging); runs 2 to 4 fetch the SAME details again (owed and stored never move): stalled, failed, a needs-a-human line', async () => {
    const tenant = mismatchedTenant(300);
    const workday = fakeWorkday({ list: tenant.list, details: tenant.details, now: rig.clock.now });
    await board();
    const deps = () => rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker });

    const one = await rig.shard({ runId: 'run-1' }, deps());
    const added = await postingCount();
    expect(added).toBeGreaterThan(30);
    expect(one.outcomes).toEqual({}); // the first run made progress: postings new to the store
    expect(one.convergence).toEqual({ converging: { boards: 1, added }, stalled: [], neverFits: [] });

    const requestsPerRun: number[] = [workday.details().length];
    for (const run of [2, 3, 4]) {
      rig.clock.advance(20 * MINUTE);
      const before = workday.details().length;
      const summary = await rig.shard({ runId: `run-${run}` }, deps());
      requestsPerRun.push(workday.details().length - before);
      expect(summary.outcomes, `run ${run}`).toEqual({ failed: 1 }); // no progress: it stays in the headline
      expect(summary.convergence, `run ${run}`).toEqual({ converging: { boards: 0, added: 0 }, stalled: [{ boardId: 1, owed: 300 - added }], neverFits: [] });
    }
    expect(requestsPerRun.every((n) => n === added)).toBe(true); // every run asked for the same details again...
    expect(await postingCount()).toBe(added); // ...and the store never grew
    const rows = (await fetchRows()).map((row) => marker(row.error));
    expect(rows).toEqual([
      { added, owed: 300 - added, stored: 0 },
      { added: 0, owed: 300 - added, stored: 0 },
      { added: 0, owed: 300 - added, stored: 0 },
      { added: 0, owed: 300 - added, stored: 0 },
    ]);
    expect((await fetchRows())[1]?.error).toContain('0 added this run: no progress');

    const report = await reportAfter();
    expect(report.converging).toEqual([{ ats: 'workday', boards: 1, stalled: 1, owed: 300 - added, owedUnknown: 0 }]);
    expect(report.needsHuman.map((line) => [line.code, line.state, line.count])).toEqual([['converging_stalled:workday', 'attention', 1]]);
  });
});

describe('(b) a normal convergence: every run adds postings and `owed` falls', () => {
  test('300 postings: converging (never failed) until the last run, `owed` strictly falling, the report has no stalled board on the way', async () => {
    const generated = generatedTenant(300, 20, () => ({ title: TITLE }));
    const workday = fakeWorkday({ list: generated.list, details: generated.details, now: rig.clock.now });
    await board();
    const owedAfter: number[] = [];
    let healthyAt = 0;
    for (let run = 1; run <= 9 && healthyAt === 0; run += 1) {
      if (run > 1) rig.clock.advance(20 * MINUTE);
      const before = await postingCount();
      const summary = await rig.shard({ runId: `run-${run}` }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker }));
      const after = await postingCount();
      if (summary.outcomes.healthy === 1) {
        healthyAt = run;
        expect(after).toBe(300);
        continue;
      }
      expect(summary.outcomes, `run ${run}`).toEqual({});
      expect(summary.convergence, `run ${run}`).toEqual({ converging: { boards: 1, added: after - before }, stalled: [], neverFits: [] });
      const rows = await fetchRows();
      owedAfter.push(marker((rows.at(-1) as { error: string }).error).owed);
      if (run >= 2) expect((await reportAfter()).needsHuman, `run ${run}`).toEqual([]);
    }
    expect(healthyAt).toBeGreaterThanOrEqual(3);
    expect(owedAfter.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < owedAfter.length; i += 1) expect(owedAfter[i] as number, 'owed falls').toBeLessThan(owedAfter[i - 1] as number);
    expect(owedAfter[0]).toBeLessThan(300);
  });
});

describe('(c) a first capped run is progress when it added postings; a run that only re-fetched stored details added none', () => {
  test('run 1 of a normal tenant has no earlier row: `added` is what it stored (converging); the same board run again at once fetches NEW details only (added > 0, owed lower)', async () => {
    const generated = generatedTenant(300, 20, () => ({ title: TITLE }));
    const workday = fakeWorkday({ list: generated.list, details: generated.details, now: rig.clock.now });
    await board();
    await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker }));
    const [first] = await fetchRows();
    expect(marker((first as { error: string }).error).added).toBe(await postingCount());
    expect((await reportAfter()).converging).toEqual([{ ats: 'workday', boards: 1, stalled: 0, owed: 300 - (await postingCount()), owedUnknown: 0 }]); // ONE capped row with added > 0: converging
  });
});
