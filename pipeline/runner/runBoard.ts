/**
 * `runBoard` (row D15a, architecture §4.4 and §4.6, contracts C2 to C6): ONE claimed board through the phases, each OUTSIDE any transaction except the commit.
 * EVERY CLAIMED BOARD ENDS IN EXACTLY ONE TERMINAL STATE (D15a-9): `committed`, `already_applied`, `stale_lease`, `skipped`, `failed` or `dropped`. A later phase of a committed
 * board (a sweep, a recompute) that goes wrong or is not finished is a `phaseIssues` entry, a debt the next run repairs, never a second terminal state.
 *
 *   (0) ALREADY APPLIED  `SELECT 1 FROM fetches WHERE poll_id = $1`, BEFORE any request (AC-P4, D15a-6): a poll the store already holds changes nothing and sends nothing: no
 *                 permit, no robots read, no request, no cluster mark. The lease is released and the board counts as `already_applied`.
 *   (a) ADAPTER   `boards.ats` through the registry. No adapter: a typed skip (`no_adapter:<ats>`), never an error, never a fetch; the lease is released.
 *   (b) DEADLINE  `lease.until` is the dispatch deadline (C3, D6-5). The fetch starts only with `minFetchWindowMs` of lease left, checked again AFTER the known-postings query
 *                 (a slow database must not eat the lease unseen), and `deadlineFetch` (`deadline.ts`) checks it again immediately before EVERY dispatch of every request the
 *                 adapter makes (index, details, retries, redirect hops, after the permit is held): a request that does not fit before `lease.until - commitMargin` is not sent,
 *                 the adapter ends the poll with `aborted` and the board is `dropped` (`lease_deadline`): nothing committed, no `fetches` row, no backoff, the lease released.
 *   (c) CONTEXT   the poll id the claim issued, the injected clock, `known` (`loadKnownPostings`, index-then-detail adapters only), the shared permits (their parks recorded) and
 *                 robots gate, a metered and deadline-bound `fetch`, and the abort signal (shard budget, board deadline, the board's own abort).
 *   (d) FETCH     `adapter.fetchBoard`, then `classifyFetch` with the run's ONE policy and `validatePostings` (all-or-nothing, C2 amendment d). A thrown adapter is a `failed`
 *                 board (a programmer or data error, not a feed failure: nothing is committed, the poll stays pending and the lease is released). The classifier's host park
 *                 (`parkHost`, longer than the guard's one-minute floor for a headerless 429) is applied to the host through the same `permits.park` the guard uses (D15a-7).
 *   (e) SCOPE     `possiblyInScopeSeen`: any listed title the rules do not read as out of scope, plus the STORED titles of the unchanged ids (backlog 195).
 *   (f) COMMIT    `commitObservation` with the lease fence, and the cluster debt written INSIDE its transaction (`inTransaction`, only when a posting changed: D15a-3). `stale_lease`:
 *                 everything for the board is discarded. An `UnchangedMismatchError` is a RUN error (backlog 196): the same poll is fetched again with a freshly loaded `known`.
 *   (g) AFTER     (a committed observation only) on its own connection and transactions, bounded by the shard budget (D15a-8): the scoped sweeps (active and staged candidates,
 *                 the list read again for this board) and the recompute of the marked company. A phase that cannot start because the budget is spent, or that does not finish,
 *                 leaves a durable or detectable debt (the cluster mark; the classification gap the detection drain finds) and a `phaseIssues` entry.
 *
 * Nothing here reads a clock, a timer, the network or the environment: all of it arrives through `RunnerDeps` (`types.ts`).
 */
import { observe } from '../core/adapter.ts';
import { classifyFetch, newlyCompleted } from '../core/classifyFetch.ts';
import { guardClient } from '../core/checkout.ts';
import { normalizePosting } from '../core/normalize.ts';
import { validatePostings } from '../core/validate.ts';
import { boardRefOf } from '../claim/types.ts';
import type { ClaimedBoard } from '../claim/types.ts';
import { commitObservation } from '../commit/commitObservation.ts';
import { UnchangedMismatchError } from '../commit/errors.ts';
import { loadKnownPostings } from '../commit/knownPostings.ts';
import type { CommittedResult } from '../commit/types.ts';
import { FIELD_RULES_VERSION } from '../rollout/version.ts';
import { classifyBoard } from './classification.ts';
import { markInTransaction, recomputeMarked } from './clusters.ts';
import { MAX_LOCK_WAIT_MS, SLICE_GRACE_MS } from './constants.ts';
import { deadlineFetch, deadlineRobots, recordingPermits } from './deadline.ts';
import { anyPossiblyInScope, loadStoredTitles } from './inScope.ts';
import { meteredFetch, newMeter, type FetchMeter } from './meter.ts';
import { isConnectionError, pooledQuery } from './pool.ts';
import { describeError } from './sanitize.ts';
import { loadVersionTargets } from './versions.ts';
import type { BoardPark, BoardReport, ClassificationReport, ClusterReport, DropReason, LifecycleCounts, ParkRecord, PhaseIssue, ReopenedEvent, RunContext, RunnerClient, RunnerDeps, SkipReason, SweepReport } from './types.ts';

