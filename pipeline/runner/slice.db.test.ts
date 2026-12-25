// Row D15c on a REAL local PostgreSQL (npm run test:db): a NEVER-FETCHED index-then-detail board (Greenhouse, Workday) is admitted with the time that is left, so it makes progress instead of waiting
// for a budget that holds its whole first poll. The REAL adapters, `guardedFetch`, `classifyFetch`, the commit, the claim, the wave planner and the lease ledger run over generated feeds served by a fake
// `fetch` whose requests TAKE fake time (one worker, so the time is exact). No network, no model.
//
//  (a) end to end, a candidate GREENHOUSE board and a candidate WORKDAY board started with EXACTLY the minimum slice: each stops politely before the budget, saves what it fetched as `details_deferred`
//      (no receipt, no `healthy`, no failure count), stays out of `visible_postings`, and the next run continues from the saved details and converges;
//  (b) the wave world of the brief: 3 active boards and 20 never-fetched candidates in a 5-minute budget (6 in the brief: since D15c-2 a Greenhouse candidate that starts within 6 s of the run fits a 6-minute limit at its full price): the active boards first, the cheap candidates, then a later wave gives a Greenhouse
//      candidate the time that is left; the carry-over order, the identity of the summary and the single lease cleanup hold.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { claimBoards } from '../claim/claimBoards.ts';
import type { FetchLike } from '../core/adapter.ts';
import { detailJob, indexJob, indexOf, json } from '../adapters/greenhouse/testing/support.ts';
import { fakeWorkday, generatedTenant, HOST as WORKDAY_HOST, SITE as WORKDAY_SITE } from '../adapters/workday/testing/support.ts';
import { DEFAULT_COST_TABLE, MIN_USEFUL_SLICE_MS, WAVE_SAFETY_MS } from './cost/constants.ts';
import { DEFAULT_COSTS } from './cost/estimate.ts';
import { JSON_OK, leverBody, leverUrl } from './testing/lever.ts';
import { createRig, HOUR, LABEL, MINUTE, T0, type Rig } from './testing/rig.ts';
import type { RunSummary } from './types.ts';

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

const GH_HOST = 'boards-api.greenhouse.io';
const TITLE = 'Senior Product Designer (m/f/d)';
const iso = (date: Date): string => date.toISOString();
const elapsedMs = (): number => rig.clock.now().getTime() - T0.getTime();
const identity = (summary: RunSummary): number => summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length;
const heldLeases = async (): Promise<number> => ((await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`))[0] as { n: number }).n;
const boardRow = async (id: number): Promise<Record<string, unknown>> => (await rig.rows(`SELECT tier, last_fetch_at, last_healthy_fetch_at, consecutive_failures, next_due_at FROM boards WHERE id = $1`, [id]))[0] as Record<string, unknown>;
const postingCount = async (boardId: number): Promise<number> => ((await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE board_id = $1`, [boardId]))[0] as { n: number }).n;
const visibleCount = async (): Promise<number> => (await rig.visibleExternalIds()).length;

/** A fetch whose every request takes `ms` of FAKE time, in front of another fetch. */
const taking = (ms: number, inner: FetchLike): FetchLike => async (input, init) => {
  rig.clock.advance(ms);
  return inner(input, init);
};

/** The routes of a Greenhouse board of `count` jobs, every one titled as a product designer so the rules classify it: the index and every detail. */
function greenhouseBoard(slug: string, count: number): void {
  const jobs = Array.from({ length: count }, (_, index) => indexJob(index + 1, { title: TITLE }));
  rig.routes[`https://${GH_HOST}/v1/boards/${slug}/jobs`] = json(indexOf(jobs));
  for (const job of jobs) rig.routes[`https://${GH_HOST}/v1/boards/${slug}/jobs/${job.id as number}`] = json(detailJob(job));
}

