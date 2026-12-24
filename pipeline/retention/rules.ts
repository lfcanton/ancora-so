/**
 * The retention rules (row D19, AC-P9): one function per rule, each idempotent (a second run finds nothing and writes nothing), batched (one short transaction per batch),
 * and never waiting for a row lock another writer holds (`FOR UPDATE SKIP LOCKED` / `FOR NO KEY UPDATE SKIP LOCKED`: a locked row is skipped and the next run takes it).
 *
 * LOCK DISCIPLINE (one rule, no cycle; read with `pipeline/commit/commitObservation.ts`, `pipeline/rollout/sweep.ts` and `activate.ts`):
 *  - The ingest commit takes `boards` (FOR UPDATE), then `postings` rows, then `boards` again. No rule waits for a `boards` or a `postings` row: every pick is SKIP LOCKED. `closed_postings`
 *    takes the BOARD rows (`FOR SHARE`) of its candidates first, then their posting rows, which is the commit's own order (D19-1): a commit in flight holds its board row, so the purge
 *    leaves that board's postings alone. The table locks that order takes (ROW SHARE on `boards`, then ROW EXCLUSIVE on `postings`) are the commit's too, so the purge crosses nothing the
 *    commit does not. An activation takes SHARE on `postings` and then on `boards`: the purge's ROW SHARE on `boards` does not conflict with that SHARE, so the activation never waits for a
 *    purge that waits for it (proved by the three-writer loop in `concurrency.db.test.ts`, which runs ingest, sweep, activation and purge together).
 *  - `closed_postings` is the only rule that crosses the activation's tables. An activation holds SHARE locks in the order `classification_negatives`, `classifications`, `postings`;
 *    the sweep takes the first two in ROW EXCLUSIVE mode BEFORE any row lock. The posting delete cascades into both classification tables, so it takes the same two table locks
 *    FIRST, in the same order (`LOCK_CLASSIFICATION_TABLES_SQL`), then locks posting rows, then deletes. A purge that waits for an activation therefore holds nothing the activation
 *    needs. A wait that outlasts `lock_timeout` is a typed `busy`.
 *  - `recheck_requests` is not an activation table; its rows are reached by the delete's own cascade (ON DELETE CASCADE) after the posting row lock, and by the fetch delete's SET NULL.
 */
import { runRule, type BatchStep, type RuleSpec } from './batch.ts';
import { CLOSED_POSTING_RETENTION_MS, FETCH_RETENTION_MS, IP_HASH_RETENTION_MS, SCHEDULED_POLL_RETENTION_MS } from './constants.ts';
import type { PurgeOptions, RuleResult } from './types.ts';

const count = (rows: Record<string, unknown>[]): number => Number(rows[0]?.n ?? 0);

/**
 * `$1` the cutoff, `$2` the batch size. The rows are locked and deleted by ONE statement; the SET NULL of `recheck_requests.concluded_fetch_id` runs inside it.
 * The delete takes the picked keys as an ARRAY (`key = ANY(ARRAY(...))`, one index probe per key), never as a join: measured at 100,000 fetches, the planner joined the
 * 500-row CTE to the table with a hash join and a sequential scan of the whole table on every batch (`volume.db.test.ts` pins the plan of each statement).
 */
export const FETCHES_BATCH_SQL = `
  WITH doomed AS (SELECT id FROM fetches WHERE started_at < $1::timestamptz ORDER BY started_at LIMIT $2::int FOR UPDATE SKIP LOCKED),
       gone AS (DELETE FROM fetches WHERE id = ANY(ARRAY(SELECT id FROM doomed)) RETURNING 1)
  SELECT count(*)::int AS n FROM gone`;
// The `remaining` counts ask for the oldest rows in index order, bounded: with statistics that are stale after a mass delete the planner still walks the index and stops at the
// bound, instead of reading the whole table to find nothing (`volume.db.test.ts` pins this on the statistics a drained table is left with).
export const FETCHES_REMAINING_SQL = `SELECT count(*)::int AS n FROM (SELECT 1 FROM fetches WHERE started_at < $1::timestamptz ORDER BY started_at LIMIT $2::int) s`;

export const SCHEDULED_POLLS_BATCH_SQL = `
  WITH doomed AS (SELECT poll_id FROM scheduled_polls WHERE created_at < $1::timestamptz ORDER BY created_at LIMIT $2::int FOR UPDATE SKIP LOCKED),
       gone AS (DELETE FROM scheduled_polls WHERE poll_id = ANY(ARRAY(SELECT poll_id FROM doomed)) RETURNING 1)
  SELECT count(*)::int AS n FROM gone`;
export const SCHEDULED_POLLS_REMAINING_SQL = `SELECT count(*)::int AS n FROM (SELECT 1 FROM scheduled_polls WHERE created_at < $1::timestamptz ORDER BY created_at LIMIT $2::int) s`;

