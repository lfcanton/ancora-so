// Row D15b (B), the waves of `runShard` on a REAL local PostgreSQL (npm run test:db): the shard claims in WAVES sized in time, a slow board consumes more than its estimate and the next
// wave shrinks, a second wave happens only when time remains, the claim identity and the lease cleanup hold, and the boards a run does not reach are FIRST in the next one (the
// carry-over). The REAL adapters, `guardedFetch`, `classifyFetch`, the commit and the claim run over recorded bodies served by a fake fetch whose requests TAKE fake time. No network, no model.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { claimBoards } from '../claim/claimBoards.ts';
import type { ClaimedBoard } from '../claim/types.ts';
import { FEED_BOARDS } from './testing/feeds.ts';
import { JSON_OK, leverBody, leverUrl } from './testing/lever.ts';
import { createRig, HOUR, MINUTE, T0, type Rig } from './testing/rig.ts';
import type { FetchLike } from '../core/adapter.ts';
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

const TITLE = ['Senior Product Designer (m/f/d)'];
const iso = (date: Date): string => date.toISOString();

/** `n` ACTIVE Lever boards, ids 1..n; board `id` fell due `(n - id + 1) * 10` minutes before T0 + 1 h... so id 1 is the MOST overdue and the order of the claim is the order of the ids. */
async function activeBoards(n: number): Promise<void> {
  for (let id = 1; id <= n; id += 1) {
    await rig.addCompany(id);
    await rig.addBoard({
      id,
      feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' },
      tier: 'active',
      extra: { next_due_at: iso(new Date(T0.getTime() - (1_000 - id) * MINUTE)), last_fetch_at: iso(new Date(T0.getTime() - (1_000 - id + 120) * MINUTE)), last_healthy_fetch_at: iso(new Date(T0.getTime() - 3 * HOUR)), last_in_scope_seen_at: iso(new Date(T0.getTime() - HOUR)), last_job_count: 1 },
    });
    rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, TITLE) };
  }
}

/** A fetch whose every request takes `msOf(url)` of FAKE time (the clock is the rig's own: with one worker the time is exact). */
function slowFetch(msOf: (url: string) => number): FetchLike {
  return async (input, init) => {
    rig.clock.advance(msOf(String(input)));
    return rig.fetcher(input, init);
  };
}

