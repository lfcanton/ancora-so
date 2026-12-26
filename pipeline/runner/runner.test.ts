// Row D15a: the pure parts of the runner, without a database: what may leave as text (sanitize), the request meter, the options, the environment, the registry, the summary,
// the verdict of the titles and the SQL text of the marker. The runner on a real PostgreSQL is `runShard.db.test.ts`.
import { describe, expect, test } from 'vitest';
import { ADAPTER_ROWS, createAdapterRegistry } from './registry.ts';
import { CLUSTER_DRAIN_LIMIT, COMMIT_MARGIN_MS, DEFAULT_WORKERS, MAX_CANDIDATE_VERSIONS, MAX_SHARD_BUDGET_MS, MIN_FETCH_WINDOW_MS, SHARD_BUDGET_MS } from './constants.ts';
import { parseIngestEnv } from './env.ts';
import { anyPossiblyInScope, loadStoredTitles } from './inScope.ts';
import { meteredFetch, newMeter } from './meter.ts';
import { DEFAULT_RUNNER_OPTIONS, makeRunnerOptions } from './options.ts';
import { describeError, errorKind, safeText } from './sanitize.ts';
import { buildSummary } from './summary.ts';
import { CANDIDATE_LABELS_SQL, loadVersionTargets } from './versions.ts';
import { DRAIN_SQL, MARK_SQL, MARKED_AMONG_SQL, REASON_SQL, SETTLE_SQL } from './clusters.ts';
import type { BoardReport, SweepReport } from './types.ts';
import { createLeaseLedger } from './ledger.ts';
import { SliceEndedError } from '../etiquette/errors.ts';
import { deadlineFetch, deadlineRobots, guardedRobotsFetch, newDispatchGuard, recordingPermits } from './deadline.ts';
import { recomputeAndSettle } from './clusters.ts';
import { REOPENED_LISTED_MAX } from './constants.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { RULES_VERSION } from '../rollout/version.ts';
import { createHostBreaker } from '../etiquette/breaker.ts';
import { makeEtiquettePolicy } from '../etiquette/policy.ts';
import { fakeClock } from '../core/fakes.ts';

describe('the numbers of the runner are data', () => {
  test('the defaults of the brief', () => {
    expect(DEFAULT_WORKERS).toBe(4);
    expect(SHARD_BUDGET_MS).toBe(15 * 60_000); // AC-P7
    expect(MIN_FETCH_WINDOW_MS).toBe(120_000);
    expect(COMMIT_MARGIN_MS).toBe(30_000);
    expect(MAX_CANDIDATE_VERSIONS).toBe(3);
    expect(CLUSTER_DRAIN_LIMIT).toBe(25);
    expect(DEFAULT_RUNNER_OPTIONS).toMatchObject({ workers: 4, shardBudgetMs: 900_000, unchangedRetries: 1 });
    expect(Object.isFrozen(DEFAULT_RUNNER_OPTIONS)).toBe(true);
  });

  test.each([
    [{ workers: 0 }, /workers/],
    [{ workers: 17 }, /workers/],
    [{ workers: 1.5 }, /workers/],
    [{ shardBudgetMs: 0 }, /shardBudgetMs/],
    [{ shardBudgetMs: MAX_SHARD_BUDGET_MS + 1 }, /shardBudgetMs/],
    [{ minFetchWindowMs: -1 }, /minFetchWindowMs/],
    [{ commitMarginMs: Number.NaN }, /commitMarginMs/],
    [{ requestBudgetMs: 0 }, /requestBudgetMs/],
    [{ classificationDrainLimit: -1 }, /classificationDrainLimit/],
    [{ unchangedRetries: 4 }, /unchangedRetries/],
    [{ maxCandidateVersions: 9 }, /maxCandidateVersions/],
    [{ clusterDrainLimit: -1 }, /clusterDrainLimit/],
    [{ sweepBatchSize: 0 }, /sweepBatchSize/],
    [{ sweepBatchSize: 5001 }, /sweepBatchSize/],
  ])('an option out of range is refused by name: %j', (overrides, message) => {
    expect(() => makeRunnerOptions(overrides)).toThrow(message);
  });

  test('an override is kept and the result is frozen', () => {
    const options = makeRunnerOptions({ workers: 2, sweepBatchSize: 100 });
    expect(options).toMatchObject({ workers: 2, sweepBatchSize: 100, shardBudgetMs: SHARD_BUDGET_MS });
    expect(Object.isFrozen(options)).toBe(true);
  });
});

