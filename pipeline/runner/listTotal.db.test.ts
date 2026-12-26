// Row BK2, backlog 257 a, on a REAL local PostgreSQL (`npm run test:db`): a capped run (`failed` / `details_deferred`) with a whole list stores the list total as `boards.last_job_count`.
// The REAL Workday adapter, `guardedFetch`, `classifyFetch`, the commit, the claim and the wave planner run over a generated tenant served by a fake `fetch` whose requests TAKE fake time (one worker). No network.
//   (a) a 2,000-posting tenant, never fetched, with a shard that holds the whole list walk: the capped run stores 2000, it is not a healthy fetch and counts no failure;
//   (b) the NEXT plan prices that board from the stored total: a 2-minute shard cannot hold `list time + 20 s` (222 s) and the summary names it; with no stored total (the behaviour before) nothing is named;
//   (c) a capped run never closes, misses or hides a posting, whatever the stored total says;
//   (d) a capped run whose list is not whole (the slice ended inside the walk) records nothing;
//   (e) a later healthy run behaves as before: receipt, no suspect row, the same count;
//   (f) the baseline is only ever RAISED by a capped run (BK2-3): healthy 10, capped 710, complete 10 is judged like healthy 710 then 10; healthy 402, capped 152, complete 152 stays suspect and nothing closes.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FetchLike } from '../core/adapter.ts';
import { detailOf, detailUrl, fakeWorkday, generatedTenant, HOST as WORKDAY_HOST, json, listItem, listPage, SITE as WORKDAY_SITE } from '../adapters/workday/testing/support.ts';
import { SLICE_NEVER_FITS } from './cost/constants.ts';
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
const board = async () => (await rig.rows(`SELECT tier, last_job_count, last_healthy_fetch_at, consecutive_failures FROM boards WHERE id = 1`))[0] as { tier: string; last_job_count: number | null; last_healthy_fetch_at: Date | null; consecutive_failures: number };
const outcomes = async () => ((await rig.rows(`SELECT outcome FROM fetches ORDER BY id`)) as { outcome: string }[]).map((row) => row.outcome);

async function addBoard(): Promise<void> {
  await rig.addCompany(1);
  await rig.addBoard({ id: 1, feed: { ats: 'workday', slug: WORKDAY_SITE, host: WORKDAY_HOST }, tier: 'candidate', extra: { created_at: '2026-12-01T00:00:00Z' } });
  await rig.setActive(LABEL);
}

function tenant(postings: number, skip = 0) {
  const generated = generatedTenant(postings, 20, () => ({ title: TITLE }));
  if (skip === 0) return fakeWorkday({ list: generated.list, details: generated.details, now: rig.clock.now });
  // a list that no longer holds the first `skip` postings (they would be misses on a healthy run)
  const items = generated.items.slice(skip);
  return fakeWorkday({ list: (offset) => json(listPage(items.slice(offset, offset + 20), items.length)), details: generated.details, now: rig.clock.now });
}

describe('(a) and (b) a big tenant: the capped run stores the total and the next plan prices from it', () => {
  test('2,000 postings, a 10-minute shard (the walk is 200 s): last_job_count becomes 2000, no healthy fetch, no failure; the next 2-minute shard names the board (222 s needed); before the change nothing was stored and nothing was named', async () => {
    await addBoard();
    const workday = tenant(2_000);
    const first = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(10 * MINUTE) }));
    expect(workday.lists()).toHaveLength(100); // the whole list was walked
    expect(workday.details().length).toBeGreaterThan(0);
    expect(workday.details().length).toBeLessThan(2_000);
    expect(first.convergence.converging.boards).toBe(1);
    expect(await outcomes()).toEqual(['failed']);
    expect(await board()).toMatchObject({ tier: 'candidate', last_job_count: 2_000, last_healthy_fetch_at: null, consecutive_failures: 0 });

    // the board is due again; a shard of 2 minutes (90 s after the safety margin) cannot hold max(180 s, 200 s + 20 s)
    rig.clock.advance(20 * MINUTE);
    const again = tenant(2_000);
    const second = await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: taking(2_000, again.fetch), options: oneWorker(2 * MINUTE) }));
    expect(second).toMatchObject({ claimed: 0, committed: 0 });
    expect(again.lists()).toHaveLength(0);
    expect(second.convergence.neverFits).toEqual([{ boardId: 1, requiredMs: 222_000, reason: SLICE_NEVER_FITS }]);
  });
});

