/**
 * The classification duty of the runner (row D15a, contract C6): keep every non-closed posting covered by a current-version row, because the view is FAIL-CLOSED (a
 * posting without one is invisible). Two callers, one function:
 *
 *  - `classifyBoard`: after a board's commit, the scoped sweeps (`sweepVersion` with `scope: { boardId }`) of the ACTIVE version (when this build has its mapper) and every
 *    staged candidate (`versions.ts`), the target list read AGAIN for each board (D15a-5: a candidate staged while the feed was being fetched must not be missed).
 *  - `repairGaps`: the DETECTION DRAIN (D15a-4). One grouped query finds the boards of this shard that have non-closed postings with no current row of a label, whether or
 *    not the board is due, and sweeps them. It is how a busy sweep, a skipped lock, a thrown error, a spent budget or a crash after the commit are repaired by the next run
 *    without a marker table: the gap IS the marker.
 *
 * What a sweep answers is never folded into "covered": a busy lock, a skipped row, an uncovered count and a thrown error are separate fields of `SweepReport` and reach the
 * summary under separate keys. A sweep that threw destroys its connection (it may have left a session lock or a half-open state).
 */
import { shardExpressionSql } from '../claim/shard.ts';
import { COUNT_UNCOVERED_SQL, sweepVersion } from '../rollout/sweep.ts';
import type { Mapper } from '../rollout/mapper.ts';
import { describeError } from './sanitize.ts';
import type { ClassificationReport, RunnerClient, RunnerDeps, SweepReport } from './types.ts';
import type { VersionTargets } from './versions.ts';

export interface SweepJob {
  readonly mapper: Mapper;
  readonly role: 'active' | 'candidate';
}

export const jobsOf = (targets: VersionTargets): SweepJob[] => [
  ...(targets.activeMapper === null ? [] : [{ mapper: targets.activeMapper, role: 'active' as const }]),
  ...targets.candidates.map((mapper) => ({ mapper, role: 'candidate' as const })),
];

const REPORT_BASE = { swept: 0, written: 0, skippedLocked: 0, busy: false, deadlineReached: false, failed: null } as const;

/** One scoped sweep of one board and one version, with its cheap precheck and every kind of answer kept apart. Never throws. */
export async function sweepBoard(deps: RunnerDeps, client: RunnerClient, boardId: number, job: SweepJob, stopWhen: () => boolean): Promise<{ readonly report: SweepReport; readonly broken: boolean }> {
  const base = { boardId, version: job.mapper.version, role: job.role };
  try {
    if (stopWhen()) return { report: { ...base, ...REPORT_BASE, uncoveredAfter: null, deadlineReached: true }, broken: false };
    // The cheap check first: a board whose postings all have a current row of this version (the common case) costs one statement, not a sweep.
    const uncovered = (await client.query(COUNT_UNCOVERED_SQL, [job.mapper.version, boardId])).rows[0]?.n as number;
    if (uncovered === 0) return { report: { ...base, ...REPORT_BASE, uncoveredAfter: 0 }, broken: false };
    const outcome = await sweepVersion(client, {
      version: job.mapper.version,
      places: deps.places,
      mapper: job.mapper,
      scope: { boardId },
      stopWhen,
      ...(deps.options?.sweepBatchSize === undefined ? {} : { batchSize: deps.options.sweepBatchSize }),
    });
    if ('skipped' in outcome && outcome.skipped === 'busy') return { report: { ...base, ...REPORT_BASE, uncoveredAfter: null, busy: true }, broken: false };
    const done = outcome as Extract<typeof outcome, { completed: boolean }>;
    return {
      report: { ...base, swept: done.seen, written: done.classified + done.pending + done.negative, uncoveredAfter: done.uncoveredAfter, skippedLocked: done.skippedLocked, busy: false, deadlineReached: done.deadlineReached, failed: null },
      broken: false,
    };
  } catch (error) {
    return { report: { ...base, ...REPORT_BASE, uncoveredAfter: null, failed: `${job.mapper.version}: ${describeError(error).message}` }, broken: true };
  }
}

/** The scoped sweeps of one board: the active version, then each staged candidate. A sweep that throws stops the rest (its connection is suspect). */
export async function classifyBoard(deps: RunnerDeps, client: RunnerClient, boardId: number, targets: VersionTargets, stopWhen: () => boolean): Promise<{ readonly report: ClassificationReport; readonly broken: boolean }> {
  const sweeps: SweepReport[] = [];
  let broken = false;
  for (const job of jobsOf(targets)) {
    const result = await sweepBoard(deps, client, boardId, job, stopWhen);
    sweeps.push(result.report);
    if (result.broken) {
      broken = true;
      break;
    }
  }
  const active = sweeps.find((sweep) => sweep.role === 'active');
  return {
    report: {
      sweeps,
      activeUncovered: active?.uncoveredAfter ?? 0,
      activeUnmapped: targets.activeMapper === null,
      failed: sweeps.filter((sweep) => sweep.failed !== null).length,
      candidatesSkipped: targets.overflow,
    },
    broken,
  };
}

/**
 * The boards of one shard with non-closed postings that have NO current row of version `$1` in either table (the hash must match), grouped, at most `$4`. The shard rule is
 * the claim's (`shardExpressionSql`), so four shards never repair the same board. One pass over `postings`, and for each posting ONE index probe into each outcome table
 * (the unique `(posting_id, version)` keys): `LEFT JOIN LATERAL ... LIMIT 1` fixes that shape whatever the planner statistics say, where a plain `NOT EXISTS` was planned,
 * on tables that had never been analysed, as a nested loop with a materialised scan (640,800 filtered pairs on 1,200 postings). Proved on 5,000 postings in `realSamples.db.test.ts`.
 */
export const GAP_BOARDS_SQL = `
  SELECT p.board_id::text AS board_id
  FROM postings p
  LEFT JOIN LATERAL (SELECT 1 AS hit FROM classifications c WHERE c.posting_id = p.id AND c.version = $1::text AND c.input_hash = p.input_hash LIMIT 1) c ON true
  LEFT JOIN LATERAL (SELECT 1 AS hit FROM classification_negatives n WHERE n.posting_id = p.id AND n.version = $1::text AND n.input_hash = p.input_hash LIMIT 1) n ON true
  WHERE p.lifecycle <> 'closed'
    AND ${shardExpressionSql('p.board_id', '$2')} = $3::numeric
    AND c.hit IS NULL AND n.hit IS NULL
  GROUP BY p.board_id
  ORDER BY p.board_id
  LIMIT $4::int`;

export interface GapBoard {
  readonly boardId: number;
  readonly jobs: readonly SweepJob[];
}

/** The detection: for each label this build keeps current, the boards of this shard that have a gap; at most `limit` distinct boards. */
export async function findGapBoards(client: RunnerClient, targets: VersionTargets, shard: { readonly count: number; readonly index: number }, limit: number): Promise<GapBoard[]> {
  if (limit <= 0) return [];
  const byBoard = new Map<number, SweepJob[]>();
  for (const job of jobsOf(targets)) {
    const rows = (await client.query(GAP_BOARDS_SQL, [job.mapper.version, shard.count, shard.index, limit])).rows;
    for (const row of rows) {
      const boardId = Number(row.board_id);
      if (!byBoard.has(boardId) && byBoard.size >= limit) continue;
      byBoard.set(boardId, [...(byBoard.get(boardId) ?? []), job]);
    }
  }
  return [...byBoard.entries()].sort((a, b) => a[0] - b[0]).map(([boardId, jobs]) => ({ boardId, jobs }));
}