describe('what may leave the runner as text', () => {
  test('a URL loses its query, its fragment and its userinfo; the host and the path stay', () => {
    expect(safeText('GET https://user:pw@api.example.com/v0/postings/acme?mode=json&token=abc#frag failed')).toBe('GET https://api.example.com/v0/postings/acme failed');
  });
  test('credentials of every shape are redacted', () => {
    expect(safeText('Authorization: Bearer abcdef123456')).toBe('Authorization <redacted>');
    expect(safeText('sent Bearer abcdef.123456.xyz and more')).toBe('sent Bearer <redacted> and more');
    expect(safeText('Set-Cookie: session=1; Path=/')).toBe('Set-Cookie <redacted>');
    expect(safeText('password=hunter2 api_key: k-123, token=t')).toBe('password <redacted> api_key <redacted>, token <redacted>');
  });
  test('control characters and runs of space are folded, and a long text is cut with an ellipsis', () => {
    expect(safeText('a\nb\t\u0000c   d')).toBe('a b c d');
    const cut = safeText('x'.repeat(500));
    expect(cut).toHaveLength(200);
    expect(cut.endsWith('…')).toBe(true);
    expect(safeText('y'.repeat(50), 10)).toHaveLength(10);
  });
  test('an error becomes a class token and a short message, never a stack', () => {
    class BoomError extends Error {
      override name = 'BoomError';
    }
    const described = describeError(new BoomError('fetch https://x.example/p?secret=1 broke\n    at stack line'));
    expect(described).toEqual({ kind: 'BoomError', message: 'fetch https://x.example/p broke at stack line' });
    expect(JSON.stringify(described)).not.toContain('secret');
    expect(errorKind({ name: 'bad name with spaces' })).toBe('Error');
    expect(errorKind(null)).toBe('Error');
    expect(describeError('plain text')).toEqual({ kind: 'Error', message: 'plain text' });
    expect(describeError(42)).toEqual({ kind: 'Error', message: '' });
  });
});

describe('meteredFetch counts what a board costs (AC-P5)', () => {
  const text = (body: string, init: ResponseInit = {}) => async () => new Response(body, init);
  test('requests, streamed bytes and rate-limit answers', async () => {
    const meter = newMeter();
    const metered = meteredFetch(text('x'.repeat(1000)), meter);
    const response = await metered('https://h.example/a');
    expect(meter).toEqual({ requests: 1, bytes: 0, rateLimited: 0 }); // nothing streamed before the body is read
    expect((await response.text()).length).toBe(1000);
    expect(meter).toEqual({ requests: 1, bytes: 1000, rateLimited: 0 });
    expect(response.status).toBe(200);
  });
  test('a 429 and a 503 with Retry-After count as rate limited; a 503 without it, a 500 and a 404 do not', async () => {
    const meter = newMeter();
    for (const [status, headers] of [[429, {}], [503, { 'retry-after': '30' }], [503, {}], [500, {}], [404, {}]] as const) {
      await (await meteredFetch(text('x', { status, headers }), meter)('https://h.example/')).text();
    }
    expect(meter).toMatchObject({ requests: 5, rateLimited: 2 });
  });
  test('status, status text and headers pass through, an empty body is left alone, and a throw still counts as a request', async () => {
    const meter = newMeter();
    const through = await meteredFetch(text('hi', { status: 201, statusText: 'Made', headers: { 'x-a': '1' } }), meter)('https://h.example/');
    expect([through.status, through.statusText, through.headers.get('x-a')]).toEqual([201, 'Made', '1']);
    const none = await meteredFetch(async () => new Response(null, { status: 204 }), meter)('https://h.example/');
    expect(none.status).toBe(204);
    await expect(meteredFetch(async () => Promise.reject(new TypeError('network')), meter)('https://h.example/')).rejects.toThrow('network');
    expect(meter.requests).toBe(3);
  });
});

describe('the environment of a shard', () => {
  const OK = { DATABASE_URL: 'postgres://localhost/x', RUN_ID: 'r-1', SHARD_INDEX: '1', SHARD_COUNT: '4' };
  test('a good environment', () => {
    expect(parseIngestEnv(OK)).toEqual({ databaseUrl: 'postgres://localhost/x', runId: 'r-1', shardIndex: 1, shardCount: 4, allowRemote: false });
    expect(parseIngestEnv({ ...OK, ALLOW_REMOTE_DB: '1', RUN_ID: '  r-2 ' })).toMatchObject({ allowRemote: true, runId: 'r-2' });
    expect(parseIngestEnv({ ...OK, ALLOW_REMOTE_DB: '0' }).allowRemote).toBe(false);
    expect(parseIngestEnv({ ...OK, ALLOW_REMOTE_DB: '' }).allowRemote).toBe(false);
  });
  test.each([
    [{ DATABASE_URL: undefined }, /DATABASE_URL is required/],
    [{ DATABASE_URL: '  ' }, /DATABASE_URL is required/],
    [{ RUN_ID: undefined }, /RUN_ID/],
    [{ RUN_ID: 'x'.repeat(201) }, /RUN_ID/],
    [{ SHARD_COUNT: undefined }, /SHARD_COUNT/],
    [{ SHARD_COUNT: '0' }, /SHARD_COUNT/],
    [{ SHARD_COUNT: '1025' }, /SHARD_COUNT/],
    [{ SHARD_COUNT: '4.5' }, /SHARD_COUNT/],
    [{ SHARD_INDEX: '4' }, /SHARD_INDEX must be a whole number from 0 to 3/],
    [{ SHARD_INDEX: '-1' }, /SHARD_INDEX/],
    [{ SHARD_INDEX: '1e1' }, /SHARD_INDEX/],
    [{ ALLOW_REMOTE_DB: 'true' }, /ALLOW_REMOTE_DB/],
  ])('%j is refused by the name of the variable', (patch, message) => {
    expect(() => parseIngestEnv({ ...OK, ...patch })).toThrow(message);
  });
  test('an error never repeats the URL (it may hold a password)', () => {
    try {
      parseIngestEnv({ DATABASE_URL: 'postgres://u:PASSWORD@h/x', RUN_ID: '', SHARD_INDEX: '0', SHARD_COUNT: '1' });
      expect.unreachable();
    } catch (error) {
      expect(String((error as Error).message)).not.toContain('PASSWORD');
    }
  });
});