export const NO_LIFECYCLE: LifecycleCounts = Object.freeze({ inserted: 0, updated: 0, opened: 0, missing: 0, closed: 0, reopened: 0 });

function blank(board: ClaimedBoard): BoardReport {
  return {
    boardId: board.id,
    status: 'failed',
    lifecycle: NO_LIFECYCLE,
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
  };
}

const withMeter = (report: BoardReport, meter: FetchMeter, parks: readonly ParkRecord[]): BoardReport => ({ ...report, requests: meter.requests, bytes: meter.bytes, rateLimited: meter.rateLimited, parks: [...parks] });

function lifecycleOf(committed: CommittedResult): LifecycleCounts {
  return {
    inserted: committed.lifecycle.inserted,
    updated: committed.lifecycle.updated,
    opened: committed.lifecycle.counts.opened,
    missing: committed.lifecycle.counts.missing,
    closed: committed.lifecycle.counts.closed,
    reopened: committed.lifecycle.counts.reopened,
  };
}

function reopenedOf(boardId: number, committed: CommittedResult): ReopenedEvent[] {
  return committed.events.flatMap((event) => (event.kind === 'reopened' ? [{ boardId, externalId: event.externalId, previous: event.previous, awayMs: event.awayMs }] : []));
}

/**
 * A board that THROWS still reports what it observed before the throw (D15a re-check, D15a-7): its requests, bytes, 429s and host parks live in the meter and the park list
 * of THIS call, so the failed entry carries them. A PostgreSQL error while the receipt waits on a lock, after a 429 that parked the host for two hours, must not erase either.
 */
export async function runBoard(deps: RunnerDeps, run: RunContext, board: ClaimedBoard): Promise<BoardReport> {
  const meter = newMeter();
  const parks: ParkRecord[] = [];
  try {
    return await runBoardInner(deps, run, board, meter, parks);
  } catch (error) {
    await run.ledger.release(board);
    const described = describeError(error);
    return withMeter({ ...blank(board), status: 'failed', failedKind: 'board_threw', message: `${described.kind}: ${described.message}` }, meter, parks);
  }
}

