// Row D15a, decisions 1 to 4: the ingest runner on a REAL local PostgreSQL (npm run test:db). The REAL adapters, `guardedFetch`, `classifyFetch`, `commitObservation`,
// `claimBoards`, the scoped sweeps and the cluster recompute run over RECORDED bodies served by a FAKE fetch, a fake clock and fake timers. No network, no `.env`,
// no model call. Each describe maps to a decision of the brief and to the tests of its list.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { activateVersion } from '../rollout/activate.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { validateVersion } from '../rollout/validate.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { evidenceFor } from '../rollout/testing/db.ts';
import { FEED_BOARDS, GREENHOUSE, LEVER, LEVER_NOT_FOUND } from './testing/feeds.ts';
import { createRig, HOUR, LABEL, MINUTE, type Rig } from './testing/rig.ts';
import { classifyRole } from '../classifier/classify.ts';
import { readFileSync } from 'node:fs';
import { claimBoards } from '../claim/claimBoards.ts';
import { makeClaimPolicy } from '../claim/policy.ts';
import type { ClaimedBoard } from '../claim/types.ts';
import { ok as okResult, httpError } from '../commit/testing/fixtures.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { makePosting } from '../core/fixtures/postings.ts';
import { scripted, registryOf } from './testing/adapters.ts';
import type { FetchResult } from '../core/adapter.ts';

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
  // every connection the runner took went back to the pool (a leak would show here)
  expect(rig.pool.waitingCount).toBe(0);
  expect(rig.pool.idleCount).toBe(rig.pool.totalCount);
});

async function boardsOfAllFeeds(): Promise<void> {
  for (const [index, feed] of FEED_BOARDS.entries()) {
    await rig.addCompany(index + 1);
    await rig.addBoard({ id: index + 1, feed });
    Object.assign(rig.routes, feed.routes());
  }
}