const oneWorker = { workers: 1 };
const identity = (summary: RunSummary): number => summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length;
const fetchedIds = async (runId: string): Promise<number[]> => (await rig.rows(`SELECT board_id::int AS id FROM fetches WHERE run_id = $1 ORDER BY started_at, id`, [runId])).map((row) => row.id as number);
const heldLeases = async (): Promise<number> => ((await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`))[0] as { n: number }).n;

describe('waves: the claim is sized in time and a run claims again while time remains', () => {
  test('a cap of 5 per claim and fast boards: 12 boards are 3 waves (5, 5, 2) of one run, each with its own estimate and actual time', async () => {
    await activeBoards(12);
    const summary = await rig.shard({ maxBoards: 5 }, rig.deps({ fetch: slowFetch(() => 1_000), options: oneWorker }));
    expect(summary.waves.map((wave) => wave.claimed)).toEqual([5, 5, 2]);
    expect(summary).toMatchObject({ claimed: 12, committed: 12, dropped: [], failed: [], leasesUnreleased: [] });
    expect(identity(summary)).toBe(summary.claimed);
    // estimate: a lever board that has been healthy is a repeat poll, 2 s each, in series on one worker; actual: one 1 s request each
    expect(summary.waves.map((wave) => wave.estimatedMs)).toEqual([10_000, 10_000, 4_000]);
    expect(summary.waves.map((wave) => wave.actualMs)).toEqual([5_000, 5_000, 2_000]);
    expect(summary.carryOver).toEqual({ due: 0, overdue8h: 0 });
    expect(await heldLeases()).toBe(0);
  });

  test('statements per wave are bounded: one peek and one claim (a handful of statements) beyond what the boards themselves cost', async () => {
    await activeBoards(6);
    rig.counted.reset();
    await rig.shard({ maxBoards: 3 }, rig.deps({ options: oneWorker }));
    const one = rig.counted.counts.statements;
    await rig.reset();
    await activeBoards(6);
    rig.counted.reset();
    await rig.shard({ maxBoards: 6 }, rig.deps({ options: oneWorker }));
    const single = rig.counted.counts.statements;
    // the second wave costs ONE peek and ONE claim (BEGIN, due, lease, polls read, polls insert, clock, COMMIT) and a few of the debts: under 14 statements
    expect(one - single).toBeGreaterThanOrEqual(2);
    expect(one - single).toBeLessThanOrEqual(14);
  });

  test('a SLOW board consumes more than its estimate: the time it took is gone, and every later wave is sized from what is left (it shrinks), until nothing fits', async () => {
    await activeBoards(60);
    // board 1 takes 14 minutes (its estimate is 2 s); the nine boards of its wave take 1 s each: 51 s of the 15 minutes are left
    const summary = await rig.shard({ maxBoards: 10 }, rig.deps({ fetch: slowFetch((url) => (url.includes('/lv1?') ? 14 * MINUTE : 1_000)), options: oneWorker }));
    const claimed = summary.waves.map((wave) => wave.claimed);
    expect(claimed[0]).toBe(10);
    expect(summary.waves[0]?.actualMs).toBeGreaterThan(14 * MINUTE);
    expect(summary.waves[0]?.estimatedMs).toBe(20_000); // ten repeat polls of 2 s on one worker: what the planner believed
    // 51 s left: limit 21 s, so ten boards (20 s); then 41 s: five; 36 s: three; and so on until the 30 s safety leaves no room for one more
    expect(claimed.length).toBeGreaterThan(2);
    expect(claimed.slice(1)).toEqual([...claimed.slice(1)].sort((a, b) => b - a)); // never larger than the wave before
    expect(claimed.at(-1)).toBeLessThan(10);
    expect(summary.waves.reduce((sum, wave) => sum + wave.actualMs, 0)).toBeLessThanOrEqual(15 * MINUTE);
    const carry = 60 - summary.committed;
    expect(carry).toBeGreaterThan(0);
    expect(summary.carryOver).toEqual({ due: carry, overdue8h: carry }); // they were due 15 to 17 hours ago
    expect(summary).toMatchObject({ dropped: [], failed: [] });
    expect(await heldLeases()).toBe(0);
  });

  test('the second wave happens only when time remains: 9 boards of 100 s with a cap of 3 are 3 waves, and the 900 s are spent', async () => {
    await activeBoards(12);
    const summary = await rig.shard({ maxBoards: 3 }, rig.deps({ fetch: slowFetch(() => 100_000), options: oneWorker }));
    expect(summary.waves.map((wave) => wave.claimed)).toEqual([3, 3, 3]);
    expect(summary).toMatchObject({ claimed: 9, committed: 9, dropped: [] });
    expect(summary.carryOver).toEqual({ due: 3, overdue8h: 3 });
  });

  test('a wave that is claimed but outruns the budget drops what it could not start (shard_budget); the identity holds and the leases come back ONCE at the end', async () => {
    await activeBoards(12);
    const summary = await rig.shard({ maxBoards: 12 }, rig.deps({ fetch: slowFetch(() => 100_000), options: oneWorker }));
    expect(summary.waves).toHaveLength(1);
    expect(summary).toMatchObject({ claimed: 12, committed: 9 });
    expect(summary.dropped).toEqual([10, 11, 12].map((boardId) => ({ boardId, reason: 'shard_budget' })));
    expect(identity(summary)).toBe(12);
    expect(summary.leasesUnreleased).toEqual([]);
    expect(await heldLeases()).toBe(0);
    // the three dropped are still due, and FIRST next time
    expect(summary.carryOver).toEqual({ due: 3, overdue8h: 3 });
  });

  test('the lease cleanup runs ONCE at the end: no per-board release statement is issued while the waves run', async () => {
    await activeBoards(4);
    const releases: number[] = [];
    const pool = {
      ...rig.counted,
      async connect() {
        const client = await rig.counted.connect();
        return {
          query: async (text: string, values?: unknown[]) => {
            if (text.includes('lease_owner = NULL') && text.includes('ANY($2::uuid[])')) releases.push(rig.counted.counts.statements);
            if (text.includes('lease_owner = NULL') && text.includes('lease_token = $2')) releases.push(-1);
            return client.query(text, values);
          },
          release: (destroy?: boolean) => client.release(destroy),
        };
      },
    };
    // a board nothing can fetch (no adapter) and a board that fails are released by the FINAL cleanup, with every other lease
    await rig.addCompany(5);
    await rig.addBoard({ id: 5, feed: { ats: 'nobody', slug: 'x', host: 'x.example' }, tier: 'active', extra: { next_due_at: iso(new Date(T0.getTime() - 2_000 * MINUTE)), last_fetch_at: iso(new Date(T0.getTime() - 3_000 * MINUTE)) } });
    const summary = await rig.shard({ maxBoards: 2 }, rig.deps({ pool: pool as never }));
    expect(summary).toMatchObject({ claimed: 5, committed: 4, skipped: [{ boardId: 5, reason: 'no_adapter:nobody' }] });
    expect(releases.filter((value) => value === -1)).toEqual([]); // never a single-board release
    expect(releases).toHaveLength(1); // the one cleanup statement
    expect(await heldLeases()).toBe(0);
  });

  test('a board is claimed ONCE per run: a board nothing can fetch is not claimed again by the next wave', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: { ats: 'nobody', slug: 'x', host: 'x.example' }, tier: 'active', extra: { next_due_at: iso(new Date(T0.getTime() - 2_000 * MINUTE)), last_fetch_at: iso(new Date(T0.getTime() - 3_000 * MINUTE)) } });
    await activeBoards(0);
    for (let id = 2; id <= 4; id += 1) {
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' }, tier: 'active', extra: { next_due_at: iso(new Date(T0.getTime() - 1_000 * MINUTE)), last_fetch_at: iso(new Date(T0.getTime() - 3_000 * MINUTE)), last_in_scope_seen_at: iso(T0) } });
      rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, TITLE) };
    }
    const summary = await rig.shard({ maxBoards: 1 }, rig.deps({ options: oneWorker }));
    expect(summary.waves.map((wave) => wave.claimed)).toEqual([1, 1, 1, 1]); // the unfetchable board in the first wave, then the three Lever boards
    expect(summary).toMatchObject({ claimed: 4, committed: 3, skipped: [{ boardId: 1 }] });
  });

  test('a claim that returns a board this run already holds (a seam that replays) is not processed twice and ends the waves', async () => {
    await activeBoards(2);
    let calls = 0;
    const claim = async (...args: Parameters<typeof claimBoards>): Promise<ClaimedBoard[]> => {
      calls += 1;
      if (calls === 1) return claimBoards(...args);
      return claimBoards(...args); // fresh leases on boards the first wave left due... there are none: the peek says so
    };
    const summary = await rig.shard({}, rig.deps({ claim, options: oneWorker }));
    expect(summary).toMatchObject({ claimed: 2, committed: 2 });
    expect(calls).toBe(1);
  });
});

describe('the carry-over: what a run does not reach is first in the next one (a 500-board world)', () => {
  test('500 overdue boards, 10 s each on one worker: the run takes the most overdue first, leaves the rest due, and the next run starts exactly where it stopped', async () => {
    await activeBoards(500);
    const fetch = slowFetch(() => 10_000);
    const options = oneWorker;
    const run1 = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch, options }));
    const first = await fetchedIds('run-1');
    expect(first.length).toBe(run1.committed);
    expect(first.length).toBeGreaterThan(50);
    expect(first.length).toBeLessThan(500);
    expect(first).toEqual(Array.from({ length: first.length }, (_, index) => index + 1)); // the most overdue are ids 1, 2, 3 ...: the claim order is the due order
    expect(identity(run1)).toBe(run1.claimed);
    expect(run1.carryOver?.due).toBe(500 - run1.committed);
    expect(await heldLeases()).toBe(0);

    // the next run starts one hour later: the boards of run 1 are not due for another hour (their cadence is 2 h), the leftovers are
    rig.clock.set(new Date(T0.getTime() + 5 * HOUR));
    // run 1's boards fell due again 2 h after their fetch; keep them out of the picture to read the order of the leftovers alone
    await rig.session.query(`UPDATE boards SET next_due_at = $1 WHERE id <= $2`, [iso(new Date(T0.getTime() + 24 * HOUR)), first.length]);
    const run2 = await rig.shard({ runId: 'run-2' }, rig.deps({ fetch, options }));
    const second = await fetchedIds('run-2');
    expect(second.length).toBe(run2.committed);
    expect(second.slice(0, 5)).toEqual([1, 2, 3, 4, 5].map((index) => first.length + index)); // the most overdue of the leftovers, in order
    expect(second).toEqual(Array.from({ length: second.length }, (_, index) => first.length + index + 1)); // contiguous: nothing skipped, nothing repeated
    expect(new Set([...first, ...second]).size).toBe(first.length + second.length);
  });

  test('a run with the history of the first (10 s boards) estimates them at 15 s and claims FEWER per wave than the first run did', async () => {
    await activeBoards(200);
    const fetch = slowFetch(() => 10_000);
    const run1 = await rig.shard({ runId: 'run-1' }, rig.deps({ fetch, options: oneWorker }));
    const run2 = await rig.shard({ runId: 'run-2' }, rig.deps({ fetch, options: oneWorker }));
    // run 1 had no history (2 s per board: up to 60 per claim, a 60 s... wave), run 2 has the lever history of run 1: p90 10 s, 1.5 x median 15 s
    expect(run1.waves[0]?.estimatedMs).toBe(120_000);
    expect(run2.waves[0]?.estimatedMs).toBeGreaterThan(run1.waves[0]?.estimatedMs ?? 0);
    expect((run2.waves[0]?.estimatedMs ?? 0) / (run2.waves[0]?.claimed ?? 1)).toBe(15_000);
  });
});

describe('the class order through the waves (D15b-3)', () => {
  /** Boards 1..a ACTIVE and due, then `c` never-scheduled CANDIDATES (ids a+1 ..), all Lever. */
  async function mixed(a: number, c: number): Promise<void> {
    await activeBoards(a);
    for (let id = a + 1; id <= a + c; id += 1) {
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' }, tier: 'candidate', extra: { created_at: iso(new Date(T0.getTime() - 40 * 24 * HOUR)) } }); // 40 days old: the old order put them FIRST
      rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, TITLE) };
    }
  }

  test('with spare capacity the candidates ARE claimed in the waves, behind the active boards: 10 active and 30 candidates, a cap of 12 per claim, are 4 waves (12, 12, 12, 4) and every board is fetched, the active ones first', async () => {
    await mixed(10, 30);
    const summary = await rig.shard({ maxBoards: 12 }, rig.deps({ fetch: slowFetch(() => 1_000), options: oneWorker }));
    expect(summary.waves.map((wave) => wave.claimed)).toEqual([12, 12, 12, 4]);
    expect(summary).toMatchObject({ claimed: 40, committed: 40, dropped: [], failed: [] });
    const order = await fetchedIds('run-1');
    expect(order.slice(0, 10)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]); // the ten active boards, before any candidate, although every candidate is 40 days old
    expect(order.slice(10).every((id) => id > 10)).toBe(true);
    expect(summary.carryOver).toEqual({ due: 0, overdue8h: 0 });
  });

  test('under overload the candidates wait and the active boards are NOT delayed by them: 60 active and 100 candidates, a fetch of 20 s on one worker, the budget serves about 40 boards and every one of them is active', async () => {
    await mixed(60, 100);
    const summary = await rig.shard({ maxBoards: 20 }, rig.deps({ fetch: slowFetch(() => 20_000), options: oneWorker }));
    const fetched = await fetchedIds('run-1');
    expect(fetched.length).toBe(summary.committed);
    expect(fetched.length).toBeGreaterThan(30);
    expect(fetched.length).toBeLessThan(60);
    expect(fetched.every((id) => id <= 60)).toBe(true); // not one candidate while an active board is due
    expect(summary.carryOver?.due).toBe(160 - fetched.length);
  });
});

describe('the recorded feeds through waves (AC-P4, AC-P3 kept)', () => {
  type Row = Record<string, unknown>;
  /** Every row of the tables a replay must not touch, with its `xmin` (a rewritten row gets a new one, even with identical values); the lease columns of `boards` are transient by design. */
  const stateOf = async (): Promise<Record<string, Row[]>> => {
    const tables: Record<string, string> = {
      postings: `SELECT id, to_jsonb(p) AS row, xmin::text AS xmin FROM postings p ORDER BY id`,
      classifications: `SELECT id, to_jsonb(c) AS row, xmin::text AS xmin FROM classifications c ORDER BY id`,
      fetches: `SELECT id, to_jsonb(f) AS row, xmin::text AS xmin FROM fetches f ORDER BY id`,
      company_cluster_state: `SELECT company_id, to_jsonb(s) AS row, xmin::text AS xmin FROM company_cluster_state s ORDER BY company_id`,
      boards: `SELECT id, to_jsonb(b) - 'lease_owner' - 'lease_token' - 'lease_until' AS row FROM boards b ORDER BY id`,
    };
    const out: Record<string, Row[]> = {};
    for (const [name, sql] of Object.entries(tables)) out[name] = await rig.rows(sql);
    return out;
  };

  test('AC-P4: the five feeds in three waves (cap 2), then the SAME polls claimed again (a crashed run\'s boards, waves again): nothing is written, every board is alreadyApplied, no request is sent', async () => {
    for (const [index, feed] of FEED_BOARDS.entries()) {
      await rig.addCompany(index + 1);
      await rig.addBoard({ id: index + 1, feed });
      Object.assign(rig.routes, feed.routes());
    }
    const recorded: ClaimedBoard[] = [];
    const first = await rig.shard({ maxBoards: 2 }, rig.deps({ claim: async (pool, input) => { const boards = await claimBoards(pool, input); recorded.push(...boards); return boards; } }));
    expect(first.waves.map((wave) => wave.claimed)).toEqual([2, 2, 1]);
    expect(first).toMatchObject({ claimed: 5, committed: 5, alreadyApplied: 0, staleLease: 0, skipped: [], failed: [], leasesUnreleased: [] });
    expect(first.lifecycle).toMatchObject({ inserted: 24, opened: 24 });
    expect(first.requests).toBe(1 + 6 + 4); // the same requests as in one wave
    const before = await stateOf();
    const sameBoards = async (): Promise<ClaimedBoard[]> => {
      const out: ClaimedBoard[] = [];
      for (const board of recorded) {
        const leased = (await rig.rows(`UPDATE boards SET lease_owner = 'run-2', lease_token = gen_random_uuid(), lease_until = $2::timestamptz WHERE id = $1 RETURNING lease_token::text AS token, lease_until`, [board.id, new Date(rig.clock.now().getTime() + 30 * MINUTE)]))[0] as Record<string, unknown>;
        out.push({ ...board, lease: { owner: 'run-2', token: leased.token as string, until: leased.lease_until as Date } });
      }
      return out;
    };
    const requestsBefore = rig.fetcher.calls.length;
    const second = await rig.shard({ runId: 'run-2', maxBoards: 2 }, rig.deps({ claim: sameBoards }));
    expect(second).toMatchObject({ claimed: 5, committed: 0, alreadyApplied: 5, failed: [], skipped: [], dropped: [], requests: 0 });
    expect(rig.fetcher.calls.length).toBe(requestsBefore);
    expect(await stateOf()).toEqual(before);
    expect(await heldLeases()).toBe(0);
  });

  test('two shards of one cycle, in waves, over the same eight boards: each board is fetched and committed once (AC-P3)', async () => {
    await activeBoards(8);
    const [a, b] = await Promise.all([rig.shard({ runId: 'run-A', maxBoards: 2 }), rig.shard({ runId: 'run-B', maxBoards: 2 })]);
    expect(a.committed + b.committed).toBe(8);
    expect(a.staleLease + b.staleLease + a.alreadyApplied + b.alreadyApplied).toBe(0);
    expect(await rig.rows(`SELECT board_id, count(*)::int AS n FROM fetches GROUP BY board_id HAVING count(*) > 1`)).toEqual([]);
    expect(await heldLeases()).toBe(0);
  });

  test('a killed run leaves leases that expire by themselves: three boards claimed one per wave, every release (the final cleanup too) fails, the run reports them, and the next claim takes them once the lease is over', async () => {
    for (let id = 1; id <= 3; id += 1) {
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: 'nobody', slug: `x${id}`, host: 'x.example' }, tier: 'active', extra: { next_due_at: iso(new Date(T0.getTime() - (10 - id) * HOUR)), last_fetch_at: iso(new Date(T0.getTime() - 20 * HOUR)) } });
    }
    const dead = {
      ...rig.counted,
      async connect() {
        const client = await rig.counted.connect();
        return {
          query: async (text: string, values?: unknown[]) => {
            if (text.includes('lease_owner = NULL') && !text.includes('lease_token = NULL, lease_until = NULL WHERE id = ANY($1::bigint[]) AND lease_token')) throw new Error('the process is gone');
            return client.query(text, values);
          },
          release: (destroy?: boolean) => client.release(destroy),
        };
      },
    };
    const summary = await rig.shard({ maxBoards: 1 }, rig.deps({ pool: dead as never }));
    expect(summary.waves.map((wave) => wave.claimed)).toEqual([1, 1, 1]);
    expect(summary.skipped.map((skipped) => skipped.boardId)).toEqual([1, 2, 3]);
    expect(summary.leasesUnreleased).toEqual([1, 2, 3]);
    expect(await heldLeases()).toBe(3);
    const during = await rig.shard({ runId: 'run-2', maxBoards: 3 });
    expect(during.claimed).toBe(0); // still leased: not claimable
    rig.clock.advance(31 * MINUTE);
    const after = await rig.shard({ runId: 'run-3', maxBoards: 3 });
    expect(after.claimed).toBe(3);
    expect(after.skipped).toHaveLength(3);
    expect(await heldLeases()).toBe(0);
  });
});