async function runBoardInner(deps: RunnerDeps, run: RunContext, board: ClaimedBoard, meter: FetchMeter, parks: ParkRecord[]): Promise<BoardReport> {
  const { options, ledger } = run;
  const db = pooledQuery(deps.pool);
  const done = (report: BoardReport): BoardReport => withMeter(report, meter, parks);
  const dropped = async (dropReason: DropReason): Promise<BoardReport> => {
    await ledger.release(board);
    return done({ ...blank(board), status: 'dropped', dropReason });
  };

  // (0) a poll the store already holds: nothing is requested, written or marked (AC-P4)
  if ((await db.query('SELECT 1 FROM fetches WHERE poll_id = $1::uuid', [board.pollId])).rows.length > 0) {
    await ledger.release(board);
    return done({ ...blank(board), status: 'already_applied' });
  }

  // (a) the adapter
  const entry = deps.adapters[board.ats];
  if (entry === undefined) {
    await ledger.release(board);
    return done({ ...blank(board), status: 'skipped', skipReason: 'no_adapter' satisfies SkipReason, message: board.ats });
  }

  const ref = boardRefOf(board);
  const policy = deps.schedulePolicy;
  /** The time left of the lease on the clock that decides it: the claim's reading plus the elapsed time (see `RunContext.leaseNow`). */
  const leaseLeft = (): number => board.lease.until.getTime() - run.leaseNow(board).getTime();

  for (let attempt = 0; ; attempt += 1) {
    // (b) the dispatch deadline, re-checked before EACH fetch (a retry included)
    if (run.signal.aborted) return dropped('shard_aborted');
    const startedAt = deps.clock();
    if (leaseLeft() < options.minFetchWindowMs) {
      if (attempt === 0) return dropped('lease_too_short');
      await ledger.release(board);
      return done({ ...blank(board), status: 'failed', failedKind: 'unchanged_mismatch', message: 'the lease ended before the retry' });
    }

    // (c) the context. `known` is a database call: the deadline is read AGAIN after it.
    const known = entry.indexThenDetail ? await loadKnownPostings(db, board.id) : undefined;
    if (leaseLeft() < options.minFetchWindowMs) return dropped('lease_too_short');
    const limit = new Date(board.lease.until.getTime() - options.commitMarginMs);
    const boardAbort = new AbortController();
    const deadlineTimer = deps.timeoutSignal(Math.max(1, limit.getTime() - run.leaseNow(board).getTime()));
    // D15c-1: the end of a slice stops EVERY request of the board (list pages, details, retries, robots), not only the ones the adapter counts: a request that would start after it is not sent.
    const sliceEnd = run.sliceEndsAt?.get(board.id);
    const guarded = deadlineFetch(meteredFetch(deps.fetch, meter), {
      clock: () => run.leaseNow(board),
      limit,
      requestBudgetMs: options.requestBudgetMs,
      timeoutSignal: deps.timeoutSignal,
      abort: () => boardAbort.abort(),
      ...(sliceEnd === undefined ? {} : { stop: { at: sliceEnd, clock: deps.clock, graceMs: SLICE_GRACE_MS } }),
    });
    const robots = deadlineRobots(deps.robots, {
      guard: deps.robotsObserver?.guard,
      left: () => limit.getTime() - run.leaseNow(board).getTime(),
      ...(sliceEnd === undefined ? {} : { stopped: () => deps.clock().getTime() >= sliceEnd.getTime() }),
      requestBudgetMs: options.requestBudgetMs,
      abort: () => boardAbort.abort(),
    });
    const permits = recordingPermits(deps.permits, parks, 'feed');
    const ctx = {
      pollId: board.pollId,
      fetch: guarded,
      now: deps.clock,
      signal: AbortSignal.any([run.signal, boardAbort.signal, deadlineTimer]),
      permits,
      robots,
      // D15b: the time this poll has left, on the lease's own clock and the shard's budget, whichever ends first (D15c: or the end of its slice, for a board admitted with the time that is left). The adapters that fetch a slice of details size it from this.
      timeLeftMs: (): number => {
        const sliceEnd = run.sliceEndsAt?.get(board.id);
        return Math.max(0, Math.min(limit.getTime() - run.leaseNow(board).getTime(), run.budgetEndsAt.getTime() - deps.clock().getTime(), sliceEnd === undefined ? Number.POSITIVE_INFINITY : sliceEnd.getTime() - deps.clock().getTime()));
      },
      ...(known === undefined ? {} : { known }),
    };

    // (d) the fetch, its meaning and its validation
    let result;
    try {
      result = await entry.adapter.fetchBoard(ref, ctx);
    } catch (error) {
      await ledger.release(board);
      const described = describeError(error);
      return done({ ...blank(board), status: 'failed', failedKind: 'adapter_threw', message: `${described.kind}: ${described.message}` });
    }
    // A dispatch that no longer fitted before the lease ended: the adapter ended the poll with `aborted`. Nothing is committed, nothing is backed off.
    if (guarded.refused() + robots.refused() > 0 && result.kind === 'aborted') return dropped('lease_deadline');

    const observation = observe(ctx, result);
    const classification = classifyFetch(observation, ref, policy.fetch, known === undefined ? {} : { known });
    if (classification.parkHost !== null) {
      // The classifier may decide a LONGER park than the guard's one-minute floor (a headerless 429): the same `permits.park` the guard uses; a park only ever extends.
      await permits.park(classification.parkHost.host, classification.parkHost.until).catch(() => undefined);
    }
    const body = result.kind === 'ok' && result.body.kind === 'parsed' ? result.body : null;
    const validation = body === null ? null : validatePostings(body.postings, { source: board.ats }, body.unchanged);
    const usable = classification.count !== null && validation?.ok === true;
    if (classification.count !== null && !usable) {
      // The classifier validated this body and the runner's own check disagrees: nothing is committed on a disagreement.
      await ledger.release(board);
      return done({ ...blank(board), status: 'failed', failedKind: 'validation_disagreement', message: 'the classifier accepted a body the runner could not validate' });
    }

    // (e) possiblyInScopeSeen: listed titles, then the stored titles of the unchanged ids
    let possiblyInScopeSeen = false;
    if (usable && validation !== null) {
      possiblyInScopeSeen = anyPossiblyInScope(validation.postings.filter((posting) => posting.listed).map((posting) => ({ titleRaw: posting.titleRaw, departmentRaw: posting.departmentRaw, teamRaw: posting.teamRaw })));
      if (!possiblyInScopeSeen && validation.unchanged.length > 0) {
        possiblyInScopeSeen = anyPossiblyInScope(await loadStoredTitles(db, board.id, validation.unchanged.map((unchanged) => unchanged.externalId)));
      }
    }

    // (f) the commit, with the cluster debt written inside its transaction when a posting changed
    let markedAt: string | null = null;
    let commit;
    try {
      commit = await commitObservation(deps.pool, {
        boardId: board.id,
        runId: run.runId,
        startedAt,
        observation,
        classification,
        postings: usable && validation !== null ? validation.postings.map(normalizePosting) : [],
        unchanged: usable && validation !== null ? validation.unchanged : [],
        possiblyInScopeSeen,
        lease: { owner: board.lease.owner, token: board.lease.token },
        schedulePolicy: policy,
        fetchPolicy: policy.fetch,
        inTransaction: async (tx) => {
          markedAt = await markInTransaction(tx, board.companyId);
        },
        ...(deps.dbClock === undefined ? {} : { fenceClock: deps.dbClock }),
      });
    } catch (error) {
      if (error instanceof UnchangedMismatchError && attempt < options.unchangedRetries) continue; // a RUN error: reload `known` and fetch the same poll again
      await ledger.release(board);
      if (error instanceof UnchangedMismatchError) return done({ ...blank(board), status: 'failed', failedKind: 'unchanged_mismatch', message: `${error.total} unchanged posting(s) no longer match the store` });
      throw error;
    }

    const outcome = { outcome: classification.outcome, reason: classification.reason, robotsBlocked: classification.outcome === 'blocked' ? 1 : 0 };
    if (commit.status === 'stale_lease') {
      await ledger.release(board);
      return done({ ...blank(board), ...outcome, status: 'stale_lease' });
    }
    if (commit.status === 'already_applied') {
      // A race with another run of the same poll: the commit rolled back and did not release the lease. The drains repair whatever debt the other run left.
      await ledger.release(board);
      return done({ ...blank(board), ...outcome, status: 'already_applied' });
    }
    ledger.committed(board); // the commit released the lease in its own transaction
    const park = parkOf(classification, commit);
    // D27d: a capped run says how far it got: the postings it NEWLY completed (none stored or complete before it: not the details it fetched again), and the details still owed. The summary tells a converging board from a stalled one
    const deferred = classification.reason === 'details_deferred' && body !== null ? { added: usable && validation !== null ? newlyCompleted(validation.postings, known) : 0, owed: body.details.deferred ?? 0, owedIsFloor: body.details.deferredIsFloor === true } : null;
    const committed = done({ ...blank(board), ...outcome, status: 'committed', lifecycle: lifecycleOf(commit), reopened: reopenedOf(board.id, commit), park, ...(commit.boardPatchMeta.heldByFleetGuard === true ? { fleetHeld: { source: board.ats } } : {}), ...(deferred === null ? {} : { deferred }) });
    return afterCommit(deps, run, board, committed, markedAt);
  }
}