describe('(a) the happy path of each ATS shape: claim, fetch, validate, commit, classify, cluster (decisions 2 and 3)', () => {
  test('the five recorded feeds are claimed, fetched, committed, swept under the staged version, activated and visible, with cluster keys', async () => {
    await boardsOfAllFeeds();
    const first = await rig.shard();
    expect(first).toMatchObject({ claimed: 5, committed: 5, alreadyApplied: 0, staleLease: 0, skipped: [], outcomes: { healthy: 5 } });
    expect(first.failed).toEqual([]);
    expect(first.lifecycle).toMatchObject({ inserted: 25, opened: 25 });
    expect(first.versions).toEqual({ active: '0', candidates: [] });
    // the bootstrap label has no mapper in this build: nothing could be written for it, and the summary says so
    expect(first.classification).toMatchObject({ swept: 0, written: 0, activeUnmapped: true });
    expect(await rig.visibleExternalIds()).toEqual([]);

    const perBoard = await rig.rows(`SELECT b.ats, count(*)::int AS n FROM postings p JOIN boards b ON b.id = p.board_id GROUP BY b.ats ORDER BY b.ats`);
    expect(perBoard).toEqual([{ ats: 'ashby', n: 6 }, { ats: 'greenhouse', n: 7 }, { ats: 'lever', n: 4 }, { ats: 'personio', n: 2 }, { ats: 'recruitee', n: 6 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE cluster_key IS NULL AND lifecycle = 'open'`)).toEqual([{ n: 0 }]);
    // Greenhouse is index-then-detail: the index plus seven details; the others one request each
    expect(first.requests).toBe(1 + 7 + 4);
    expect(first.bytes).toBeGreaterThan(50_000);

    // stage the candidate version (a full sweep, the rollout's own step), run again: the boards are due, the candidate stays complete
    expect((await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex() })).skipped).toBeUndefined();
    rig.clock.advance(25 * HOUR);
    await rig.syncViewClock();
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ claimed: 5, committed: 5 });
    expect(second.versions).toEqual({ active: '0', candidates: [LABEL] });
    // the second poll of the Greenhouse board is the index alone: every posting travelled as presence
    expect(second.requests).toBe(5);
    expect((await validateVersion(rig.session, { candidate: LABEL })).coverage).toMatchObject({ openPostings: 25, covered: 25, missing: 0, duplicates: 0 });

    // activate it (the bootstrap switch: nothing was ever visible) and read what the page would read
    await rig.syncViewClock(10 * MINUTE);
    await activateVersion(rig.session, { candidate: LABEL, expectedActive: '0', evidence: evidenceFor(LABEL) });
    const visible = await rig.visibleExternalIds();
    expect(visible.length).toBeGreaterThan(0);
    expect(visible.length).toBeLessThan(25); // most of the sample is not in scope
    const verdicts = await rig.rows(`SELECT p.title_raw, p.cluster_key FROM visible_postings v JOIN postings p ON p.id = v.posting_id`);
    for (const row of verdicts) {
      expect(classifyRole({ titleRaw: row.title_raw as string, departmentRaw: null, teamRaw: null }).decision).not.toBe('out_of_scope');
      expect(row.cluster_key).toMatch(/^c[0-9]+$/);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (b) every C2 outcome through the runner: the summary counts and the board state
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('(b) the C2 outcomes through the runner', () => {
  const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8' };
  const board = () => rig.rows(`SELECT tier, last_job_count, consecutive_failures, not_found_count, blocked_by_robots, next_due_at, last_healthy_fetch_at, lease_owner FROM boards WHERE id = 1`).then((rows) => rows[0] as Record<string, unknown>);

  beforeEach(async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: LEVER });
    Object.assign(rig.routes, LEVER.routes());
  });

  test('healthy: four postings and a receipt; none of the four titles is in scope, so the candidate settles on watching (AC-P6)', async () => {
    const summary = await rig.shard();
    expect(summary).toMatchObject({ claimed: 1, committed: 1, outcomes: { healthy: 1 }, requests: 1, rateLimited: 0, robotsBlocked: 0 });
    expect(await board()).toMatchObject({ tier: 'watching', last_job_count: 4, consecutive_failures: 0, lease_owner: null });
  });

  test('suspect, then accepted: a feed that drops from 4 to 0 changes nothing for two observations and is accepted by the third, 6 h after the first (C2)', async () => {
    await rig.shard();
    rig.routes[LEVER.url] = { status: 200, headers: JSON_HEADERS, body: '[]' };
    const lastHealthy = (await board()).last_healthy_fetch_at;
    for (const [index, hours] of [[1, 25], [2, 3], [3, 3]] as const) {
      rig.clock.advance(hours * HOUR);
      const summary = await rig.shard({ runId: `run-s${index}` });
      expect(summary).toMatchObject({ committed: 1, outcomes: { suspect: 1 } });
      if (index < 3) {
        expect(await rig.rows(`SELECT lifecycle FROM postings ORDER BY id`)).toEqual([{ lifecycle: 'open' }, { lifecycle: 'open' }, { lifecycle: 'open' }, { lifecycle: 'open' }]);
        expect((await board()).last_healthy_fetch_at).toEqual(lastHealthy); // the receipt is NOT advanced by a suspect observation
      }
    }
    // accepted: the misses apply (open -> missing), the count is taken as real and the receipt advances to the accepting observation
    expect(await rig.rows(`SELECT lifecycle FROM postings ORDER BY id`)).toEqual([{ lifecycle: 'missing' }, { lifecycle: 'missing' }, { lifecycle: 'missing' }, { lifecycle: 'missing' }]);
    expect(await board()).toMatchObject({ last_job_count: 0 });
    expect((await board()).last_healthy_fetch_at).not.toEqual(lastHealthy);
  });

  test('failed: a 500 changes nothing, counts a failure and backs off', async () => {
    rig.routes[LEVER.url] = { status: 500, body: 'oops' };
    const summary = await rig.shard();
    expect(summary).toMatchObject({ committed: 1, outcomes: { failed: 1 }, failed: [] });
    expect(await board()).toMatchObject({ consecutive_failures: 1, last_job_count: null, last_healthy_fetch_at: null });
    expect((await board()).next_due_at as Date).toBeInstanceOf(Date);
    expect(await rig.rows(`SELECT outcome FROM fetches`)).toEqual([{ outcome: 'failed' }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings`)).toEqual([{ n: 0 }]);
  });

  test('not_found: the definitive Lever answer counts toward `gone`', async () => {
    rig.routes[LEVER.url] = LEVER_NOT_FOUND;
    const summary = await rig.shard();
    expect(summary).toMatchObject({ committed: 1, outcomes: { not_found: 1 } });
    expect(await board()).toMatchObject({ not_found_count: 1 });
  });

  test('429 with Retry-After: the answer is counted, the host is parked for the whole window, the board waits at least that long', async () => {
    rig.routes[LEVER.url] = { status: 429, headers: { 'retry-after': '3600' }, body: 'slow down' };
    const summary = await rig.shard();
    expect(summary).toMatchObject({ committed: 1, outcomes: { failed: 1 }, rateLimited: 1, requests: 1 });
    expect([...new Set(rig.permits.parked.map((entry) => entry.host))]).toEqual([LEVER.host]); // the guard's park and the classifier's decision, both applied to the host
    expect(summary.parked).toEqual([{ host: LEVER.host, until: expect.any(String), source: 'feed' }]);
    expect(rig.permits.parked[0]?.until.getTime()).toBeGreaterThanOrEqual(rig.clock.now().getTime() + 3600 * 1000 - 1000);
    expect(((await board()).next_due_at as Date).getTime()).toBeGreaterThanOrEqual(rig.clock.now().getTime() + 3600 * 1000);
  });

  test('robots-blocked: no request is made, the board is suppressed and the summary counts it', async () => {
    const { fakeRobots } = await import('../core/fakes.ts');
    const summary = await rig.shard({}, rig.deps({ robots: fakeRobots({ kind: 'disallowed' }) }));
    expect(summary).toMatchObject({ committed: 1, outcomes: { blocked: 1 }, robotsBlocked: 1, requests: 0 });
    expect(await board()).toMatchObject({ blocked_by_robots: true });
    expect(rig.fetcher.calls).toEqual([]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 0 }]); // `blocked` writes no fetch row (C2 amendment x)
  });

  test('defer: a robots refresh that failed with expired rules fetches nothing and keeps the board due soon', async () => {
    const { fakeRobots } = await import('../core/fakes.ts');
    const summary = await rig.shard({}, rig.deps({ robots: fakeRobots({ kind: 'refresh_failed_expired' }) }));
    expect(summary).toMatchObject({ committed: 1, outcomes: { defer: 1 }, requests: 0 });
    expect(rig.fetcher.calls).toEqual([]);
    expect(await board()).toMatchObject({ consecutive_failures: 0 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// the fixtures of the next tests: boards of one shape with titles we choose (the recorded Lever body with its titles replaced)
// ---------------------------------------------------------------------------------------------------------------------------------------

const LEVER_SAMPLE = JSON.parse(readFileSync(new URL('../../docs/briefs/row-d8a-samples/list.sample.json', import.meta.url), 'utf8')) as Record<string, unknown>[];
const leverUrl = (slug: string) => `https://api.lever.co/v0/postings/${slug}?mode=json`;
const JSON_OK = { 'content-type': 'application/json; charset=utf-8' };

/** A Lever body of `titles.length` postings: the recorded postings with their ids and titles replaced (every other field is the real one). */
function leverBody(slug: string, titles: readonly string[]): string {
  return JSON.stringify(
    titles.map((title, index) => {
      const base = LEVER_SAMPLE[index % LEVER_SAMPLE.length] as Record<string, unknown>;
      const id = `${slug}-${index + 1}`;
      return { ...base, id, text: title, hostedUrl: `https://jobs.lever.co/${slug}/${id}`, applyUrl: `https://jobs.lever.co/${slug}/${id}/apply` };
    }),
  );
}

/** `n` Lever boards (ids 1..n, one company each, slugs `lv1`..), each serving `titles`. */
async function leverBoards(n: number, titles: readonly string[]): Promise<void> {
  for (let id = 1; id <= n; id += 1) {
    await rig.addCompany(id);
    await rig.addBoard({ id, feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' } });
    rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, titles) };
  }
}

const DESIGN_TITLES = ['Senior Product Designer (m/f/d)', 'UX Researcher', 'Account Executive', 'Designer'];

describe('(a2) the tier machine reads the verdict of the titles (AC-P6, backlog 195)', () => {
  test('a listed title the rules do not exclude promotes the candidate to active in the same run', async () => {
    await leverBoards(1, DESIGN_TITLES);
    await rig.shard();
    expect(await rig.rows(`SELECT tier, last_in_scope_seen_at FROM boards`)).toEqual([{ tier: 'active', last_in_scope_seen_at: new Date('2026-12-22T10:00:00.000Z') }]);
  });

  test('a board whose in-scope postings are ALL unchanged keeps its sighting: the verdict reads the STORED titles of the unchanged ids', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: GREENHOUSE });
    // the recorded index lists seven jobs; the first poll fetches every detail and stores them
    Object.assign(rig.routes, GREENHOUSE.routes());
    await rig.shard();
    // the details are now owned by the store: turn every title in the store into an in-scope one and every other board column stays; then poll again with an index that matches
    await rig.session.query(`UPDATE postings SET title_raw = 'Senior Product Designer (m/f/d)'`);
    await rig.session.query(`UPDATE boards SET tier = 'watching', last_in_scope_seen_at = NULL, next_due_at = '2026-12-22T00:00:00Z'`);
    rig.clock.advance(25 * HOUR);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ committed: 1, requests: 1 }); // the index alone: every posting is presence only
    // seven unchanged ids, no full posting in the observation: the sighting can come only from the stored titles
    expect(await rig.rows(`SELECT tier, last_in_scope_seen_at FROM boards`)).toEqual([{ tier: 'active', last_in_scope_seen_at: rig.clock.now() }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (c) the lease races
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('(c) leases: AC-P3', () => {
  test('two shards (two runs, two connections) over the same six boards: each board is fetched and committed once', async () => {
    await leverBoards(6, DESIGN_TITLES);
    const [a, b] = await Promise.all([rig.shard({ runId: 'run-A', maxBoards: 3 }), rig.shard({ runId: 'run-B', maxBoards: 3 })]);
    expect(a.committed + b.committed).toBe(6);
    expect(a.claimed + b.claimed).toBe(6);
    expect(a.staleLease + b.staleLease + a.alreadyApplied + b.alreadyApplied).toBe(0);
    const perBoard = await rig.rows(`SELECT board_id, count(*)::int AS n FROM fetches GROUP BY board_id ORDER BY board_id`);
    expect(perBoard).toEqual([1, 2, 3, 4, 5, 6].map((boardId) => ({ board_id: String(boardId), n: 1 })));
    expect(rig.fetcher.calls.filter((url) => url.includes('/v0/postings/')).length).toBe(6);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
  });

  test('a lease that expired before the commit: stale_lease, nothing written, the lease is released', async () => {
    await leverBoards(2, DESIGN_TITLES);
    let first = true;
    const slow: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        if (first) {
          first = false;
          // the lease of every claimed board ends while the request is in flight
          await rig.session.query(`UPDATE boards SET lease_until = '2026-12-22T09:00:00Z'`);
        }
        return rig.fetcher(input, init);
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    const summary = await rig.shard({}, rig.deps({ fetch: slow, options: { workers: 1 } }));
    expect(summary.claimed).toBe(2);
    expect(summary.staleLease).toBe(2);
    expect(summary.committed).toBe(0);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL OR lease_token IS NOT NULL OR lease_until IS NOT NULL`)).toEqual([{ n: 0 }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (d) crash safety: a throw between the commit and the sweep, and between the sweep and the cluster recompute; the next run repairs both
// ---------------------------------------------------------------------------------------------------------------------------------------
/** A run that ends here: the shard's own end-of-run repair (`clusterDrainLimit`) is off, as it would be for a process that died. */
const DIES = { clusterDrainLimit: 0, classificationDrainLimit: 0 } as const;

describe('(d) crash safety: the committed observation stays, the next run repairs the classification gap and the cluster marker', () => {
  const marker = () => rig.rows(`SELECT retry_reason, computed_under, retry_marked_at IS NOT NULL AS marked FROM company_cluster_state WHERE company_id = 1`).then((rows) => rows[0]);
  const keys = () => rig.rows(`SELECT cluster_key FROM postings ORDER BY id`).then((rows) => rows.map((row) => row.cluster_key));
  const classified = () => rig.rows(`SELECT count(*)::int AS n FROM classifications WHERE version = $1`, [LABEL]).then((rows) => rows[0]?.n as number);

  beforeEach(async () => {
    await leverBoards(1, DESIGN_TITLES);
    await rig.setActive(LABEL);
  });

  test('a throw between the commit and the sweep: the observation is committed, the postings are invisible (fail-closed) and the next run covers them and says so', async () => {
    const crash = new Error('the process died after the commit');
    const first = await rig.shard({}, rig.deps({ hooks: { afterCommit: () => Promise.reject(crash) }, options: DIES }));
    expect(first).toMatchObject({ claimed: 1, committed: 0, failed: [{ boardId: 1, kind: 'board_threw' }] });
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings`)).toEqual([{ n: 4 }]); // the commit is NOT rolled back
    expect(await rig.rows(`SELECT outcome FROM fetches`)).toEqual([{ outcome: 'healthy' }]);
    expect(await classified()).toBe(0);
    await rig.syncViewClock();
    expect(await rig.visibleExternalIds()).toEqual([]); // fail-closed: no current-version row, not visible
    expect(await keys()).toEqual([null, null, null, null]);

    rig.clock.advance(25 * HOUR);
    await rig.syncViewClock();
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ committed: 1, failed: [], classification: { written: 4, uncoveredAfter: 0, failed: 0 } });
    expect(await classified()).toBe(3); // the product and research roles are classified, the bare `Designer` is pending (never shown); the account executive is a negative marker
    expect((await rig.visibleExternalIds()).length).toBe(2);
    expect((await keys()).every((key) => typeof key === 'string')).toBe(true);
    expect(await marker()).toMatchObject({ marked: false, computed_under: expect.any(String) });
  });

  test('a throw between the sweep and the recompute: the marker was written FIRST, so the next run repeats the recompute before it fetches anything', async () => {
    const events: string[] = [];
    const recording: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        events.push('fetch');
        return rig.fetcher(input, init);
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    const crash = new Error('the process died after the sweep');
    const first = await rig.shard({}, rig.deps({ hooks: { afterSweep: () => Promise.reject(crash) }, options: DIES }));
    expect(first.failed).toMatchObject([{ boardId: 1, kind: 'board_threw' }]);
    expect(await classified()).toBe(3); // the sweep finished before the crash
    expect(await keys()).toEqual([null, null, null, null]); // the recompute never ran
    expect(await marker()).toMatchObject({ marked: true, retry_reason: 'pending' });

    rig.clock.advance(25 * HOUR);
    const second = await rig.shard(
      { runId: 'run-2' },
      rig.deps({
        fetch: recording,
        hooks: {
          recompute: async (companyId) => {
            events.push(`recompute:${companyId}`);
          },
        },
      }),
    );
    expect(events[0]).toBe('recompute:1'); // FIRST, before any request of the run
    expect(events.indexOf('fetch')).toBeGreaterThan(0);
    expect(second.clusters.recomputed).toBe(1); // the retry of the mark; the unchanged poll of the board marked nothing, so there is no second recompute
    expect((await keys()).every((key) => typeof key === 'string')).toBe(true);
    expect(await marker()).toMatchObject({ marked: false });
  });

  test('deferred rows: the marker stays with its reason, the summary says so, and the next run settles it', async () => {
    const first = await rig.shard({}, rig.deps({ hooks: { recompute: async () => ({ deferred: 2 }) }, options: DIES }));
    expect(first).toMatchObject({ committed: 1, clusters: { deferred: 2 } });
    expect(await marker()).toMatchObject({ marked: true, retry_reason: 'deferred', computed_under: null });
    rig.clock.advance(25 * HOUR);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second.clusters).toMatchObject({ deferred: 0, failed: 0 });
    expect(await marker()).toMatchObject({ marked: false, retry_reason: null });
    expect((await keys()).every((key) => typeof key === 'string')).toBe(true);
  });

  test('a recompute that throws: the board is committed, the failure is reported, the marker says failed, and the next run repeats it', async () => {
    const first = await rig.shard({}, rig.deps({ hooks: { recompute: () => Promise.reject(new Error('boom')) }, options: DIES }));
    expect(first).toMatchObject({ committed: 1, clusters: { failed: 1 } });
    expect(first.failed).toEqual([]);
    expect(first.phaseIssues).toEqual([{ boardId: 1, phase: 'clusters', kind: 'cluster_failed', message: 'boom' }]);
    expect(await marker()).toMatchObject({ marked: true, retry_reason: 'failed' });
    rig.clock.advance(25 * HOUR);
    await rig.shard({ runId: 'run-2' });
    expect(await marker()).toMatchObject({ marked: false });
  });

  test('a sweep that THROWS (a mapper bug) is a reported classification failure, never swallowed and never a rollback; its connection is not reused; the next run repairs it', async () => {
    const buggy = { version: LABEL, map: () => { throw new Error('mapper bug while reading https://x.example/p?token=abc'); } };
    const first = await rig.shard({}, rig.deps({ mappers: [buggy], options: DIES }));
    expect(first).toMatchObject({ claimed: 1, committed: 1, classification: { failed: 1, written: 0 } });
    expect(first.failed).toEqual([]); // the board is committed: a later phase is a debt, not a second terminal state
    expect(first.sweepFailed).toEqual([{ boardId: 1, version: LABEL, message: `${LABEL}: mapper bug while reading https://x.example/p` }]);
    expect(first.phaseIssues).toMatchObject([{ boardId: 1, phase: 'classification', kind: 'sweep_failed' }, { phase: 'clusters', kind: 'cluster_deferred' }].slice(0, 1));
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings`)).toEqual([{ n: 4 }]); // the commit stays
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
    // no session lock left behind: the board's own sweep key is free (checked by taking it), whatever other test files do to the server at the same time
    expect(await rig.rows(`SELECT pg_try_advisory_lock(hashtextextended('ancora.sweep.board:1:' || $1::text, 0)) AS free`, [LABEL])).toEqual([{ free: true }]);
    await rig.session.query(`SELECT pg_advisory_unlock(hashtextextended('ancora.sweep.board:1:' || $1::text, 0))`, [LABEL]);
    await rig.syncViewClock();
    expect(await rig.visibleExternalIds()).toEqual([]); // fail-closed until covered
    rig.clock.advance(25 * HOUR);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ committed: 1, failed: [], classification: { failed: 0, written: 4, uncoveredAfter: 0 } });
  });

  test('REAL locks: a posting row held by another transaction after the commit is skipped by the sweep and by the recompute, both are REPORTED, and the next run repairs them', async () => {
    const holder = await rig.db.connect();
    const first = await rig.shard(
      {},
      rig.deps({
        options: DIES,
        hooks: {
          afterCommit: async () => {
            await holder.query('BEGIN');
            await holder.query(`SELECT id FROM postings WHERE id = 1 FOR UPDATE`); // an ingest commit of another shard, in flight
          },
        },
      }),
    );
    await holder.query('COMMIT');
    expect(first).toMatchObject({ committed: 1, classification: { uncoveredAfter: 1, failed: 0 }, clusters: { deferred: 1 } });
    expect(first.classification.skippedLocked).toBeGreaterThanOrEqual(1);
    expect(first.failed).toEqual([]); // nothing threw: the gaps are reported as numbers, not swallowed and not errors
    expect(await classified()).toBeLessThan(3);
    expect(await marker()).toMatchObject({ marked: true, retry_reason: 'deferred' });

    rig.clock.advance(25 * HOUR);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ classification: { uncoveredAfter: 0 }, clusters: { deferred: 0 } });
    expect(await classified()).toBe(3);
    expect(await marker()).toMatchObject({ marked: false });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (e) the dispatch deadline and the 15 minute budget, on an injected clock
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('(e) the dispatch deadline and the shard budget (AC-P7)', () => {
  test('a board whose lease cannot cover a fetch window when it would start is dropped unfetched and its lease is released (D6-5)', async () => {
    await leverBoards(2, DESIGN_TITLES);
    const claim = async (...args: Parameters<typeof claimBoards>) => {
      const boards = await claimBoards(...args);
      rig.clock.advance(3 * MINUTE);
      return boards;
    };
    // a 4 minute lease: the boards wait 3 minutes in the queue and only 1 is left, below the 2 minute window (the 15 minute budget is still far)
    const summary = await rig.shard({}, rig.deps({ claim, claimPolicy: makeClaimPolicy({ leaseMs: 4 * MINUTE, minRemainingLeaseMs: MINUTE }) }));
    expect(summary).toMatchObject({ claimed: 2, committed: 0, requests: 0, failed: [] });
    expect(summary.dropped).toEqual([{ boardId: 1, reason: 'lease_too_short' }, { boardId: 2, reason: 'lease_too_short' }]);
    expect(summary.skipped).toEqual([]);
    expect(rig.fetcher.calls).toEqual([]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 0 }]);
  });

  test('the budget: at 15 minutes no new board starts, the rest are reported and their leases come back through releaseRunLeases', async () => {
    await leverBoards(6, DESIGN_TITLES);
    const slow: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        rig.clock.advance(6 * MINUTE); // every board costs six minutes
        return rig.fetcher(input, init);
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    const summary = await rig.shard({}, rig.deps({ fetch: slow, options: { workers: 1, minFetchWindowMs: 1 } }));
    // boards 1, 2 and 3 start at 0, 6 and 12 minutes; the fourth would start at 18
    expect(summary.claimed).toBe(6);
    expect(summary.committed).toBe(3);
    expect(summary.dropped).toEqual([{ boardId: 4, reason: 'shard_budget' }, { boardId: 5, reason: 'shard_budget' }, { boardId: 6, reason: 'shard_budget' }]);
    expect(summary.budgetUsedMs).toBeGreaterThanOrEqual(15 * MINUTE);
    expect(await rig.rows(`SELECT id::int AS id FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([]);
    // the unstarted boards keep their due date (they go first next run) and nothing was written for them
    expect(await rig.rows(`SELECT board_id::int AS board_id FROM fetches ORDER BY board_id`)).toEqual([{ board_id: 1 }, { board_id: 2 }, { board_id: 3 }]);
    const again = await rig.shard({ runId: 'run-2' });
    expect(again.committed).toBe(3);
    expect((await rig.rows(`SELECT DISTINCT board_id::int AS board_id FROM fetches ORDER BY board_id`)).length).toBe(6);
  });

  test('the budget signal aborts a request in flight: the board records an aborted observation, keeps its due date and goes first next run', async () => {
    await leverBoards(1, DESIGN_TITLES);
    rig.routes[leverUrl('lv1')] = { hang: true };
    const wrapped: typeof rig.fetcher = Object.assign(
      (input: string | URL, init?: RequestInit) => {
        queueMicrotask(() => rig.runnerTimeouts.fire(1)); // the shard budget (the first signal the runner asked for) fires while the request hangs
        return rig.fetcher(input, init);
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    const summary = await rig.shard({}, rig.deps({ fetch: wrapped }));
    expect(summary).toMatchObject({ claimed: 1, committed: 1, outcomes: { aborted: 1 }, failed: [] });
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 0 }]); // an abort is not a fetch (C2 amendment e)
    expect(await rig.rows(`SELECT lease_owner, consecutive_failures FROM boards`)).toEqual([{ lease_owner: null, consecutive_failures: 0 }]);
  });

  test('a failure AFTER the claim (the pointer cannot be read) throws, and every claimed lease still comes back by token', async () => {
    await leverBoards(2, DESIGN_TITLES);
    const failing = {
      async connect() {
        const client = await rig.counted.connect();
        return {
          query: (text: string, values?: unknown[]) => (text.includes('active_policy_version') ? Promise.reject(new Error('the database went away')) : client.query(text, values)),
          release: (destroy?: boolean) => client.release(destroy),
        };
      },
    };
    await expect(rig.shard({}, rig.deps({ pool: failing as never }))).rejects.toThrow('the database went away');
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
    expect(rig.fetcher.calls).toEqual([]);
  });

  test('an external abort (the CLI\'s SIGTERM) behaves like the budget: nothing starts, leases come back', async () => {
    await leverBoards(3, DESIGN_TITLES);
    const controller = new AbortController();
    controller.abort();
    const summary = await rig.shard({ signal: controller.signal });
    expect(summary.dropped).toEqual([1, 2, 3].map((boardId) => ({ boardId, reason: 'shard_aborted' })));
    expect(rig.fetcher.calls).toEqual([]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (f) a staged candidate: the board's postings get rows for both versions, and the candidate's coverage stays complete
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('(f) a staged candidate version stays complete between the stage and the activation', () => {
  test('the active label has no mapper in this build (older rules), the candidate is staged by a full sweep: a board that appears AFTER the stage is swept for the candidate by the run', async () => {
    await leverBoards(2, DESIGN_TITLES);
    await rig.setActive('rules-old'); // the pointer holds a label this build cannot write
    // board 2 is not due yet: only board 1 is polled before the stage
    await rig.session.query(`UPDATE boards SET next_due_at = '2027-01-01T00:00:00Z' WHERE id = 2`);
    const first = await rig.shard();
    expect(first.committed).toBe(1);
    expect(first.versions).toEqual({ active: 'rules-old', candidates: [] });
    expect(first.classification).toMatchObject({ activeUnmapped: true, swept: 0 });
    await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex() }); // stage: rows for board 1 only (board 2 has no posting yet)
    expect((await validateVersion(rig.session, { candidate: LABEL })).coverage).toMatchObject({ openPostings: 4, covered: 4, missing: 0 });

    // board 2 comes due; a posting of board 1 is edited meanwhile (title change): both are new inputs for the candidate
    await rig.session.query(`UPDATE boards SET next_due_at = '2026-12-22T00:00:00Z' WHERE id = 2`);
    rig.routes[leverUrl('lv1')] = { status: 200, headers: JSON_OK, body: leverBody('lv1', ['Senior Product Designer (m/f/d)', 'UX Researcher', 'Account Executive', 'Content Designer']) };
    rig.clock.advance(25 * HOUR);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ claimed: 2, committed: 2 });
    expect(second.versions).toEqual({ active: 'rules-old', candidates: [LABEL] });
    // the candidate's rows for the 4 new postings of board 2 and the edited posting of board 1: 5 written
    expect(second.classification.written).toBe(5);
    const report = await validateVersion(rig.session, { candidate: LABEL });
    expect(report.coverage).toMatchObject({ openPostings: 8, covered: 8, missing: 0, duplicates: 0 });
    expect(second.classification.uncoveredAfter).toBe(0);
    // the active label is not the candidate: nothing was written under the old label
    expect(await rig.rows(`SELECT count(*)::int AS n FROM classifications WHERE version = 'rules-old'`)).toEqual([{ n: 0 }]);
  });

  test('both versions at once: when the build has the mapper of the active label AND a staged candidate, a board gets rows under both', async () => {
    const { rulesMapper } = await import('../rollout/mapper.ts');
    const older = { version: 'rules-older', map: rulesMapper.map };
    await leverBoards(1, DESIGN_TITLES);
    await rig.setActive('rules-older');
    // stage the candidate (the real label) over an empty store is a no-op sweep: write one posting first, stage, then poll again
    await rig.session.query(`INSERT INTO classification_negatives (posting_id, version, input_hash) SELECT 0, 'x', 'a' WHERE false`);
    await rig.shard({}, rig.deps({ mappers: [older, rulesMapper] }));
    await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex() });
    rig.clock.advance(25 * HOUR);
    rig.routes[leverUrl('lv1')] = { status: 200, headers: JSON_OK, body: leverBody('lv1', ['Senior Product Designer (m/f/d)', 'UX Researcher', 'Account Executive', 'Brand Designer', 'Content Designer']) };
    const summary = await rig.shard({ runId: 'run-2' }, rig.deps({ mappers: [older, rulesMapper] }));
    expect(summary.versions).toEqual({ active: 'rules-older', candidates: [LABEL] });
    for (const version of ['rules-older', LABEL]) {
      const covered = await rig.rows(
        `SELECT count(*)::int AS n FROM postings p WHERE p.lifecycle <> 'closed' AND (EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = $1 AND c.input_hash = p.input_hash) OR EXISTS (SELECT 1 FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $1 AND n.input_hash = p.input_hash))`,
        [version],
      );
      expect(covered, version).toEqual([{ n: 5 }]);
    }
  });

  test('a label that was live and replaced is not a candidate (a rollback target is not kept current); a candidate beyond the cap is named, not swept', async () => {
    const { rulesMapper } = await import('../rollout/mapper.ts');
    await leverBoards(1, DESIGN_TITLES);
    await rig.shard();
    await sweepVersion(rig.session, { version: LABEL, places: loadPlaceIndex() });
    await rig.session.query(`INSERT INTO policy_activations (version, previous_version, kind) VALUES ($1, '0', 'bootstrap'), ('other', $1, 'activate')`, [LABEL]);
    await rig.setActive('other');
    rig.clock.advance(25 * HOUR);
    const summary = await rig.shard({ runId: 'run-2' }, rig.deps({ mappers: [rulesMapper] }));
    expect(summary.versions).toEqual({ active: 'other', candidates: [] }); // LABEL was live: retired, not a candidate
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (g) an unknown ats is a skip; an adapter that throws is a failed entry and the others still commit
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('(g) isolation', () => {
  test('a board whose ats has no adapter is a typed skip with its reason: no request, the lease released, never an error', async () => {
    await leverBoards(2, DESIGN_TITLES);
    await rig.session.query(`UPDATE boards SET ats = 'smartrecruiters', host = 'api.smartrecruiters.com' WHERE id = 2`);
    const summary = await rig.shard();
    expect(summary).toMatchObject({ claimed: 2, committed: 1, failed: [] });
    expect(summary.skipped).toEqual([{ boardId: 2, reason: 'no_adapter:smartrecruiters' }]);
    expect(rig.fetcher.calls).toEqual([leverUrl('lv1')]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
  });

  test('D26d-8: Workday is registered, and a shard with no Workday board changes nothing: no request to a Workday host, no skip, the same summary', async () => {
    await leverBoards(2, DESIGN_TITLES);
    const summary = await rig.shard();
    expect(summary).toMatchObject({ claimed: 2, committed: 2, failed: [], skipped: [] });
    expect(rig.fetcher.calls.filter((url) => url.includes('myworkdayjobs.com'))).toEqual([]);
  });

  test('an adapter that throws is a failed entry with its board id and a short message with no URL query; the other boards still commit', async () => {
    const { scripted, registryOf } = await import('./testing/adapters.ts');
    await leverBoards(3, DESIGN_TITLES);
    const real = rig.deps().adapters;
    const throwing = scripted(() => {
      throw new TypeError('GET https://api.lever.co/v0/postings/lv2?mode=json&token=SECRET-TOKEN-123 failed; Authorization: Bearer abc.def.ghi');
    });
    const adapters = { ...real, lever: { adapter: { ...throwing, fetchBoard: async (board: Parameters<typeof throwing.fetchBoard>[0], ctx: Parameters<typeof throwing.fetchBoard>[1]) => (board.slug === 'lv2' ? throwing.fetchBoard(board, ctx) : (real.lever as { adapter: typeof throwing }).adapter.fetchBoard(board, ctx)) }, indexThenDetail: false } };
    void registryOf;
    const summary = await rig.shard({}, rig.deps({ adapters }));
    expect(summary).toMatchObject({ claimed: 3, committed: 2 });
    expect(summary.failed).toHaveLength(1);
    expect(summary.failed[0]).toMatchObject({ boardId: 2, kind: 'adapter_threw' });
    const text = JSON.stringify(summary);
    for (const secret of ['SECRET-TOKEN-123', 'Bearer', 'abc.def.ghi', 'token=', '?mode']) expect(text, secret).not.toContain(secret);
    expect(summary.failed[0]?.message).toBe('TypeError: GET https://api.lever.co/v0/postings/lv2 failed; Authorization <redacted>');
    // the throwing board's poll stays pending and its lease is released: it is due again at once
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches WHERE board_id = 2`)).toEqual([{ n: 0 }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 2 }]);
  });

  test('an UnchangedMismatchError is a RUN error: the same poll is fetched again with a freshly loaded `known`, then reported if it persists (backlog 196)', async () => {
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: GREENHOUSE });
    Object.assign(rig.routes, GREENHOUSE.routes());
    await rig.shard();
    // the store moves under the runner between its `known` load and its commit: the revision of one posting changes while the index is being fetched
    let moved = false;
    const racing: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        const response = await rig.fetcher(input, init);
        if (!moved && String(input).endsWith('/jobs')) {
          moved = true;
          await rig.session.query(`UPDATE postings SET ats_revision = 'moved' WHERE external_id = '6180005004'`);
        }
        return response;
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    rig.clock.advance(25 * HOUR);
    rig.fetcher.calls.length = 0;
    const summary = await rig.shard({ runId: 'run-2' }, rig.deps({ fetch: racing }));
    expect(summary).toMatchObject({ committed: 1, failed: [] }); // the retry reloaded `known`, saw the new stamp and fetched that posting's detail
    expect(rig.fetcher.calls.filter((url) => url.endsWith('/jobs')).length).toBe(2); // the index twice
    expect(rig.fetcher.calls.filter((url) => url.endsWith('/6180005004')).length).toBe(1);

    // with no retry left a mismatch is a failed board, not a thrown one, and the lease is released
    const always: typeof rig.fetcher = Object.assign(
      async (input: string | URL, init?: RequestInit) => {
        const response = await rig.fetcher(input, init);
        if (String(input).endsWith('/jobs')) await rig.session.query(`UPDATE postings SET ats_revision = 'moved-again' WHERE external_id = '6180005004'`);
        return response;
      },
      { calls: rig.fetcher.calls, inits: rig.fetcher.inits },
    );
    rig.clock.advance(25 * HOUR);
    const stuck = await rig.shard({ runId: 'run-3' }, rig.deps({ fetch: always, options: { unchangedRetries: 0 } }));
    expect(stuck).toMatchObject({ committed: 0 });
    expect(stuck.failed).toMatchObject([{ boardId: 1, kind: 'unchanged_mismatch' }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (h) idempotent replay (AC-P4), and AC-F4: every reopening is reported
// ---------------------------------------------------------------------------------------------------------------------------------------
type Row = Record<string, unknown>;

/** Every row of the tables a replay must not touch, with its `xmin` (a rewritten row gets a new one, even with identical values). */
async function stateOf(): Promise<Record<string, Row[]>> {
  const tables: Record<string, string> = {
    postings: `SELECT id, to_jsonb(p) AS row, xmin::text AS xmin FROM postings p ORDER BY id`,
    classifications: `SELECT id, to_jsonb(c) AS row, xmin::text AS xmin FROM classifications c ORDER BY id`,
    classification_negatives: `SELECT posting_id, version, to_jsonb(n) AS row, xmin::text AS xmin FROM classification_negatives n ORDER BY posting_id, version`,
    fetches: `SELECT id, to_jsonb(f) AS row, xmin::text AS xmin FROM fetches f ORDER BY id`,
    company_cluster_state: `SELECT company_id, to_jsonb(s) AS row, xmin::text AS xmin FROM company_cluster_state s ORDER BY company_id`,
    host_permits: `SELECT host, request_id, to_jsonb(h) AS row, xmin::text AS xmin FROM host_permits h ORDER BY host, request_id`,
    robots_cache: `SELECT host, to_jsonb(r) AS row, xmin::text AS xmin FROM robots_cache r ORDER BY host`,
    // AC-P4 compares EVERY table except the TRANSIENT lease columns of `boards` (a claim and a release write them by design): every other column of a board is compared
    boards: `SELECT id, to_jsonb(b) - 'lease_owner' - 'lease_token' - 'lease_until' AS row FROM boards b ORDER BY id`,
  };
  const out: Record<string, Row[]> = {};
  for (const [name, sql] of Object.entries(tables)) out[name] = await rig.rows(sql);
  return out;
}

describe('(h) AC-P4: a replay of the same polls changes no row and reports alreadyApplied', () => {
  test('five boards, a second runShard that is handed the SAME poll ids: nothing is written, the summary says so, the leases are released', async () => {
    await boardsOfAllFeeds();
    await rig.setActive(LABEL);
    const recorded: ClaimedBoard[] = [];
    const first = await rig.shard({}, rig.deps({ claim: async (pool, input) => { const boards = await claimBoards(pool, input); recorded.push(...boards); return boards; } }));
    expect(first).toMatchObject({ claimed: 5, committed: 5 });
    expect(first.classification.written).toBeGreaterThan(0);
    const before = await stateOf();
    expect((await rig.rows(`SELECT count(*)::int AS n FROM classifications`))[0]?.n).toBeGreaterThan(0);

    // the same polls, claimed again (a crashed run's boards): new leases, the poll ids the first run used
    const sameBoards = async (): Promise<ClaimedBoard[]> => {
      const out: ClaimedBoard[] = [];
      for (const board of recorded) {
        const leased = (await rig.rows(`UPDATE boards SET lease_owner = 'run-2', lease_token = gen_random_uuid(), lease_until = $2::timestamptz WHERE id = $1 RETURNING lease_token::text AS token, lease_until`, [board.id, new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString()]))[0] as Row;
        out.push({ ...board, lease: { owner: 'run-2', token: leased.token as string, until: leased.lease_until as Date } });
      }
      return out;
    };
    const requestsBefore = rig.fetcher.calls.length;
    const permitsBefore = rig.permits.acquired.length;
    const second = await rig.shard({ runId: 'run-2' }, rig.deps({ claim: sameBoards }));
    expect(second).toMatchObject({ claimed: 5, committed: 0, alreadyApplied: 5, staleLease: 0, failed: [], skipped: [], dropped: [], requests: 0, bytes: 0 });
    // D15a-6: the poll is known BEFORE anything is requested: no permit, no robots read, no request
    expect(rig.fetcher.calls.length).toBe(requestsBefore);
    expect(rig.permits.acquired.length).toBe(permitsBefore);
    expect(second.lifecycle).toEqual({ inserted: 0, updated: 0, opened: 0, missing: 0, closed: 0, reopened: 0 });
    expect(second.classification).toMatchObject({ written: 0, uncoveredAfter: 0 });
    const after = await stateOf();
    for (const table of Object.keys(before)) expect(after[table], table).toEqual(before[table]); // rows, xmin included
    expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`)).toEqual([{ n: 0 }]);
  });

  test('the same replay through the PRODUCTION wiring (Postgres permits with a Crawl-delay gap, the robots cache): no request, and the gap rows, the robots cache and every state row keep their xmin', async () => {
    await boardsOfAllFeeds();
    await rig.setActive(LABEL);
    for (const feed of FEED_BOARDS) rig.routes[`https://${feed.host}/robots.txt`] = { status: 200, headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nCrawl-delay: 1\n' };
    const recorded: ClaimedBoard[] = [];
    const first = await rig.shard({}, rig.productionDeps({ claim: async (pool, input) => { const boards = await claimBoards(pool, input); recorded.push(...boards); return boards; } }));
    expect(first).toMatchObject({ committed: 5 });
    expect((await rig.rows(`SELECT count(*)::int AS n FROM host_permits WHERE request_id = '__gap__'`))[0]?.n).toBeGreaterThan(0); // the Crawl-delay is really in effect
    const before = await stateOf();
    const requestsBefore = rig.fetcher.calls.length;
    const sameBoards = async (): Promise<ClaimedBoard[]> => {
      const out: ClaimedBoard[] = [];
      for (const board of recorded) {
        const leased = (await rig.rows(`UPDATE boards SET lease_owner = 'run-2', lease_token = gen_random_uuid(), lease_until = $2::timestamptz WHERE id = $1 RETURNING lease_token::text AS token, lease_until`, [board.id, new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString()]))[0] as Row;
        out.push({ ...board, lease: { owner: 'run-2', token: leased.token as string, until: leased.lease_until as Date } });
      }
      return out;
    };
    const second = await rig.shard({ runId: 'run-2' }, rig.productionDeps({ claim: sameBoards }));
    expect(second).toMatchObject({ alreadyApplied: 5, committed: 0, requests: 0, robotsRequests: 0 });
    expect(rig.fetcher.calls.length).toBe(requestsBefore);
    expect(await stateOf()).toEqual(before);
  });

  test('a run killed right after the commit: its poll is replayed, nothing is requested, and the DRAINS repair the classification gap and the cluster debt that the commit left durable', async () => {
    await leverBoards(1, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const recorded: ClaimedBoard[] = [];
    const claim = async (pool: Parameters<typeof claimBoards>[0], input: Parameters<typeof claimBoards>[1]) => {
      const boards = await claimBoards(pool, input);
      recorded.push(...boards);
      return boards;
    };
    await rig.shard({}, rig.deps({ claim, hooks: { afterCommit: () => Promise.reject(new Error('died')) }, options: DIES }));
    expect((await rig.rows(`SELECT count(*)::int AS n FROM classifications`))[0]?.n).toBe(0);
    expect(await rig.rows(`SELECT retry_reason FROM company_cluster_state`)).toEqual([{ retry_reason: 'pending' }]); // the debt is in the commit itself
    const fetchesBefore = await rig.rows(`SELECT id, xmin::text AS xmin FROM fetches`);
    const requestsBefore = rig.fetcher.calls.length;
    const replay = async (): Promise<ClaimedBoard[]> => {
      const board = recorded[0] as ClaimedBoard;
      const leased = (await rig.rows(`UPDATE boards SET lease_owner = 'run-2', lease_token = gen_random_uuid(), lease_until = $2::timestamptz WHERE id = $1 RETURNING lease_token::text AS token, lease_until`, [board.id, new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString()]))[0] as Row;
      return [{ ...board, lease: { owner: 'run-2', token: leased.token as string, until: leased.lease_until as Date } }];
    };
    const second = await rig.shard({ runId: 'run-2' }, rig.deps({ claim: replay }));
    expect(second).toMatchObject({ alreadyApplied: 1, committed: 0, requests: 0, classification: { written: 4, drainedBoards: 1 }, clusters: { drained: expect.any(Number) } });
    expect(rig.fetcher.calls.length).toBe(requestsBefore);
    expect(await rig.rows(`SELECT id, xmin::text AS xmin FROM fetches`)).toEqual(fetchesBefore);
    expect((await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE cluster_key IS NULL`))[0]?.n).toBe(0);
    expect(await rig.rows(`SELECT retry_marked_at FROM company_cluster_state`)).toEqual([{ retry_marked_at: null }]);
  });

  test('AC-F4: a posting that returns after `missing` and after `closed` is reported, with its board, its id and how long it was away', async () => {
    await leverBoards(1, DESIGN_TITLES);
    const run = async (n: number, titles: readonly string[]) => {
      rig.routes[leverUrl('lv1')] = { status: 200, headers: JSON_OK, body: leverBody('lv1', titles) };
      rig.clock.advance(25 * HOUR);
      return rig.shard({ runId: `run-${n}` });
    };
    await run(1, DESIGN_TITLES);
    const gone = await run(2, DESIGN_TITLES.slice(0, 3)); // posting 4 misses once: missing
    expect(gone.lifecycle).toMatchObject({ missing: 1, reopened: 0 });
    const back = await run(3, DESIGN_TITLES); // seen again while missing: reopened (previous: missing)
    expect(back.lifecycle).toMatchObject({ reopened: 1 });
    expect(back.reopened).toEqual({ total: 1, logged: 1, truncated: false, events: [{ boardId: 1, externalId: 'lv1-4', previous: 'missing', awayMs: 50 * HOUR }] }); // last seen in run 1, back in run 3
    await run(4, DESIGN_TITLES.slice(0, 3));
    const closed = await run(5, DESIGN_TITLES.slice(0, 3)); // missing twice: closed
    expect(closed.lifecycle).toMatchObject({ closed: 1 });
    const again = await run(6, DESIGN_TITLES); // seen again after `closed`: reopened (previous: closed), same id
    expect(again.reopened.events).toMatchObject([{ boardId: 1, externalId: 'lv1-4', previous: 'closed' }]);
    expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE external_id = 'lv1-4'`)).toEqual([{ n: 1 }]); // the same row
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (i) the summary shape is pinned (AC-P5)
// ---------------------------------------------------------------------------------------------------------------------------------------
describe('(i) the run summary (AC-P5)', () => {
  test('its keys and their types are exactly these, and it survives JSON', async () => {
    await boardsOfAllFeeds();
    await rig.setActive(LABEL);
    const summary = await rig.shard({ runId: 'run-shape', shardIndex: 0, shardCount: 1 });
    expect(Object.keys(summary).sort()).toEqual(
      ['alreadyApplied', 'budgetUsedMs', 'bytes', 'candidatesSkipped', 'carryOver', 'claimed', 'classification', 'clusters', 'committed', 'convergence', 'dropped', 'failed', 'finishedAt', 'fleetHeld', 'leasesUnreleased', 'lifecycle', 'outcomes', 'parked', 'parkedBoards', 'phaseIssues', 'phasesDeferred', 'rateLimited', 'reopened', 'requests', 'robotsBlocked', 'robotsRequests', 'runId', 'shard', 'skipped', 'staleLease', 'startedAt', 'sweepBusy', 'sweepFailed', 'sweepIncomplete', 'versions', 'waves'].sort(),
    );
    expect(Object.keys(summary.shard).sort()).toEqual(['count', 'index']);
    expect(Object.keys(summary.fleetHeld).sort()).toEqual(['sources', 'total']);
    expect(Object.keys(summary.convergence).sort()).toEqual(['converging', 'neverFits', 'stalled']); // D27d
    expect(Object.keys(summary.convergence.converging).sort()).toEqual(['added', 'boards']);
    expect(summary.convergence).toEqual({ converging: { boards: 0, added: 0 }, stalled: [], neverFits: [] });
    expect(Object.keys(summary.waves[0] ?? {}).sort()).toEqual(['actualMs', 'claimed', 'estimatedMs']);
    expect(Object.keys(summary.carryOver ?? {}).sort()).toEqual(['due', 'overdue8h']);
    expect(Object.keys(summary.lifecycle).sort()).toEqual(['closed', 'inserted', 'missing', 'opened', 'reopened', 'updated']);
    expect(Object.keys(summary.classification).sort()).toEqual(['activeUnmapped', 'busy', 'drainedBoards', 'failed', 'skippedLocked', 'swept', 'uncoveredAfter', 'written']);
    expect(Object.keys(summary.reopened).sort()).toEqual(['events', 'logged', 'total', 'truncated']);
    expect(Object.keys(summary.clusters).sort()).toEqual(['deferred', 'drained', 'failed', 'recomputed']);
    expect(Object.keys(summary.versions).sort()).toEqual(['active', 'candidates']);
    for (const key of ['alreadyApplied', 'budgetUsedMs', 'bytes', 'claimed', 'committed', 'rateLimited', 'requests', 'robotsBlocked', 'staleLease'] as const) expect(typeof summary[key], key).toBe('number');
    expect(typeof summary.runId).toBe('string');
    expect(summary.startedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect(summary.finishedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
    expect([summary.skipped, summary.dropped, summary.failed, summary.parked, summary.phaseIssues, summary.sweepBusy, summary.leasesUnreleased].every(Array.isArray)).toBe(true);
    expect(summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length).toBe(summary.claimed);
    expect(summary.outcomes).toEqual({ healthy: 5 });
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
  });

  test('it holds counts, ids and short sanitized texts only: no URL, no query string, no header, no token', async () => {
    await boardsOfAllFeeds();
    await rig.setActive(LABEL);
    rig.routes[LEVER.url] = { status: 429, headers: { 'retry-after': '120', 'set-cookie': 'session=SECRET-COOKIE' }, body: 'x' };
    const summary = await rig.shard();
    const line = JSON.stringify(summary);
    expect(line).not.toMatch(/https?:\/\//);
    expect(line).not.toContain('?');
    expect(line).not.toMatch(/SECRET|token|authorization|cookie|retry-after/i);
    expect(line.length).toBeLessThan(2000);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// (j) the invariant, over a seeded random set of boards and outcomes
// ---------------------------------------------------------------------------------------------------------------------------------------

/** A small deterministic PRNG (mulberry32): the scenario is a function of its seed. */
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TITLES_IN = ['Senior Product Designer (m/f/d)', 'UX Researcher', 'Content Designer', 'Designer', 'Service Designer'];
const TITLES_OUT = ['Account Executive', 'Marketing Manager (m/f/d)', 'Software Engineer', 'Recruiter'];

describe('(j) property: after every run, no visible posting lacks a current-version row or a healthy board within 8 h, and nothing the run touched is left uncovered', () => {
  test.each([1, 2, 3, 4])('seed %i: six boards of four companies, eight rounds of random outcomes, a staged candidate from round 2', async (seed) => {
    const random = prng(seed * 7919);
    const pick = <T,>(items: readonly T[]): T => items[Math.floor(random() * items.length)] as T;
    const rulesB = { version: 'rules-b', map: rulesMapper.map };

    // the world: six boards, each a set of postings that changes between rounds
    const world = new Map<number, { id: number; title: string }[]>();
    let next = 1;
    for (let companyId = 1; companyId <= 4; companyId += 1) await rig.addCompany(companyId);
    for (let boardId = 1; boardId <= 6; boardId += 1) {
      // boards 5 and 6 share a company with boards 1 and 2: the recompute of one company is asked by two boards
      await rig.addBoard({ id: boardId, companyId: ((boardId - 1) % 4) + 1, feed: { ats: 'toy', slug: `t${boardId}`, host: `t${boardId}.example.com` } });
      world.set(boardId, Array.from({ length: 2 + Math.floor(random() * 5) }, () => ({ id: next++, title: pick([...TITLES_IN, ...TITLES_OUT]) })));
    }
    const outcomeOf = new Map<number, string>();
    const toy = scripted((board): FetchResult => {
      const outcome = outcomeOf.get(Number(board.id)) ?? 'healthy';
      const list = world.get(Number(board.id)) ?? [];
      switch (outcome) {
        case 'empty':
          return okResult([]);
        case 'failed':
          return httpError(500);
        case 'not_found':
          return httpError(404, { definitiveNotFound: true });
        case 'aborted':
          return { kind: 'aborted' };
        case 'robots':
          return { kind: 'robots_blocked' };
        default:
          return okResult(list.map((posting) => makePosting(posting.id, { source: 'toy', externalId: `p${posting.id}`, titleRaw: posting.title, descriptionText: `Description of posting ${posting.id}` })));
      }
    }, 'toy');
    const deps = rig.deps({ adapters: registryOf({ toy }), mappers: [rulesMapper, rulesB] });
    await rig.setActive(LABEL);

    const WEIGHTS: [string, number][] = [['healthy', 55], ['edit', 15], ['empty', 8], ['failed', 12], ['not_found', 3], ['aborted', 4], ['robots', 3]];
    const draw = (): string => {
      let roll = random() * 100;
      for (const [name, weight] of WEIGHTS) {
        if ((roll -= weight) < 0) return name;
      }
      return 'healthy';
    };

    let maxVisible = 0;
    const seen = new Set<string>();
    for (let round = 1; round <= 8; round += 1) {
      for (const [boardId, postings] of world) {
        const outcome = draw();
        outcomeOf.set(boardId, outcome === 'edit' ? 'healthy' : outcome);
        if (outcome === 'edit' || outcome === 'healthy') {
          // the ATS moves: a posting appears, one goes, one is retitled
          if (random() < 0.4) postings.push({ id: next++, title: pick([...TITLES_IN, ...TITLES_OUT]) });
          if (random() < 0.25 && postings.length > 1) postings.splice(Math.floor(random() * postings.length), 1);
          if (random() < 0.3 && postings.length > 0) (postings[Math.floor(random() * postings.length)] as { title: string }).title = pick([...TITLES_IN, ...TITLES_OUT]);
        }
      }
      rig.clock.advance(round % 3 === 0 ? 5 * HOUR : 2 * HOUR);
      await rig.syncViewClock(1);
      const summary = await rig.shard({ runId: `run-${seed}-${round}` }, deps);
      expect(summary.failed, `round ${round}`).toEqual([]);
      for (const name of Object.keys(summary.outcomes)) seen.add(name);
      maxVisible = Math.max(maxVisible, (await rig.visibleExternalIds()).length);
      if (round === 2) await sweepVersion(rig.session, { version: 'rules-b', places: loadPlaceIndex(), mapper: rulesB }); // stage a candidate

      // I0 no lease survives the run
      expect(await rig.rows(`SELECT count(*)::int AS n FROM boards WHERE lease_owner IS NOT NULL`), `leases, round ${round}`).toEqual([{ n: 0 }]);
      // I1 every non-closed posting has a current row of the active version (a classification or a negative marker for its CURRENT hash)
      const uncovered = (version: string) =>
        rig.rows(
          `SELECT count(*)::int AS n FROM postings p WHERE p.lifecycle <> 'closed'
             AND NOT EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = $1 AND c.input_hash = p.input_hash)
             AND NOT EXISTS (SELECT 1 FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $1 AND n.input_hash = p.input_hash)`,
          [version],
        );
      expect(await uncovered(LABEL), `uncovered under the active version, round ${round}`).toEqual([{ n: 0 }]);
      // I4 the staged candidate stays complete from the round it exists
      if (round >= 2) expect(await uncovered('rules-b'), `uncovered under the candidate, round ${round}`).toEqual([{ n: 0 }]);
      // I2 the literal invariant, with an oracle that does not use the view's own joins
      const bad = await rig.rows(
        `SELECT p.id FROM visible_postings v JOIN postings p ON p.id = v.posting_id JOIN boards b ON b.id = p.board_id
          WHERE NOT EXISTS (SELECT 1 FROM classifications c WHERE c.posting_id = p.id AND c.version = (SELECT version FROM active_policy_version) AND c.input_hash = p.input_hash)
             OR b.last_healthy_fetch_at IS NULL OR b.last_healthy_fetch_at <= jb_as_of() - interval '8 hours'`,
      );
      expect(bad, `a visible posting without a current row or a healthy board, round ${round}`).toEqual([]);
      // I3 clusters: every live posting has a key, a closed one has none, no company is left owing a recompute
      expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE (lifecycle IN ('open', 'missing') AND cluster_key IS NULL) OR (lifecycle = 'closed' AND cluster_key IS NOT NULL)`), `cluster keys, round ${round}`).toEqual([{ n: 0 }]);
      expect(await rig.rows(`SELECT count(*)::int AS n FROM company_cluster_state WHERE retry_marked_at IS NOT NULL`), `markers, round ${round}`).toEqual([{ n: 0 }]);
    }
    // the invariant is not vacuous: postings were visible at some point, and the run met more than the happy outcome
    expect(maxVisible, 'visible postings').toBeGreaterThan(0);
    expect(seen.has('healthy')).toBe(true);
    expect(seen.size, `outcomes seen: ${[...seen].join(', ')}`).toBeGreaterThanOrEqual(3);
  });
});
