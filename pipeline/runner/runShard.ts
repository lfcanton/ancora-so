/**
 * `runShard` (row D15a, architecture §4.4, AC-P3 to P5, AC-P7): one shard of one ingest run.
 *
 *   1. DEBTS      before any fetch: the classification DETECTION DRAIN (boards of this shard with non-closed postings that have no current row of a label this build keeps
 *                 current, due or not: D15a-4).
 *   2. WAVES      (D15b) the shard claims in WAVES, sized in TIME and not in count. Before each wave a read-only peek (`cost/load.ts`) names the next due boards of this shard in
 *                 `DUE_ORDER`, the planner (`cost/schedule.ts`) takes the longest prefix whose estimated duration on the workers fits 60 % of the budget left (a dear board that fits the
 *                 budget left minus 30 s is still admitted), and `claimBoards` takes exactly that many, the most overdue first, so what is not claimed stays due and is FIRST in the next
 *                 run: the carry-over is the claim order itself. The wave's claim enters the LEASE LEDGER (D15a-1); the cluster recompute of the companies of ITS boards that carry a retry
 *                 mark comes FIRST. D15c: a board that does not fit no longer ends the wave (the planner may pass over it: the boards of the claimed prefix that are not run are HELD until the final cleanup), and a never-fetched index-then-detail board is admitted with the time that is left as a SLICE (it stops politely and saves `details_deferred`); every wave offers the boards the run HOLDS first (D15c-2): a held board of a higher class that does not fit keeps every lower class out of the run, and a held never-fetched board gets its slice when nothing else is left, with no new claim. `maxBoards` (or the claim policy's default) stays the cap of the boards a wave RUNS. A run stops when nothing is due, nothing fits, or the budget is spent.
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
import { MAX_BOARD_COST_FRACTION, MIN_BOARD_COST_MS, MIN_USEFUL_SLICE_MS, SKIP_PEEK_FACTOR, WAVE_SAFETY_MS } from './cost/constants.ts';
import { DEFAULT_COSTS, estimateBoardCost, estimateListMs, NO_HISTORY, type CostHistory } from './cost/estimate.ts';
import { loadCostHistory, peekDue, readCarryOver, type CarryOver, type PeekedBoard } from './cost/load.ts';
import { makespanMs, planWave, type PlannedBoard } from './cost/schedule.ts';
import { CLASS_RANK } from '../scheduling/selectDue.ts';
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
  /** The registry's own flag, from the adapters this run was given (never a list of names). */
  const isIndexThenDetail = (ats: string): boolean => deps.adapters[ats]?.indexThenDetail === true;
  /** The estimate of one board's poll: the ATS history (or the default table) and, for a board that has never been healthy, never below the first-poll default; capped at 90 % of the budget. */
  const costOf = (ats: string, neverHealthy: boolean): number => Math.min(capMs, estimateBoardCost(history, ats, costs, { firstPoll: neverHealthy }));
  /** D27d: the boards the slice rule can never admit (their list alone is longer than a shard budget), over every wave of the run, each once, with the slice they would need. */
  const neverFits = new Map<number, number>();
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

  /** The boards this run claimed and did not run (the plan passed them over), in due order: HELD, leased until the final cleanup. Every wave offers them again FIRST (D15c-2). */
  const held: ClaimedBoard[] = [];
  /** The app clock read before the claim that took each board: the base of its lease clock (`RunContext.leaseNow`). */
  const claimBase = new Map<number, Date>();

  /** What the planner decided for the next wave: how long a prefix of the due order the claim takes, which boards run (in run order) and which of those are a slice. */
  interface WaveSize {
    /** The boards the claim takes (its `maxBoards`); 0: no claim, the wave runs held boards only. */
    readonly take: number;
    /** The ids of the boards to run, in run order, held ones included; null: every claimed board runs (the planner was not used). */
    readonly run: readonly number[] | null;
    readonly slicedIds: readonly number[];
    /** D27d: the least slice of each sliced board (its own minimum: a Workday board needs its list time and the polite-stop margin on top of the general minimum). */
    readonly sliceMinimums: ReadonlyMap<number, number>;
    readonly sliceEndMs: number;
    /** The price the plan gave each admitted board (a slice is priced below its estimate). */
    readonly costs: ReadonlyMap<number, number>;
    /** The boards of the claimed prefix that the plan passed over: HELD, not run. A board the claim returns that is in neither list (the claim read a different queue than the peek) runs. */
    readonly passedOver: ReadonlySet<number>;
  }
  const everyBoard = (take: number): WaveSize => ({ take, run: null, slicedIds: [], sliceMinimums: new Map(), sliceEndMs: 0, costs: new Map(), passedOver: new Set() });

  /**
   * How the next wave is sized (D15b, D15c), or null when the run is done. The planner sizes the wave by TIME over ONE list: the boards this run HOLDS (claimed earlier, passed over, still waiting) in front,
   * then the peek of the next due boards (D15c-2). So a held board is tried again at the start of EVERY wave against the time then left, and while a held board of a HIGHER class does not fit, nothing of a lower
   * class is admitted (`planWave`'s class rule): under permanent overload the candidates wait and the boards that show postings come first. The claim cannot take a board out of the middle of the due order, so it
   * takes the prefix of the PEEK that covers every admitted board; the boards of it that are not admitted join the held ones (leased until the final cleanup, never run, never counted as claimed): they stay due,
   * first in the next run. A budget too small for any planning (below the safety margin: a test, never production) is the D15a claim of the cap, once. The FIRST wave always claims, even when the peek names nothing
   * (the claim itself is what decides that nothing is due).
   */
  const sizeWave = async (waveIndex: number, cap: number): Promise<WaveSize | null> => {
    if (cap <= 0) return waveIndex === 0 ? everyBoard(0) : null;
    const remaining = budgetLeftMs();
    if (remaining - WAVE_SAFETY_MS <= 0) return waveIndex === 0 ? everyBoard(cap) : null;
    if (waveIndex > 0 && remaining - WAVE_SAFETY_MS < MIN_BOARD_COST_MS) return null;
    let peeked: PeekedBoard[];
    try {
      peeked = await peekDue(db, { now: await nowForReads(), shardCount: input.shardCount, shardIndex: input.shardIndex, limit: cap * SKIP_PEEK_FACTOR, schedulePolicy: deps.schedulePolicy });
    } catch {
      if (waveIndex === 0) return everyBoard(cap); // the planner is advisory: the first claim goes ahead at the cap, a later one waits for the next run
      peeked = [];
    }
    const waiting = held.filter((board) => !claimedIds.has(board.id));
    if (peeked.length === 0 && waiting.length === 0) return waveIndex === 0 ? everyBoard(cap) : null;
    // D27d: a never-fetched board of an ATS whose list is a walk of many requests carries the time of that walk ONLY when its total is known (`last_job_count`, from an earlier observation): its minimum slice is then longer. No known total: the general minimum, as before
    const plannedOf = (board: { id: number; ats: string; host: string }, rank: number, neverHealthy: boolean, knownTotal: number | null): PlannedBoard => {
      const listMs = neverHealthy && isIndexThenDetail(board.ats) ? estimateListMs(board.ats, knownTotal, costs) : null;
      return { id: board.id, ats: board.ats, host: board.host, costMs: costOf(board.ats, neverHealthy), rank, neverHealthy, ...(listMs === null ? {} : { listMs }) };
    };
    const ordered: PlannedBoard[] = [
      ...waiting.map((board) => plannedOf(board, CLASS_RANK[board.state.tier as keyof typeof CLASS_RANK] ?? 0, board.state.lastHealthyFetchAt === null, board.state.lastJobCount)),
      ...peeked.map((board) => plannedOf(board, CLASS_RANK[board.tier as keyof typeof CLASS_RANK] ?? 0, board.neverHealthy, board.lastJobCount ?? null)),
    ];
    const plan = planWave(ordered, { workers, shardCount: input.shardCount, defaults: costs, remainingMs: remaining, budgetMs: options.shardBudgetMs, maxBoards: cap, isIndexThenDetail });
    for (const one of plan.neverFits) neverFits.set(one.id, one.requiredMs);
    if (plan.admitted.length === 0) return null;
    const admitted = new Set(plan.admitted.map((board) => board.id));
    const take = Math.max(0, plan.claimCount - waiting.length);
    return {
      take,
      run: plan.admitted.map((board) => board.id),
      slicedIds: plan.slicedIds,
      sliceMinimums: plan.sliceMinimums,
      sliceEndMs: plan.sliceEndMs,
      costs: new Map(plan.admitted.map((board) => [board.id, board.costMs])),
      passedOver: new Set(peeked.slice(0, take).map((board) => board.id).filter((id) => !admitted.has(id))),
    };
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
      const size = await sizeWave(waveIndex, cap);
      if (size === null) break;
      // The app clock is read BEFORE the claim: the lease clock of every board of the wave is its claim reading plus the elapsed time since this instant.
      const beforeClaim = deps.clock();
      const claimed =
        size.take === 0 && size.run !== null
          ? [] // a wave of held boards only: nothing to claim, they are leased already
          : await (deps.claim ?? claimBoards)(deps.pool, {
              runId: input.runId,
              shardIndex: input.shardIndex,
              maxBoards: size.take,
              claimPolicy,
              schedulePolicy: deps.schedulePolicy,
              ...(deps.dbClock === undefined ? {} : { clock: deps.dbClock }),
            });
      if (claimed.length === 0 && size.run === null) break;
      if (claimed.length === 0 && size.take > 0) break; // the claim found nothing due: the peek was stale
      ledger.add(claimed); // every token taken is returned by the final cleanup, whatever happens to the board below
      for (const board of claimed) claimBase.set(board.id, beforeClaim);
      // The boards of the plan run, in the plan's order (the boards at their full price first, the slices after); a claimed board the plan passed over is HELD (see `sizeWave`), and a held board that the
      // plan admits runs from the held list. A claimed board that is in neither list runs too. A board this run already claimed is never processed twice by it (a lease that ran out inside the run, a seam
      // that replays a claim): it is left out of the wave and its fresh lease goes back with the others.
      const byId = new Map([...held, ...claimed].map((board) => [board.id, board]));
      const planOrder = size.run ?? [];
      const inPlan = new Set(planOrder);
      const toRun = size.run === null ? claimed : [...planOrder.flatMap((id) => byId.get(id) ?? []), ...claimed.filter((board) => !inPlan.has(board.id) && !size.passedOver.has(board.id))];
      const running = new Set(toRun.map((board) => board.id));
      for (let index = held.length - 1; index >= 0; index -= 1) if (running.has((held[index] as ClaimedBoard).id)) held.splice(index, 1);
      for (const board of claimed) if (!running.has(board.id) && !claimedIds.has(board.id)) held.push(board);
      const fresh = toRun.filter((board) => !claimedIds.has(board.id));
      if (fresh.length === 0) break;
      for (const board of fresh) claimedIds.add(board.id);
      claimedAll.push(...fresh);
      await settleMarked(fresh);

      const poolStartedAt = deps.clock();
      // A SLICE ends where the plan said (the end of the wave of the boards at their full price, or the limit when there are none), never later than the safety margin before the shard budget ends.
      const sliceEnd = new Date(Math.min(poolStartedAt.getTime() + size.sliceEndMs, budgetEndsAt.getTime() - WAVE_SAFETY_MS));
      const sliceEndsAt = new Map<number, Date>(fresh.filter((board) => size.slicedIds.includes(board.id)).map((board) => [board.id, sliceEnd]));
      const run: RunContext = { runId: input.runId, shardIndex: input.shardIndex, shardCount: input.shardCount, signal, options, budgetEndsAt, ledger, leaseNow: (board) => new Date(board.claimedAt.getTime() + (deps.clock().getTime() - (claimBase.get(board.id) as Date).getTime())), sliceEndsAt };
      let cursor = 0;
      const worker = async (): Promise<void> => {
        for (;;) {
          const board = fresh[cursor];
          cursor += 1;
          if (board === undefined) return;
          const reason = stopReason() ?? (sliceEndsAt.has(board.id) && (sliceEndsAt.get(board.id) as Date).getTime() - deps.clock().getTime() < (size.sliceMinimums.get(board.id) ?? MIN_USEFUL_SLICE_MS) ? 'slice_ended' : null);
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
      const planned: PlannedBoard[] = fresh.map((board) => ({ id: board.id, ats: board.ats, host: board.host, costMs: size.costs.get(board.id) ?? costOf(board.ats, board.state.lastHealthyFetchAt === null) }));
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
    neverFits: [...neverFits].map(([boardId, requiredMs]) => ({ boardId, requiredMs })).sort((a, b) => a.boardId - b.boardId),
  });
}