/** A never-fetched candidate board (`next_due_at` and `last_fetch_at` null: due now). */
async function candidate(id: number, feed: { ats: string; slug: string; host: string }, createdAt = '2026-12-01T00:00:00Z'): Promise<void> {
  await rig.addCompany(id);
  await rig.addBoard({ id, feed, tier: 'candidate', extra: { created_at: createdAt } });
}

const oneWorker = (shardBudgetMs: number) => ({ workers: 1, shardBudgetMs });

describe('(a) a never-fetched index-then-detail board started with EXACTLY the minimum slice stops politely and converges over a few runs', () => {
  test('GREENHOUSE: 400 jobs, 1 s a request, a budget of the minimum slice plus the safety margin: run 1 and 2 save about 160 details each as details_deferred, run 3 completes and shows the board', async () => {
    const budget = MIN_USEFUL_SLICE_MS + WAVE_SAFETY_MS;
    greenhouseBoard('big', 400);
    await candidate(1, { ats: 'greenhouse', slug: 'big', host: GH_HOST });
    await rig.setActive(LABEL); // the bootstrap label has no mapper in this build: use the rules label so the postings are classified and a healthy board shows them
    const deps = () => rig.deps({ fetch: taking(1_000, rig.fetcher), options: oneWorker(budget) });

    // run 1: the planner admits it as a SLICE (its estimate, capped at 90 % of this budget, does not fit the limit) of exactly the minimum
    const one = await rig.shard({ runId: 'run-1' }, deps());
    expect(one.waves).toHaveLength(1);
    expect(one.waves[0]?.claimed).toBe(1);
    expect(one.waves[0]?.estimatedMs).toBe(MIN_USEFUL_SLICE_MS); // priced at the time left, not at its 753 s
    expect(one).toMatchObject({ claimed: 1, committed: 1, skipped: [], dropped: [], leasesUnreleased: [] });
    // a capped run (`failed` / `details_deferred`, D26d-3) that saved details is CONVERGING (D27d): not a failed board of the headline, a line of its own
    expect(one.outcomes).toEqual({});
    expect(identity(one)).toBe(one.claimed);
    const afterOne = await postingCount(1);
    expect(one.convergence).toEqual({ converging: { boards: 1, added: afterOne }, stalled: [], neverFits: [] });
    expect(afterOne).toBeGreaterThan(100);
    expect(afterOne).toBeLessThan(400);
    // it stopped BEFORE the end of the budget (the 20 s margin of the adapter and the 30 s of the planner), never after
    expect(elapsedMs()).toBeLessThanOrEqual(budget - WAVE_SAFETY_MS);
    expect(elapsedMs()).toBeGreaterThan(MIN_USEFUL_SLICE_MS - 30_000);
    // seen_only: no receipt, no healthy fetch, no failure count, nothing closed, the board is looked at again after the short wait
    const first = await boardRow(1);
    expect(first.last_healthy_fetch_at).toBeNull();
    expect(first.consecutive_failures).toBe(0);
    expect(first.tier).toBe('candidate');
    expect(new Date(first.next_due_at as string).getTime() - new Date(first.last_fetch_at as string).getTime()).toBe(15 * MINUTE);
    expect(await rig.rows(`SELECT 1 FROM postings WHERE board_id = 1 AND (lifecycle <> 'open' OR miss_count <> 0)`)).toEqual([]);
    // invisible: the view needs a healthy receipt of the board
    await rig.syncViewClock();
    expect(await visibleCount()).toBe(0);
    expect(await heldLeases()).toBe(0);

    // run 2, a little later: only the rest is owed; it saves about as many again (its index is one request, the known ones are not asked for)
    rig.clock.advance(20 * MINUTE);
    const two = await rig.shard({ runId: 'run-2' }, deps());
    expect(two).toMatchObject({ claimed: 1, committed: 1, leasesUnreleased: [] });
    const afterTwo = await postingCount(1);
    expect(two.outcomes).toEqual({});
    expect(two.convergence.converging).toEqual({ boards: 1, added: afterTwo - afterOne });
    expect(afterTwo).toBeGreaterThan(afterOne + 100);
    expect(afterTwo).toBeLessThan(400);
    expect((await boardRow(1)).last_healthy_fetch_at).toBeNull();
    await rig.syncViewClock();
    expect(await visibleCount()).toBe(0);

    // run 3: the last 80 or so: complete, healthy, and now the postings show
    rig.clock.advance(20 * MINUTE);
    const three = await rig.shard({ runId: 'run-3' }, deps());
    expect(three).toMatchObject({ claimed: 1, committed: 1, outcomes: { healthy: 1 }, leasesUnreleased: [] });
    expect(await postingCount(1)).toBe(400);
    expect((await boardRow(1)).last_healthy_fetch_at).not.toBeNull();
    expect((await boardRow(1)).consecutive_failures).toBe(0);
    await rig.syncViewClock();
    expect(await visibleCount()).toBeGreaterThan(0);
    expect(await heldLeases()).toBe(0);
  });

  test('WORKDAY: a tenant of 120 postings (6 list pages, 2 s a request) with no known total (D27d: a never-fetched board keeps the 3-minute minimum exactly): the first slice walks the list and saves some details as details_deferred, invisible; the next run finishes', async () => {
    const budget = MIN_USEFUL_SLICE_MS + WAVE_SAFETY_MS;
    const tenant = generatedTenant(120, 20, () => ({ title: TITLE })); // every posting is a product design role, so the rules classify it
    const workday = fakeWorkday({ list: tenant.list, details: tenant.details, now: rig.clock.now });
    await candidate(1, { ats: 'workday', slug: WORKDAY_SITE, host: WORKDAY_HOST });
    await rig.setActive(LABEL);
    const deps = () => rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(budget) });

    const one = await rig.shard({ runId: 'run-1' }, deps());
    expect(one).toMatchObject({ claimed: 1, committed: 1, dropped: [], leasesUnreleased: [] });
    const saved = await postingCount(1);
    expect(one.outcomes).toEqual({}); // converging, not failed (D27d)
    expect(one.convergence.converging).toEqual({ boards: 1, added: saved });
    expect(saved).toBeGreaterThan(30);
    expect(saved).toBeLessThan(120);
    expect(workday.lists()).toHaveLength(6); // the whole list is walked (6 pages of 20), then the details that fit
    expect(workday.details()).toHaveLength(saved);
    expect(elapsedMs()).toBeLessThanOrEqual(budget - WAVE_SAFETY_MS);
    const first = await boardRow(1);
    expect(first.last_healthy_fetch_at).toBeNull();
    expect(first.consecutive_failures).toBe(0);
    await rig.syncViewClock();
    expect(await visibleCount()).toBe(0);

    rig.clock.advance(20 * MINUTE);
    const two = await rig.shard({ runId: 'run-2' }, deps());
    expect(two).toMatchObject({ claimed: 1, committed: 1, outcomes: { healthy: 1 }, leasesUnreleased: [] });
    expect(await postingCount(1)).toBe(120);
    expect(workday.details()).toHaveLength(120); // no detail was asked for twice: the second run fetched only the rest
    expect((await boardRow(1)).last_healthy_fetch_at).not.toBeNull();
    await rig.syncViewClock();
    expect(await visibleCount()).toBeGreaterThan(0);
    expect(await heldLeases()).toBe(0);
  });

  test('with LESS than the minimum slice nothing is admitted: the board stays due and nothing is fetched', async () => {
    greenhouseBoard('big', 400);
    await candidate(1, { ats: 'greenhouse', slug: 'big', host: GH_HOST });
    const summary = await rig.shard({}, rig.deps({ fetch: taking(1_000, rig.fetcher), options: oneWorker(MIN_USEFUL_SLICE_MS + WAVE_SAFETY_MS - 1_000) }));
    expect(summary).toMatchObject({ claimed: 0, committed: 0 });
    expect(rig.fetcher.calls).toEqual([]);
    expect(await postingCount(1)).toBe(0);
    expect(summary.carryOver?.due).toBe(1);
  });
});

