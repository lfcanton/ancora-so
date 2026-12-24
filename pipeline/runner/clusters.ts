/**
 * The durable side of the cluster recompute (row D15a, backlog 223e, 232b, 234d). `recomputeCompanyClusters` (pipeline/clustering) runs on its OWN transaction after the
 * board commit, so a crash between them, a thrown error, or a `deferred > 0` result (a row an ingest commit held locked at that instant) would leave stale
 * `postings.cluster_key`s with nothing to say so. The marker lives in `company_cluster_state` (migration 0010, `db/schema/companyClusterState.ts`):
 *
 *   mark (`pending`) right after the commit -> recompute -> `deferred = 0` and nobody re-marked: clear it, and remember the fields label the keys were built under;
 *   `deferred > 0`: the marker stays, reason `deferred`;  a throw: the marker stays, reason `failed`.
 *
 * THE MARK IS WRITTEN IN THE COMMIT TRANSACTION (D15a-3): `markInTransaction` is the `inTransaction` hook of `commitObservation`, which runs only when the commit changed a posting.
 * So the debt is durable with the observation itself: a process killed one instruction after COMMIT finds the mark, and a poll that changed nothing marks nothing.
 *
 * The next run repeats a marked company FIRST (`retryMarked`, before its boards run) and a bounded drain at the end of the shard repairs the companies of this shard
 * that are marked or whose keys were built by other fields rules (`drainOwed`: no row, or `computed_under` differs from `FIELD_RULES_VERSION`: the work mode that
 * clustering compares changed, 232b). The mark is cleared only when `retry_marked_at` still equals the instant this run read back, so a commit of another board of
 * the company that marked it meanwhile keeps its own retry.
 *
 * Timestamps travel as TEXT (microsecond precision): a JS `Date` keeps milliseconds and would never equal the stored instant.
 */
import { shardExpressionSql } from '../claim/shard.ts';
import { recomputeCompanyClusters, type RecomputeResult } from '../clustering/recompute.ts';
import type { ClusterClient } from '../clustering/types.ts';
import { MAX_LOCK_WAIT_MS } from './constants.ts';
import { describeError } from './sanitize.ts';

export const MARK_SQL = `
  INSERT INTO company_cluster_state (company_id, retry_marked_at, retry_reason, updated_at)
  VALUES ($1::bigint, clock_timestamp(), $2::text, clock_timestamp())
  ON CONFLICT (company_id) DO UPDATE SET retry_marked_at = clock_timestamp(), retry_reason = EXCLUDED.retry_reason, updated_at = clock_timestamp()
  RETURNING retry_marked_at::text AS marked_at`;

/** Clear the mark ONLY when it is still the one this run made (`$3`), and remember the fields label of this complete recompute (`$2`). */
export const SETTLE_SQL = `
  UPDATE company_cluster_state SET computed_under = $2::text,
         retry_marked_at = CASE WHEN retry_marked_at = $3::timestamptz THEN NULL ELSE retry_marked_at END,
         retry_reason = CASE WHEN retry_marked_at = $3::timestamptz THEN NULL ELSE retry_reason END,
         updated_at = clock_timestamp()
  WHERE company_id = $1::bigint`;

/** Say why the mark stays (`deferred` or `failed`), on the mark this run made. */
export const REASON_SQL = `UPDATE company_cluster_state SET retry_reason = $3::text, updated_at = clock_timestamp() WHERE company_id = $1::bigint AND retry_marked_at = $2::timestamptz`;

export const MARKED_AMONG_SQL = `SELECT company_id::text AS id FROM company_cluster_state WHERE retry_marked_at IS NOT NULL AND company_id = ANY($1::bigint[]) ORDER BY company_id`;

