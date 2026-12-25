// Row D27a (J134 c): the per-source OFF switch (`ats_terms.enabled`) in the claim, the cost model, the shard plan and the runner, on a REAL local PostgreSQL (npm run test:db). The
// REAL claim, adapters, commit and view run over recorded bodies served by a fake fetch; no network, no model. The view's own tests are in `db/visibleView.db.test.ts`, the CLI's in
// `scripts/source.db.test.ts`.
//
// What is pinned here: a board of a switched-off source is never claimed, leased, given a poll, peeked, planned, priced or counted as carry-over (ONE SQL condition in `DUE_WHERE_SQL`), the
// plan of a world with those boards equals the plan of the world without them, a board that is mid-run when the switch flips commits safely and its postings are hidden by the view, switching
// back on brings the boards back in the normal due order, and a source that was off for 30 days cannot starve the active boards of another source.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { planShardsCli } from '../../scripts/plan-shards.ts';
import { claimBoards } from '../claim/claimBoards.ts';
import { makeClaimPolicy } from '../claim/policy.ts';
import { buildPeekQuery, loadPlanBoards, peekDue, readCarryOver } from './cost/load.ts';
import { JSON_OK, leverBody, leverUrl } from './testing/lever.ts';
import { createRig, HOUR, LABEL, MINUTE, T0, type Rig } from './testing/rig.ts';
import type { FetchLike } from '../core/adapter.ts';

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

const iso = (ms: number): string => new Date(ms).toISOString();
const TITLES = ['Senior Product Designer (m/f/d)', 'UX Researcher', 'Account Executive', 'Designer'];

const switchOff = (ats: string, reason = 'terms question open') =>
  rig.session.query(`UPDATE ats_terms SET enabled = false, disabled_at = $2::timestamptz, disabled_reason = $3 WHERE ats = $1`, [ats, iso(T0.getTime() - MINUTE), reason]);
const switchOn = (ats: string) => rig.session.query(`UPDATE ats_terms SET enabled = true, disabled_at = NULL, disabled_reason = NULL WHERE ats = $1`, [ats]);
const release = () => rig.session.query(`UPDATE boards SET lease_owner = NULL, lease_token = NULL, lease_until = NULL`);

/** `count` ACTIVE boards of `ats`, ids from `from`, each due `lateMs` before T0 and last healthy 3 h before T0 (a steady, lever-shaped world). */
async function dueBoards(ats: string, count: number, from: number, lateMs = HOUR, extra: Record<string, unknown> = {}): Promise<void> {
  for (let id = from; id < from + count; id += 1) {
    await rig.addCompany(id);
    await rig.addBoard({
      id,
      feed: { ats, slug: `s${id}`, host: ats === 'lever' ? 'api.lever.co' : ats === 'workday' ? `t${id}.wd3.myworkdayjobs.com` : `h${id}.example` },
      tier: 'active',
      extra: { next_due_at: iso(T0.getTime() - lateMs), last_fetch_at: iso(T0.getTime() - lateMs - 2 * HOUR), last_healthy_fetch_at: iso(T0.getTime() - 3 * HOUR), last_in_scope_seen_at: iso(T0.getTime() - HOUR), last_job_count: 1, ...extra },
    });
  }
}

const ONE_SHARD = makeClaimPolicy({ shardCount: 1 });
const claimIds = async (maxBoards: number, now: Date = T0, runId = 'run-1'): Promise<number[]> => (await claimBoards(rig.pool, { runId, shardIndex: 0, maxBoards, claimPolicy: ONE_SHARD, clock: () => now })).map((board) => board.id);
const count = async (sql: string, values?: unknown[]): Promise<number> => ((await rig.rows(sql, values))[0] as { n: number }).n;

