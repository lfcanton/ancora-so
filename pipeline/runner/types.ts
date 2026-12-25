/**
 * Shapes of the ingest runner (row D15a). No `pg` import: the pool is the small structural interface a `pg.Pool` satisfies (the same convention as the commit,
 * the claim and the rollout), and every external thing the runner touches (the clock, the network, the permits, the robots gate, the adapters, the signals)
 * arrives through `RunnerDeps`.
 */
import type { GuardableClient } from '../core/checkout.ts';
import type { Adapter, FetchLike, HostPermits, RobotsGate } from '../core/adapter.ts';
import type { FetchOutcome, Reason } from '../core/classifyFetch.ts';
import type { ClaimClock, ClaimedBoard, ClaimInput, ClaimPool } from '../claim/types.ts';
import type { ClaimPolicy } from '../claim/policy.ts';
import type { CommitPool } from '../commit/types.ts';
import type { PlaceIndex } from '../fields/places/index.ts';
import type { Mapper } from '../rollout/mapper.ts';
import type { SchedulePolicy } from '../scheduling/policy.ts';
import type { CarryOver } from './cost/load.ts';
import type { CostDefaults } from './cost/estimate.ts';
import type { DispatchGuard } from './deadline.ts';

/** What the runner takes of the database: connections. A `pg.Pool` satisfies it. Satisfies `ClaimPool` and `CommitPool` too. */
export interface RunnerClient extends GuardableClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  /** `true` destroys the connection instead of returning it to the pool. */
  release(destroy?: boolean): void;
}
export interface RunnerPool extends ClaimPool, CommitPool {
  connect(): Promise<RunnerClient>;
}

/** One entry of the adapter registry (`registry.ts`). */
export interface AdapterEntry {
  readonly adapter: Adapter;
  /** True for an index-then-detail feed: the runner loads `known` (the stored revisions) for it before the fetch. */
  readonly indexThenDetail: boolean;
}

/** The knobs of one run; every one is optional and validated by `makeRunnerOptions`. See `constants.ts` for the defaults. */
export interface RunnerOptions {
  readonly workers: number;
  readonly shardBudgetMs: number;
  readonly minFetchWindowMs: number;
  readonly commitMarginMs: number;
  /** A request is sent only when `now + requestBudgetMs` fits before the lease deadline minus `commitMarginMs` (D15a-2). */
  readonly requestBudgetMs: number;
  /** The most boards the classification detection drain repairs per call (D15a-4): once at the start of the shard, once at the end. */
  readonly classificationDrainLimit: number;
  readonly unchangedRetries: number;
  readonly maxCandidateVersions: number;
  readonly clusterDrainLimit: number;
  /** The most waves one run claims (D15b); 1 is the single claim of D15a. */
  readonly maxWaves: number;
  /** The batch size of the scoped sweeps (rollout's default when absent). */
  readonly sweepBatchSize?: number;
}

/** Seams for the crash tests. Production passes none. A hook that throws models a process that died at that point: nothing after it runs for the board. */
export interface RunnerHooks {
  /** After the commit result is known and the lease is settled, before anything of phase (g). */
  readonly afterCommit?: (board: ClaimedBoard) => void | Promise<void>;
  /** After the classification sweeps, before the cluster recompute. */
  readonly afterSweep?: (board: ClaimedBoard) => void | Promise<void>;
  /** Replaces the recompute (a test makes it throw or report `deferred`). */
  readonly recompute?: (companyId: number) => Promise<{ readonly deferred: number } | void>;
}

export type ClaimFn = (pool: ClaimPool, input: ClaimInput) => Promise<ClaimedBoard[]>;