describe('(b) the wave world: 3 active boards and 20 never-fetched candidates in a 5-minute budget', () => {
  /** Boards 1..3 active Lever; 11..20 never-fetched GREENHOUSE candidates (300 jobs each, 1 s a request); 21..30 never-fetched Lever candidates (cheap). Older `created_at` = more overdue. */
  async function world(): Promise<void> {
    for (let id = 1; id <= 3; id += 1) {
      await rig.addCompany(id);
      await rig.addBoard({
        id,
        feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' },
        tier: 'active',
        extra: { next_due_at: iso(new Date(T0.getTime() - 30 * MINUTE)), last_fetch_at: iso(new Date(T0.getTime() - 150 * MINUTE)), last_healthy_fetch_at: iso(new Date(T0.getTime() - 150 * MINUTE)), last_in_scope_seen_at: iso(new Date(T0.getTime() - HOUR)), last_job_count: 1 },
      });
      rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, [TITLE]) };
    }
    for (let id = 11; id <= 20; id += 1) {
      greenhouseBoard(`gh${id}`, 300);
      await candidate(id, { ats: 'greenhouse', slug: `gh${id}`, host: GH_HOST }, iso(new Date(T0.getTime() - (40 - id) * 24 * HOUR)));
    }
    for (let id = 21; id <= 30; id += 1) {
      await candidate(id, { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' }, iso(new Date(T0.getTime() - (40 - id) * 24 * HOUR)));
      rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, [TITLE]) };
    }
  }

  test('the actives run first, the cheap candidates after them, a Greenhouse candidate gets the time that is left as a slice and ends details_deferred inside the budget; the identity and the single lease cleanup hold', async () => {
    await world();
    const releases: number[] = [];
    const pool = {
      ...rig.counted,
      async connect() {
        const client = await rig.counted.connect();
        return {
          query: async (text: string, values?: unknown[]) => {
            if (text.includes('lease_owner = NULL') && text.includes('ANY($2::uuid[])')) releases.push(1);
            if (text.includes('lease_owner = NULL') && text.includes('lease_token = $2')) releases.push(-1);
            return client.query(text, values);
          },
          release: (destroy?: boolean) => client.release(destroy),
          on: (event: string, listener: (...args: never[]) => void) => (client as unknown as { on: (e: string, l: unknown) => void }).on(event, listener),
          removeListener: (event: string, listener: (...args: never[]) => void) => (client as unknown as { removeListener: (e: string, l: unknown) => void }).removeListener(event, listener),
        };
      },
    };
    const budget = 5 * MINUTE;
    const summary = await rig.shard({ runId: 'run-1' }, rig.deps({ pool: pool as never, fetch: taking(1_000, rig.fetcher), options: oneWorker(budget) }));

    // the order of the fetches: the three active boards FIRST (class order), then the cheap candidates in due order; the Greenhouse candidates, passed over, come last
    const order = (await rig.rows(`SELECT board_id::int AS id FROM fetches WHERE run_id = 'run-1' ORDER BY started_at, id`)).map((row) => row.id as number);
    expect(order.slice(0, 3)).toEqual([1, 2, 3]);
    expect(order.slice(3, 13)).toEqual([21, 22, 23, 24, 25, 26, 27, 28, 29, 30]);
    // at least one Greenhouse candidate was admitted with the slice and stopped politely
    const sliced = order.slice(13);
    expect(sliced.length).toBeGreaterThanOrEqual(1);
    // the shape of the run: ONE wave for the 13 boards at their price (the Greenhouse candidates in front of the cheap ones are passed over and HELD), then the CLOSING wave with what is left
    expect(summary.waves.map((wave) => wave.claimed)).toEqual([13, sliced.length]);
    expect(summary.waves[1]?.estimatedMs).toBeGreaterThanOrEqual(MIN_USEFUL_SLICE_MS);
    expect(summary.waves[1]?.actualMs).toBeGreaterThanOrEqual(MIN_USEFUL_SLICE_MS);
    expect(summary.waves[1]?.actualMs).toBeLessThanOrEqual(budget - summary.waves[0]!.actualMs - WAVE_SAFETY_MS);
    for (const id of sliced) expect(id).toBeGreaterThanOrEqual(11);
    expect(sliced.every((id) => id <= 20)).toBe(true);
    expect(summary.failed).toEqual([]); // a capped run is a committed observation (`failed` / `details_deferred`), not a board that threw
    expect(summary.outcomes).toEqual({ healthy: 13 }); // the sliced boards saved details: converging (D27d), not failed
    expect(summary.convergence.converging.boards + summary.convergence.stalled.length).toBe(sliced.length);
    for (const id of sliced) {
      expect((await rig.rows(`SELECT outcome, error FROM fetches WHERE board_id = $1`, [id]))[0], `board ${id}`).toMatchObject({ outcome: 'failed' });
      const row = await boardRow(id);
      expect(row.last_healthy_fetch_at, `board ${id}`).toBeNull();
      expect(row.consecutive_failures, `board ${id}`).toBe(0);
      expect(await postingCount(id), `board ${id}`).toBeGreaterThan(0);
    }
    expect(await rig.rows(`SELECT 1 FROM visible_postings v JOIN postings p ON p.id = v.posting_id WHERE p.board_id BETWEEN 11 AND 20`)).toEqual([]);
    // no lease overrun: the run ended inside its budget, and every board's work was committed before its own 30-minute lease
    expect(elapsedMs()).toBeLessThanOrEqual(budget);
    expect(summary.leasesUnreleased).toEqual([]);
    expect(await heldLeases()).toBe(0);
    // the identity and ONE cleanup statement (never a per-board release)
    expect(summary.claimed).toBe(3 + 10 + sliced.length); // the Greenhouse candidates that were only HELD (claimed to be passed over) are not counted: they were never run
    expect(identity(summary)).toBe(summary.claimed);
    expect(summary.claimed).toBe(summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length);
    expect(releases.filter((value) => value === -1)).toEqual([]);
    expect(releases).toHaveLength(1);

    // the carry-over: the Greenhouse candidates this run did not reach are due, and the next claim takes the MOST overdue of them first (my own SQL: oldest `created_at`, then id)
    const left = (await rig.rows(`SELECT id::int AS id FROM boards WHERE tier = 'candidate' AND next_due_at IS NULL AND last_fetch_at IS NULL ORDER BY created_at, id`)).map((row) => row.id as number);
    expect(left.length).toBe(10 - sliced.length);
    expect(summary.carryOver?.due).toBe(left.length); // the sliced ones are due again in 15 minutes, after the run ended: they are not carry-over yet
    expect(new Set(left)).toEqual(new Set([11, 12, 13, 14, 15, 16, 17, 18, 19, 20].filter((id) => !sliced.includes(id))));
    rig.clock.advance(HOUR);
    const next = await claimBoards(rig.pool, { runId: 'probe', shardIndex: 0, maxBoards: 3, claimPolicy: { leaseMs: 30 * MINUTE, minRemainingLeaseMs: MINUTE, shardCount: 1, pollReuseWindowMs: 6 * HOUR, maxBoardsDefault: 60 }, clock: rig.clock.now });
    // the next claim: the older boards first (the oldest `created_at` is the lowest id here), the ones a slice has started come after the never-scheduled ones (their overdue ratio is small)
    const firstNever = next.map((board) => board.id).filter((id) => left.includes(id));
    expect(firstNever).toEqual(left.slice(0, firstNever.length));
  });
});

