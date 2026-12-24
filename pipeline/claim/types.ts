/**
 * Shapes of the claim (D6, contracts C3). No `pg` import: `ClaimPool` and `ClaimClient` are the
 * small structural interfaces a `pg.Pool` satisfies (the same shape as `CommitPool`), so a test
 * can wrap one and watch every statement.
 */
import type { BoardRef } from '../core/adapter.ts';
import type { GuardableClient } from '../core/checkout.ts';
import { POLL_REASONS } from '../../db/schema/boards.ts';
import type { ClaimPolicy } from './policy.ts';
import type { SchedulePolicy } from '../scheduling/policy.ts';
import type { BoardState } from '../scheduling/types.ts';

export { POLL_REASONS };

/** What a pooled connection offers the claim. `pg.PoolClient` satisfies it (its `error` events are guarded for the whole checkout: `core/checkout.ts`). */
export interface ClaimClient extends GuardableClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  /** `true` destroys the connection instead of returning it to the pool. */
  release(destroy?: boolean): void;
}

/** One connection per claim; `pg.Pool` satisfies it. */
export interface ClaimPool {
  connect(): Promise<ClaimClient>;
}

/**
 * The wall clock of the claim: "now" for the due rule, the lease expiry and the poll-reuse
 * window. Default (undefined): the database's own `clock_timestamp()`, truncated to the
 * millisecond. A test injects one and passes THE SAME clock as `fenceClock` to the commit.
 */
export type ClaimClock = () => Date | Promise<Date>;

/** The reasons the claim itself issues (`recheck` is D18's). */
export type ClaimPollReason = Extract<(typeof POLL_REASONS)[number], 'cadence' | 'retry'>;

export interface ClaimInput {
  /** Becomes `boards.lease_owner` and, later, `fetches.run_id`. Non-empty. */
  readonly runId: string;
  /** This shard's index, in `[0, claimPolicy.shardCount)`. */
  readonly shardIndex: number;
  /** The most boards this run takes (whole number, 0 or more); default `claimPolicy.maxBoardsDefault`. 0 claims nothing. */
  readonly maxBoards?: number;
  readonly claimPolicy?: ClaimPolicy;
  /** Source of the cadences the due order divides by; D15a passes the SAME object it gives the commit. */
  readonly schedulePolicy?: SchedulePolicy;
  readonly clock?: ClaimClock;
}

export interface BoardLease {
  /** `boards.lease_owner`: the run id. */
  readonly owner: string;
  /** `boards.lease_token` (a uuid), fresh for this claim: the commit's fence compares it. */
  readonly token: string;
  /**
   * `boards.lease_until`: the claim time plus `leaseMs`. THE DISPATCH DEADLINE: D15a re-checks it
   * before EACH fetch (now plus the fetch's own time budget must still be inside it) and drops the
   * board unfetched when it is not. `claimBoards` itself already refuses to return a board with
   * less than `claimPolicy.minRemainingLeaseMs` left at its last clock reading (D6-5).
   */
  readonly until: Date;
}

/** One board a run now holds, with everything D15a needs to fetch and to commit it. */
export interface ClaimedBoard {
  readonly id: number;
  readonly companyId: number;
  readonly ats: string;
  readonly host: string;
  readonly slug: string;
  /** The columns the tier machine reads, as of the claim (the commit re-reads them under its own lock). */
  readonly state: BoardState;
  readonly lease: BoardLease;
  /** The poll to dispatch (C3): persisted in `scheduled_polls` before this value was returned. A retried poll keeps it. */
  readonly pollId: string;
  readonly pollReason: ClaimPollReason;
  /**
   * `scheduled_polls.due_at` of the poll row ACTUALLY USED, new or reused (D6-2): for a new poll the
   * board's `next_due_at`, or the claim instant for a never-scheduled board; a reused poll keeps the
   * one it was persisted with. Never recomputed on reuse.
   */
  readonly pollDueAt: Date;
  /** The claim's own clock reading (the "now" of the due rule, the lease and the reuse window). Not the poll's due time: see `pollDueAt`. */
  readonly claimedAt: Date;
  /** True when `pollId` is an earlier pending poll of this board (a crashed or released run's), not a new one. */
  readonly pollReused: boolean;
}

/** The `BoardRef` the adapter and `classifyFetch` read, from a claimed board (its state at the claim). */
export function boardRefOf(board: ClaimedBoard): BoardRef {
  return {
    id: board.id,
    ats: board.ats,
    host: board.host,
    slug: board.slug,
    lastJobCount: board.state.lastJobCount,
    consecutiveFailures: board.state.consecutiveFailures,
  };
}