export interface RunnerDeps {
  readonly pool: RunnerPool;
  /** ats key (`boards.ats`) to adapter: `createAdapterRegistry`. A board whose ats is not here is a typed skip. */
  readonly adapters: Readonly<Record<string, AdapterEntry>>;
  readonly fetch: FetchLike;
  readonly permits: HostPermits;
  readonly robots: RobotsGate;
  readonly places: PlaceIndex;
  /** The mappers this build can run, by version label (default `[rulesMapper]`). The active label is swept only when one of them has it. */
  readonly mappers: readonly Mapper[];
  /** THE ONE policy of the run: it goes to the claim, to `classifyFetch` and to the commit. */
  readonly schedulePolicy: SchedulePolicy;
  readonly claimPolicy?: ClaimPolicy;
  /** Wall clock of the process (`ctx.now`, the budget, the dispatch deadline). Injected: the runner never reads a JS clock. */
  readonly clock: () => Date;
  /** The clock of the claim and of the commit fence. Absent (production): the database's own `clock_timestamp()`. A test passes the SAME fake as `clock`. */
  readonly dbClock?: ClaimClock;
  /** A signal that aborts after `ms` (`AbortSignal.timeout` in production). */
  readonly timeoutSignal: (ms: number) => AbortSignal;
  /** What the production wiring saw on the ROBOTS side (the robots gate is shared by every board): its requests, bytes, 429s and the parks it made. Absent: nothing to add. */
  readonly robotsObserver?: RobotsObserver;
  readonly options?: Partial<RunnerOptions>;
  /** Test seam: the claim (default `claimBoards`). */
  readonly claim?: ClaimFn;
  readonly hooks?: RunnerHooks;
  /** The default cost table of the wave planner (D15b); absent: `DEFAULT_COSTS`. A test seam. */
  readonly costs?: CostDefaults;
}

/** A park of a host (a 429, or a 503 with `Retry-After`, or the classifier's longer decision), as the summary lists it: the host name only. */
export interface ParkRecord {
  readonly host: string;
  readonly until: Date;
  readonly source: 'feed' | 'robots';
}

/** What the robots side of the production wiring counts, run-wide (the gate and its cache are shared by every board). */
export interface RobotsObserver {
  readonly meter: { requests: number; bytes: number; rateLimited: number };
  readonly parks: ParkRecord[];
  /** The boards waiting for a shared robots request: the request is not sent when one of them has no time left (`deadline.ts`). */
  readonly guard: DispatchGuard;
}

/** Per run: what every board of the shard shares. */
export interface RunContext {
  readonly runId: string;
  readonly shardIndex: number;
  readonly shardCount: number;
  /** Aborts at the shard budget (or when the caller aborts): reaches every fetch. */
  readonly signal: AbortSignal;
  readonly options: RunnerOptions;
  /** The end of the shard budget on the injected clock: no post-commit phase starts at or after it, and a sweep stops between batches when it is reached (D15a-8). */
  readonly budgetEndsAt: Date;
  /** Every claimed lease until its release is CONFIRMED (D15a-1). */
  readonly ledger: LeaseLedger;
  /**
   * The time as the DATABASE sees it, for a board's lease deadline: the claim's own clock reading plus the time that has passed since, measured on the app clock as a
   * DIFFERENCE (read before the claim, so it is never smaller than the truth). The app clock's offset from the database clock cancels out; only drift during the run is
   * left, which the 30 s commit margin covers (D15a re-check, D15a-2).
   */
  readonly leaseNow: (board: ClaimedBoard) => Date;
  /**
   * D15c: the boards this wave admitted as a SLICE (a never-fetched index-then-detail board started with the time that is left), each with the instant its slice ends on the injected clock.
   * The adapter's `timeLeftMs` is capped by it, so the board stops politely (`details_deferred`) there. Absent or no entry: no slice, the lease and the shard budget decide as before.
   */
  readonly sliceEndsAt?: ReadonlyMap<number, Date>;
}