describe('the adapter registry, in data', () => {
  test('eleven sources, one row each, the key is the adapter\'s own source, only Greenhouse, Workday, Workable and BambooHR are index-then-detail (D26d-8: Workday without `known` never converges; D26a: Workable\'s revision is a content stamp of the list; D26b: Teamtailor\'s pages carry every description, so it is not; D28a: Pinpoint\'s one request carries every description too; D28b: BambooHR\'s list has none, its revision is a content stamp of the list item; D28c: Breezy\'s one list carries no description either)', () => {
    expect(ADAPTER_ROWS.map((row) => row.ats)).toEqual(['greenhouse', 'lever', 'ashby', 'recruitee', 'personio', 'workday', 'workable', 'teamtailor', 'pinpoint', 'bamboohr', 'breezy']);
    expect(ADAPTER_ROWS.filter((row) => row.indexThenDetail).map((row) => row.ats)).toEqual(['greenhouse', 'workday', 'workable', 'bamboohr']);
    const policy = makeEtiquettePolicy();
    const clock = fakeClock();
    const registry = createAdapterRegistry({ breaker: createHostBreaker({ now: clock.now, policy }), policy, sleep: async () => undefined, timeoutSignal: () => new AbortController().signal });
    expect(Object.keys(registry)).toEqual(['greenhouse', 'lever', 'ashby', 'recruitee', 'personio', 'workday', 'workable', 'teamtailor', 'pinpoint', 'bamboohr', 'breezy']);
    expect(registry.workday.indexThenDetail).toBe(true);
    expect(registry.workable.indexThenDetail).toBe(true);
    expect(registry.teamtailor.indexThenDetail).toBe(false);
    expect(registry.pinpoint.indexThenDetail).toBe(false);
    expect(registry.bamboohr.indexThenDetail).toBe(true);
    expect(registry.breezy.indexThenDetail).toBe(false);
    for (const [ats, entry] of Object.entries(registry)) expect(entry.adapter.source, ats).toBe(ats);
  });
});

function report(overrides: Partial<BoardReport>): BoardReport {
  return {
    boardId: 1,
    status: 'committed',
    lifecycle: { inserted: 0, updated: 0, opened: 0, missing: 0, closed: 0, reopened: 0 },
    reopened: [],
    requests: 0,
    bytes: 0,
    rateLimited: 0,
    robotsBlocked: 0,
    classification: null,
    clusters: null,
    phaseIssues: [],
    park: null,
    parks: [],
    ...overrides,
  };
}

const sweep = (overrides: Partial<SweepReport>): SweepReport => ({ boardId: 1, version: 'v', role: 'active', swept: 0, written: 0, uncoveredAfter: 0, skippedLocked: 0, busy: false, deadlineReached: false, failed: null, ...overrides });

