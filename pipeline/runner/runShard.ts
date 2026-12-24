/**
 * `runShard` (row D15a, architecture §4.4, AC-P3 to P5, AC-P7): one shard of one ingest run.
 *
 *   1. CLAIM      `claimBoards` for this shard (index and count from the options) with the run's ONE schedule policy; the poll ids and leases come from it. Every claimed token
 *                 enters the LEASE LEDGER and stays there until its release is confirmed (D15a-1).
 *   2. DEBTS      before any fetch: the classification DETECTION DRAIN (boards of this shard with non-closed postings that have no current row of a label this build keeps
 *                 current, due or not: D15a-4), then the cluster recompute of the companies of the claimed boards that carry a retry mark, FIRST.
 *   3. POOL       a bounded worker pool (`options.workers`, default 4; the per-host permits already bound the load per host, so there is no second limiter) runs
 *                 `runBoard` per board. PER-BOARD ISOLATION: one board's throw is caught, recorded with its id and a short sanitized message, and never stops the shard.
 *   4. BUDGET     15 minutes (AC-P7) on the injected clock and `timeoutSignal`: when it is spent no new board starts (`dropped`: `shard_budget`), a running fetch is aborted
 *                 through its signal, and the post-commit phases of a committed board do not start (a debt, D15a-8). THE BOUND: the shard may run past the budget only by the
 *                 final cleanup release of leases and the one database statement in flight; `budgetUsedMs` says how long it did run.
 *   5. REPAIR     with budget left, the detection drain again, then the bounded drain of the companies owed a cluster recompute (a mark, or keys built by other fields rules).
 *   6. LEASES     the final cleanup: `releaseRunLeases` for every token whose release is not confirmed, exempt from the budget; what is still unconfirmed is returned as
 *                 `leasesUnreleased` (the lease then expires by itself after 30 minutes). Then the RUN SUMMARY (AC-P5, `summary.ts`).
 *
 * Nothing here reads a clock, a timer or the environment: they are `RunnerDeps`. The summary is returned; the CLI prints it as one JSON line.
 */
import { claimBoards } from '../claim/claimBoards.ts';
import { makeClaimPolicy } from '../claim/policy.ts';
import { FIELD_RULES_VERSION } from '../rollout/version.ts';
import { findGapBoards, sweepBoard } from './classification.ts';
import { drainOwed, markedAmong, recomputeAndSettle } from './clusters.ts';
import { MAX_LOCK_WAIT_MS } from './constants.ts';
import { createLeaseLedger } from './ledger.ts';
import { makeRunnerOptions } from './options.ts';
import { isConnectionError, pooledQuery } from './pool.ts';
import { describeError } from './sanitize.ts';
import { runBoard } from './runBoard.ts';
import { buildSummary } from './summary.ts';
import { loadVersionTargets } from './versions.ts';
import type { BoardReport, RunContext, RunnerDeps, RunSummary, SweepReport } from './types.ts';

export interface ShardInput {
  readonly runId: string;
  readonly shardIndex: number;
  readonly shardCount: number;
  /** The most boards this shard claims (the claim's own default when absent). */
  readonly maxBoards?: number;
  /** An external abort (the CLI's SIGTERM): the same effect as the budget being spent. */
  readonly signal?: AbortSignal;
}