/** The partial indexes `recheck_requests_ip_hash_idx` and `suggestions_ip_hash_idx` serve both statements. */
export const RECHECK_HASHES_BATCH_SQL = `
  WITH doomed AS (SELECT id FROM recheck_requests WHERE ip_hash IS NOT NULL AND requested_at < $1::timestamptz ORDER BY requested_at LIMIT $2::int FOR NO KEY UPDATE SKIP LOCKED),
       done AS (UPDATE recheck_requests SET ip_hash = NULL WHERE id = ANY(ARRAY(SELECT id FROM doomed)) RETURNING 1)
  SELECT count(*)::int AS n FROM done`;
export const RECHECK_HASHES_REMAINING_SQL = `SELECT count(*)::int AS n FROM (SELECT 1 FROM recheck_requests WHERE ip_hash IS NOT NULL AND requested_at < $1::timestamptz ORDER BY requested_at LIMIT $2::int) s`;
export const SUGGESTION_HASHES_BATCH_SQL = `
  WITH doomed AS (SELECT id FROM suggestions WHERE ip_hash IS NOT NULL AND created_at < $1::timestamptz ORDER BY created_at LIMIT $2::int FOR NO KEY UPDATE SKIP LOCKED),
       done AS (UPDATE suggestions SET ip_hash = NULL WHERE id = ANY(ARRAY(SELECT id FROM doomed)) RETURNING 1)
  SELECT count(*)::int AS n FROM done`;
export const SUGGESTION_HASHES_REMAINING_SQL = `SELECT count(*)::int AS n FROM (SELECT 1 FROM suggestions WHERE ip_hash IS NOT NULL AND created_at < $1::timestamptz ORDER BY created_at LIMIT $2::int) s`;

/** First statement of a closed-posting batch: the sweep's two table locks, in its order, before any row lock (see the header). */
export const LOCK_CLASSIFICATION_TABLES_SQL = `LOCK TABLE classification_negatives, classifications IN ROW EXCLUSIVE MODE`;
/**
 * The window and the BOARD locks of a closed-posting batch (D19-1). `$1` the cutoff, `$2` the window size, `$3` the boards this run already left for the next one, `$4` now (the injected clock).
 * `win` reads the oldest eligible postings WITHOUT a lock; `got` then takes the rows of their boards `FOR SHARE ... SKIP LOCKED`, in id order and never waiting. The ingest commit holds its board
 * row `FOR UPDATE` from its first statement to its COMMIT and reads the posting it may reopen in between WITHOUT locking it, so a purge that has not got the board row cannot know what the
 * commit has read: the board's postings are left alone this batch (a commit in flight is a board whose row is locked). `FOR SHARE` is the mode chosen because it conflicts with the commit's
 * `FOR UPDATE` and with the claim's `UPDATE` (a claim skips a board the purge holds, for the milliseconds of a batch), while two purge sessions would not exclude each other (they are
 * serialised by the advisory lock anyway). The live-lease test is a PRE-FILTER only: a board claimed but not yet committing is left alone without waiting for its commit; the ROW LOCK is the
 * guarantee (a lease can expire while its holder still commits, and a commit takes the board row before it checks the lease).
 * Each window row says whether its board was got (`locked`).
 */
export const CLOSED_POSTINGS_WINDOW_SQL = `
  WITH win AS MATERIALIZED (
    SELECT id, board_id FROM postings
     WHERE lifecycle = 'closed' AND closed_at < $1::timestamptz AND NOT (board_id = ANY($3::bigint[]))
     ORDER BY closed_at LIMIT $2::int),
  got AS (
    SELECT b.id FROM boards b
     WHERE b.id = ANY(ARRAY(SELECT board_id FROM win)) AND (b.lease_until IS NULL OR b.lease_until <= $4::timestamptz)
     ORDER BY b.id FOR SHARE OF b SKIP LOCKED)
  SELECT win.id::text AS id, win.board_id::text AS board_id, (win.board_id IN (SELECT id FROM got)) AS locked FROM win`;
/** The candidates of the boards got, LOCKED (`$1` the ids, `$2` the cutoff). A row another transaction holds (a sweep) is skipped, never waited for; a row that is no longer closed and old is not returned. */
export const CLOSED_POSTINGS_PICK_SQL = `
  SELECT id::text AS id FROM postings WHERE id = ANY($1::bigint[]) AND lifecycle = 'closed' AND closed_at < $2::timestamptz ORDER BY id FOR UPDATE SKIP LOCKED`;
/** The delete re-checks the condition itself (`$1` the ids, `$2` the cutoff): a row that is no longer closed and old is never deleted, whatever happened since the pick. */
export const CLOSED_POSTINGS_DELETE_SQL = `DELETE FROM postings WHERE id = ANY($1::bigint[]) AND lifecycle = 'closed' AND closed_at < $2::timestamptz`;
export const CLOSED_POSTINGS_REMAINING_SQL = `SELECT count(*)::int AS n FROM (SELECT 1 FROM postings WHERE lifecycle = 'closed' AND closed_at < $1::timestamptz ORDER BY closed_at LIMIT $2::int) s`;