describe('buildSummary (AC-P5, D15a-9)', () => {
  const base = {
    runId: 'r',
    shardIndex: 2,
    shardCount: 4,
    startedAt: new Date('2026-12-22T10:00:00Z'),
    finishedAt: new Date('2026-12-22T10:05:30Z'),
    versions: { active: 'v', candidates: ['c'] },
    drain: { recomputed: 0, deferred: 0, failed: 0 },
    repairs: { sweeps: [] as SweepReport[], failed: 0 },
    robots: { requests: 0, rateLimited: 0, parks: [] },
    leasesUnreleased: [] as number[],
  };
  test('an empty run', () => {
    const summary = buildSummary({ ...base, claimed: 0, reports: [], unstarted: [], thrown: [] });
    expect(summary).toMatchObject({ runId: 'r', shard: { index: 2, count: 4 }, startedAt: '2026-12-22T10:00:00.000Z', finishedAt: '2026-12-22T10:05:30.000Z', budgetUsedMs: 330_000, claimed: 0, committed: 0, outcomes: {}, requests: 0, dropped: [], parked: [], leasesUnreleased: [] });
    expect(summary.reopened).toEqual({ total: 0, logged: 0, truncated: false, events: [] });
    expect(summary.versions).toEqual({ active: 'v', candidates: ['c'] });
  });
  test('every claimed board lands in exactly ONE terminal state, and a later phase of a committed board is an issue, not a second state', () => {
    const reports = [
      report({ boardId: 1, outcome: 'healthy', requests: 8, bytes: 100, lifecycle: { inserted: 3, updated: 1, opened: 3, missing: 0, closed: 0, reopened: 1 }, reopened: [{ boardId: 1, externalId: 'a', previous: 'closed', awayMs: 5 }], classification: { sweeps: [sweep({ boardId: 1, swept: 3, written: 2, uncoveredAfter: 1, skippedLocked: 1 }), sweep({ boardId: 1, version: 'c', role: 'candidate', swept: 3, written: 3, uncoveredAfter: 0 })], activeUncovered: 1, activeUnmapped: false, failed: 0, candidatesSkipped: ['x'] }, clusters: { recomputed: true, deferred: 2, failed: false, skipped: false }, phaseIssues: [{ phase: 'classification', kind: 'sweep_incomplete', version: 'v' }, { phase: 'clusters', kind: 'cluster_deferred' }] }),
      report({ boardId: 2, outcome: 'failed', rateLimited: 1, requests: 1, park: { reason: 'retry_after_beyond_limit', until: '2026-12-24T10:00:00.000Z' }, parks: [{ host: 'h.example', until: new Date('2026-12-22T11:00:00Z'), source: 'feed' }] }),
      report({ boardId: 3, status: 'already_applied' }),
      report({ boardId: 4, status: 'stale_lease' }),
      report({ boardId: 5, status: 'skipped', skipReason: 'no_adapter', message: 'workday' }),
      report({ boardId: 6, status: 'failed', failedKind: 'adapter_threw', message: 'TypeError: x' }),
      report({ boardId: 7, status: 'dropped', dropReason: 'lease_deadline' }),
      report({ boardId: 10, outcome: 'blocked', robotsBlocked: 1, classification: { sweeps: [sweep({ boardId: 10, failed: 'v: boom', uncoveredAfter: null }), ], activeUncovered: 0, activeUnmapped: false, failed: 1, candidatesSkipped: [] }, phaseIssues: [{ phase: 'classification', kind: 'sweep_failed', version: 'v', message: 'v: boom' }] }),
      report({ boardId: 11, classification: { sweeps: [sweep({ boardId: 11, busy: true, uncoveredAfter: null })], activeUncovered: 0, activeUnmapped: true, failed: 0, candidatesSkipped: [] }, phaseIssues: [{ phase: 'classification', kind: 'sweep_busy', version: 'v' }, { phase: 'classification', kind: 'budget_spent' }] }),
    ];
    const summary = buildSummary({ ...base, claimed: 11, reports, unstarted: [{ boardId: 8, reason: 'shard_budget' }], thrown: [{ boardId: 9, kind: 'board_threw', message: 'Error: y' }], drain: { recomputed: 2, deferred: 1, failed: 0 } });
    expect(summary).toMatchObject({ claimed: 11, committed: 4, alreadyApplied: 1, staleLease: 1, requests: 9, bytes: 100, rateLimited: 1, robotsBlocked: 1 });
    expect(summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length).toBe(summary.claimed); // the invariant
    expect(summary.outcomes).toEqual({ healthy: 1, failed: 1, blocked: 1 }); // only committed observations are outcomes
    expect(summary.skipped).toEqual([{ boardId: 5, reason: 'no_adapter:workday' }]);
    expect(summary.dropped).toEqual([{ boardId: 8, reason: 'shard_budget' }, { boardId: 7, reason: 'lease_deadline' }]);
    expect(summary.failed).toEqual([{ boardId: 9, kind: 'board_threw', message: 'Error: y' }, { boardId: 6, kind: 'adapter_threw', message: 'TypeError: x' }]); // board-level failures only
    expect(summary.phaseIssues.map((issue) => [issue.boardId, issue.kind])).toEqual([[1, 'sweep_incomplete'], [1, 'cluster_deferred'], [10, 'sweep_failed'], [11, 'sweep_busy'], [11, 'budget_spent']]);
    expect(summary.phasesDeferred).toEqual([11]);
    expect(summary.sweepBusy).toEqual([{ boardId: 11, version: 'v' }]);
    expect(summary.sweepFailed).toEqual([{ boardId: 10, version: 'v', message: 'v: boom' }]);
    expect(summary.sweepIncomplete).toEqual([{ boardId: 1, version: 'v', uncoveredAfter: 1, skippedLocked: 1, deadlineReached: false }]);
    expect(summary.classification).toEqual({ swept: 6, written: 5, uncoveredAfter: 1, skippedLocked: 1, failed: 1, busy: 1, activeUnmapped: true, drainedBoards: 0 });
    expect(summary.candidatesSkipped).toEqual(['x']);
    expect(summary.lifecycle).toEqual({ inserted: 3, updated: 1, opened: 3, missing: 0, closed: 0, reopened: 1 });
    expect(summary.reopened).toEqual({ total: 1, logged: 1, truncated: false, events: [{ boardId: 1, externalId: 'a', previous: 'closed', awayMs: 5 }] });
    expect(summary.clusters).toEqual({ recomputed: 3, deferred: 3, failed: 0, drained: 2 }); // 2 by the repair, 1 by board 1
    expect(summary.parkedBoards).toEqual([{ boardId: 2, reason: 'retry_after_beyond_limit', until: '2026-12-24T10:00:00.000Z' }]);
    expect(summary.parked).toEqual([{ host: 'h.example', until: '2026-12-22T11:00:00.000Z', source: 'feed' }]);
  });
  test('the drain\'s sweeps are counted and their own busy and incomplete answers are issues of their boards; robots 429s and parks join the totals', () => {
    const summary = buildSummary({
      ...base,
      claimed: 0,
      reports: [],
      unstarted: [],
      thrown: [],
      repairs: { sweeps: [sweep({ boardId: 3, swept: 2, written: 2 }), sweep({ boardId: 4, busy: true, uncoveredAfter: null })], failed: 1 },
      robots: { requests: 2, rateLimited: 1, parks: [{ host: 'r.example', until: new Date('2026-12-22T14:00:00Z'), source: 'robots' }] },
      leasesUnreleased: [7, 3],
    });
    expect(summary.classification).toMatchObject({ swept: 2, written: 2, busy: 1, drainedBoards: 2, failed: 1 });
    expect(summary.phaseIssues).toEqual([{ boardId: 4, phase: 'classification', kind: 'sweep_busy', version: 'v' }]);
    expect(summary).toMatchObject({ rateLimited: 1, robotsRequests: 2, leasesUnreleased: [7, 3] });
    expect(summary.parked).toEqual([{ host: 'r.example', until: '2026-12-22T14:00:00.000Z', source: 'robots' }]);
  });
  test('the longest park of a host and source is the one listed', () => {
    const reports = [
      report({ boardId: 1, parks: [{ host: 'h', until: new Date('2026-12-22T11:00:00Z'), source: 'feed' }] }),
      report({ boardId: 2, parks: [{ host: 'h', until: new Date('2026-12-22T13:00:00Z'), source: 'feed' }, { host: 'h', until: new Date('2026-12-22T12:00:00Z'), source: 'feed' }] }),
    ];
    expect(buildSummary({ ...base, claimed: 2, reports, unstarted: [], thrown: [] }).parked).toEqual([{ host: 'h', until: '2026-12-22T13:00:00.000Z', source: 'feed' }]);
  });
  test('AC-F4: the log holds every reopening up to the cap, the total is always complete and `truncated` says when the log is cut', () => {
    const events = (n: number) => Array.from({ length: n }, (_, index) => ({ boardId: 1, externalId: `p${index}`, previous: 'missing' as const, awayMs: 1 }));
    const lifecycle = (n: number) => ({ inserted: 0, updated: 0, opened: 0, missing: 0, closed: 0, reopened: n });
    const exact = buildSummary({ ...base, claimed: 1, reports: [report({ lifecycle: lifecycle(201), reopened: events(201) })], unstarted: [], thrown: [] });
    expect(exact.reopened).toMatchObject({ total: 201, logged: 201, truncated: false });
    expect(REOPENED_LISTED_MAX).toBe(5000);
    const cut = buildSummary({ ...base, claimed: 1, reports: [report({ lifecycle: lifecycle(REOPENED_LISTED_MAX + 3), reopened: events(REOPENED_LISTED_MAX + 3) })], unstarted: [], thrown: [] });
    expect(cut.reopened).toMatchObject({ total: REOPENED_LISTED_MAX + 3, logged: REOPENED_LISTED_MAX, truncated: true });
  });
  test('a clock that went backwards reports no negative budget', () => {
    expect(buildSummary({ ...base, finishedAt: new Date('2026-12-22T09:00:00Z'), claimed: 0, reports: [], unstarted: [], thrown: [] }).budgetUsedMs).toBe(0);
  });
});