/** The companies of one shard that are owed a recompute: a mark, no row, or keys built under other fields rules; marks first, oldest first. Only companies that have postings. */
export const DRAIN_SQL = `
  SELECT c.id::text AS id
  FROM companies c
  LEFT JOIN company_cluster_state s ON s.company_id = c.id
  WHERE (s.company_id IS NULL OR s.retry_marked_at IS NOT NULL OR s.computed_under IS DISTINCT FROM $1::text)
    AND ${shardExpressionSql('c.id', '$2')} = $3::numeric
    AND EXISTS (SELECT 1 FROM boards b JOIN postings p ON p.board_id = b.id WHERE b.company_id = c.id)
  ORDER BY (s.retry_marked_at IS NULL), s.retry_marked_at, c.id
  LIMIT $4::int`;

export interface ClusterOutcome {
  readonly recomputed: boolean;
  readonly deferred: number;
  readonly failed: boolean;
  readonly message?: string;
  /** The session's `lock_timeout` could not be put back: the caller must DESTROY the connection (`release(true)`), never return it to the pool. */
  readonly broken?: boolean;
}

/** What a recompute needs: the client (not in a transaction) and, for a test, a replacement for `recomputeCompanyClusters`. */
export interface RecomputeDeps {
  readonly fieldsVersion: string;
  /**
   * The longest this recompute may WAIT for a lock (D15a-8): `SET lock_timeout` on the client for the call, then `RESET`. The recompute opens its own transaction and takes
   * the company's advisory lock; a wait that exceeds the bound ends as a `deferred` result with the mark kept (the next run repeats it). Absent: the session's own setting.
   */
  readonly lockTimeoutMs?: number;
  /**
   * The shard budget left, in milliseconds (D15a re-check, D15a-8). Present on every call that runs under the shard budget: nothing is STARTED once it is spent (the marker
   * upsert, the recompute, the settle: each is a statement group), and every lock wait is bounded by `min(budget left, MAX_LOCK_WAIT_MS)`, the marker upsert included.
   */
  readonly budgetLeftMs?: () => number;
  readonly recompute?: (companyId: number) => Promise<{ readonly deferred: number } | void>;
}

/** The mark through the commit's own transaction (`CommitInput.inTransaction`): returns the instant it wrote, as text with microseconds. */
export async function markInTransaction(tx: { query: ClusterClient['query'] }, companyId: number): Promise<string> {
  const row = (await tx.query(MARK_SQL, [companyId, 'pending'])).rows[0];
  if (row === undefined) throw new Error('the cluster marker was not written');
  return row.marked_at as string;
}

export async function markCompany(client: ClusterClient, companyId: number, reason: 'pending' | 'deferred' | 'failed'): Promise<string> {
  const row = (await client.query(MARK_SQL, [companyId, reason])).rows[0];
  if (row === undefined) throw new Error('the cluster marker was not written');
  return row.marked_at as string;
}

/**
 * Recompute a company whose mark THIS run already made (`markedAt`), then settle or say why the mark stays. Never throws: a failure is the outcome, and the mark stays so
 * the next run repeats it.
 */
export async function recomputeMarked(client: ClusterClient, companyId: number, markedAt: string, deps: RecomputeDeps): Promise<ClusterOutcome> {
  let result: Pick<RecomputeResult, 'deferred'>;
  const bounded = deps.lockTimeoutMs !== undefined && deps.recompute === undefined;
  let broken = false;
  try {
    if (bounded) await client.query(`SET lock_timeout = ${Math.max(1, Math.trunc(deps.lockTimeoutMs as number))}`);
    const custom = deps.recompute === undefined ? undefined : await deps.recompute(companyId);
    result = custom ?? (await recomputeCompanyClusters(client, companyId));
  } catch (error) {
    // 55P03: the lock was not granted within the bound. Not a failure of the recompute: it is deferred, the mark stays, the next run repeats it.
    if ((error as { code?: string } | null)?.code === '55P03') {
      await client.query(REASON_SQL, [companyId, markedAt, 'deferred']).catch(() => undefined);
      return { recomputed: false, deferred: 1, failed: false, ...(await resetLockTimeout(client, bounded)) };
    }
    await client.query(REASON_SQL, [companyId, markedAt, 'failed']).catch(() => undefined);
    return { recomputed: false, deferred: 0, failed: true, message: describeError(error).message, ...(await resetLockTimeout(client, bounded)) };
  }
  broken = (await resetLockTimeout(client, bounded)).broken === true;
  const flag = broken ? { broken: true } : {};
  // A statement group is not STARTED after the budget: the mark stays and the next run repeats the (idempotent) recompute.
  if (deps.budgetLeftMs !== undefined && deps.budgetLeftMs() <= 0) return { recomputed: true, deferred: 0, failed: false, ...flag };
  try {
    if (result.deferred > 0) {
      await client.query(REASON_SQL, [companyId, markedAt, 'deferred']);
      return { recomputed: true, deferred: result.deferred, failed: false, ...flag };
    }
    await client.query(SETTLE_SQL, [companyId, deps.fieldsVersion, markedAt]);
    return { recomputed: true, deferred: 0, failed: false, ...flag };
  } catch (error) {
    return { recomputed: true, deferred: 0, failed: true, message: describeError(error).message, ...flag };
  }
}

