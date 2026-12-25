/**
 * The run summary (row D15a, AC-P5): built from the board reports, JSON-safe, printed as ONE line by the CLI. It carries counts, ids, host names and short sanitized texts only
 * (`sanitize.ts`): never a URL with a query, a header or a token.
 *
 * ONE TERMINAL STATE PER BOARD (D15a-9): `claimed = committed + alreadyApplied + staleLease + skipped + failed + dropped`. A later phase of a committed board is a
 * `phaseIssues` entry, never a second terminal state. A busy, incomplete or failed sweep is listed under its own key (`sweepBusy`, `sweepIncomplete`, `sweepFailed`): none of
 * them is ever folded into `uncoveredAfter: 0`.
 */
import { REOPENED_LISTED_MAX } from './constants.ts';
import type { CarryOver } from './cost/load.ts';
import { SLICE_NEVER_FITS } from './cost/constants.ts';
import type { BoardReport, LifecycleCounts, ParkRecord, ReopenedEvent, RunSummary, SweepReport, WaveReport } from './types.ts';

export interface SummaryInput {
  readonly runId: string;
  readonly shardIndex: number;
  readonly shardCount: number;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly claimed: number;
  readonly reports: readonly BoardReport[];
  /** Boards that were claimed and not started (the shard budget or an abort), with the reason: terminal state `dropped`. */
  readonly unstarted: readonly { readonly boardId: number; readonly reason: string }[];
  /** Boards whose processing threw out of `runBoard` (isolated by the shard): terminal state `failed`. */
  readonly thrown: readonly { readonly boardId: number; readonly kind: string; readonly message: string }[];
  readonly versions: { readonly active: string; readonly candidates: readonly string[] };
  /** The cluster recomputes done outside a board (the retry of marked companies, the drain). */
  readonly drain: { readonly recomputed: number; readonly deferred: number; readonly failed: number };
  /** The sweeps of the classification detection drain (boards that had a gap, due or not) and its own failures. */
  readonly repairs: { readonly sweeps: readonly SweepReport[]; readonly failed: number };
  readonly robots: { readonly requests: number; readonly rateLimited: number; readonly parks: readonly ParkRecord[] };
  readonly leasesUnreleased: readonly number[];
  /** The waves of the run, in order (D15b). */
  readonly waves?: readonly WaveReport[];
  /** What the run leaves due, or null when the statement that counts it failed or was not asked (D15b). */
  readonly carryOver?: CarryOver | null;
  /** D27d: the never-fetched boards whose minimum slice no shard budget can give (the planner's `neverFits`, every wave of the run). */
  readonly neverFits?: readonly { readonly boardId: number; readonly requiredMs: number }[];
}

const add = (a: LifecycleCounts, b: LifecycleCounts): LifecycleCounts => ({
  inserted: a.inserted + b.inserted,
  updated: a.updated + b.updated,
  opened: a.opened + b.opened,
  missing: a.missing + b.missing,
  closed: a.closed + b.closed,
  reopened: a.reopened + b.reopened,
});