describe('the lease ledger (D15a-1)', () => {
  const board = (id: number) => ({ id, lease: { owner: 'run', token: `00000000-0000-4000-8000-00000000000${id}`, until: new Date() } }) as never;
  const poolOf = (statements: string[], failFirst: number) => {
    let failures = failFirst;
    return {
      async connect() {
        return {
          async query(text: string) {
            statements.push(text.trim());
            if (failures > 0) {
              failures -= 1;
              throw new Error('injected');
            }
            return { rows: [], rowCount: 1 };
          },
          release() {},
        };
      },
    };
  };
  test('a release that threw stays pending; the final cleanup returns it; a release that ran confirms', async () => {
    const statements: string[] = [];
    const ledger = createLeaseLedger(poolOf(statements, 1) as never, [board(1), board(2)]);
    expect(await ledger.release(board(1))).toBe(false); // the first statement fails
    expect(await ledger.release(board(2))).toBe(true);
    expect(ledger.pending().map((entry) => entry.id)).toEqual([1]);
    expect(await ledger.cleanup('run')).toEqual([]);
    expect(ledger.pending()).toEqual([]);
    expect(statements.filter((text) => text.includes('lease_token = ANY')).length).toBe(1);
  });
  test('when the cleanup fails too, whatever is unconfirmed is returned (twice tried), and a commit confirms its own release', async () => {
    const ledger = createLeaseLedger(poolOf([], 99) as never, [board(1), board(2), board(3)]);
    ledger.committed(board(3));
    expect(await ledger.release(board(1))).toBe(false);
    expect((await ledger.cleanup('run')).map((entry) => entry.id)).toEqual([1, 2]);
  });
});

