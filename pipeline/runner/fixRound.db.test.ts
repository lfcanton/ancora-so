// Row D15a, the ONE fix round (D15a-1 to D15a-9): every interleaving of the Checker is a test here, on a REAL local PostgreSQL (npm run test:db), with injected clocks and faults.
// Same rig as `runShard.db.test.ts`: the REAL adapters, `guardedFetch`, `classifyFetch`, `commitObservation`, `claimBoards`, the scoped sweeps and the cluster recompute over recorded
// bodies served by a fake fetch. Guiding policy: every claimed board ends in exactly ONE terminal state; every unfinished post-commit duty is DURABLE or DETECTABLE by the next
// run; no request leaves after the lease or the budget is gone; an already-applied poll changes nothing.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { claimBoards } from '../claim/claimBoards.ts';
import { shardOf } from '../claim/shard.ts';
import { makeClaimPolicy } from '../claim/policy.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { validateVersion } from '../rollout/validate.ts';
import { GREENHOUSE } from './testing/feeds.ts';
import { DESIGN_TITLES, JSON_OK, leverBody, leverBoards, leverUrl } from './testing/lever.ts';
import { createRig, HOUR, LABEL, MINUTE, type Rig } from './testing/rig.ts';
import type { RunnerClient, RunnerPool } from './types.ts';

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

const DIES = { clusterDrainLimit: 0, classificationDrainLimit: 0 } as const;
const leases = () => rig.rows(`SELECT id::int AS id FROM boards WHERE lease_owner IS NOT NULL ORDER BY id`);