/** The leases a run still owes back. A token leaves the ledger only when its release is confirmed. */
export interface LeaseLedger {
  /** A wave's claim enters the ledger (D15b): every claimed token stays pending until its release is confirmed. */
  add(boards: readonly ClaimedBoard[]): void;
  /**
   * The board needs no more of this run (D15b). In HOLD mode (the shard's) the lease is kept until the final cleanup releases it with the others, so a board this run could not
   * commit (skipped, failed, dropped, stale, already applied) is not claimed AGAIN by the next wave of the same run; otherwise `releaseLease` by token: true when it ran (the lease is
   * cleared, or was not ours any more: both confirm), false when it threw (the token stays pending).
   */
  release(board: ClaimedBoard): Promise<boolean>;
  /** The commit released it in its own transaction. */
  committed(board: ClaimedBoard): void;
  pending(): ClaimedBoard[];
  /** Final cleanup: `releaseRunLeases` for every pending token (budget-exempt); what is still pending afterwards is returned. */
  cleanup(runId: string): Promise<ClaimedBoard[]>;
}

/** A skip is a board this build cannot fetch; a drop is a board the run could not fetch IN TIME (the lease or the shard budget): unfetched and uncommitted. */
export const SKIP_REASONS = ['no_adapter'] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];
export const DROP_REASONS = ['lease_too_short', 'lease_deadline', 'shard_budget', 'shard_aborted'] as const;
export type DropReason = (typeof DROP_REASONS)[number];

export interface SweepReport {
  readonly boardId: number;
  readonly version: string;
  readonly role: 'active' | 'candidate';
  /** Postings processed (the sweep's `seen`). */
  readonly swept: number;
  /** Rows written: classified + pending + negative. */
  readonly written: number;
  /** Postings of the board still without a current row of this version; null when the sweep threw or was busy. */
  readonly uncoveredAfter: number | null;
  readonly skippedLocked: number;
  /** The scoped advisory lock was held by another sweep: nothing was swept and the answer is UNKNOWN (never folded into a covered board). */
  readonly busy: boolean;
  /** The shard budget ended the sweep between batches. */
  readonly deadlineReached: boolean;
  /** The sweep threw (a short sanitized message); the connection was not reused. */
  readonly failed: string | null;
}

export interface ClassificationReport {
  readonly sweeps: readonly SweepReport[];
  /** Postings that a sweep of the ACTIVE version left without a current row (invisible until a later sweep covers them). */
  readonly activeUncovered: number;
  /** The active label has no mapper in this build (the bootstrap label, or rules older than the code): nothing could be written for it. */
  readonly activeUnmapped: boolean;
  /** Sweeps that threw. */
  readonly failed: number;
  /** Staged candidate labels beyond the sweep cap: not kept current by this run (the activation gate's `incomplete_coverage` is their safety). */
  readonly candidatesSkipped: readonly string[];
}

export interface ClusterReport {
  readonly recomputed: boolean;
  readonly deferred: number;
  readonly failed: boolean;
  /** No recompute was needed (an observation that changed no posting, and no marker). */
  readonly skipped: boolean;
}

export interface ReopenedEvent {
  readonly boardId: number;
  readonly externalId: string;
  readonly previous: 'missing' | 'closed';
  readonly awayMs: number;
}

export interface LifecycleCounts {
  readonly inserted: number;
  readonly updated: number;
  readonly opened: number;
  readonly missing: number;
  readonly closed: number;
  readonly reopened: number;
}

/** A LATER phase of a board whose observation committed went wrong or was not finished: a debt, never a second terminal state of the board (D15a-9). */
export interface PhaseIssue {
  readonly phase: 'classification' | 'clusters' | 'post_commit';
  readonly kind: 'sweep_busy' | 'sweep_incomplete' | 'sweep_failed' | 'cluster_failed' | 'cluster_deferred' | 'budget_spent' | 'post_commit_failed';
  readonly version?: string;
  readonly message?: string;
}

export interface BoardPark {
  readonly reason: 'retry_after_beyond_limit' | 'candidate_retries_exhausted';
  readonly until: string | null;
}