describe('deadlineFetch and recordingPermits (D15a-2, D15a-7)', () => {
  const T = new Date('2026-12-22T10:00:00Z').getTime();
  function rig(nowMs: () => number) {
    const sent: { url: string; signal?: AbortSignal | null }[] = [];
    const inner = async (url: string | URL, init?: RequestInit) => {
      sent.push({ url: String(url), signal: init?.signal ?? null });
      return new Response('ok');
    };
    const requested: number[] = [];
    const aborted = { count: 0 };
    const guarded = deadlineFetch(inner, { clock: () => new Date(nowMs()), limit: new Date(T + 60_000), requestBudgetMs: 20_000, timeoutSignal: (ms) => (requested.push(ms), new AbortController().signal), abort: () => void (aborted.count += 1) });
    return { guarded, sent, requested, aborted };
  }
  test('a request that fits is sent with a signal sized from the time left AT DISPATCH; one that does not fit is not sent, aborts the board and throws an AbortError', async () => {
    let now = T;
    const { guarded, sent, requested, aborted } = rig(() => now);
    await guarded('https://h.example/a');
    now = T + 30_000;
    await guarded('https://h.example/b');
    expect(requested).toEqual([60_000, 30_000]); // each from the clock at its own dispatch
    now = T + 41_000; // 19 s left: below the 20 s request budget
    await expect(guarded('https://h.example/c')).rejects.toMatchObject({ name: 'AbortError' });
    expect(sent.map((entry) => entry.url)).toEqual(['https://h.example/a', 'https://h.example/b']);
    expect(aborted.count).toBe(1);
    expect(guarded.refused()).toBe(1);
    now = T + 40_000; // exactly the budget: still fits
    await guarded('https://h.example/d');
    expect(sent).toHaveLength(3);
  });
  test('D15c-1: a SLICE end is a stop for every request: one that would START at or after it is not sent (and does NOT abort the board), one that starts before it gets a hard timeout of the time left to the end plus the 20 s margin', async () => {
    let now = T;
    const sent: string[] = [];
    const requested: number[] = [];
    const aborted = { count: 0 };
    const guarded = deadlineFetch(async (url) => (sent.push(String(url)), new Response('ok')), {
      clock: () => new Date(now),
      limit: new Date(T + 30 * 60_000),
      requestBudgetMs: 20_000,
      timeoutSignal: (ms) => (requested.push(ms), new AbortController().signal),
      abort: () => void (aborted.count += 1),
      stop: { at: new Date(T + 400_000), clock: () => new Date(now), graceMs: 20_000 },
    });
    await guarded('https://h.example/a');
    now = T + 399_000; // 1 s of the slice left: the request is allowed, and it may not run longer than 1 s + 20 s
    await guarded('https://h.example/b');
    expect(requested).toEqual([420_000, 21_000]);
    now = T + 400_000; // exactly the end: a request starting NOW is a request after the end
    await expect(guarded('https://h.example/c')).rejects.toBeInstanceOf(SliceEndedError);
    now = T + 500_000;
    await expect(guarded('https://h.example/d')).rejects.toBeInstanceOf(SliceEndedError);
    expect(sent).toEqual(['https://h.example/a', 'https://h.example/b']);
    expect(aborted.count).toBe(0); // the board is not aborted: it stops politely and keeps what it fetched
    expect(guarded.refused()).toBe(2);
  });
  test('the caller\'s own signal is kept: aborting it aborts the request signal', async () => {
    const { guarded, sent } = rig(() => T);
    const controller = new AbortController();
    await guarded('https://h.example/a', { signal: controller.signal });
    controller.abort();
    expect(sent[0]?.signal?.aborted).toBe(true);
  });
  test('recordingPermits tells the sink the window of every park and forwards acquire and park untouched', async () => {
    const calls: string[] = [];
    const inner = { acquire: async (host: string) => (calls.push(`acquire ${host}`), { release: async () => undefined }), park: async (host: string) => void calls.push(`park ${host}`) };
    const sink: { host: string; until: Date; source: 'feed' | 'robots' }[] = [];
    const permits = recordingPermits(inner, sink, 'robots');
    await permits.acquire('h.example', new AbortController().signal);
    await permits.park('h.example', new Date(T));
    expect(calls).toEqual(['acquire h.example', 'park h.example']);
    expect(sink).toEqual([{ host: 'h.example', until: new Date(T), source: 'robots' }]);
  });
});

