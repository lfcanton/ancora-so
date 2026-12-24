/**
 * The runner of the freshness sample (row D22, AC-F5): `runFreshnessSample({ client, fetchImpl, now, seed, timers })` draws the sample from the database (one read-only transaction,
 * `sampling.ts`), checks every drawn posting through `guardedFetch` and returns the result. The fetch function and the timers are PARAMETERS: a test passes fakes, the CLI passes the real
 * ones (only with `--live`).
 *
 * Etiquette, all of it, and nothing new: every request goes through `guardedFetch` (the robots gate FIRST, the per-host permit and gap, the breaker, the User-Agent, the 20 s timeout, the
 * byte cap) with `redirect: 'none'` (a redirect is `unverifiable`, never followed) and NO retry (`maxRetries: 0`: a failed request is reported as it is, never asked twice; a 429 parks the
 * host and the rest of its postings are `unverifiable: host_unavailable` without a request). One request per posting for a `single_job` ATS, ONE request per board for a `board_list` ATS (shared
 * by every sampled posting of the board). At most 50 postings. Plus one robots.txt per host, from the gate.
 *
 * It writes NOTHING to the database or the pipeline's tables: the permits and the robots cache are IN MEMORY (the Postgres stores would write `host_permits` and `robots_cache`). The price: this
 * limiter does not see the ingest shards' permits (they live in other processes), so the workflow must not run it at the same time as an ingest shard on the same host (said in the README).
 * Its only output is the returned result; the CLI writes the file.
 *
 * Time: a total budget (default 10 minutes) on the injected clock AND as a timeout signal that aborts what is in flight; every posting not reached is `unverifiable: budget`.
 * No clock, no timer and no network of its own: `now`, `timers` and `fetchImpl` arrive from the caller.
 */
import type { BoardRef, FetchContext, FetchLike } from '../core/adapter.ts';
import {
  createHostBreaker,
  createHostPermits,
  createMemoryPermitStore,
  createMemoryRobotsCacheStore,
  createRobotsFetcher,
  createRobotsGate,
  guardedFetch,
  makeEtiquettePolicy,
  type EtiquettePolicy,
  type GuardDeps,
  type GuardedResult,
  type Sleep,
} from '../etiquette/index.ts';
import { judgeBoardList, judgeSingle, methodOf, unverifiableVerdict, verdictFromList, type Answer, type ListJudgement, type MethodEntry, type Verdict } from './methods.ts';
import { loadSample, type SampleClient } from './sampling.ts';
import { DEFAULT_BUDGET_MS, FRESHNESS_SCHEMA, SAMPLE_SIZE, type FreshnessResult, type Method, type PostingResult, type Reason, type SampledPosting } from './types.ts';
import { isoWeek } from './shuffle.ts';

/** The production side of the injection: `realTimers` of `pipeline/etiquette` has all four. */
export interface FreshnessTimers {
  readonly sleep: Sleep;
  readonly newRequestId: () => string;
  /** A signal that aborts after `ms`. */
  readonly timeoutSignal: (ms: number) => AbortSignal;
  readonly jitter: () => number;
}

export interface FreshnessRunOptions {
  /** ONE session (a `pg.Client`); it is only read from, in one read-only transaction. */
  readonly client: SampleClient;
  /** The network: the global `fetch` in the CLI with `--live`, a fake in a test. */
  readonly fetchImpl: FetchLike;
  /** The clock: read for the sample's instant, for the budget and for the poll's own time. */
  readonly now: () => Date;
  readonly timers: FreshnessTimers;
  /** Default: the ISO week of the sample's instant. */
  readonly seed?: string;
  /** Default 10 minutes. */
  readonly budgetMs?: number;
  /** Default and ceiling 50. */
  readonly size?: number;
  /** An external stop (SIGINT, SIGTERM): the postings not reached are `unverifiable: aborted`. */
  readonly signal?: AbortSignal;
  /** Overrides of the etiquette policy (a test); the default is the shared one with no retry. */
  readonly policy?: Partial<EtiquettePolicy>;
}