export interface BoardReport {
  readonly boardId: number;
  /** ONE terminal state per claimed board (D15a-9). */
  readonly status: 'committed' | 'already_applied' | 'stale_lease' | 'skipped' | 'failed' | 'dropped';
  readonly skipReason?: SkipReason;
  readonly dropReason?: DropReason;
  /** A short, URL-free kind of a failed board: `adapter_threw`, `unchanged_mismatch`, `board_threw`. */
  readonly failedKind?: string;
  readonly message?: string;
  readonly outcome?: FetchOutcome;
  readonly reason?: Reason;
  readonly lifecycle: LifecycleCounts;
  readonly reopened: readonly ReopenedEvent[];
  readonly requests: number;
  readonly bytes: number;
  readonly rateLimited: number;
  readonly robotsBlocked: number;
  readonly classification: ClassificationReport | null;
  readonly clusters: ClusterReport | null;
  readonly phaseIssues: readonly PhaseIssue[];
  /** The board's own park (a Retry-After beyond the limit, or candidate retries exhausted), in its summary entry (D15a-7). */
  readonly park: BoardPark | null;
  /** D27b: the fleet guard held this board's definitive not-found observation (it did NOT become `gone`); the source it belongs to. */
  readonly fleetHeld?: { readonly source: string };
  /**
   * D27d: set when the board's observation was a capped run (`failed` / `details_deferred`): `added` is the postings this run NEWLY completed (no stored, complete detail before it: above 0 the board is CONVERGING, it made progress; 0 it is STALLED, however many details it fetched again),
   * `owed` the details still owed after the run, and `owedIsFloor` that `owed` is only a floor (the list did not finish: the real number is not known).
   */
  readonly deferred?: { readonly added: number; readonly owed: number; readonly owedIsFloor: boolean };
  /** The host parks this board's feed requests and its observation caused (the guard's and the classifier's), host name only. */
  readonly parks: readonly ParkRecord[];
}

/** One wave of a run (D15b): how many boards it claimed, how long the planner estimated the pool would take on them and how long it did (the injected clock). */
export interface WaveReport {
  readonly claimed: number;
  readonly estimatedMs: number;
  readonly actualMs: number;
}