describe('(c) a capped run never closes, misses or hides anything', () => {
  test('a board that completed with 40 postings, then a capped run over a 2,000-posting list that no longer holds the first 5: those 5 stay open with no miss, the receipt does not move, the total is stored', async () => {
    await addBoard();
    const small = tenant(40);
    await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, small.fetch), options: oneWorker(10 * MINUTE) }));
    expect(await outcomes()).toEqual(['healthy']);
    const healthy = await board();
    expect(healthy.last_job_count).toBe(40);
    expect(healthy.last_healthy_fetch_at).not.toBeNull();
    const before = await rig.rows(`SELECT external_id, lifecycle, miss_count FROM postings ORDER BY external_id`);
    expect(before).toHaveLength(40);

    await rig.session.query(`UPDATE boards SET next_due_at = $1 WHERE id = 1`, [rig.clock.now()]);
    rig.clock.advance(MINUTE);
    const big = tenant(2_000, 5);
    await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: taking(2_000, big.fetch), options: oneWorker(10 * MINUTE) }));
    expect(await outcomes()).toEqual(['healthy', 'failed']);
    const after = await board();
    expect(after.last_job_count).toBe(1_995);
    expect(after.last_healthy_fetch_at).toEqual(healthy.last_healthy_fetch_at);
    expect(after.consecutive_failures).toBe(0);
    const rows = (await rig.rows(`SELECT external_id, lifecycle, miss_count FROM postings WHERE external_id = ANY($1) ORDER BY external_id`, [before.map((row) => row.external_id)])) as { external_id: string; lifecycle: string; miss_count: number }[];
    expect(rows).toHaveLength(40);
    expect(rows.every((row) => row.lifecycle === 'open' && row.miss_count === 0)).toBe(true);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE lifecycle <> 'open'`)).toEqual([{ n: 0 }]);
  });
});

describe('(d) a capped run whose list is not whole records nothing', () => {
  test('a 30-second shard ends inside the 100-page list walk: the run is a floor, last_job_count stays null and the board stays a candidate', async () => {
    await addBoard();
    const workday = tenant(2_000);
    await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(30_000) }));
    expect(workday.lists().length).toBeLessThan(100);
    expect(await outcomes()).toEqual(['failed']);
    expect(await board()).toMatchObject({ tier: 'candidate', last_job_count: null, last_healthy_fetch_at: null });

    // and a previously stored count is left where it was
    await rig.session.query(`UPDATE boards SET last_job_count = 77, next_due_at = $1 WHERE id = 1`, [rig.clock.now()]);
    rig.clock.advance(MINUTE);
    const again = tenant(2_000);
    await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: taking(2_000, again.fetch), options: oneWorker(30_000) }));
    expect((await board()).last_job_count).toBe(77);
  });
});

describe('(e) a later healthy run behaves as before', () => {
  test('300 postings: a capped run stores 300, the next run (a long shard) completes it as a healthy fetch with the same count, and no suspect row is written', async () => {
    await addBoard();
    const workday = tenant(300);
    // 5 minutes: the walk (15 pages, 30 s) plus about 120 details, so the run is capped with the list whole
    await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, workday.fetch), options: oneWorker(5 * MINUTE) }));
    expect(await outcomes()).toEqual(['failed']);
    expect(await board()).toMatchObject({ last_job_count: 300, last_healthy_fetch_at: null });

    rig.clock.advance(20 * MINUTE);
    const finish = tenant(300);
    // the details stored by the first run are `known`: the second run fetches only the rest
    await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: taking(2_000, finish.fetch), options: oneWorker(30 * MINUTE) }));
    const outs = await outcomes();
    expect(outs[outs.length - 1]).toBe('healthy');
    expect(outs).not.toContain('suspect');
    const done = await board();
    expect(done.last_job_count).toBe(300);
    expect(done.last_healthy_fetch_at).not.toBeNull();
    expect(done.consecutive_failures).toBe(0);
  });
});

/** A tenant of `count` postings numbered from `from` (ids that earlier tenants do not have). */
function numbered(from: number, count: number) {
  const items = Array.from({ length: count }, (_, i) => listItem(from + i));
  const details = Object.fromEntries(items.map((item, i) => [detailUrl(item.externalPath as string), json(detailOf(from + i, {}, { title: TITLE }))]));
  return fakeWorkday({ list: (offset) => json(listPage(items.slice(offset, offset + 20), count)), details, now: rig.clock.now });
}
const dueNow = async () => {
  await rig.session.query(`UPDATE boards SET next_due_at = $1 WHERE id = 1`, [rig.clock.now()]);
  rig.clock.advance(MINUTE);
};
const openCount = async () => ((await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'open'`))[0] as { n: number }).n;