export async function runShard(deps: RunnerDeps, input: ShardInput): Promise<RunSummary> {
  const options = makeRunnerOptions(deps.options);
  const startedAt = deps.clock();
  const budgetEndsAt = new Date(startedAt.getTime() + options.shardBudgetMs);
  const spent = (): boolean => deps.clock().getTime() >= budgetEndsAt.getTime();
  const budgetLeftMs = (): number => budgetEndsAt.getTime() - deps.clock().getTime();
  const budgetSignal = deps.timeoutSignal(options.shardBudgetMs);
  const signal = input.signal === undefined ? budgetSignal : AbortSignal.any([budgetSignal, input.signal]);
  const claimPolicy = makeClaimPolicy({ ...(deps.claimPolicy ?? {}), shardCount: input.shardCount });
  const db = pooledQuery(deps.pool);
  const robotsBase = deps.robotsObserver === undefined ? null : { ...deps.robotsObserver.meter, parks: deps.robotsObserver.parks.length };

  // 1. claim. The app clock is read BEFORE it: the lease clock of every board is its claim reading plus the elapsed time since this instant.
  const beforeClaim = deps.clock();
  const claimed = await (deps.claim ?? claimBoards)(deps.pool, {
    runId: input.runId,
    shardIndex: input.shardIndex,
    ...(input.maxBoards === undefined ? {} : { maxBoards: input.maxBoards }),
    claimPolicy,
    schedulePolicy: deps.schedulePolicy,
    ...(deps.dbClock === undefined ? {} : { clock: deps.dbClock }),
  });
  const ledger = createLeaseLedger(deps.pool, claimed);
  const run: RunContext = { runId: input.runId, shardIndex: input.shardIndex, shardCount: input.shardCount, signal, options, budgetEndsAt, ledger, leaseNow: (board) => new Date(board.claimedAt.getTime() + (deps.clock().getTime() - beforeClaim.getTime())) };

  const reports: BoardReport[] = [];
  const thrown: { boardId: number; kind: string; message: string }[] = [];
  const unstarted: { boardId: number; reason: string }[] = [];
  const repair = { recomputed: 0, deferred: 0, failed: 0 };
  const repairs: { sweeps: SweepReport[]; failed: number } = { sweeps: [], failed: 0 };
  let versions: { active: string; candidates: string[] } = { active: '', candidates: [] };
  let failure: unknown = null;

  /** The classification detection drain: the boards of this shard with a gap, due or not, swept (scoped) within the budget. */
  const drainClassification = async (): Promise<void> => {
    if (options.classificationDrainLimit <= 0 || spent() || signal.aborted) return;
    let client;
    try {
      client = await deps.pool.connect();
    } catch {
      repairs.failed += 1;
      return;
    }
    let broken = false;
    try {
      await client.query(`SET lock_timeout = ${Math.max(1, Math.min(budgetEndsAt.getTime() - deps.clock().getTime(), MAX_LOCK_WAIT_MS))}`);
      const targets = await loadVersionTargets(client, deps.mappers, options.maxCandidateVersions);
      const gaps = await findGapBoards(client, targets, { count: input.shardCount, index: input.shardIndex }, options.classificationDrainLimit);
      outer: for (const gap of gaps) {
        for (const job of gap.jobs) {
          if (spent() || signal.aborted) break outer;
          const result = await sweepBoard(deps, client, gap.boardId, job, spent);
          repairs.sweeps.push(result.report);
          if (result.broken) {
            broken = true;
            break outer;
          }
        }
      }
    } catch (error) {
      broken = broken || isConnectionError(error);
      repairs.failed += 1;
    } finally {
      try {
        await client.query('RESET lock_timeout');
      } catch {
        broken = true;
      }
      client.release(broken);
    }
  };

  try {
    const targets = await loadVersionTargets(db, deps.mappers, options.maxCandidateVersions);
    versions = { active: targets.active, candidates: targets.candidates.map((mapper) => mapper.version) };

    // 2. the debts of earlier runs, before any fetch
    await drainClassification();
    if (claimed.length > 0 && !signal.aborted && !spent()) {
      const client = await deps.pool.connect();
      let broken = false;
      try {
        const marked = await markedAmong(client, [...new Set(claimed.map((board) => board.companyId))]);
        for (const companyId of marked) {
          if (signal.aborted || spent()) break;
          const outcome = await recomputeAndSettle(client, companyId, {
            fieldsVersion: FIELD_RULES_VERSION,
            budgetLeftMs,
            ...(deps.hooks?.recompute === undefined ? {} : { recompute: deps.hooks.recompute }),
          });
          if (outcome.recomputed) repair.recomputed += 1;
          repair.deferred += outcome.deferred;
          if (outcome.failed) repair.failed += 1;
          if (outcome.broken === true) {
            broken = true; // the session's lock_timeout could not be put back: this connection is destroyed, not returned
            break;
          }
        }
      } catch {
        broken = true;
        repair.failed += 1;
      } finally {
        client.release(broken);
      }
    }

    // 3 and 4. the pool, with the budget
    const stopReason = (): string | null => {
      if (input.signal?.aborted === true) return 'shard_aborted';
      if (signal.aborted || spent()) return 'shard_budget';
      return null;
    };
    let cursor = 0;
    const worker = async (): Promise<void> => {
      for (;;) {
        const board = claimed[cursor];
        cursor += 1;
        if (board === undefined) return;
        const reason = stopReason();
        if (reason !== null) {
          unstarted.push({ boardId: board.id, reason }); // its lease stays in the ledger: the final cleanup returns it by token
          continue;
        }
        try {
          reports.push(await runBoard(deps, run, board));
        } catch (error) {
          const described = describeError(error);
          thrown.push({ boardId: board.id, kind: 'board_threw', message: `${described.kind}: ${described.message}` });
          await ledger.release(board);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(options.workers, Math.max(1, claimed.length)) }, () => worker()));

    // 5. the repair of what this shard owes, with whatever budget is left
    await drainClassification();
    if (stopReason() === null && options.clusterDrainLimit > 0) {
      const client = await deps.pool.connect();
      let broken = false;
      try {
        const owed = await drainOwed(client, { fieldsVersion: FIELD_RULES_VERSION, shardCount: input.shardCount, shardIndex: input.shardIndex, limit: options.clusterDrainLimit });
        for (const companyId of owed) {
          if (stopReason() !== null) break;
          const outcome = await recomputeAndSettle(client, companyId, {
            fieldsVersion: FIELD_RULES_VERSION,
            budgetLeftMs,
            ...(deps.hooks?.recompute === undefined ? {} : { recompute: deps.hooks.recompute }),
          });
          if (outcome.recomputed) repair.recomputed += 1;
          repair.deferred += outcome.deferred;
          if (outcome.failed) repair.failed += 1;
          if (outcome.broken === true) {
            broken = true; // the session's lock_timeout could not be put back: this connection is destroyed, not returned
            break;
          }
        }
      } catch {
        broken = true;
        repair.failed += 1;
      } finally {
        client.release(broken);
      }
    }
  } catch (error) {
    failure = error;
  }

  // 6. whatever lease is not confirmed released goes back, by token, whatever the budget says
  const stillHeld = await ledger.cleanup(input.runId);
  if (failure !== null) throw failure;

  const observer = deps.robotsObserver;
  return buildSummary({
    runId: input.runId,
    shardIndex: input.shardIndex,
    shardCount: input.shardCount,
    startedAt,
    finishedAt: deps.clock(),
    claimed: claimed.length,
    reports,
    unstarted,
    thrown,
    versions,
    drain: repair,
    repairs,
    robots:
      observer === undefined || robotsBase === null
        ? { requests: 0, rateLimited: 0, parks: [] }
        : { requests: observer.meter.requests - robotsBase.requests, rateLimited: observer.meter.rateLimited - robotsBase.rateLimited, parks: observer.parks.slice(robotsBase.parks) },
    leasesUnreleased: stillHeld.map((board) => board.id).sort((a, b) => a - b),
  });
}
