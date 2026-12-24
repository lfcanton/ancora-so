/**
 * `runShard` (row D15a, architecture §4.4, AC-P3 to P5, AC-P7): one shard of one ingest run.
 *
 *   1. DEBTS      before any fetch: the classification DETECTION DRAIN (boards of this shard with non-closed postings that have no current row of a label this build keeps
 *                 current, due or not: D15a-4).
 *   2. WAVES      (D15b) the shard claims in WAVES, sized in TIME and not in count. Before each wave a read-only peek (`cost/load.ts`) names the next due boards of this shard in
 *                 `DUE_ORDER`, the planner (`cost/schedule.ts`) takes the longest prefix whose estimated duration on the workers fits 60 % of the budget left (a dear board that fits the
 *                 budget left minus 30 s is still admitted), and `claimBoards` takes exactly that many, the most overdue first, so what is not claimed stays due and is FIRST in the next
 *                 run: the carry-over is the claim order itself. The wave's claim enters the LEASE LEDGER (D15a-1); the cluster recompute of the companies of ITS boards that carry a retry
 *                 mark comes FIRST. `maxBoards` (or the claim policy's default) stays a hard cap on every claim. A run stops when nothing is due, nothing fits, or the budget is spent.
 *   3. POOL       per wave, a bounded worker pool (`options.workers`, default 4; the per-host permits already bound the load per host, so there is no second limiter) runs
 *                 `runBoard` per board. PER-BOARD ISOLATION: one board's throw is caught, recorded with its id and a short sanitized message, and never stops the shard.
 *   4. BUDGET     15 minutes (AC-P7) on the injected clock and `timeoutSignal`: when it is spent no new board starts (`dropped`: `shard_budget`), a running fetch is aborted
 *                 through its signal, and the post-commit phases of a committed board do not start (a debt, D15a-8). THE BOUND: the shard may run past the budget only by the
 *                 final cleanup release of leases and the one database statement in flight; `budgetUsedMs` says how long it did run.
 *   5. REPAIR     with budget left, the detection drain again, then the bounded drain of the companies owed a cluster recompute (a mark, or keys built by other fields rules).
 *   6. LEASES     the final cleanup, ONCE at the end: `releaseRunLeases` for every token whose release is not confirmed (a lease the run no longer needs is KEPT until here, so a
 *                 board is claimed once per run), exempt from the budget; what is still unconfirmed is returned as `leasesUnreleased` (the lease then expires by itself after 30
 *                 minutes). Then ONE read-only statement counts what the run leaves due (`carryOver`), and the RUN SUMMARY (AC-P5, `summary.ts`) says it with the waves.
 *
 * Nothing here reads a clock, a timer or the environment: they are `RunnerDeps`. The summary is returned; the CLI prints it as one JSON line.
 */
import { claimBoards } from '../claim/claimBoards.ts';
import type { ClaimedBoard } from '../claim/types.ts';
import { makeClaimPolicy } from '../claim/policy.ts';
import { guardClient, withClient } from '../core/checkout.ts';
import { FIELD_RULES_VERSION } from '../rollout/version.ts';
import { findGapBoards, sweepBoard } from './classification.ts';
import { drainOwed, markedAmong, recomputeAndSettle } from './clusters.ts';
import { MAX_LOCK_WAIT_MS } from './constants.ts';
import { MAX_BOARD_COST_FRACTION, MIN_BOARD_COST_MS, WAVE_SAFETY_MS } from './cost/constants.ts';
import { DEFAULT_COSTS, estimateBoardCost, NO_HISTORY, type CostHistory } from './cost/estimate.ts';
import { loadCostHistory, peekDue, readCarryOver, type CarryOver, type PeekedBoard } from './cost/load.ts';
import { makespanMs, planWave, type PlannedBoard } from './cost/schedule.ts';
import { createLeaseLedger } from './ledger.ts';
import { makeRunnerOptions } from './options.ts';
import { isConnectionError, pooledQuery } from './pool.ts';
import { describeError } from './sanitize.ts';
import { runBoard } from './runBoard.ts';
import { buildSummary } from './summary.ts';
import { loadVersionTargets } from './versions.ts';
import type { BoardReport, RunContext, RunnerDeps, RunSummary, SweepReport, WaveReport } from './types.ts';