/** Puts the session's `lock_timeout` back; a failure is SURFACED (`broken`), never swallowed: the caller destroys the connection. */
async function resetLockTimeout(client: ClusterClient, applied: boolean): Promise<{ broken?: true }> {
  if (!applied) return {};
  try {
    await client.query('RESET lock_timeout');
    return {};
  } catch {
    return { broken: true };
  }
}

/**
 * Mark, recompute, settle (a retry or a drain: the mark and the recompute happen here). Never throws. Under a shard budget (`budgetLeftMs`): nothing starts once the budget is
 * spent, the marker upsert itself waits for a lock at most `min(budget left, MAX_LOCK_WAIT_MS)` (a timeout is a `deferred` result: the existing mark stays), and the session's
 * `lock_timeout` is put back with a failure surfaced as `broken`.
 */
export async function recomputeAndSettle(client: ClusterClient, companyId: number, deps: RecomputeDeps): Promise<ClusterOutcome> {
  const left = deps.budgetLeftMs?.();
  if (left !== undefined && left <= 0) return { recomputed: false, deferred: 0, failed: false };
  const bounded = left !== undefined && deps.recompute === undefined;
  let markedAt: string;
  try {
    if (bounded) await client.query(`SET lock_timeout = ${Math.max(1, Math.trunc(Math.min(left, MAX_LOCK_WAIT_MS)))}`);
    markedAt = await markCompany(client, companyId, 'pending');
  } catch (error) {
    const reset = await resetLockTimeout(client, bounded);
    if ((error as { code?: string } | null)?.code === '55P03') return { recomputed: false, deferred: 1, failed: false, ...reset };
    return { recomputed: false, deferred: 0, failed: true, message: describeError(error).message, ...reset };
  }
  const reset = await resetLockTimeout(client, bounded);
  const budgetLeft = deps.budgetLeftMs?.();
  if (budgetLeft !== undefined && budgetLeft <= 0) return { recomputed: false, deferred: 1, failed: false, ...reset }; // marked, not recomputed: the mark is the debt
  const outcome = await recomputeMarked(client, companyId, markedAt, { ...deps, ...(budgetLeft === undefined ? {} : { lockTimeoutMs: Math.min(budgetLeft, MAX_LOCK_WAIT_MS) }) });
  return reset.broken === true && outcome.broken !== true ? { ...outcome, broken: true } : outcome;
}

/** The companies among `companyIds` that carry a mark (an earlier run's recompute that did not finish). */
export async function markedAmong(client: ClusterClient, companyIds: readonly number[]): Promise<number[]> {
  if (companyIds.length === 0) return [];
  return (await client.query(MARKED_AMONG_SQL, [[...companyIds]])).rows.map((row) => Number(row.id));
}

/** The companies of this shard owed a recompute, marks first (at most `limit`). */
export async function drainOwed(client: ClusterClient, input: { fieldsVersion: string; shardCount: number; shardIndex: number; limit: number }): Promise<number[]> {
  if (input.limit <= 0) return [];
  return (await client.query(DRAIN_SQL, [input.fieldsVersion, input.shardCount, input.shardIndex, input.limit])).rows.map((row) => Number(row.id));
}