/** The board's own park, for its summary entry (D15a-7c): a Retry-After beyond the limit, or candidate retries exhausted. */
function parkOf(classification: ReturnType<typeof classifyFetch>, commit: CommittedResult): BoardPark | null {
  if (commit.boardPatchMeta.parkedReason !== undefined) return { reason: commit.boardPatchMeta.parkedReason, until: null };
  if (classification.parkBoard || classification.retry.kind === 'park_board') {
    return { reason: 'retry_after_beyond_limit', until: classification.retry.kind === 'park_board' ? classification.retry.until.toISOString() : null };
  }
  return null;
}

/** Phase (g). Never rolls the commit back; every failure or unfinished duty is a `phaseIssues` entry (the hooks are the one exception: a hook that throws models a process that died). */
async function afterCommit(deps: RunnerDeps, run: RunContext, board: ClaimedBoard, report: BoardReport, markedAt: string | null): Promise<BoardReport> {
  await deps.hooks?.afterCommit?.(board);
  const issues: PhaseIssue[] = [];
  const budgetLeft = (): number => run.budgetEndsAt.getTime() - deps.clock().getTime();
  const spent = (): boolean => budgetLeft() <= 0;

  // D15a-8: the budget bounds the post-commit phases. The commit stays; the debts are durable (the cluster mark) or detectable (the classification gap).
  if (spent()) {
    issues.push({ phase: 'classification', kind: 'budget_spent' });
    if (markedAt !== null) issues.push({ phase: 'clusters', kind: 'budget_spent' });
    return { ...report, classification: null, clusters: markedAt === null ? { recomputed: false, deferred: 0, failed: false, skipped: true } : { recomputed: false, deferred: 0, failed: false, skipped: false }, phaseIssues: issues };
  }

  let client: RunnerClient;
  try {
    client = await deps.pool.connect();
  } catch (error) {
    return { ...report, phaseIssues: [{ phase: 'post_commit', kind: 'post_commit_failed', message: describeError(error).message }] };
  }
  // A backend killed during the phase fails the running statement (a phase issue), never the process; a connection that emitted an `error` is destroyed on release.
  const guard = guardClient(client);
  let broken = false; // destroy the connection at release
  let dead = false; // do not use it again in this phase
  let classification: ClassificationReport | null = null;
  let clusters: ClusterReport = { recomputed: false, deferred: 0, failed: false, skipped: markedAt === null };
  try {
    try {
      await client.query(`SET lock_timeout = ${Math.max(1, Math.min(budgetLeft(), MAX_LOCK_WAIT_MS))}`);
    } catch (error) {
      broken = true;
      dead = true;
      issues.push({ phase: 'post_commit', kind: 'post_commit_failed', message: describeError(error).message });
    }

    // the scoped sweeps, the target list read again for THIS board (D15a-5)
    if (!dead) {
      try {
        const targets = await loadVersionTargets(client, deps.mappers, run.options.maxCandidateVersions);
        const swept = await classifyBoard(deps, client, board.id, targets, spent);
        classification = swept.report;
        broken = broken || swept.broken;
        issues.push(...issuesOfSweeps(swept.report.sweeps));
      } catch (error) {
        broken = broken || isConnectionError(error);
        dead = dead || isConnectionError(error);
        issues.push({ phase: 'classification', kind: 'sweep_failed', message: describeError(error).message });
      }
    }
    await deps.hooks?.afterSweep?.(board);

    // the clusters, when this commit changed a posting (the mark is already durable)
    if (markedAt !== null) {
      if (spent()) {
        issues.push({ phase: 'clusters', kind: 'budget_spent' });
        clusters = { recomputed: false, deferred: 0, failed: false, skipped: false };
      } else if (dead) {
        clusters = { recomputed: false, deferred: 0, failed: false, skipped: false };
        issues.push({ phase: 'clusters', kind: 'cluster_deferred', message: 'the connection of the phase failed: the mark stays' });
      } else {
        const outcome = await recomputeMarked(client, board.companyId, markedAt, {
          fieldsVersion: FIELD_RULES_VERSION,
          lockTimeoutMs: Math.min(budgetLeft(), MAX_LOCK_WAIT_MS),
          budgetLeftMs: budgetLeft,
          ...(deps.hooks?.recompute === undefined ? {} : { recompute: deps.hooks.recompute }),
        });
        clusters = { recomputed: outcome.recomputed, deferred: outcome.deferred, failed: outcome.failed, skipped: false };
        if (outcome.broken === true) broken = true;
        if (outcome.failed) issues.push({ phase: 'clusters', kind: 'cluster_failed', message: outcome.message ?? 'the cluster recompute failed' });
        else if (outcome.deferred > 0) issues.push({ phase: 'clusters', kind: 'cluster_deferred' });
      }
    }
  } finally {
    // a session setting must never go back to the pool
    try {
      await client.query('RESET lock_timeout');
    } catch {
      broken = true;
    }
    if (broken) guard.markBroken();
    guard.release();
  }
  return { ...report, classification, clusters, phaseIssues: issues };
}

/** What a board's sweeps say beyond "swept": busy, incomplete (rows skipped, rows still uncovered, the budget) and failed, each kept apart (D15a-4). */
export function issuesOfSweeps(sweeps: readonly SweepReport[]): PhaseIssue[] {
  const issues: PhaseIssue[] = [];
  for (const sweep of sweeps) {
    if (sweep.failed !== null) issues.push({ phase: 'classification', kind: 'sweep_failed', version: sweep.version, message: sweep.failed });
    else if (sweep.busy) issues.push({ phase: 'classification', kind: 'sweep_busy', version: sweep.version });
    else if (sweep.deadlineReached || sweep.skippedLocked > 0 || (sweep.uncoveredAfter ?? 0) > 0) issues.push({ phase: 'classification', kind: 'sweep_incomplete', version: sweep.version });
  }
  return issues;
}