/** A pool that fails the statements `fails` says so, and counts them (fault injection). */
function faulty(fails: (text: string, nth: number) => boolean): RunnerPool & { readonly failed: () => number } {
  let seen = 0;
  let failed = 0;
  return {
    failed: () => failed,
    async connect(): Promise<RunnerClient> {
      const client = await rig.counted.connect();
      return {
        query: (text, values) => {
          if (fails(text, (seen += 1))) {
            failed += 1;
            return Promise.reject(Object.assign(new Error('injected release failure'), { code: '08006' }));
          }
          return client.query(text, values);
        },
        release: (destroy) => client.release(destroy),
      };
    },
  };
}
/** A pool that runs `after` once a statement matching `when` has run (the database "was slow": the injected clock moves). */
function slowPool(when: (text: string) => boolean, after: () => void): RunnerPool {
  return {
    async connect(): Promise<RunnerClient> {
      const client = await rig.counted.connect();
      return {
        query: async (text, values) => {
          const result = await client.query(text, values);
          if (when(text)) after();
          return result;
        },
        release: (destroy) => client.release(destroy),
      };
    },
  };
}
const SHORT_LEASE = makeClaimPolicy({ leaseMs: 4 * MINUTE, minRemainingLeaseMs: MINUTE });
/** The FINAL cleanup's statement (D15b: a lease the run no longer needs is kept until it, so a board is claimed once per run). */
const RELEASE_RUN = (text: string) => text.includes('lease_owner = NULL') && text.includes('ANY($2::uuid[])');
const RELEASE_ANY = (text: string) => text.includes('lease_owner = NULL');

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-1: a lease is released or reported
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-1: a lease is released or reported', () => {
  const dropTwo = async (deps: Parameters<Rig['shard']>[1]) => {
    await leverBoards(rig, 2, DESIGN_TITLES);
    const claim = async (...args: Parameters<typeof claimBoards>) => {
      const boards = await claimBoards(...args);
      rig.clock.advance(3 * MINUTE); // the boards waited: 1 minute of the 4 is left, below the 2 minute window
      return boards;
    };
    return rig.shard({}, { ...(deps as object), claim, claimPolicy: SHORT_LEASE } as never);
  };

  test('the first cleanup statement fails (fault injection): the tokens stay pending and the second try of the final cleanup returns them; nothing is left set and nothing is reported unreleased', async () => {
    const pool = faulty((text) => RELEASE_RUN(text) && pool.failed() === 0);
    const summary = await dropTwo(rig.deps({ pool }));
    expect(pool.failed()).toBe(1);
    expect(summary).toMatchObject({ claimed: 2, leasesUnreleased: [] });
    expect(summary.dropped).toHaveLength(2);
    expect(await leases()).toEqual([]);
  });

  test('every release fails, the cleanup included: the boards are REPORTED as unreleased (their lease expires by itself) and the run still returns', async () => {
    const pool = faulty((text) => RELEASE_ANY(text));
    const summary = await dropTwo(rig.deps({ pool }));
    expect(summary.leasesUnreleased).toEqual([1, 2]);
    expect(summary.dropped).toHaveLength(2);
    expect(await leases()).toEqual([{ id: 1 }, { id: 2 }]); // still held, honestly reported
    // the lease is the safety: once it has expired the next claim takes the boards again
    rig.clock.advance(31 * MINUTE);
    const next = await rig.shard({ runId: 'run-2' });
    expect(next).toMatchObject({ claimed: 2, committed: 2, leasesUnreleased: [] });
  });

  test('a board that threw out of runBoard keeps its token pending until it is confirmed too', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    const pool = faulty((text) => RELEASE_RUN(text));
    const summary = await rig.shard({}, rig.deps({ pool, hooks: { afterCommit: () => Promise.reject(new Error('died')) } }));
    // the commit released the lease itself: the thrown hook leaves nothing to release, and nothing is reported
    expect(summary).toMatchObject({ claimed: 1, leasesUnreleased: [], failed: [{ boardId: 1, kind: 'board_threw' }] });
    expect(await leases()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-2: no request after the lease deadline
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-2: no request leaves after the lease deadline', () => {
  const nothingCommitted = async () => {
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT consecutive_failures FROM boards`)).toEqual([{ consecutive_failures: 0 }]); // no backoff
    expect(await leases()).toEqual([]);
  };

  test('the Checker\'s case: a database delay past a three-minute lease before the Greenhouse adapter runs: ZERO HTTP requests, nothing committed, never stale_lease', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: GREENHOUSE });
    Object.assign(rig.routes, GREENHOUSE.routes());
    const pool = slowPool((text) => text.includes('ats_revision'), () => rig.clock.advance(150_000)); // the known-postings query takes 2.5 minutes
    const summary = await rig.shard({}, rig.deps({ pool, claimPolicy: makeClaimPolicy({ leaseMs: 3 * MINUTE, minRemainingLeaseMs: MINUTE }), options: { minFetchWindowMs: 1 } }));
    expect(rig.fetcher.calls).toEqual([]);
    expect(summary).toMatchObject({ claimed: 1, committed: 0, staleLease: 0, requests: 0, failed: [], dropped: [{ boardId: 1, reason: 'lease_deadline' }] });
    await nothingCommitted();
  });

  test('the same delay with the default window: the board is dropped before the adapter even starts (lease_too_short)', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: GREENHOUSE });
    Object.assign(rig.routes, GREENHOUSE.routes());
    const pool = slowPool((text) => text.includes('ats_revision'), () => rig.clock.advance(150_000));
    const summary = await rig.shard({}, rig.deps({ pool, claimPolicy: makeClaimPolicy({ leaseMs: 3 * MINUTE, minRemainingLeaseMs: MINUTE }) }));
    expect(rig.fetcher.calls).toEqual([]);
    expect(summary.dropped).toEqual([{ boardId: 1, reason: 'lease_too_short' }]);
    await nothingCommitted();
  });

  test('a deadline that falls MID-DETAILS stops at the next dispatch: the requests already sent are all inside the lease, the rest are never sent, and what was fetched is saved as deferred (D15c-1: no time left is a STOP, no longer "the deadline will abort it")', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: GREENHOUSE });
    Object.assign(rig.routes, GREENHOUSE.routes());
    const sentAt: number[] = [];
    const slow: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        sentAt.push(rig.clock.now().getTime());
        rig.clock.advance(90_000); // every request takes a minute and a half
        return rig.fetcher(input, init);
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    const summary = await rig.shard({}, rig.deps({ fetch: slow, claimPolicy: makeClaimPolicy({ leaseMs: 6 * MINUTE, minRemainingLeaseMs: MINUTE }) }));
    const until = new Date('2026-12-22T10:06:00.000Z').getTime(); // the lease started at T0 and lasts 6 minutes
    expect(sentAt.length).toBeGreaterThan(1);
    expect(sentAt.length).toBeLessThan(8); // the index and seven details would be eight
    for (const at of sentAt) expect(at + 20_000, 'a request was sent with less than its budget before the commit margin').toBeLessThanOrEqual(until - 30_000);
    // before D15c-1 the adapter read "no time left" as "the deadline will abort" and sent one more request, which the dispatch deadline refused (`dropped` / `lease_deadline`). Now it stops itself at 0 and returns
    // what it has. In this test every request takes 90 s, so the last one (sent with 60 s of the lease left) ends AFTER the lease: the commit is fenced out (`stale_lease`), exactly as a poll that outlives its lease
    // must be, and nothing is written. (A real request ends within its 20 s timeout, inside the lease: the next test.)
    expect(summary).toMatchObject({ claimed: 1, committed: 0, staleLease: 1, dropped: [], failed: [] });
    await nothingCommitted();
  });

  test('the same board with requests that fit the time left: the deadline stops it politely and it commits what it fetched as deferred, inside its lease', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: GREENHOUSE });
    Object.assign(rig.routes, GREENHOUSE.routes());
    const slow: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        rig.clock.advance(40_000);
        return rig.fetcher(input, init);
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    const summary = await rig.shard({}, rig.deps({ fetch: slow, claimPolicy: makeClaimPolicy({ leaseMs: 3 * MINUTE, minRemainingLeaseMs: MINUTE }) }));
    expect(summary).toMatchObject({ claimed: 1, committed: 1, staleLease: 0, dropped: [], failed: [] });
    expect(summary.convergence.converging.boards + summary.convergence.stalled.length).toBe(1); // a capped run is converging or stalled (D27d), never a failed board of the headline when it saved something
    expect(await rig.rows(`SELECT outcome FROM fetches`)).toEqual([{ outcome: 'failed' }]);
    expect(await rig.rows(`SELECT consecutive_failures, last_healthy_fetch_at FROM boards`)).toEqual([{ consecutive_failures: 0, last_healthy_fetch_at: null }]);
    expect(((await rig.rows(`SELECT count(*)::int AS n FROM postings`))[0] as { n: number }).n).toBeLessThan(7);
    expect(await leases()).toEqual([]);
  });

  test('a poll that finishes inside the lease is untouched by the deadline fetch (the happy path still commits)', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: GREENHOUSE });
    Object.assign(rig.routes, GREENHOUSE.routes());
    expect(await rig.shard()).toMatchObject({ committed: 1, dropped: [], requests: 8 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-3 and D15a-6: the cluster debt is written in the commit transaction; an applied poll changes nothing
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-3: the cluster debt is durable with the observation, and only when something changed', () => {
  const state = () => rig.rows(`SELECT company_id::int AS company_id, retry_reason, retry_marked_at IS NOT NULL AS marked, computed_under, xmin::text AS xmin FROM company_cluster_state ORDER BY company_id`);
  const keys = () => rig.rows(`SELECT external_id, cluster_key FROM postings ORDER BY external_id`).then((rows) => rows.map((row) => row.cluster_key));

  test('the process is killed between COMMIT and the sweep: the mark is already there, written by the commit itself, and the next run repairs it', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    await rig.shard({}, rig.deps({ hooks: { afterCommit: () => Promise.reject(new Error('killed')) }, options: DIES }));
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings`)).toEqual([{ n: 4 }]);
    expect(await state()).toMatchObject([{ company_id: 1, retry_reason: 'pending', marked: true, computed_under: null }]);
    expect(await keys()).toEqual([null, null, null, null]);
    rig.clock.advance(25 * HOUR);
    const next = await rig.shard({ runId: 'run-2' });
    expect(next.clusters.recomputed).toBeGreaterThanOrEqual(1);
    expect((await keys()).every((key) => typeof key === 'string')).toBe(true);
    expect(await state()).toMatchObject([{ marked: false, retry_reason: null }]);
  });

  test('the Checker\'s case: an apply link of one of two merged postings changes and the process dies; the split is repaired by the NEXT run even when its own observation is a 500', async () => {
    const SHARED = 'https://jobs.lever.co/shared/apply/9001';
    const same = (id: string) => ({ id, title: 'Senior Product Designer (m/f/d)', applyUrl: SHARED, sample: 0 });
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: { ats: 'lever', slug: 'sh', host: 'api.lever.co' } });
    rig.routes[leverUrl('sh')] = { status: 200, headers: JSON_OK, body: leverBody('sh', [same('sh-1'), same('sh-2')]) };
    await rig.setActive(LABEL);
    await rig.shard();
    expect(await keys()).toEqual(['c1', 'c1']); // one card
    // the second posting gets its own apply link; the run dies right after the commit
    rig.routes[leverUrl('sh')] = { status: 200, headers: JSON_OK, body: leverBody('sh', [same('sh-1'), { id: 'sh-2', title: 'Senior Product Designer (m/f/d)', applyUrl: 'https://jobs.lever.co/shared/apply/9002', sample: 0 }]) };
    rig.clock.advance(25 * HOUR);
    await rig.shard({ runId: 'run-2' }, rig.deps({ hooks: { afterCommit: () => Promise.reject(new Error('killed')) }, options: DIES }));
    expect(await keys()).toEqual(['c1', 'c1']); // stale: the visible cards are wrong
    expect(await state()).toMatchObject([{ marked: true, retry_reason: 'pending' }]); // ...and the commit said so
    // the next observation FAILS: only the debt can repair the split
    rig.routes[leverUrl('sh')] = { status: 500, body: 'down' };
    rig.clock.advance(25 * HOUR);
    const next = await rig.shard({ runId: 'run-3' });
    expect(next.outcomes).toEqual({ failed: 1 });
    expect(await keys()).toEqual(['c1', 'c2']);
    expect(await state()).toMatchObject([{ marked: false }]);
  });

  test('a healthy poll that changed NO posting marks nothing: company_cluster_state keeps its rows and their xmin, and nothing is recomputed', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    await rig.shard();
    const before = await state();
    expect(before).toMatchObject([{ marked: false, computed_under: expect.any(String) }]);
    rig.clock.advance(25 * HOUR);
    const again = await rig.shard({ runId: 'run-2' });
    expect(again).toMatchObject({ committed: 1, lifecycle: { inserted: 0, opened: 0 }, clusters: { recomputed: 0, deferred: 0 } });
    expect(await state()).toEqual(before);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE last_seen_at = $1`, [rig.clock.now()])).toEqual([{ n: 4 }]); // the receipts did move
  });

  test('a failed observation changes no posting and marks nothing', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.shard();
    const before = await state();
    rig.routes[leverUrl('lv1')] = { status: 500, body: 'down' };
    rig.clock.advance(25 * HOUR);
    await rig.shard({ runId: 'run-2' });
    expect(await state()).toEqual(before);
  });
});

describe('D15a-6: an already-applied poll is known BEFORE any request', () => {
  test('the same poll handed to a runner again: no HTTP, no permit, no robots read, no mark, and the board is counted alreadyApplied with its lease released', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    const recorded: Awaited<ReturnType<typeof claimBoards>> = [];
    await rig.shard({}, rig.deps({ claim: async (pool, input) => { const boards = await claimBoards(pool, input); recorded.push(...boards); return boards; } }));
    const requests = rig.fetcher.calls.length;
    const permits = rig.permits.acquired.length;
    const checked: string[] = [];
    const robots = { async check(url: string) { checked.push(url); return { kind: 'allowed' as const }; } };
    const replay = async () => {
      const board = recorded[0]!;
      const leased = (await rig.rows(`UPDATE boards SET lease_owner = 'run-2', lease_token = gen_random_uuid(), lease_until = $2::timestamptz WHERE id = $1 RETURNING lease_token::text AS token, lease_until`, [board.id, new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString()]))[0]!;
      return [{ ...board, lease: { owner: 'run-2', token: leased.token as string, until: leased.lease_until as Date } }];
    };
    const summary = await rig.shard({ runId: 'run-2' }, rig.deps({ claim: replay, robots }));
    expect(summary).toMatchObject({ claimed: 1, alreadyApplied: 1, committed: 0, requests: 0 });
    expect(rig.fetcher.calls.length).toBe(requests);
    expect(rig.permits.acquired.length).toBe(permits);
    expect(checked).toEqual([]);
    expect(await leases()).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-4: classification debt is detectable and repaired; a busy sweep is reported as such
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-4: a busy, incomplete or failed sweep is reported apart and repaired by the next shard', () => {
  const scopedLock = (boardId: number, version = LABEL) => `SELECT pg_advisory_lock(hashtextextended('ancora.sweep.board:${boardId}:${version}', 0))`;
  const scopedUnlock = (boardId: number, version = LABEL) => `SELECT pg_advisory_unlock(hashtextextended('ancora.sweep.board:${boardId}:${version}', 0))`;
  const covered = async () => (await rig.rows(`SELECT count(*)::int AS n FROM classifications WHERE version = $1`, [LABEL]))[0]?.n as number;

  test('the real scoped advisory lock held during the runner\'s attempt: the summary says BUSY (never "0 uncovered"), and after the release the NEXT shard repairs the gap although it claims no board', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const holder = await rig.db.connect();
    await holder.query(scopedLock(1));
    const first = await rig.shard();
    expect(first).toMatchObject({ claimed: 1, committed: 1, failed: [], classification: { written: 0, failed: 0 } });
    expect(first.classification.busy).toBeGreaterThanOrEqual(1);
    expect(first.sweepBusy[0]).toEqual({ boardId: 1, version: LABEL });
    expect(first.phaseIssues).toContainEqual({ boardId: 1, phase: 'classification', kind: 'sweep_busy', version: LABEL });
    expect(await covered()).toBe(0);
    await holder.query(scopedUnlock(1));
    // the board is not due again, so the next shard claims nothing: only the detection drain can find the gap
    rig.clock.advance(MINUTE);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ claimed: 0, classification: { drainedBoards: 1, written: 4 } }); // the product, research and pending rows and the out-of-scope marker
    expect((await rig.rows(`SELECT count(*)::int AS n FROM classification_negatives WHERE version = $1`, [LABEL]))[0]?.n).toBe(1);
    expect(second.sweepBusy).toEqual([]);
    await rig.syncViewClock();
    expect((await rig.visibleExternalIds()).length).toBe(2);
  });

  test('a row another transaction holds is reported under sweepIncomplete (skippedLocked), not folded into a covered board; the next shard repairs it', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const holder = await rig.db.connect();
    const first = await rig.shard({}, rig.deps({ options: { clusterDrainLimit: 0, classificationDrainLimit: 0 }, hooks: { afterCommit: async () => { await holder.query('BEGIN'); await holder.query(`SELECT id FROM postings WHERE id = 1 FOR UPDATE`); } } }));
    await holder.query('COMMIT');
    expect(first.sweepIncomplete).toMatchObject([{ boardId: 1, version: LABEL, uncoveredAfter: 1 }]);
    expect(first.sweepIncomplete[0]?.skippedLocked).toBeGreaterThanOrEqual(1);
    expect(first.failed).toEqual([]);
    rig.clock.advance(MINUTE);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ claimed: 0, classification: { drainedBoards: 1, uncoveredAfter: 0 } });
    expect(await covered()).toBe(3);
  });

  test('a sweep that threw leaves a gap that the next shard repairs with the right mapper', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const buggy = { version: LABEL, map: () => { throw new Error('mapper bug'); } };
    const first = await rig.shard({}, rig.deps({ mappers: [buggy], options: DIES }));
    expect(first.sweepFailed).toHaveLength(1);
    rig.clock.advance(MINUTE);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second.classification).toMatchObject({ drainedBoards: 1, written: 4, uncoveredAfter: 0 });
  });

  test('the drain is bounded: at most `classificationDrainLimit` boards per call (the start and the end of the shard), and only the boards of THIS shard', async () => {
    await leverBoards(rig, 6, DESIGN_TITLES);
    await rig.setActive(LABEL);
    await rig.session.query(`UPDATE boards SET next_due_at = '2099-01-01T00:00:00Z'`);
    for (let board = 1; board <= 6; board += 1) {
      await rig.session.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, lifecycle) VALUES ($1, $2, 'https://x.example/', 'Product Designer', $3, 'open')`, [board, `p${board}`, 'a'.repeat(64)]);
    }
    const gaps = async () => (await rig.rows(`SELECT count(DISTINCT p.board_id)::int AS n FROM postings p WHERE NOT EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = $1 AND c.input_hash = p.input_hash) AND NOT EXISTS (SELECT 1 FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $1 AND n.input_hash = p.input_hash)`, [LABEL]))[0]?.n as number;
    const odd = await rig.shard({ runId: 'a', shardIndex: 1, shardCount: 2 }, rig.deps({ options: { classificationDrainLimit: 2 } }));
    expect(odd.classification.drainedBoards).toBe(3); // the shard's boards, at most 2 per call, twice (start and end): fewer than the 6 of the table
    for (const sweep of odd.sweepIncomplete) expect(shardOf(sweep.boardId, 2)).toBe(1);
    expect(await gaps()).toBeGreaterThan(0); // the other shard's boards are not this shard's to repair
    const limited = await rig.shard({ runId: 'b', shardIndex: 0, shardCount: 2 }, rig.deps({ options: { classificationDrainLimit: 1 } }));
    expect(limited.classification.drainedBoards).toBeLessThanOrEqual(2);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-5: the staged membership is read again for every board
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-5: a candidate staged WHILE a feed is fetched is kept complete', () => {
  const rulesB = { version: 'rules-b', map: rulesMapper.map };
  const missing = async (version: string) => (await validateVersion(rig.session, { candidate: version })).coverage.missing;

  test('the Checker\'s case: the global candidate sweep completes during the feed call and the feed adds a posting: no missing row afterwards (the pointer never moved)', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    // the detection drain is OFF here: this test is about the per-board re-read of the staged list, not about the drain that would repair the gap at the end of the shard anyway
    const deps = rig.deps({ mappers: [rulesMapper, rulesB], options: { classificationDrainLimit: 0 } });
    await rig.shard({}, deps);
    rig.clock.advance(25 * HOUR);
    rig.routes[leverUrl('lv1')] = { status: 200, headers: JSON_OK, body: leverBody('lv1', [...DESIGN_TITLES, 'Content Designer']) }; // the feed grows by one
    let staged = false;
    const staging: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        if (!staged) {
          staged = true;
          await sweepVersion(rig.session, { version: 'rules-b', places: loadPlaceIndex(), mapper: rulesB }); // somebody stages the candidate while the feed is being fetched
        }
        return rig.fetcher(input, init);
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    const summary = await rig.shard({ runId: 'run-2' }, { ...deps, fetch: staging });
    expect(summary).toMatchObject({ committed: 1, lifecycle: { inserted: 1 } });
    expect(await missing('rules-b')).toBe(0);
  });

  test('more staged candidates than the cap: the summary names the ones it did not sweep', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const extra = ['rules-c', 'rules-d', 'rules-e', 'rules-f'].map((version) => ({ version, map: rulesMapper.map }));
    const mappers = [rulesMapper, rulesB, ...extra];
    await rig.shard({}, rig.deps({ mappers }));
    for (const mapper of [rulesB, ...extra]) await sweepVersion(rig.session, { version: mapper.version, places: loadPlaceIndex(), mapper });
    rig.clock.advance(25 * HOUR);
    const summary = await rig.shard({ runId: 'run-2' }, rig.deps({ mappers }));
    expect(summary.versions.candidates).toEqual(['rules-b', 'rules-c', 'rules-d']);
    expect(summary.candidatesSkipped).toEqual(['rules-e', 'rules-f']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-7: rate limits and parks
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-7: every 429 is counted, every park is listed, the longer park wins', () => {
  const parkRows = () => rig.rows(`SELECT host, expires_at FROM host_permits WHERE request_id = '__park__'`);

  test('a feed 429 with Retry-After of 30 hours: counted, the board is parked and says until when, the host is parked', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    rig.routes[leverUrl('lv1')] = { status: 429, headers: { 'retry-after': String(30 * 3600) }, body: 'no' };
    const summary = await rig.shard();
    expect(summary).toMatchObject({ rateLimited: 1, outcomes: { failed: 1 } });
    expect(summary.parkedBoards).toHaveLength(1);
    expect(summary.parkedBoards[0]).toMatchObject({ boardId: 1, reason: 'retry_after_beyond_limit' });
    expect(new Date(summary.parkedBoards[0]!.until as string).getTime()).toBeGreaterThanOrEqual(rig.clock.now().getTime() + 24 * HOUR);
    expect(summary.parked).toMatchObject([{ host: 'api.lever.co', source: 'feed' }]);
    expect(JSON.stringify(summary)).not.toMatch(/https?:|retry-after|\?/i);
  });

  test('a HEADERLESS feed 429: the host is parked for the classifier\'s ladder step (2 h), not for the guard\'s one-minute floor, in the real permit store', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    rig.routes[leverUrl('lv1')] = { status: 429, body: 'no' };
    const summary = await rig.shard({}, rig.productionDeps());
    expect(summary).toMatchObject({ rateLimited: 1 });
    const rows = await parkRows();
    expect(rows).toHaveLength(1);
    expect((rows[0]!.expires_at as Date).getTime()).toBeGreaterThanOrEqual(rig.clock.now().getTime() + 2 * HOUR - 60_000);
    expect(summary.parked).toMatchObject([{ host: 'api.lever.co', source: 'feed' }]);
    expect(new Date(summary.parked[0]!.until).getTime()).toBeGreaterThanOrEqual(rig.clock.now().getTime() + 2 * HOUR - 60_000);
  });

  test('a robots.txt 429: counted in rateLimited, its request counted, and the host park listed with source robots', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    rig.routes['https://api.lever.co/robots.txt'] = { status: 429, headers: { 'retry-after': '3600' }, body: 'slow' };
    const summary = await rig.shard({}, rig.productionDeps());
    expect(summary).toMatchObject({ committed: 1, outcomes: { defer: 1 }, rateLimited: 1, robotsRequests: 1, requests: 0 });
    expect(summary.parked).toEqual([{ host: 'api.lever.co', until: expect.any(String), source: 'robots' }]);
    expect(new Date(summary.parked[0]!.until).getTime()).toBeGreaterThanOrEqual(rig.clock.now().getTime() + HOUR - 60_000);
    expect(rig.fetcher.calls).toEqual(['https://api.lever.co/robots.txt']);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-8: the budget bounds the post-commit phases
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-8: the shard budget bounds the post-commit phases', () => {
  test('16 minutes elapse after a commit: no sweep and no recompute starts; the commit stays, the cluster mark is durable, the gap is detectable, and the next shard repairs both', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const first = await rig.shard({}, rig.deps({ hooks: { afterCommit: async () => rig.clock.advance(16 * MINUTE) } }));
    expect(first).toMatchObject({ committed: 1, failed: [], phasesDeferred: [1], classification: { swept: 0, written: 0 }, clusters: { recomputed: 0 } });
    expect(first.phaseIssues).toEqual(expect.arrayContaining([{ boardId: 1, phase: 'classification', kind: 'budget_spent' }, { boardId: 1, phase: 'clusters', kind: 'budget_spent' }]));
    expect(first.budgetUsedMs).toBeGreaterThanOrEqual(16 * MINUTE);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM classifications`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT retry_reason FROM company_cluster_state`)).toEqual([{ retry_reason: 'pending' }]);
    rig.clock.advance(MINUTE);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second.classification).toMatchObject({ drainedBoards: 1, written: 4 });
    expect(await rig.rows(`SELECT retry_marked_at FROM company_cluster_state`)).toEqual([{ retry_marked_at: null }]);
  });

  test('a sweep stops BETWEEN batches when the budget ends: the committed batches stay, the rest is reported incomplete and repaired next', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const pool = slowPool((text) => text.startsWith('INSERT INTO classifications') || text.includes('INSERT INTO classification_negatives'), () => rig.clock.advance(16 * MINUTE));
    const first = await rig.shard({}, rig.deps({ pool, options: { sweepBatchSize: 1, ...DIES } }));
    expect(first.sweepIncomplete).toMatchObject([{ boardId: 1, deadlineReached: true }]);
    expect(first.classification.written).toBeLessThan(4);
    expect(first.classification.written).toBeGreaterThan(0);
    rig.clock.advance(MINUTE);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second.classification.uncoveredAfter).toBe(0);
    const rows = Number((await rig.rows(`SELECT count(*)::int AS n FROM classifications`))[0]?.n) + Number((await rig.rows(`SELECT count(*)::int AS n FROM classification_negatives`))[0]?.n);
    expect(rows).toBe(4);
  });

  test('a REAL company lock wait ends within the scaled budget: the recompute is deferred (the mark stays), not waited for', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const holder = await rig.db.connect();
    await holder.query(`SELECT pg_advisory_lock(hashtextextended('ancora.clusters:1', 0))`);
    const t0 = performance.now();
    const hybrid = () => new Date(rig.clock.now().getTime() + (performance.now() - t0)); // the fake date plus the real time that passed
    const started = performance.now();
    const summary = await rig.shard({}, rig.deps({ clock: hybrid, options: { shardBudgetMs: 800, ...DIES } }));
    const elapsed = performance.now() - started;
    await holder.query(`SELECT pg_advisory_unlock(hashtextextended('ancora.clusters:1', 0))`);
    expect(summary).toMatchObject({ committed: 1, clusters: { deferred: 1, recomputed: 0, failed: 0 } });
    expect(elapsed).toBeLessThan(800 + 1500); // the budget plus a small constant, never the 5 s ceiling of a lock wait
    expect(await rig.rows(`SELECT retry_reason FROM company_cluster_state`)).toEqual([{ retry_reason: 'deferred' }]);
    const next = await rig.shard({ runId: 'run-2' });
    expect(next.clusters.failed).toBe(0);
    expect(await rig.rows(`SELECT retry_marked_at FROM company_cluster_state`)).toEqual([{ retry_marked_at: null }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// D15a-9: one board, one terminal state; every reopening logged
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('D15a-9: one terminal state per board, and every reopening is logged', () => {
  test('a committed board with a failing sweep counts ONCE: claimed is the sum of the terminal states and the sweep is a phase issue', async () => {
    await leverBoards(rig, 3, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const buggy = { version: LABEL, map: () => { throw new Error('mapper bug'); } };
    const summary = await rig.shard({}, rig.deps({ mappers: [buggy], options: DIES }));
    expect(summary).toMatchObject({ claimed: 3, committed: 3, failed: [] });
    expect(summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length).toBe(summary.claimed);
    expect(summary.phaseIssues.filter((issue) => issue.kind === 'sweep_failed')).toHaveLength(3);
  });

  test('the sum holds for a mixed run: committed, skipped, failed and dropped boards', async () => {
    await leverBoards(rig, 4, DESIGN_TITLES);
    await rig.session.query(`UPDATE boards SET ats = 'smartrecruiters', host = 'a.example.com' WHERE id = 2`);
    const throwing = rig.deps().adapters;
    const adapters = { ...throwing, lever: { indexThenDetail: false, adapter: { source: 'lever', isDefinitiveNotFound: () => false, fetchBoard: async (board: { slug: string }, ctx: never) => { if (board.slug === 'lv3') throw new Error('boom'); return (throwing.lever as unknown as { adapter: { fetchBoard: (b: never, c: never) => Promise<never> } }).adapter.fetchBoard(board as never, ctx); } } } };
    const summary = await rig.shard({}, rig.deps({ adapters: adapters as never, options: { workers: 1 } }));
    expect(summary).toMatchObject({ claimed: 4, committed: 2 });
    expect(summary.skipped).toHaveLength(1);
    expect(summary.failed).toHaveLength(1);
    expect(summary.committed + summary.skipped.length + summary.failed.length + summary.dropped.length).toBe(4);
  });

  test('AC-F4: 201 postings that closed and returned are ALL logged (the old log stopped at 200)', async () => {
    const titles = (n: number) => Array.from({ length: n }, () => 'Account Executive');
    await leverBoards(rig, 1, titles(410));
    const set = (n: number) => {
      rig.routes[leverUrl('lv1')] = { status: 200, headers: JSON_OK, body: leverBody('lv1', Array.from({ length: n }, (_, index) => ({ id: `lv1-${index + 1}`, title: 'Account Executive' }))) };
    };
    await rig.shard({ runId: 'r1' });
    set(209); // 201 postings miss once (a drop of 49 %: healthy, not suspect)
    rig.clock.advance(25 * HOUR);
    await rig.shard({ runId: 'r2' });
    rig.clock.advance(25 * HOUR);
    await rig.shard({ runId: 'r3' }); // and again: closed
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE lifecycle = 'closed'`)).toEqual([{ n: 201 }]);
    set(410);
    rig.clock.advance(25 * HOUR);
    const back = await rig.shard({ runId: 'r4' });
    expect(back.lifecycle.reopened).toBe(201);
    expect(back.reopened).toMatchObject({ total: 201, logged: 201, truncated: false });
    expect(new Set(back.reopened.events.map((event) => event.externalId)).size).toBe(201);
  });
});