describe('the claim: a board of a switched-off source is never taken', () => {
  test('10 due boards (6 lever, 4 ashby): the claim takes 10 before, 6 with ashby OFF (no lease, no poll for the 4), and 10 again after switching it on, in the normal due order', async () => {
    await dueBoards('lever', 6, 1);
    await dueBoards('ashby', 4, 7);
    expect((await claimIds(100)).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(await count(`SELECT count(*)::int AS n FROM scheduled_polls`)).toBe(10);

    await release();
    await rig.session.query(`DELETE FROM scheduled_polls`);
    await switchOff('ashby');
    const ashbyBefore = await rig.rows(`SELECT md5(string_agg(to_jsonb(b)::text, ',' ORDER BY id)) AS h FROM boards b WHERE ats = 'ashby'`);
    expect((await claimIds(100, T0, 'run-2')).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(await count(`SELECT count(*)::int AS n FROM scheduled_polls`)).toBe(6); // 6, not 10: a disabled board gets no poll
    expect(await count(`SELECT count(*)::int AS n FROM scheduled_polls p JOIN boards b ON b.id = p.board_id WHERE b.ats = 'ashby'`)).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM boards WHERE ats = 'ashby' AND (lease_owner IS NOT NULL OR lease_token IS NOT NULL OR lease_until IS NOT NULL)`)).toBe(0);
    // not one column of the four ashby boards changed (the claim did not touch them)
    expect(await rig.rows(`SELECT md5(string_agg(to_jsonb(b)::text, ',' ORDER BY id)) AS h FROM boards b WHERE ats = 'ashby'`)).toEqual(ashbyBefore);

    await release();
    await rig.session.query(`DELETE FROM scheduled_polls`);
    await switchOn('ashby');
    expect((await claimIds(100, T0, 'run-3')).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test('a source with no ats_terms row is on; a source of another name is not affected by the switch of lever', async () => {
    await dueBoards('lever', 2, 1);
    await dueBoards('ashby', 2, 3);
    await rig.session.query(`DELETE FROM ats_terms WHERE ats = 'ashby'`);
    await switchOff('lever');
    expect((await claimIds(100)).sort((a, b) => a - b)).toEqual([3, 4]);
  });

  test('the switch is read inside the claim statement, not cached: a flip between two claims of one process changes the second', async () => {
    await dueBoards('lever', 3, 1);
    expect(await claimIds(1)).toEqual([1]);
    await switchOff('lever');
    expect(await claimIds(10, T0, 'run-2')).toEqual([]); // boards 2 and 3 are due and free, and not taken
    await switchOn('lever');
    expect((await claimIds(10, T0, 'run-3')).sort((a, b) => a - b)).toEqual([2, 3]);
  });
});

describe('the plan and the cost model never see a switched-off source', () => {
  const env = (extra: Record<string, string> = {}) => ({ DATABASE_URL: rig.db.url, PLAN_NOW: iso(T0.getTime()), ...extra });
  const sink = () => {
    const chunks: string[] = [];
    return { chunks, write: (text: string) => chunks.push(text) };
  };
  const plan = async (): Promise<unknown> => {
    const stdout = sink();
    expect((await planShardsCli(env(), { stdout, stderr: sink() })).code).toBe(0);
    return JSON.parse(stdout.chunks[0] as string);
  };
  /** 60 Workday tenants still converging (first-poll cost, 11 minutes each): the heaviest thing the planner prices. */
  const workdayWorld = (): Promise<void> => dueBoards('workday', 60, 101, HOUR, { last_healthy_fetch_at: null });

  test('the plan:shards answer with 60 heavy boards switched off is EXACTLY the answer of the world without them; with the switch on it is bigger (the boards were priced)', async () => {
    await dueBoards('recruitee', 40, 1);
    const without = await plan();
    expect(without).toEqual({ shardCount: 1, matrix: [0], overflow: false, worstLatenessHours: 0, limitedBy: null });
    await workdayWorld();
    const priced = (await plan()) as { shardCount: number };
    expect(priced.shardCount).toBeGreaterThan(4); // 60 x 677 s: the planner prices them when they are on
    await switchOff('workday');
    expect(await plan()).toEqual(without);
  });

  test('peek, plan input and carry-over read the same condition as the claim: none of the 60 boards is peeked, planned or counted, and the counts equal the world without them', async () => {
    await dueBoards('recruitee', 40, 1);
    const base = { now: T0, shardCount: 1, shardIndex: 0 };
    const world = async () => ({
      peeked: (await peekDue(rig.session, { ...base, limit: 1000 })).map((board) => board.id),
      planned: (await loadPlanBoards(rig.session, { now: T0 })).map((board) => board.id),
      carry: await readCarryOver(rig.session, base),
    });
    const without = await world();
    expect(without.carry).toEqual({ due: 40, overdue8h: 0 });
    await workdayWorld();
    const on = await world();
    expect(on.peeked).toHaveLength(100);
    expect(on.planned).toHaveLength(100);
    expect(on.carry).toEqual({ due: 100, overdue8h: 0 });
    await switchOff('workday');
    expect(await world()).toEqual(without);
    // and the peek's text still carries the due condition of the claim (one rule, one place)
    expect(buildPeekQuery({ ...base, limit: 5 }).text).toContain('FROM ats_terms WHERE ats_terms.ats = boards.ats AND NOT ats_terms.enabled');
  });

  test('a switched-off source that is 15 hours overdue does not make the fleet look overloaded: the carry-over of a run is what the run itself left, and the waves are sized as without those boards', async () => {
    const lever = async (): Promise<void> => {
      for (let id = 1; id <= 12; id += 1) {
        await rig.addCompany(id);
        await rig.addBoard({
          id,
          feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' },
          tier: 'active',
          extra: { next_due_at: iso(T0.getTime() - (1_000 - id) * MINUTE), last_fetch_at: iso(T0.getTime() - (1_000 - id + 120) * MINUTE), last_healthy_fetch_at: iso(T0.getTime() - 3 * HOUR), last_in_scope_seen_at: iso(T0.getTime() - HOUR), last_job_count: 1 },
        });
        rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, ['Senior Product Designer (m/f/d)']) };
      }
    };
    await lever();
    const alone = await rig.shard({ maxBoards: 5 }, rig.deps({ options: { workers: 1 } }));
    expect(alone.waves.map((wave) => wave.claimed)).toEqual([5, 5, 2]);

    await rig.reset();
    await lever();
    await dueBoards('ashby', 30, 101, 15 * HOUR); // 30 boards, 15 hours past due: more than the 8 h window
    await switchOff('ashby');
    const beforeAshby = await rig.rows(`SELECT md5(string_agg(to_jsonb(b)::text, ',' ORDER BY id)) AS h FROM boards b WHERE ats = 'ashby'`);
    const withOff = await rig.shard({ maxBoards: 5 }, rig.deps({ options: { workers: 1 } }));
    expect(withOff.waves.map((wave) => [wave.claimed, wave.estimatedMs])).toEqual(alone.waves.map((wave) => [wave.claimed, wave.estimatedMs]));
    expect(withOff).toMatchObject({ claimed: 12, committed: 12, carryOver: { due: 0, overdue8h: 0 } });
    expect(rig.fetcher.calls.filter((url) => url.includes('.example'))).toEqual([]); // not one request to an ashby host
    expect(await rig.rows(`SELECT md5(string_agg(to_jsonb(b)::text, ',' ORDER BY id)) AS h FROM boards b WHERE ats = 'ashby'`)).toEqual(beforeAshby);
    expect(await count(`SELECT count(*)::int AS n FROM fetches f JOIN boards b ON b.id = f.board_id WHERE b.ats = 'ashby'`)).toBe(0);
  });
});

describe('a board that is mid-run when the switch flips', () => {
  const heldLeases = (): Promise<number> => count(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`);

  test('finishes its observation (the fence does not care about the switch), its postings stay stored and the view hides them; the next run claims nothing of the source; switching on shows them again with no refetch', async () => {
    for (const id of [1, 2]) {
      await rig.addCompany(id);
      await rig.addBoard({ id, feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' } });
      rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, TITLES) };
    }
    await rig.setActive(LABEL);

    // run 1: no flip. Both boards are fetched, committed, classified; the in-scope postings are visible.
    const first = await rig.shard({}, rig.deps({ options: { workers: 1 } }));
    expect(first).toMatchObject({ claimed: 2, committed: 2, failed: [], dropped: [], staleLease: 0 });
    await rig.syncViewClock();
    const visibleBefore = await rig.visibleExternalIds();
    expect(visibleBefore.length).toBeGreaterThan(0);

    // run 2, 3 h later: the switch flips WHILE board 1 is being fetched (board 2 is already claimed and leased).
    rig.clock.advance(3 * HOUR);
    const flipping: FetchLike = async (input, init) => {
      if (String(input).includes('/lv1?')) await switchOff('lever');
      return rig.fetcher(input, init);
    };
    const claimedBefore = await count(`SELECT count(*)::int AS n FROM scheduled_polls`);
    const second = await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: flipping, options: { workers: 1 } }));
    // the claim was made before the flip: both boards finish their observation, with no stale lease, no failure, no drop
    expect(second).toMatchObject({ claimed: 2, committed: 2, failed: [], dropped: [], staleLease: 0 });
    expect(await heldLeases()).toBe(0);
    expect(await count(`SELECT count(*)::int AS n FROM scheduled_polls`)).toBe(claimedBefore + 2);
    expect(await count(`SELECT count(*)::int AS n FROM fetches WHERE outcome = 'healthy'`)).toBe(4); // two fetches per board over the two runs, all recorded
    expect(await count(`SELECT count(*)::int AS n FROM boards WHERE next_due_at > $1::timestamptz AND tier = 'active'`, [iso(rig.clock.now().getTime())])).toBe(2); // both rescheduled by the normal tier machine
    expect(await count(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'open'`)).toBe(8); // nothing closed, nothing deleted
    // hidden by the view regardless of the commit: all of them, the postings of the board that finished after the flip included
    await rig.syncViewClock();
    expect(await rig.visibleExternalIds()).toEqual([]);

    // run 3, due again: nothing of the source is claimed, nothing is fetched
    rig.clock.advance(3 * HOUR);
    const callsBefore = rig.fetcher.calls.length;
    const third = await rig.shard({ runId: 'run-3' }, rig.deps({ options: { workers: 1 } }));
    expect(third).toMatchObject({ claimed: 0, committed: 0 });
    expect(rig.fetcher.calls.length).toBe(callsBefore);
    expect(await count(`SELECT count(*)::int AS n FROM boards WHERE next_due_at <= $1::timestamptz`, [iso(rig.clock.now().getTime())])).toBe(2); // they are due, and left alone

    // switching on: the postings are visible again only while their board's last healthy fetch is younger than 8 h (run 2's fetch was 3 h ago): the same ones as before, no refetch
    await switchOn('lever');
    await rig.syncViewClock();
    expect(await rig.visibleExternalIds()).toEqual(visibleBefore);
    expect(rig.fetcher.calls.length).toBe(callsBefore);
  });
});

describe('switching on again: the normal due order, no reset, no starvation', () => {
  test('a source that was off for 30 days keeps its tiers and its old due times (nothing is reset); its postings stay hidden by the 8 h rule until a healthy fetch', async () => {
    await dueBoards('ashby', 3, 1, 30 * 24 * HOUR, { last_healthy_fetch_at: iso(T0.getTime() - 30 * 24 * HOUR) });
    await switchOff('ashby');
    const before = await rig.rows(`SELECT id, tier, next_due_at, last_fetch_at, consecutive_failures, not_found_count FROM boards ORDER BY id`);
    await switchOn('ashby');
    expect(await rig.rows(`SELECT id, tier, next_due_at, last_fetch_at, consecutive_failures, not_found_count FROM boards ORDER BY id`)).toEqual(before);
    expect((await claimIds(10)).sort((a, b) => a - b)).toEqual([1, 2, 3]); // they are due at once, by their old due times
  });

  const CAP = 40;
  const RUN = 15 * MINUTE;
  const CADENCE = 2 * HOUR;
  /** 60 steady lever boards (due times spread over one cadence) and, when asked, 300 ACTIVE ashby boards last due 30 days ago that were switched off and on again; 48 runs of 15 minutes, `CAP` boards each, every claimed board healthy at once. */
  async function simulate(withReturningSource: boolean): Promise<{ worstLeverMs: number; leverClaimed: number; ashbyClaimed: number; lastAshbyRun: number; claimedPerRun: number[] }> {
    await rig.reset();
    await dueBoards('lever', 60, 1, 0);
    await rig.session.query(`UPDATE boards SET next_due_at = $1::timestamptz + (id - 1) * interval '2 minutes' WHERE ats = 'lever'`, [iso(T0.getTime())]);
    if (withReturningSource) {
      await dueBoards('ashby', 300, 101, 30 * 24 * HOUR);
      await switchOff('ashby');
      await switchOn('ashby');
    }
    const lateness = new Map<number, number>();
    const claimedPerRun: number[] = [];
    const ashbyFirst = new Map<number, number>();
    let now = new Date(T0.getTime());
    for (let run = 0; run < 48; run += 1, now = new Date(now.getTime() + RUN)) {
      const claimed = await claimBoards(rig.pool, { runId: `r${run}`, shardIndex: 0, maxBoards: CAP, claimPolicy: ONE_SHARD, clock: () => now });
      claimedPerRun.push(claimed.length);
      for (const board of claimed) {
        const due = board.state.nextDueAt?.getTime() ?? now.getTime();
        if (board.ats === 'lever') lateness.set(board.id, Math.max(lateness.get(board.id) ?? 0, now.getTime() - due));
        else if (!ashbyFirst.has(board.id)) ashbyFirst.set(board.id, run);
        // the commit of a healthy poll: the next due time is one cadence later, the lease goes
        await rig.session.query(`UPDATE boards SET next_due_at = $2::timestamptz, last_fetch_at = $3::timestamptz, last_healthy_fetch_at = $3::timestamptz, lease_owner = NULL, lease_token = NULL, lease_until = NULL WHERE id = $1`, [board.id, iso(now.getTime() + CADENCE), iso(now.getTime())]);
      }
    }
    return { worstLeverMs: Math.max(...lateness.values()), leverClaimed: lateness.size, ashbyClaimed: ashbyFirst.size, lastAshbyRun: ashbyFirst.size === 0 ? -1 : Math.max(...ashbyFirst.values()), claimedPerRun };
  }

  test('STARVATION: 300 active boards of a source that was off for 30 days (overdue ratio 360) come back beside 60 active boards of another source; at 40 boards a run every 15 minutes the returning source is drained in 8 runs, no board of the other source is more than 4 h late (it is 1.75 h: the drain time), none is starved, and the cap per run holds', async () => {
    const control = await simulate(false);
    const returning = await simulate(true);
    // control: the steady source alone is never more than one run late
    expect(control.worstLeverMs).toBeLessThanOrEqual(RUN);
    // the cap per run held every time: no burst beyond what a run takes
    expect(Math.max(...returning.claimedPerRun)).toBeLessThanOrEqual(CAP);
    // the returning source was drained (every one of its 300 boards claimed): 300 / 40 = 7.5 runs
    expect(returning.ashbyClaimed).toBe(300);
    expect(returning.lastAshbyRun).toBe(Math.ceil(300 / CAP) - 1);
    // none of the steady boards starved, and the worst delay is bounded by the drain time (the returning boards go first INSIDE the class, by ratio: nothing else can overtake 30 days)
    expect(returning.leverClaimed).toBe(60);
    expect(returning.worstLeverMs).toBeLessThan(4 * HOUR);
    // the measured figures, printed once (they are quoted in the row's report)
    console.info(`D27a starvation: control worst lateness of a lever board ${(control.worstLeverMs / MINUTE).toFixed(0)} min; with 300 returning ashby boards (${CAP} a run) drained by run ${returning.lastAshbyRun}, worst lateness of a lever board ${(returning.worstLeverMs / HOUR).toFixed(2)} h; claims per run ${returning.claimedPerRun.slice(0, 12).join(',')}...`);
  });

  test('CLASS RANK still holds on the way back: an overdue ACTIVE board of the steady source is claimed before a returning source\'s watching and candidate boards, however old they are', async () => {
    await dueBoards('lever', 3, 1, HOUR);
    await dueBoards('ashby', 3, 101, 30 * 24 * HOUR, {});
    await rig.session.query(`UPDATE boards SET tier = 'watching' WHERE id = 101`);
    await rig.session.query(`UPDATE boards SET tier = 'candidate', next_due_at = NULL, last_fetch_at = NULL WHERE id = 102`);
    await switchOff('ashby');
    await switchOn('ashby');
    // order: the active ones (class 0) by ratio (the returning active board 103 is 360 cadences late, the lever ones 0.5), then the watching one (class 1), then the candidate (class 2)
    expect(await claimIds(10)).toEqual([103, 1, 2, 3, 101, 102]);
  });
});