describe('(c) D15c fix round (Checker D15c-2): a dear ACTIVE board is not held while candidates run', () => {
  /** The Checker's probe: actives 1-4 (Lever), 5 (Workday, priced at 660 s: the 11-minute tenant), 6-9 (Lever), candidates 21-22 (Lever). */
  const dearCosts = { ...DEFAULT_COSTS, table: { ...DEFAULT_COST_TABLE, workday: { ...(DEFAULT_COST_TABLE.workday as NonNullable<(typeof DEFAULT_COST_TABLE)['workday']>), repeatPollMs: 660_000 } } };

  async function probeWorld(): Promise<FetchLike> {
    const tenant = generatedTenant(5);
    const workday = fakeWorkday({ list: tenant.list, details: tenant.details, now: rig.clock.now });
    for (let id = 1; id <= 9; id += 1) {
      await rig.addCompany(id);
      const feed = id === 5 ? { ats: 'workday', slug: WORKDAY_SITE, host: WORKDAY_HOST } : { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' };
      await rig.addBoard({
        id,
        feed,
        tier: 'active',
        extra: { next_due_at: iso(new Date(T0.getTime() - (60 - id) * MINUTE)), last_fetch_at: iso(new Date(T0.getTime() - 3 * HOUR)), last_healthy_fetch_at: iso(new Date(T0.getTime() - 3 * HOUR)), last_in_scope_seen_at: iso(new Date(T0.getTime() - HOUR)), last_job_count: id === 5 ? 5 : 1 },
      });
      if (id !== 5) rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, [TITLE]) };
    }
    for (const id of [21, 22]) {
      await candidate(id, { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' });
      rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, [TITLE]) };
    }
    return (input, init) => (String(input).includes('myworkdayjobs.com') ? workday.fetch(input, init) : rig.fetcher(input, init));
  }
  const fetchedIds = async (runId: string): Promise<number[]> => (await rig.rows(`SELECT board_id::int AS id FROM fetches WHERE run_id = $1 ORDER BY started_at, id`, [runId])).map((row) => row.id as number);

  test('the Checker\'s probe: the dear active board 5 is fetched in the first wave (it fits the limit), with the actives around it, before any candidate', async () => {
    const inner = await probeWorld();
    const summary = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(500, inner), costs: dearCosts, options: { workers: 4 } }));
    const order = await fetchedIds('run-1');
    expect(order, 'board 5 is never fetched at the Checker\'s HEAD').toContain(5);
    expect([...order].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 21, 22]);
    expect(order.indexOf(5)).toBeLessThan(order.indexOf(21));
    expect(summary.waves[0]?.claimed).toBeGreaterThanOrEqual(9); // the nine actives are ONE wave: the dear one is not left behind
    expect(summary.carryOver?.due).toBe(0);
    expect(await heldLeases()).toBe(0);
  });

  test('a dear active board that does not fit the time left is HELD; the cheaper actives of its class go on, the CANDIDATES wait (it is first in the next run), and nothing of a lower class runs while it is held', async () => {
    const inner = await probeWorld();
    // one worker and exact time: boards 1-3 take 100 s each (wave 1, cap 3), so board 5 (660 s) no longer fits the 600 s that are left
    const slow = (url: string): number => (/\/lv[123]\?/.test(url) ? 100_000 : 1_000);
    const fetch: FetchLike = async (input, init) => {
      rig.clock.advance(slow(String(input)));
      return inner(input, init);
    };
    const summary = await rig.shard({ runId: 'run-1', maxBoards: 3 }, rig.deps({ fetch, costs: dearCosts, options: oneWorker(15 * MINUTE) }));
    const order = await fetchedIds('run-1');
    expect(order).toEqual([1, 2, 3, 4, 6, 7, 8, 9].slice(0, order.length)); // the actives of ITS class go on, in due order; board 5 and the candidates do not run
    expect(order).not.toContain(5);
    expect(order).not.toContain(21);
    expect(order).not.toContain(22);
    expect(order.length).toBeGreaterThanOrEqual(5);
    expect(summary.carryOver?.due).toBe(1 + 2 + (9 - 1 - order.length)); // board 5, both candidates, and the actives the time did not reach
    expect(summary.leasesUnreleased).toEqual([]);
    expect(await heldLeases()).toBe(0);
    expect(identity(summary)).toBe(summary.claimed);

    // the next run starts with the whole budget: the dear board is FIRST, the candidates after the actives
    rig.clock.advance(3 * HOUR);
    const next = await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: taking(1_000, inner), costs: dearCosts, options: oneWorker(15 * MINUTE) }));
    const second = await fetchedIds('run-2');
    expect(second[0]).toBe(5);
    expect(next.claimed).toBeGreaterThan(3);
  });
});

