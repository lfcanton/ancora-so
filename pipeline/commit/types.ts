/**
 * Shapes of the commit (D5b, contracts C3). No `pg` import: `CommitPool` and `CommitClient` are the
 * small structural interfaces a `pg.Pool` satisfies, so a test can wrap one (count statements,
 * inject a failure) without a driver type in this folder.
 */
import type { GuardableClient } from '../core/checkout.ts';
import type { FetchClassification, FetchOutcome } from '../core/classifyFetch.ts';
import type { FetchObservation, UnchangedPosting } from '../core/adapter.ts';
import type { NormalizedPosting } from '../core/normalize.ts';
import type { FetchPolicy } from '../core/policy.ts';
import type { EventCounts, LifecycleEvent, LifecycleMode } from '../lifecycle/types.ts';
import type { SchedulePolicy } from '../scheduling/policy.ts';
import type { BoardPatchMeta } from './boardWrite.ts';

/** What a pooled connection offers the commit. `pg.PoolClient` satisfies it (its `error` events are guarded for the whole checkout: `core/checkout.ts`). */
export interface CommitClient extends GuardableClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  /** `true` destroys the connection instead of returning it to the pool. */
  release(destroy?: boolean): void;
}

/** One connection per commit; `pg.Pool` satisfies it. */
export interface CommitPool {
  connect(): Promise<CommitClient>;
}

/** The wall clock the fence reads. Default (undefined): the database's own `clock_timestamp()` inside the transaction. */
export type FenceClock = () => Date | Promise<Date>;

export interface CommitLease {
  /** `boards.lease_owner`. */
  readonly owner: string;
  /** `boards.lease_token` (a uuid): the claim's unique token. */
  readonly token: string;
}

export interface CommitInput {
  readonly boardId: number;
  /** `fetches.run_id`. */
  readonly runId: string | null;
  /** When the fetch STARTED: `fetches.started_at`, and the one instant suspect acceptance compares. */
  readonly startedAt: Date;
  /** The stamped result: its `pollId` is the observation key (C3), its `observedAt` the time of every write. */
  readonly observation: FetchObservation;
  /** `classifyFetch(observation, board, fetchPolicy)`. */
  readonly classification: FetchClassification;
  /**
   * The validated body, normalised (every posting the feed returned, listed or not). Read only
   * when the classification has a usable body (`count !== null`). Its LISTED postings PLUS the
   * `unchanged` presence entries below must be exactly `classification.count` (an unchanged entry is a
   * listed posting that travels without content). D15a passes the checked lists
   * (`ValidationResult.postings` and `.unchanged`), never the adapter's raw ones.
   */
  readonly postings: readonly NormalizedPosting[];
  /**
   * Index-then-detail (D7a, backlog 185): the listed postings the adapter did not fetch in full
   * because their revision equals the stored one. Presence only. The commit counts them as present
   * (`classification.count` is listed postings PLUS these), verifies inside the transaction that each
   * stored row exists, is not `closed` and has this `ats_revision` (`UnchangedMismatchError`
   * otherwise), and writes NO content for them. Default `[]`.
   */
  readonly unchanged?: readonly UnchangedPosting[];
  /** D10a's verdict on this observation's titles (the tier machine reads it). */
  readonly possiblyInScopeSeen: boolean;
  readonly lease: CommitLease;
  /** The ONE policy of the run: its `fetch` is what `classifyFetch` must have used (backlog 183). */
  readonly schedulePolicy: SchedulePolicy;
  /** The policy `classifyFetch` actually ran with: same object as `schedulePolicy.fetch`, or equal. */
  readonly fetchPolicy: FetchPolicy;
  /** Clear the lease in the same transaction (default true). */
  readonly releaseLease?: boolean;
  /**
   * A duty that must be durable WITH the observation (row D15a, D15a-3: the cluster debt of the company). It runs INSIDE the commit transaction, after the lease fence
   * passed and the posting and board writes are done, and ONLY when this commit changed postings (`CommittedResult.postingsChanged`): a poll that changed nothing
   * never calls it. It gets the transaction's own `query`; whatever it writes commits or rolls back with the observation. A throw rolls the whole observation back
   * (nothing is consumed: the same poll can be applied again), so keep it to one small, parameterised statement.
   */
  readonly inTransaction?: (tx: CommitTransaction) => Promise<void>;
  readonly fenceClock?: FenceClock;
}

/** What the `inTransaction` hook may use: the commit's own connection, inside its transaction. */
export interface CommitTransaction {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export interface LifecycleSummary {
  readonly mode: LifecycleMode;
  /** Rows inserted into `postings`. */
  readonly inserted: number;
  /** Rows updated in `postings` (lifecycle and/or content). */
  readonly updated: number;
  /** Lifecycle events by kind (opened, missing, closed, reopened). */
  readonly counts: EventCounts;
}

export interface CommittedResult {
  readonly status: 'committed';
  readonly outcome: FetchOutcome;
  /** True only on a suspect observation that completed the acceptance. */
  readonly acceptedSuspect: boolean;
  readonly lifecycle: LifecycleSummary;
  /** Every lifecycle change of this observation, for the caller's run summary (AC-F4: a reopening is logged there). */
  readonly events: readonly LifecycleEvent[];
  /** `reason`, `report` and `parkedReason` of the board patch: for the run summary, never SQL. */
  readonly boardPatchMeta: BoardPatchMeta;
  /** The new `fetches.id`; null for `defer`, `blocked` and `aborted`, which write no fetch row. */
  readonly fetchId: number | null;
  /**
   * True when this commit changed what a posting IS (D15a-3): a row inserted, a lifecycle event (opened, missing, closed, reopened), or a content rewrite (title,
   * location, locations, workplace, pay, apply link, requisition id, description: every column `contentDiffers` compares). A poll that only refreshed receipts
   * (`last_seen_at`) or a stamp is NOT a change. The `inTransaction` hook runs exactly when this is true.
   */
  readonly postingsChanged: boolean;
}

export type CommitResult =
  | CommittedResult
  /** This poll was applied before (`fetches.poll_id` exists): nothing changed. */
  | { readonly status: 'already_applied' }
  /** The lease token, owner or expiry did not hold (at the start or at the final write): nothing changed. */
  | { readonly status: 'stale_lease' };