export interface FreshnessRun {
  readonly result: FreshnessResult;
  /** The drawn postings with their (sanitised) apply links, for the checklist; never written to the result file. */
  readonly sample: readonly SampledPosting[];
}

type Asked = { readonly kind: 'answer'; readonly answer: Answer } | { readonly kind: 'reason'; readonly reason: Reason };

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export async function runFreshnessSample(options: FreshnessRunOptions): Promise<FreshnessRun> {
  const clock = options.now;
  const startedAt = clock();
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  if (!Number.isSafeInteger(budgetMs) || budgetMs < 1) throw new RangeError('budgetMs must be a positive whole number of milliseconds');
  const size = Math.min(options.size ?? SAMPLE_SIZE, SAMPLE_SIZE);
  const loaded = await loadSample(options.client, { now: startedAt, size, ...(options.seed === undefined ? {} : { seed: options.seed }) });
  const deadlineMs = startedAt.getTime() + budgetMs;

  const { timers } = options;
  const policy = makeEtiquettePolicy({ maxRetries: 0, retryDelaysMs: [], ...options.policy });
  const guard: GuardDeps = { breaker: createHostBreaker({ now: clock, policy }), policy, sleep: timers.sleep, timeoutSignal: timers.timeoutSignal, jitter: timers.jitter };
  let networkRequests = 0;
  let checkRequests = 0;
  const counted: FetchLike = (input, init) => {
    networkRequests += 1;
    // The checks' own requests, apart from the robots.txt files the gate asks for (one per host).
    if (!/\/robots\.txt$/.test(new URL(String(input)).pathname)) checkRequests += 1;
    return options.fetchImpl(input, init);
  };
  const permits = createHostPermits({ store: createMemoryPermitStore(), now: clock, sleep: timers.sleep, newRequestId: timers.newRequestId, policy, jitter: timers.jitter });
  const robots = createRobotsGate({ store: createMemoryRobotsCacheStore(), fetchRobots: createRobotsFetcher({ fetch: counted, permits, now: clock, guard }), now: clock, policy });

  // The budget is a deadline on the clock AND a signal: the first stops new work, the second ends a request or a wait in flight.
  const budgetSignal = timers.timeoutSignal(budgetMs);
  const runSignal = options.signal === undefined ? budgetSignal : AbortSignal.any([options.signal, budgetSignal]);
  let askedCount = 0;
  let budgetExhausted = false;

  /** Why no further request may start, or null. */
  const stopReason = (): Reason | null => {
    if (budgetSignal.aborted || clock().getTime() >= deadlineMs) return 'budget';
    return options.signal?.aborted === true ? 'aborted' : null;
  };

  async function ask(entry: MethodEntry, url: string, board: BoardRef): Promise<Asked> {
    const early = stopReason();
    if (early !== null) return { kind: 'reason', reason: early };
    askedCount += 1;
    const ctx: FetchContext = { pollId: `freshness:${loaded.seed}:${askedCount}`, fetch: counted, now: clock, signal: runSignal, permits, robots };
    let result: GuardedResult;
    try {
      result = await guardedFetch(ctx, board, url, { method: 'GET', headers: { accept: entry.accept } }, guard, {
        redirect: 'none',
        ...(entry.method === 'board_list' ? { maxResponseBytes: entry.maxBytes } : {}),
        ...(entry.method === 'single_job' && entry.minGapMs !== null ? { minGapMs: entry.minGapMs } : {}),
      });
    } catch {
      return { kind: 'reason', reason: 'internal' };
    }
    switch (result.kind) {
      case 'response':
        try {
          return { kind: 'answer', answer: { status: result.response.status, headers: result.response.headers, body: new Uint8Array(await result.response.arrayBuffer()), finalUrl: result.finalUrl } };
        } catch {
          return { kind: 'reason', reason: 'network' };
        }
      case 'aborted':
        return { kind: 'reason', reason: budgetSignal.aborted ? 'budget' : 'aborted' };
      case 'host_unavailable':
        return { kind: 'reason', reason: 'host_unavailable' };
      case 'transport_error':
        return { kind: 'reason', reason: result.error === 'timeout' ? 'timeout' : 'network' };
      case 'body_too_large':
        return { kind: 'reason', reason: 'too_large' };
      case 'robots_blocked':
        return { kind: 'reason', reason: 'robots_blocked' };
      case 'robots_refresh_failed':
        return { kind: 'reason', reason: 'robots_unavailable' };
      case 'http_error':
        return { kind: 'reason', reason: 'unexpected_status' };
    }
  }

  const results = new Map<number, PostingResult>();
  const record = (row: SampledPosting, method: Method, verdict: Verdict): void => {
    if (verdict.kind === 'unverifiable' && verdict.reason === 'budget') budgetExhausted = true;
    results.set(row.postingId, {
      postingId: row.postingId,
      boardId: row.boardId,
      ats: row.ats,
      host: row.host,
      slug: row.slug,
      externalId: row.externalId,
      applyHost: row.applyHost,
      method,
      verdict: verdict.kind,
      reason: verdict.kind === 'unverifiable' ? verdict.reason : null,
      lastSeenAt: row.lastSeenAt,
      boardLastHealthyAt: row.boardLastHealthyAt,
    });
  };

  // Boards in a fixed order (source, host, slug), postings of a board in id order: the same run asks the same things in the same order.
  const boards = new Map<string, SampledPosting[]>();
  for (const row of [...loaded.rows].sort((a, b) => byText(a.ats, b.ats) || byText(a.host, b.host) || byText(a.slug, b.slug) || a.postingId - b.postingId)) {
    const key = `${row.ats}\u0000${row.host}\u0000${row.slug}\u0000${row.boardId}`;
    const list = boards.get(key);
    if (list === undefined) boards.set(key, [row]);
    else list.push(row);
  }

  for (const group of boards.values()) {
    const first = group[0] as SampledPosting;
    const entry = methodOf(first.ats);
    if (entry === null) {
      for (const row of group) record(row, 'none', unverifiableVerdict('no_method'));
      continue;
    }
    const board: BoardRef = { id: first.boardId, ats: first.ats, host: first.host, slug: first.slug, lastJobCount: first.boardLastJobCount, consecutiveFailures: 0 };
    if (entry.method === 'board_list') {
      const target = { host: first.host, slug: first.slug, lastJobCount: first.boardLastJobCount };
      const url = entry.url(target);
      let judgement: ListJudgement;
      if (url === null) judgement = { kind: 'unverifiable', reason: 'no_check_url' };
      else {
        const reply = await ask(entry, url, board);
        judgement = reply.kind === 'reason' ? { kind: 'unverifiable', reason: reply.reason } : judgeBoardList(entry, reply.answer, target, url, clock());
      }
      for (const row of group) record(row, 'board_list', verdictFromList(judgement, row.externalId));
      continue;
    }
    for (const row of group) {
      const url = entry.url(row);
      if (url === null) {
        record(row, 'single_job', unverifiableVerdict('no_check_url'));
        continue;
      }
      const reply = await ask(entry, url, board);
      record(row, 'single_job', reply.kind === 'reason' ? unverifiableVerdict(reply.reason) : judgeSingle(entry, reply.answer, row, url));
    }
  }

  const result: FreshnessResult = {
    schema: FRESHNESS_SCHEMA,
    generatedAt: startedAt.toISOString(),
    finishedAt: clock().toISOString(),
    week: isoWeek(startedAt),
    seed: loaded.seed,
    sampleSize: size,
    visibleCount: loaded.visibleCount,
    sampledAll: loaded.sampledAll,
    budgetMs,
    budgetExhausted,
    checkRequests,
    networkRequests,
    postings: [...results.values()].sort((a, b) => a.postingId - b.postingId),
  };
  return { result, sample: loaded.rows };
}