export interface ShardInput {
  readonly runId: string;
  readonly shardIndex: number;
  readonly shardCount: number;
  /** The most boards ONE CLAIM (one wave) takes: a hard cap (the claim policy's default when absent). */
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

  const ledger = createLeaseLedger(deps.pool, [], { hold: true });
  const costs = deps.costs ?? DEFAULT_COSTS;
  const capMs = MAX_BOARD_COST_FRACTION * options.shardBudgetMs;
  const workers = options.workers;
  /** The estimate of one board's poll: the ATS history (or the default table) and, for a board that has never been healthy, never below the first-poll default; capped at 90 % of the budget. */
  const costOf = (ats: string, neverHealthy: boolean): number => Math.min(capMs, estimateBoardCost(history, ats, costs, { firstPoll: neverHealthy }));
  let history: CostHistory = NO_HISTORY;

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
    // A backend killed while the drain holds the connection fails the running statement (a repair that failed), never the process; that connection is destroyed.
    const guard = guardClient(client);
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
      if (broken) guard.markBroken();
      guard.release();
    }
  };

  const claimedAll: ClaimedBoard[] = [];
  const claimedIds = new Set<number>();
  const waves: WaveReport[] = [];
  const nowForReads = async (): Promise<Date> => (deps.dbClock === undefined ? deps.clock() : deps.dbClock());

  /** The cluster recompute of the marked companies among the boards of one wave: FIRST, before its pool (D15a-3). */
  const settleMarked = async (boards: readonly ClaimedBoard[]): Promise<void> => {
    if (boards.length === 0 || signal.aborted || spent()) return;
    await withClient(deps.pool, async (client, guard) => {
      try {
        const marked = await markedAmong(client, [...new Set(boards.map((board) => board.companyId))]);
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
            guard.markBroken(); // the session's lock_timeout could not be put back: this connection is destroyed, not returned
            break;
          }
        }
      } catch {
        guard.markBroken();
        repair.failed += 1;
      }
    });
  };

  const stopReason = (): string | null => {
    if (input.signal?.aborted === true) return 'shard_aborted';
    if (signal.aborted || spent()) return 'shard_budget';
    return null;
  };

  /**
   * How many boards the next claim takes (D15b), or null when the run is done. The peek and the planner size the claim by TIME; a budget too small for any planning (below the safety
   * margin: a test, never production) is the D15a claim of the cap, once. The FIRST wave always claims, even when the peek names nothing (the claim itself is what decides that
   * nothing is due); a later wave claims only what the plan admits.
   */
  const sizeWave = async (waveIndex: number, cap: number): Promise<number | null> => {
    if (cap <= 0) return waveIndex === 0 ? 0 : null;
    const remaining = budgetLeftMs();
    if (remaining - WAVE_SAFETY_MS <= 0) return waveIndex === 0 ? cap : null;
    if (waveIndex > 0 && remaining - WAVE_SAFETY_MS < MIN_BOARD_COST_MS) return null;
    let peeked: PeekedBoard[];
    try {
      peeked = await peekDue(db, { now: await nowForReads(), shardCount: input.shardCount, shardIndex: input.shardIndex, limit: cap, schedulePolicy: deps.schedulePolicy });
    } catch {
      return waveIndex === 0 ? cap : null; // the planner is advisory: the first claim goes ahead at the cap, a later one waits for the next run
    }
    if (peeked.length === 0) return waveIndex === 0 ? cap : null;
    const ordered: PlannedBoard[] = peeked.map((board) => ({ id: board.id, ats: board.ats, host: board.host, costMs: costOf(board.ats, board.neverHealthy) }));
    const plan = planWave(ordered, { workers, shardCount: input.shardCount, defaults: costs, remainingMs: remaining, budgetMs: options.shardBudgetMs, maxBoards: cap });
    return plan.admitted.length === 0 ? null : plan.admitted.length;
  };

  try {
    const targets = await loadVersionTargets(db, deps.mappers, options.maxCandidateVersions);
    versions = { active: targets.active, candidates: targets.candidates.map((mapper) => mapper.version) };
    try {
      history = await loadCostHistory(db, { now: startedAt });
    } catch {
      history = NO_HISTORY; // the estimates fall back to the default table: never fatal
    }

    // 2. the debts of earlier runs, before any fetch
    await drainClassification();

    // 3 and 4. the waves, each with its pool, inside the budget
    const cap = input.maxBoards ?? claimPolicy.maxBoardsDefault;
    for (let waveIndex = 0; waveIndex < options.maxWaves; waveIndex += 1) {
      if (waveIndex > 0 && stopReason() !== null) break;
      const take = await sizeWave(waveIndex, cap);
      if (take === null) break;
      // The app clock is read BEFORE the claim: the lease clock of every board of the wave is its claim reading plus the elapsed time since this instant.
      const beforeClaim = deps.clock();
      const claimed = await (deps.claim ?? claimBoards)(deps.pool, {
        runId: input.runId,
        shardIndex: input.shardIndex,
        maxBoards: take,
        claimPolicy,
        schedulePolicy: deps.schedulePolicy,
        ...(deps.dbClock === undefined ? {} : { clock: deps.dbClock }),
      });
      if (claimed.length === 0) break;
      ledger.add(claimed); // every token taken is returned by the final cleanup, whatever happens to the board below
      // A board this run already claimed is never processed twice by it (a lease that ran out inside the run, a seam that replays a claim): it is left out of the wave and its fresh lease goes back with the others.
      const fresh = claimed.filter((board) => !claimedIds.has(board.id));
      if (fresh.length === 0) break;
      for (const board of fresh) claimedIds.add(board.id);
      claimedAll.push(...fresh);
      const run: RunContext = { runId: input.runId, shardIndex: input.shardIndex, shardCount: input.shardCount, signal, options, budgetEndsAt, ledger, leaseNow: (board) => new Date(board.claimedAt.getTime() + (deps.clock().getTime() - beforeClaim.getTime())) };

      await settleMarked(fresh);

      const poolStartedAt = deps.clock();
      let cursor = 0;
      const worker = async (): Promise<void> => {
        for (;;) {
          const board = fresh[cursor];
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
      await Promise.all(Array.from({ length: Math.min(workers, Math.max(1, fresh.length)) }, () => worker()));
      const planned: PlannedBoard[] = fresh.map((board) => ({ id: board.id, ats: board.ats, host: board.host, costMs: costOf(board.ats, board.state.lastHealthyFetchAt === null) }));
      waves.push({ claimed: fresh.length, estimatedMs: makespanMs(planned, { workers, shardCount: input.shardCount, defaults: costs }), actualMs: Math.max(0, deps.clock().getTime() - poolStartedAt.getTime()) });
    }

    // 5. the repair of what this shard owes, with whatever budget is left
    await drainClassification();
    if (stopReason() === null && options.clusterDrainLimit > 0) {
      await withClient(deps.pool, async (client, guard) => {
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
              guard.markBroken(); // the session's lock_timeout could not be put back: this connection is destroyed, not returned
              break;
            }
          }
        } catch {
          guard.markBroken();
          repair.failed += 1;
        }
      });
    }
  } catch (error) {
    failure = error;
  }

  // 6. whatever lease is not confirmed released goes back, by token, whatever the budget says: ONE cleanup, at the end of the run
  const stillHeld = await ledger.cleanup(input.runId);
  if (failure !== null) throw failure;
  // what the run leaves due, counted after the leases are back: one read-only statement, never a guess when it fails
  let carryOver: CarryOver | null = null;
  try {
    carryOver = await readCarryOver(db, { now: await nowForReads(), shardCount: input.shardCount, shardIndex: input.shardIndex });
  } catch {
    carryOver = null;
  }

  const observer = deps.robotsObserver;
  return buildSummary({
    runId: input.runId,
    shardIndex: input.shardIndex,
    shardCount: input.shardCount,
    startedAt,
    finishedAt: deps.clock(),
    claimed: claimedAll.length,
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
    waves,
    carryOver,
  });
}