describe('(d) D15c fix round (Checker D15c-1): the end of a slice is a STOP, through the runner', () => {
  test('the Checker\'s probe: a 750-job Greenhouse candidate sliced to end at the limit, 1.5 s a request, ONE 502 that takes 19 s when 20.5 s of the slice are left and a retry that crosses the end: no request starts after the end, the wave ends inside its plan plus the margin, the board saves what it fetched as details_deferred', async () => {
    // five cheap active boards first (they take the first seconds of the budget, so the candidate does not fit at its full price and is admitted as a SLICE in a later wave), then the candidate
    for (let id = 1; id <= 5; id += 1) {
      await rig.addCompany(id);
      await rig.addBoard({
        id,
        feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' },
        tier: 'active',
        extra: { next_due_at: iso(new Date(T0.getTime() - 30 * MINUTE)), last_fetch_at: iso(new Date(T0.getTime() - 150 * MINUTE)), last_healthy_fetch_at: iso(new Date(T0.getTime() - 150 * MINUTE)), last_in_scope_seen_at: iso(new Date(T0.getTime() - HOUR)), last_job_count: 1 },
      });
      rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, [TITLE]) };
    }
    greenhouseBoard('big', 750);
    await candidate(11, { ats: 'greenhouse', slug: 'big', host: GH_HOST });
    const budget = 5 * MINUTE;
    const end = T0.getTime() + budget - WAVE_SAFETY_MS; // the slice of a wave without a board at full price ends at the limit: the budget less the safety margin
    const ghStarts: number[] = [];
    let slowDone = false;
    let afterSlow = false;
    const fetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (!url.includes('greenhouse')) {
        rig.clock.advance(1_000);
        return rig.fetcher(input, init);
      }
      const now = rig.clock.now().getTime();
      ghStarts.push(now);
      if (!slowDone && end - now <= 22_000 && end - now > 0) {
        slowDone = true;
        rig.clock.advance(19_000);
        return new Response('bad gateway', { status: 502 });
      }
      rig.clock.advance(slowDone && !afterSlow ? 3_000 : 1_500);
      if (slowDone) afterSlow = true;
      return rig.fetcher(input, init);
    };
    const summary = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch, options: oneWorker(budget) }));
    expect(slowDone).toBe(true);
    expect(ghStarts.filter((at) => at >= end), 'Greenhouse requests that STARTED at or after the end of the slice').toEqual([]);
    expect(summary.outcomes).toEqual({ healthy: 5 });
    expect(summary.convergence.converging.boards + summary.convergence.stalled.length).toBe(1);
    expect(summary).toMatchObject({ claimed: 6, committed: 6, dropped: [], leasesUnreleased: [] });
    const wave = summary.waves.at(-1);
    expect(wave?.claimed).toBe(1);
    expect(wave?.estimatedMs).toBeGreaterThanOrEqual(MIN_USEFUL_SLICE_MS);
    expect(rig.clock.now().getTime() - end).toBeLessThanOrEqual(20_000); // planned end plus the margin, never the 8 minutes of the probe
    expect(rig.clock.now().getTime() - T0.getTime()).toBeLessThan(budget); // and inside the shard budget
    const row = await boardRow(11);
    expect(row.last_healthy_fetch_at).toBeNull();
    expect(row.consecutive_failures).toBe(0);
    expect(await postingCount(11)).toBeGreaterThan(100);
    expect(await postingCount(11)).toBeLessThan(750);
    expect(await heldLeases()).toBe(0);
  });
});