export function buildSummary(input: SummaryInput): RunSummary {
  const outcomes: Record<string, number> = {};
  let lifecycle: LifecycleCounts = { inserted: 0, updated: 0, opened: 0, missing: 0, closed: 0, reopened: 0 };
  const events: ReopenedEvent[] = [];
  const skipped: { boardId: number; reason: string }[] = [];
  const dropped: { boardId: number; reason: string }[] = [...input.unstarted];
  const failed: { boardId: number; kind: string; message: string }[] = [...input.thrown];
  const phaseIssues: { boardId: number; phase: string; kind: string; version?: string; message?: string }[] = [];
  const phasesDeferred: number[] = [];
  const parkedBoards: { boardId: number; reason: string; until: string | null }[] = [];
  let converging = 0;
  let convergingAdded = 0;
  const stalled: { boardId: number; owed: number | null }[] = [];
  const fleetHeldSources: Record<string, number> = {};
  const parks = new Map<string, ParkRecord>();
  const candidatesSkipped = new Set<string>();
  const sweeps: SweepReport[] = [...input.repairs.sweeps];
  let committed = 0;
  let alreadyApplied = 0;
  let staleLease = 0;
  let requests = 0;
  let bytes = 0;
  let rateLimited = input.robots.rateLimited;
  let robotsBlocked = 0;
  let reopenedTotal = 0;
  let classificationFailed = input.repairs.failed;
  let activeUnmapped = false;
  const clusters = { recomputed: input.drain.recomputed, deferred: input.drain.deferred, failed: input.drain.failed, drained: input.drain.recomputed };

  for (const park of [...input.robots.parks]) parks.set(`${park.source}|${park.host}`, park);

  for (const report of input.reports) {
    requests += report.requests;
    bytes += report.bytes;
    rateLimited += report.rateLimited;
    robotsBlocked += report.robotsBlocked;
    for (const park of report.parks) {
      const key = `${park.source}|${park.host}`;
      const seen = parks.get(key);
      if (seen === undefined || seen.until.getTime() < park.until.getTime()) parks.set(key, park);
    }
    if (report.park !== null) parkedBoards.push({ boardId: report.boardId, reason: report.park.reason, until: report.park.until });
    switch (report.status) {
      case 'committed':
        committed += 1;
        if (report.deferred !== undefined && report.deferred.added > 0) {
          // D27d: a capped run with progress is converging, not failing: it is counted on `convergence`, not in the outcomes
          converging += 1;
          convergingAdded += report.deferred.added;
        } else {
          if (report.outcome !== undefined) outcomes[report.outcome] = (outcomes[report.outcome] ?? 0) + 1;
          if (report.deferred !== undefined) stalled.push({ boardId: report.boardId, owed: report.deferred.owedIsFloor ? null : report.deferred.owed });
        }
        lifecycle = add(lifecycle, report.lifecycle);
        reopenedTotal += report.lifecycle.reopened;
        if (report.fleetHeld !== undefined) fleetHeldSources[report.fleetHeld.source] = (fleetHeldSources[report.fleetHeld.source] ?? 0) + 1;
        for (const event of report.reopened) if (events.length < REOPENED_LISTED_MAX) events.push(event);
        break;
      case 'already_applied':
        alreadyApplied += 1;
        break;
      case 'stale_lease':
        staleLease += 1;
        break;
      case 'skipped':
        skipped.push({ boardId: report.boardId, reason: report.message === undefined ? (report.skipReason ?? 'skipped') : `${report.skipReason ?? 'skipped'}:${report.message}` });
        break;
      case 'dropped':
        dropped.push({ boardId: report.boardId, reason: report.dropReason ?? 'dropped' });
        break;
      case 'failed':
        failed.push({ boardId: report.boardId, kind: report.failedKind ?? 'failed', message: report.message ?? '' });
        break;
    }
    for (const issue of report.phaseIssues) {
      phaseIssues.push({ boardId: report.boardId, phase: issue.phase, kind: issue.kind, ...(issue.version === undefined ? {} : { version: issue.version }), ...(issue.message === undefined ? {} : { message: issue.message }) });
      if (issue.kind === 'budget_spent' && !phasesDeferred.includes(report.boardId)) phasesDeferred.push(report.boardId);
    }
    if (report.classification !== null) {
      sweeps.push(...report.classification.sweeps);
      classificationFailed += report.classification.failed;
      activeUnmapped = activeUnmapped || report.classification.activeUnmapped;
      for (const label of report.classification.candidatesSkipped) candidatesSkipped.add(label);
    }
    if (report.clusters !== null && report.clusters.recomputed) clusters.recomputed += 1;
    if (report.clusters !== null) {
      clusters.deferred += report.clusters.deferred;
      if (report.clusters.failed) clusters.failed += 1;
    }
  }

  const classification = { swept: 0, written: 0, uncoveredAfter: 0, skippedLocked: 0, failed: classificationFailed, busy: 0, activeUnmapped, drainedBoards: new Set(input.repairs.sweeps.map((sweep) => sweep.boardId)).size };
  const sweepBusy: { boardId: number; version: string }[] = [];
  const sweepIncomplete: { boardId: number; version: string; uncoveredAfter: number | null; skippedLocked: number; deadlineReached: boolean }[] = [];
  const sweepFailed: { boardId: number; version: string; message: string }[] = [];
  for (const sweep of sweeps) {
    classification.swept += sweep.swept;
    classification.written += sweep.written;
    classification.uncoveredAfter += sweep.uncoveredAfter ?? 0;
    classification.skippedLocked += sweep.skippedLocked;
    if (sweep.failed !== null) sweepFailed.push({ boardId: sweep.boardId, version: sweep.version, message: sweep.failed });
    else if (sweep.busy) {
      classification.busy += 1;
      sweepBusy.push({ boardId: sweep.boardId, version: sweep.version });
    } else if (sweep.deadlineReached || sweep.skippedLocked > 0 || (sweep.uncoveredAfter ?? 0) > 0) {
      sweepIncomplete.push({ boardId: sweep.boardId, version: sweep.version, uncoveredAfter: sweep.uncoveredAfter, skippedLocked: sweep.skippedLocked, deadlineReached: sweep.deadlineReached });
    }
  }
  // the drain's own debts are phase issues of their boards too
  for (const sweep of input.repairs.sweeps) {
    const kind = sweep.failed !== null ? 'sweep_failed' : sweep.busy ? 'sweep_busy' : sweep.deadlineReached || sweep.skippedLocked > 0 || (sweep.uncoveredAfter ?? 0) > 0 ? 'sweep_incomplete' : null;
    if (kind !== null) phaseIssues.push({ boardId: sweep.boardId, phase: 'classification', kind, version: sweep.version });
  }

  return {
    runId: input.runId,
    shard: { index: input.shardIndex, count: input.shardCount },
    startedAt: input.startedAt.toISOString(),
    finishedAt: input.finishedAt.toISOString(),
    budgetUsedMs: Math.max(0, input.finishedAt.getTime() - input.startedAt.getTime()),
    claimed: input.claimed,
    committed,
    alreadyApplied,
    staleLease,
    skipped,
    dropped,
    failed,
    outcomes,
    convergence: {
      converging: { boards: converging, added: convergingAdded },
      stalled: stalled.sort((a, b) => a.boardId - b.boardId),
      neverFits: (input.neverFits ?? []).map((one) => ({ boardId: one.boardId, requiredMs: one.requiredMs, reason: SLICE_NEVER_FITS })),
    },
    lifecycle,
    reopened: { total: reopenedTotal, logged: events.length, truncated: events.length < reopenedTotal, events },
    classification,
    sweepBusy,
    sweepIncomplete,
    sweepFailed,
    candidatesSkipped: [...candidatesSkipped],
    phaseIssues,
    phasesDeferred,
    clusters,
    requests,
    robotsRequests: input.robots.requests,
    bytes,
    rateLimited,
    robotsBlocked,
    parked: [...parks.values()].map((park) => ({ host: park.host, until: park.until.toISOString(), source: park.source })).sort((a, b) => (a.host + a.source).localeCompare(b.host + b.source)),
    parkedBoards,
    fleetHeld: { total: Object.values(fleetHeldSources).reduce((sum, n) => sum + n, 0), sources: Object.fromEntries(Object.entries(fleetHeldSources).sort(([a], [b]) => a.localeCompare(b))) },
    leasesUnreleased: input.leasesUnreleased,
    versions: input.versions,
    waves: (input.waves ?? []).map((wave) => ({ claimed: wave.claimed, estimatedMs: wave.estimatedMs, actualMs: wave.actualMs })),
    carryOver: input.carryOver === undefined || input.carryOver === null ? null : { due: input.carryOver.due, overdue8h: input.carryOver.overdue8h },
  };
}
