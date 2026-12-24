// Row D15a, the ONE small fix after the re-check (D15a-2, D15a-7, D15a-8), on a REAL local PostgreSQL (npm run test:db): the shared robots request obeys the lease deadline on the
// clock that decides the lease (a 230 ms app/DB offset moves nothing), a board that throws keeps what it observed, and the drain obeys the shard budget statement group by
// statement group. Real table and row locks, real statement cancellation, injected clocks.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { makeClaimPolicy } from '../claim/policy.ts';
import { waitUntilBlocked } from '../rollout/testing/db.ts';
import { DESIGN_TITLES, leverBoards } from './testing/lever.ts';
import { createRig, HOUR, MINUTE, T0, type Rig } from './testing/rig.ts';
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

/** A pool that moves the injected clock once a statement matching `when` has run: "the database read was slow". */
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
const LEASE = makeClaimPolicy({ leaseMs: 3 * MINUTE, minRemainingLeaseMs: MINUTE });
const LEASE_ENDS = T0.getTime() + 3 * MINUTE;
const APPLIED_CHECK = (text: string) => text.includes('FROM fetches WHERE poll_id');
const ROBOTS = 'https://api.lever.co/robots.txt';

/** A fetch that records the DATABASE time (the injected clock that decides the lease) of every request that is really sent. */
function recording() {
  const sentAt: { url: string; at: number }[] = [];
  const sent: typeof rig.fetcher = Object.assign(
    async (input: string | URL, init?: RequestInit) => {
      sentAt.push({ url: String(input), at: rig.clock.now().getTime() });
      return rig.fetcher(input, init);
    },
    { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
  );
  return { sent, sentAt };
}

describe('D15a-2: the shared robots request and the feed obey the lease deadline on the clock that decides the lease', () => {
  const nothingCommitted = async () => {
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
  };

  test('a COLD robots cache and a slow database read that leaves the board 10 s of lease: no robots request and no feed request is sent, the poll ends aborted, nothing is committed', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    const { sent, sentAt } = recording();
    const pool = slowPool(APPLIED_CHECK, () => rig.clock.advance(170_000));
    const summary = await rig.shard({}, rig.productionDeps({ pool, fetch: sent, claimPolicy: LEASE, options: { minFetchWindowMs: 1 } }));
    expect(sentAt).toEqual([]);
    expect(rig.fetcher.calls).toEqual([]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM robots_cache`)).toEqual([{ n: 0 }]);
    expect(summary).toMatchObject({ claimed: 1, committed: 0, staleLease: 0, requests: 0, robotsRequests: 0, dropped: [{ boardId: 1, reason: 'lease_deadline' }] });
    await nothingCommitted();
  });

  test.each([[+230], [-230]])('an app clock %i ms away from the database clock moves nothing: whatever the delay, no request leaves less than the request budget plus the margin before the lease ends', async (offset) => {
    for (const delayMs of [100_000, 125_000, 129_900, 130_000, 130_100, 135_000, 150_000, 170_000, 179_900]) {
      await rig.reset();
      await leverBoards(rig, 1, DESIGN_TITLES);
      const { sent, sentAt } = recording();
      const pool = slowPool(APPLIED_CHECK, () => rig.clock.advance(delayMs));
      // the app clock is the database clock plus an offset; the runner measures time since the claim as a DIFFERENCE, so the offset cancels
      const clock = () => new Date(rig.clock.now().getTime() + offset);
      await rig.shard({}, rig.productionDeps({ pool, fetch: sent, claimPolicy: LEASE, clock, options: { minFetchWindowMs: 1 } }));
      for (const request of sentAt) expect(request.at, `${offset} ms offset, delay ${delayMs}: ${request.url} was sent too late`).toBeLessThanOrEqual(LEASE_ENDS - 30_000 - 20_000);
      expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
      if (delayMs >= 135_000) expect(sentAt, `delay ${delayMs} leaves no room for a request`).toEqual([]);
    }
  });

  test('the shared robots request itself is checked at ITS dispatch: a permit wait that runs the clock past the board\'s deadline ends with no request sent and the board dropped', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    // four live permits on the host until 3 min 45 s: the robots request waits (the fake sleeper moves the clock) and would be dispatched with 15 s of lease left
    for (const n of [1, 2, 3, 4]) await rig.session.query(`INSERT INTO host_permits (host, request_id, expires_at) VALUES ('api.lever.co', $1, $2)`, [`busy-${n}`, new Date(T0.getTime() + 225_000).toISOString()]);
    const { sent, sentAt } = recording();
    const summary = await rig.shard({}, rig.productionDeps({ fetch: sent, claimPolicy: makeClaimPolicy({ leaseMs: 4 * MINUTE, minRemainingLeaseMs: MINUTE }) }));
    expect(sentAt).toEqual([]);
    expect(summary).toMatchObject({ claimed: 1, committed: 0, staleLease: 0, dropped: [{ boardId: 1, reason: 'lease_deadline' }] });
    expect(rig.clock.now().getTime()).toBeGreaterThanOrEqual(T0.getTime() + 225_000); // the wait really did run the clock past the point where the request no longer fits
    await nothingCommitted();
  });

  test('a board with time left still gets its robots.txt and its feed (the guard does not starve a healthy poll)', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    const summary = await rig.shard({}, rig.productionDeps());
    expect(summary).toMatchObject({ committed: 1, dropped: [], robotsRequests: 1, requests: 1 });
    expect(rig.fetcher.calls).toEqual([ROBOTS, 'https://api.lever.co/v0/postings/lv1?mode=json']);
  });
});

describe('D15a-7: a board that throws keeps what it observed', () => {
  test('the Checker\'s case: a headerless 429 parks the host for two hours, the receipt insert is CANCELLED while it waits on a real table lock: the failed entry still carries the request, the 429 and the park', async () => {
    await leverBoards(rig, 1, DESIGN_TITLES);
    rig.routes['https://api.lever.co/v0/postings/lv1?mode=json'] = { status: 429, body: 'slow down' };
    const holder = await rig.db.connect();
    await holder.query('BEGIN');
    await holder.query('LOCK TABLE fetches IN SHARE MODE'); // readers (the applied check) go through; the receipt INSERT waits
    const running = rig.shard({}, rig.productionDeps());
    try {
      await waitUntilBlocked(rig.session, 'INSERT INTO fetches%');
      await rig.session.query(`SELECT pg_cancel_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE 'INSERT INTO fetches%'`);
    } catch (error) {
      await holder.query('ROLLBACK'); // never leave the shard waiting on a lock the test holds
      throw error;
    }
    {
      const summary = await running;
      await holder.query('ROLLBACK');
      expect(summary.failed).toMatchObject([{ boardId: 1, kind: 'board_threw' }]);
      expect(summary).toMatchObject({ claimed: 1, committed: 0, requests: 1, rateLimited: 1, robotsRequests: 1 });
      expect(summary.parked).toHaveLength(1);
      expect(summary.parked[0]).toMatchObject({ host: 'api.lever.co', source: 'feed' });
      expect(new Date(summary.parked[0]!.until).getTime()).toBeGreaterThanOrEqual(T0.getTime() + 2 * HOUR - 60_000); // the classifier's two hours, not the guard's minute
      expect(summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length).toBe(summary.claimed);
    }
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
    // and the park really is in the permit store: the next shard defers the board
    expect((await rig.rows(`SELECT expires_at FROM host_permits WHERE request_id = '__park__'`)).length).toBe(1);
  });
});

describe('D15a-8: the drain obeys the shard budget statement group by statement group', () => {
  test('120 ms of budget, no board claimed, a real row lock on the company\'s cluster state released AFTER the budget: the marker upsert times out at the budget, no recompute, no settle, no new statement group', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: { ats: 'lever', slug: 'lv1', host: 'api.lever.co' }, extra: { next_due_at: '2099-01-01T00:00:00Z' } });
    await rig.session.query(`INSERT INTO postings (board_id, external_id, url, title_raw, input_hash, lifecycle) VALUES (1, 'p1', 'https://x.example/', 'Product Designer', $1, 'open')`, ['a'.repeat(64)]);
    await rig.session.query(`INSERT INTO company_cluster_state (company_id, retry_marked_at, retry_reason) VALUES (1, clock_timestamp(), 'pending')`);
    const holder = await rig.db.connect();
    await holder.query('BEGIN');
    await holder.query('SELECT 1 FROM company_cluster_state WHERE company_id = 1 FOR UPDATE');
    const release = setTimeout(() => void holder.query('ROLLBACK'), 700); // well after the 120 ms budget
    const t0 = performance.now();
    const hybrid = () => new Date(T0.getTime() + (performance.now() - t0));
    rig.counted.reset();
    const started = performance.now();
    const summary = await rig.shard({}, rig.deps({ clock: hybrid, options: { shardBudgetMs: 120, classificationDrainLimit: 0 } }));
    const elapsed = performance.now() - started;
    await new Promise((resolve) => setTimeout(resolve, 800)); // let the lock holder finish, then look at everything that was sent after the budget
    clearTimeout(release);
    await holder.query('ROLLBACK').catch(() => undefined);
    expect(summary).toMatchObject({ claimed: 0, clusters: { recomputed: 0, deferred: 1, failed: 0 } });
    expect(elapsed).toBeLessThan(450); // the upsert gave up at the budget; it did not wait for the 700 ms lock
    // the statement log: the claim, the labels, the drain's query, then the bounded marker upsert, the RESET of the session setting, and NOTHING after it
    const log = rig.counted.log;
    const upsert = log.findIndex((entry) => entry.startsWith('INSERT INTO company_cluster_state'));
    expect(upsert).toBeGreaterThan(0);
    // (the run's last statement is the read-only carry-over count after the final cleanup: budget-exempt like the cleanup itself, D15b)
    expect(log.slice(upsert + 1).filter((entry) => !entry.startsWith('SELECT count(*)::int AS due')), 'a statement group started after the budget').toEqual(['RESET lock_timeout']);
    expect(log[upsert - 1]).toBe('SET lock_timeout = ' + log[upsert - 1]?.split('= ')[1]);
    expect(Number(log[upsert - 1]?.split('= ')[1])).toBeLessThanOrEqual(120);
    expect(await rig.rows(`SELECT retry_reason FROM company_cluster_state`)).toEqual([{ retry_reason: 'pending' }]); // the mark is untouched: the next shard repeats it
  });
});