describe('possiblyInScopeSeen (AC-P6, backlog 195)', () => {
  const role = (titleRaw: string) => ({ titleRaw, departmentRaw: null, teamRaw: null });
  test('any title the rules do not read as out of scope counts: in scope and uncertain both', () => {
    expect(anyPossiblyInScope([role('Account Executive'), role('Senior Product Designer (m/f/d)')])).toBe(true);
    expect(anyPossiblyInScope([role('Designer')])).toBe(true); // uncertain
    expect(anyPossiblyInScope([role('Account Executive'), role('Recruiter')])).toBe(false);
    expect(anyPossiblyInScope([])).toBe(false);
  });
  test('the stored titles of the unchanged ids are one parameterised statement scoped to the board and to non-closed postings; no ids, no query', async () => {
    const seen: unknown[][] = [];
    const db = {
      query: async (text: string, values?: unknown[]) => {
        seen.push([text, values]);
        return { rows: [{ title_raw: 'UX Researcher', department_raw: null, team_raw: 'Research' }] };
      },
    };
    expect(await loadStoredTitles(db, 7, [])).toEqual([]);
    expect(seen).toEqual([]);
    expect(await loadStoredTitles(db, 7, ['a', 'b'])).toEqual([{ titleRaw: 'UX Researcher', departmentRaw: null, teamRaw: 'Research' }]);
    const [text, values] = seen[0] as [string, unknown[]];
    expect(text).toMatch(/board_id = \$1::bigint AND external_id = ANY\(\$2::text\[\]\) AND lifecycle <> 'closed'/);
    expect(text).not.toMatch(/desc_excerpt/);
    expect(values).toEqual([7, ['a', 'b']]);
  });
});

describe('the versions the runner keeps current', () => {
  const rulesB = { version: 'rules-b', map: rulesMapper.map };
  const rulesC = { version: 'rules-c', map: rulesMapper.map };
  function db(active: string, labels: Record<string, { has_rows: boolean; was_live: boolean }>) {
    const log: string[] = [];
    return {
      log,
      query: async (text: string, values?: unknown[]) => {
        log.push(text.trim().split(/\s+/).slice(0, 3).join(' '));
        if (text.includes('active_policy_version')) return { rows: [{ version: active }] };
        return { rows: (values?.[0] as string[]).map((version) => ({ version, ...labels[version] })) };
      },
    };
  }
  test('the active label and a staged label that was never live; a label that was live, or has no rows, is not a candidate', async () => {
    const store = db('rules-b', { [RULES_VERSION]: { has_rows: true, was_live: false }, 'rules-c': { has_rows: true, was_live: true } });
    const targets = await loadVersionTargets(store, [rulesMapper, rulesB, rulesC], 3);
    expect(targets.active).toBe('rules-b');
    expect(targets.activeMapper).toBe(rulesB);
    expect(targets.candidates).toEqual([rulesMapper]); // RULES_VERSION: rows, never live
    const none = await loadVersionTargets(db('x', { [RULES_VERSION]: { has_rows: false, was_live: false } }), [rulesMapper], 3);
    expect(none).toMatchObject({ active: 'x', activeMapper: null, candidates: [], overflow: [] });
  });
  test('the bootstrap label has no mapper; a staged candidate beyond the cap is named and not swept', async () => {
    const store = db('0', { 'rules-b': { has_rows: true, was_live: false }, 'rules-c': { has_rows: true, was_live: false }, [RULES_VERSION]: { has_rows: true, was_live: false } });
    const targets = await loadVersionTargets(store, [rulesB, rulesC, rulesMapper], 2);
    expect(targets.activeMapper).toBeNull();
    expect(targets.candidates.map((mapper) => mapper.version)).toEqual(['rules-b', 'rules-c']);
    expect(targets.overflow).toEqual([RULES_VERSION]);
  });
  test('the staged membership is read AGAIN on every call, not cached by the pointer value (D15a-5): a candidate staged while the pointer holds still is found', async () => {
    const labels: Record<string, { has_rows: boolean; was_live: boolean }> = { [RULES_VERSION]: { has_rows: false, was_live: false } };
    const store = db('rules-b', labels);
    expect((await loadVersionTargets(store, [rulesMapper, rulesB], 3)).candidates).toEqual([]);
    labels[RULES_VERSION] = { has_rows: true, was_live: false }; // somebody stages it: rows now exist
    expect((await loadVersionTargets(store, [rulesMapper, rulesB], 3)).candidates).toEqual([rulesMapper]);
    expect(store.log.filter((entry) => entry.startsWith('SELECT l.version') || entry.startsWith('SELECT')).length).toBe(4); // two statements per call: the pointer and the labels
  });
  test('the candidate query reads only labels and existence, never a posting column', () => {
    expect(CANDIDATE_LABELS_SQL).not.toMatch(/desc_excerpt|title_raw/);
    expect(CANDIDATE_LABELS_SQL).toMatch(/policy_activations/);
  });
});