describe('(f) a capped run only RAISES the baseline the suspect guard compares against (BK2-3)', () => {
  test('healthy 10, capped 710, complete 10: the guard compares 10 with 710 like it would after a healthy 710, so the 10 is suspect; the receipt stays and nothing closes', async () => {
    await addBoard();
    const small = tenant(10);
    await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, small.fetch), options: oneWorker(10 * MINUTE) }));
    const healthy = await board();
    expect(healthy).toMatchObject({ last_job_count: 10 });
    await dueNow();
    const big = tenant(710);
    await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: taking(2_000, big.fetch), options: oneWorker(10 * MINUTE) }));
    expect(await outcomes()).toEqual(['healthy', 'failed']);
    expect(await board()).toMatchObject({ last_job_count: 710 }); // raised: the planner can size the next slice
    await dueNow();
    const shrunk = tenant(10);
    await rig.shard({ runId: 'run-3' }, rig.deps({ fetch: taking(2_000, shrunk.fetch), options: oneWorker(10 * MINUTE) }));
    expect(await outcomes()).toEqual(['healthy', 'failed', 'suspect']);
    const after = await board();
    expect(after.last_healthy_fetch_at).toEqual(healthy.last_healthy_fetch_at);
    expect(after.last_job_count).toBe(710);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE lifecycle <> 'open'`)).toEqual([{ n: 0 }]);
  });

  test('healthy 250, capped 100, two complete 100 polls: the baseline stays 250, both polls are suspect (as at HEAD), no receipt, and the 250 postings stay open', async () => {
    await addBoard();
    const big = tenant(250);
    await rig.shard({ runId: 'run-1' }, rig.deps({ fetch: taking(2_000, big.fetch), options: oneWorker(30 * MINUTE) }));
    expect(await outcomes()).toEqual(['healthy']);
    const healthy = await board();
    expect(healthy.last_job_count).toBe(250);
    expect(await openCount()).toBe(250);

    await dueNow();
    const capped = numbered(1_001, 100);
    await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: taking(2_000, capped.fetch), options: oneWorker(4 * MINUTE) }));
    expect((await outcomes()).slice(1)).toEqual(['failed']);
    expect((await board()).last_job_count).toBe(250); // 100 would LOWER (a Workday run saves at most 300 details, so 250 is the biggest healthy first run) the baseline: not written

    for (const run of ['run-3', 'run-4']) {
      await dueNow();
      const complete = numbered(1_001, 100);
      await rig.shard({ runId: run }, rig.deps({ fetch: taking(2_000, complete.fetch), options: oneWorker(30 * MINUTE) }));
    }
    expect((await outcomes()).slice(1)).toEqual(['failed', 'suspect', 'suspect']);
    const after = await board();
    expect(after.last_healthy_fetch_at).toEqual(healthy.last_healthy_fetch_at);
    expect(after.last_job_count).toBe(250);
    const closed = (await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE lifecycle <> 'open' AND external_id NOT LIKE 'R-301%'`)) as { n: number }[];
    expect(closed).toEqual([{ n: 0 }]);
    expect(await openCount()).toBeGreaterThanOrEqual(250);
  });
});