export interface RunSummary {
  readonly runId: string;
  readonly shard: { readonly index: number; readonly count: number };
  readonly startedAt: string;
  readonly finishedAt: string;
  /**
   * The wall time of the run on the injected clock. The shard budget bounds DISPATCH and the post-commit phases; this number may exceed the budget only by the
   * cleanup release of leases and the one DB statement in flight (D15a-8).
   */
  readonly budgetUsedMs: number;
  /** `claimed = committed + alreadyApplied + staleLease + skipped.length + failed.length + dropped.length`: ONE terminal state per board (D15a-9). */
  readonly claimed: number;
  readonly committed: number;
  readonly alreadyApplied: number;
  readonly staleLease: number;
  /** A board this build cannot fetch (no adapter for its ats). */
  readonly skipped: readonly { readonly boardId: number; readonly reason: string }[];
  /** A board the run could not fetch in time (the lease, the shard budget, an abort): unfetched and uncommitted, its lease released. */
  readonly dropped: readonly { readonly boardId: number; readonly reason: string }[];
  /** A board whose own processing failed before a commit (an adapter that threw, an unchanged mismatch that persisted, a throw out of the board). */
  readonly failed: readonly { readonly boardId: number; readonly kind: string; readonly message: string }[];
  /**
   * How many committed boards ended in each outcome. A capped run that made progress (`failed` / `details_deferred` with postings newly completed: a board that is CONVERGING) is NOT counted here (D27d): it is not a failure,
   * it is on `convergence`. A capped run that added nothing (STALLED) stays in `failed`.
   */
  readonly outcomes: Readonly<Record<string, number>>;
  /**
   * D27d: the boards that need more than one run (a big tenant whose details are fetched a slice at a time). `converging` is the boards that ended `details_deferred` WITH progress and the postings they newly completed this run
   * (the board is invisible until its last slice, and none of this is an outage); `stalled` the boards that ended `details_deferred` with NOTHING newly completed (no progress this run: a run that fetched the same details again is stalled), each with the details still owed
   * (null: not known, the list did not finish); `neverFits` the never-fetched boards whose minimum slice is longer than a whole shard budget, so the slice rule can never admit them (`SLICE_NEVER_FITS`).
   */
  readonly convergence: {
    readonly converging: { readonly boards: number; readonly added: number };
    readonly stalled: readonly { readonly boardId: number; readonly owed: number | null }[];
    readonly neverFits: readonly { readonly boardId: number; readonly requiredMs: number; readonly reason: string }[];
  };
  readonly lifecycle: LifecycleCounts;
  /** AC-F4: every reopening of the run is logged up to `REOPENED_LISTED_MAX`; `total` is the full count and `truncated` says the log is cut. */
  readonly reopened: { readonly total: number; readonly logged: number; readonly truncated: boolean; readonly events: readonly ReopenedEvent[] };
  readonly classification: {
    readonly swept: number;
    readonly written: number;
    /** Postings still without a current row after the sweeps that gave an answer; a busy or failed sweep is NOT in it (see the lists below). */
    readonly uncoveredAfter: number;
    readonly skippedLocked: number;
    readonly failed: number;
    readonly busy: number;
    readonly activeUnmapped: boolean;
    /** Boards repaired by the detection drain (they had a gap and were not necessarily due). */
    readonly drainedBoards: number;
  };
  readonly sweepBusy: readonly { readonly boardId: number; readonly version: string }[];
  readonly sweepIncomplete: readonly { readonly boardId: number; readonly version: string; readonly uncoveredAfter: number | null; readonly skippedLocked: number; readonly deadlineReached: boolean }[];
  readonly sweepFailed: readonly { readonly boardId: number; readonly version: string; readonly message: string }[];
  /** Staged candidate labels the run could not keep current (beyond the sweep cap). */
  readonly candidatesSkipped: readonly string[];
  /** The later phases of committed boards that went wrong or were not finished: debts, each repaired by a later run (never a second terminal state). */
  readonly phaseIssues: readonly { readonly boardId: number; readonly phase: string; readonly kind: string; readonly version?: string; readonly message?: string }[];
  /** Boards whose post-commit phases did not start because the shard budget was spent. */
  readonly phasesDeferred: readonly number[];
  readonly clusters: { readonly recomputed: number; readonly deferred: number; readonly failed: number; readonly drained: number };
  readonly requests: number;
  readonly robotsRequests: number;
  readonly bytes: number;
  /** Every 429 the guard saw, a robots.txt one included. */
  readonly rateLimited: number;
  readonly robotsBlocked: number;
  /** Hosts parked during the run, host name only: the guard's park and the classifier's longer decision, the feed's and the robots'. */
  readonly parked: readonly { readonly host: string; readonly until: string; readonly source: 'feed' | 'robots' }[];
  /** Boards parked by their own observation (a Retry-After beyond the limit; candidate retries exhausted). */
  readonly parkedBoards: readonly { readonly boardId: number; readonly reason: string; readonly until: string | null }[];
  /**
   * D27b, the fleet guard: boards whose definitive not-found observation was HELD (the board did not become `gone`) because a quarter of their source (at least three boards) answered not-found
   * too. `total` is the counter; `sources` names each source and how many of its boards were held in this run (a vendor that moved its API path shows here as one source with many boards).
   */
  readonly fleetHeld: { readonly total: number; readonly sources: Readonly<Record<string, number>> };
  /** Boards whose lease could not be released even by the final cleanup: the lease expires by itself (30 minutes) and the board is claimable again then. */
  readonly leasesUnreleased: readonly number[];
  readonly versions: { readonly active: string; readonly candidates: readonly string[] };
  /** The waves of the run, in order (D15b): `claimed` of all of them adds up to the run's `claimed`. */
  readonly waves: readonly WaveReport[];
  /**
   * What the run leaves due, counted after the final lease cleanup in one read-only statement (D15b): the boards of THIS shard that are due, and those more than 8 h overdue. Counts
   * only, no board names. `null` when the statement failed: never a guess.
   */
  readonly carryOver: CarryOver | null;
}