describe('the SQL of the cluster marker', () => {
  test('every statement is parameterised and touches company_cluster_state only (the drain also reads the join tables)', () => {
    for (const text of [MARK_SQL, SETTLE_SQL, REASON_SQL, MARKED_AMONG_SQL]) {
      expect(text).toMatch(/company_cluster_state/);
      expect(text).not.toMatch(/\$\{|'\s*\+/);
    }
    expect(MARK_SQL).toMatch(/RETURNING retry_marked_at::text/); // microseconds survive as text
    expect(SETTLE_SQL).toMatch(/retry_marked_at = \$3::timestamptz THEN NULL/);
    expect(DRAIN_SQL).toMatch(/IS DISTINCT FROM \$1::text/);
    expect(DRAIN_SQL).toMatch(/LIMIT \$4::int/);
    expect(DRAIN_SQL).toMatch(/mod\(mod\(c\.id::numeric \* 2654435761, 4294967296\), \$2::numeric\) = \$3::numeric/); // the shard rule of the claim
  });
});

describe('the shared robots request and its boards (D15a re-check, D15a-2)', () => {
  const ok = async () => new Response('User-agent: *');
  test('the shared fetch is refused when ANY waiting board has no time left, and tells exactly that board; with none waiting it is sent', async () => {
    const guard = newDispatchGuard();
    const sent: string[] = [];
    const fetcher = guardedRobotsFetch(async (url) => (sent.push(String(url)), ok()), guard, { requestBudgetMs: 20_000, timeoutSignal: () => new AbortController().signal });
    await fetcher('https://h.example/robots.txt');
    const fine = { left: () => 60_000, blocked: false };
    const tight = { left: () => 19_999, blocked: false };
    guard.waiters.add(fine).add(tight);
    await expect(fetcher('https://h.example/robots.txt')).rejects.toMatchObject({ name: 'AbortError' });
    expect([fine.blocked, tight.blocked]).toEqual([false, true]);
    expect(sent).toHaveLength(1);
  });
  test('a board whose own deadline does not fit never asks; a board blocked by the shared refusal gets `aborted` instead of a failed refresh; an unblocked board keeps the decision', async () => {
    const guard = newDispatchGuard();
    let aborted = 0;
    const asked: string[] = [];
    const inner = { check: async (url: string) => (asked.push(url), { kind: 'refresh_failed_expired' as const }) };
    const none = deadlineRobots(inner, { guard, left: () => 5_000, requestBudgetMs: 20_000, abort: () => void (aborted += 1) });
    expect(await none.check('u', new AbortController().signal)).toEqual({ kind: 'aborted' });
    expect([asked, aborted, none.refused()]).toEqual([[], 1, 1]);
    let blockMe = true;
    const sharing = { check: async () => { if (blockMe) [...guard.waiters].forEach((waiter) => (waiter.blocked = true)); return { kind: 'refresh_failed_expired' as const }; } };
    const blocked = deadlineRobots(sharing, { guard, left: () => 60_000, requestBudgetMs: 20_000, abort: () => void (aborted += 1) });
    expect(await blocked.check('u', new AbortController().signal)).toEqual({ kind: 'aborted' });
    blockMe = false;
    expect(await blocked.check('u', new AbortController().signal)).toEqual({ kind: 'refresh_failed_expired' });
    expect(guard.waiters.size).toBe(0);
  });
});

describe('the drain and the budget (D15a re-check, D15a-8)', () => {
  const fake = (resetFails: boolean) => {
    const log: string[] = [];
    return {
      log,
      client: {
        async query(text: string) {
          log.push(text.trim().split(/\s+/).slice(0, 3).join(' '));
          if (resetFails && text.startsWith('RESET')) throw new Error('the connection is gone');
          return { rows: text.includes('RETURNING retry_marked_at') ? [{ marked_at: 't' }] : [], rowCount: 0 };
        },
      },
    };
  };
  test('a budget that is already spent starts nothing: no statement at all', async () => {
    const { client, log } = fake(false);
    expect(await recomputeAndSettle(client, 1, { fieldsVersion: 'f', budgetLeftMs: () => 0 })).toEqual({ recomputed: false, deferred: 0, failed: false });
    expect(log).toEqual([]);
  });
  test('the marker upsert gets a lock_timeout of min(budget left, 5 s), and the budget that runs out after the mark stops before the recompute', async () => {
    const { client, log } = fake(false);
    let left = 120;
    const outcome = await recomputeAndSettle(client, 1, { fieldsVersion: 'f', budgetLeftMs: () => { const now = left; left = 0; return now; } });
    expect(log.slice(0, 3)).toEqual(['SET lock_timeout =', 'INSERT INTO company_cluster_state', 'RESET lock_timeout']);
    expect(log[0]).toBe('SET lock_timeout =');
    expect(log).toHaveLength(3); // marked, not recomputed: the mark is the debt
    expect(outcome).toMatchObject({ recomputed: false, deferred: 1 });
  });
  test('a failed RESET lock_timeout is SURFACED as `broken` (the caller destroys the connection), never swallowed', async () => {
    const { client } = fake(true);
    const outcome = await recomputeAndSettle(client, 1, { fieldsVersion: 'f', budgetLeftMs: () => 10_000 });
    expect(outcome.broken).toBe(true);
  });
});
