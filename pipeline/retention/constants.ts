/**
 * Every number of the purge (row D19) is a named constant here, in data. The ages are AC-P9 (`docs/architecture.md` §5) and backlog 190; the batch limits keep
 * a lock held for milliseconds (D19 decision 3).
 */
import { DEFAULT_CLAIM_POLICY } from '../claim/policy.ts';

export const DAY_MS = 86_400_000;

/** AC-P9: `fetches` older than 30 days are deleted (and never inside the replay window, below). */
export const FETCH_RETENTION_MS = 30 * DAY_MS;
/** AC-P9: `recheck_requests.ip_hash` and `suggestions.ip_hash` older than 7 days are set to NULL; the row stays. */
export const IP_HASH_RETENTION_MS = 7 * DAY_MS;
/** AC-P9 and architecture §4.2: closed postings are deleted 90 days after `closed_at` (their 410 page ends then). */
export const CLOSED_POSTING_RETENTION_MS = 90 * DAY_MS;
/** Backlog 190: `scheduled_polls` older than 7 days are deleted (and never inside the replay window, below). */
export const SCHEDULED_POLL_RETENTION_MS = 7 * DAY_MS;

/**
 * THE REPLAY WINDOW (contract C3, `pipeline/claim/policy.ts`): how long after a poll's `fetches` row was written the same `poll_id` can still be PRESENTED to
 * `commitObservation`. `fetches.poll_id` (unique) is the idempotency key of an applied poll: deleting its row while the id can still arrive would let the poll apply twice
 * (AC-P4, backlog 184a). An id reaches a commit only through a claim: a claim reuses a pending poll for `pollReuseWindowMs` after the row was created, and the run that
 * holds it may commit until its lease ends (`leaseMs`). A fetch's `started_at` is never earlier than its poll's `created_at`, so `started_at + pollReuseWindowMs + leaseMs`
 * is the last instant the id can arrive. The default is 6 h + 30 min; a policy may raise the reuse window up to 30 days, so the window is taken from the policy in force
 * (`PurgeOptions.claimPolicy`), never copied. Both purges of the rows keyed by it use `max(retention, replay window)`.
 */
export const DEFAULT_REPLAY_WINDOW_MS = DEFAULT_CLAIM_POLICY.pollReuseWindowMs + DEFAULT_CLAIM_POLICY.leaseMs;

/** Rows per batch (one transaction per batch). Measured: see the D19 report. */
export const DEFAULT_BATCH_SIZE = 500;
export const MAX_BATCH_SIZE = 5000;
/** Batches per rule per run (a run that stops here reports what is `remaining`; the next run continues). */
export const DEFAULT_MAX_BATCHES = 400;
export const MAX_MAX_BATCHES = 100_000;
/** `lock_timeout` of every batch: a lock that is not granted in this time is a typed `busy`, never an error (the next run retries). Below the rollout's 5 s. */
export const DEFAULT_LOCK_TIMEOUT_MS = 2_000;
/** `statement_timeout` of every batch: a runaway statement is an error, not a hang. */
export const DEFAULT_STATEMENT_TIMEOUT_MS = 30_000;
/** `remaining` counts at most this many rows (a bounded `LIMIT` count), so the question itself is cheap on a huge backlog. */
export const REMAINING_CAP = 100_000;
/**
 * Windows ATTEMPTED per rule per run, productive or not (D19-R2). A closed-posting window whose boards are all skipped (a commit in flight, a live lease) deletes nothing and is not a
 * batch, so `maxBatches` does not bound it; each such window excludes its boards for the rest of the run, so the loop already ends, and this constant is the explicit bound under it:
 * a skewed plan cannot loop longer. A run that reaches it stops with `stopped: 'maxAttempts'` and reports what is `remaining` and `skippedBoards`.
 */
export const DEFAULT_MAX_ATTEMPTS = 5_000;