const oneStatement =
  (sql: string): RuleSpec['step'] =>
  async (context, cutoff): Promise<BatchStep> => {
    const result = await context.client.query(sql, [cutoff.toISOString(), context.batchSize]);
    const n = count(result.rows);
    // `picked` equals `count`: the statement returns the rows it locked and changed. Fewer than a full batch means the rule drained (or the rest is locked).
    return { picked: n, count: n, drained: n < context.batchSize };
  };

const maxWithReplay = (retentionMs: number) => (context: { replayWindowMs: number }) => Math.max(retentionMs, context.replayWindowMs);

/** (e) `scheduled_polls` older than 7 days (and than the replay window): their idempotency key is `fetches.poll_id`, never this table; a pending poll that old can no longer be reused. */
export function purgeScheduledPolls(options: PurgeOptions): Promise<RuleResult> {
  return runRule(
    { name: 'scheduled_polls', counts: 'deleted', ageMs: maxWithReplay(SCHEDULED_POLL_RETENTION_MS), step: oneStatement(SCHEDULED_POLLS_BATCH_SQL), remainingSql: SCHEDULED_POLLS_REMAINING_SQL },
    options,
  );
}

/** (a) `fetches` older than 30 days AND older than the replay window (`DEFAULT_REPLAY_WINDOW_MS`): a `poll_id` that can still arrive must still find its row. */
export function purgeFetches(options: PurgeOptions): Promise<RuleResult> {
  return runRule({ name: 'fetches', counts: 'deleted', ageMs: maxWithReplay(FETCH_RETENTION_MS), step: oneStatement(FETCHES_BATCH_SQL), remainingSql: FETCHES_REMAINING_SQL }, options);
}

/** (b) `recheck_requests.ip_hash` older than 7 days (by `requested_at`) is set to NULL; the row stays. */
export function nullRecheckIpHashes(options: PurgeOptions): Promise<RuleResult> {
  return runRule({ name: 'recheck_ip_hashes', counts: 'nulled', ageMs: () => IP_HASH_RETENTION_MS, step: oneStatement(RECHECK_HASHES_BATCH_SQL), remainingSql: RECHECK_HASHES_REMAINING_SQL }, options);
}

/** (b) `suggestions.ip_hash` older than 7 days (by `created_at`) is set to NULL; the row stays. */
export function nullSuggestionIpHashes(options: PurgeOptions): Promise<RuleResult> {
  return runRule({ name: 'suggestion_ip_hashes', counts: 'nulled', ageMs: () => IP_HASH_RETENTION_MS, step: oneStatement(SUGGESTION_HASHES_BATCH_SQL), remainingSql: SUGGESTION_HASHES_REMAINING_SQL }, options);
}

/**
 * (c) Closed postings with `closed_at` older than 90 days are deleted; their `classifications`, `classification_negatives` and `recheck_requests` go with them by
 * ON DELETE CASCADE. The surviving open postings of a company keep their `cluster_key` (`c{smallest id of the cluster}`): a key only has to be stable and unique, so a key that
 * names a deleted id is not a defect. (d) `desc_excerpt` of a closed posting is already NULL by `postings_closed_excerpt_check`; no rule is needed.
 */
export function purgeClosedPostings(options: PurgeOptions): Promise<RuleResult> {
  // The boards this run left for the next one (a commit in flight, a live lease, or rows that were locked): never asked for again in this run, so every batch either deletes or shrinks the
  // window, and the rule terminates whatever is locked.
  const skipped = new Set<string>();
  return runRule(
    {
      name: 'closed_postings',
      counts: 'deleted',
      ageMs: () => CLOSED_POSTING_RETENTION_MS,
      remainingSql: CLOSED_POSTINGS_REMAINING_SQL,
      async step(context, cutoff) {
        const at = cutoff.toISOString();
        await context.client.query(LOCK_CLASSIFICATION_TABLES_SQL);
        const window = (await context.client.query(CLOSED_POSTINGS_WINDOW_SQL, [at, context.batchSize, [...skipped], context.now().toISOString()])).rows;
        if (window.length === 0) return { picked: 0, count: 0, drained: true };
        const drained = window.length < context.batchSize;
        const left = new Set<string>();
        for (const row of window) if (row.locked !== true) left.add(String(row.board_id));
        const candidates = window.filter((row) => row.locked === true).map((row) => String(row.id));
        const picked = candidates.length === 0 ? [] : (await context.client.query(CLOSED_POSTINGS_PICK_SQL, [candidates, at])).rows.map((row) => String(row.id));
        // No progress at all: whatever kept the rows (locked boards, locked rows) is left for the next run, board by board
        if (picked.length === 0) for (const row of window) left.add(String(row.board_id));
        const before = skipped.size;
        for (const board of left) skipped.add(board);
        const skippedBoards = skipped.size - before;
        if (picked.length === 0) return { picked: 0, count: 0, drained, skippedBoards };
        await options.beforeDelete?.();
        const deleted = await context.client.query(CLOSED_POSTINGS_DELETE_SQL, [picked, at]);
        return { picked: picked.length, count: deleted.rowCount ?? 0, drained, skippedBoards };
      },
    },
    options,
  );
}
