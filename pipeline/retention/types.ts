import type { ClaimPolicy } from '../claim/policy.ts';

/** What the purge needs of a connection: ONE session (a pg `Client`, or a client checked out of a pool), never a pool, because a batch is one transaction. */
export interface PurgeClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export interface BatchProgress {
  readonly rule: string;
  /** 1-based number of the batch that just COMMITTED. */
  readonly batch: number;
  readonly count: number;
}

export interface PurgeOptions {
  readonly client: PurgeClient;
  /** The clock of every age: tests control it, the purge never reads `jb_as_of()` and never the database's `now()`. */
  readonly now: () => Date;
  readonly batchSize?: number;
  readonly maxBatches?: number;
  /** Windows attempted per rule per run, productive or not (default `DEFAULT_MAX_ATTEMPTS`). */
  readonly maxAttempts?: number;
  readonly lockTimeoutMs?: number;
  readonly statementTimeoutMs?: number;
  /** Total budget of `runPurge` in timer milliseconds; checked BETWEEN batches (a lock is never held across it). Absent: no budget. */
  readonly budgetMs?: number;
  /** Absolute timer reading after which no batch starts (set by `runPurge` from `budgetMs`; a caller of one rule may pass it). */
  readonly deadlineAt?: number;
  /** A monotonic millisecond clock for durations and the budget. Default `performance.now`. */
  readonly timer?: () => number;
  /** Checked between batches. */
  readonly signal?: AbortSignal;
  /** Called after each COMMITTED batch (progress, and the seam tests use to interleave or interrupt). A throw ends the rule with an error; the committed batches stay. */
  readonly onBatch?: (progress: BatchProgress) => void | Promise<void>;
  /** Test seam: called inside a closed-posting batch, after the rows are locked and before the DELETE. */
  readonly beforeDelete?: () => void | Promise<void>;
  /** The claim policy in force: it fixes the replay window. Default `DEFAULT_CLAIM_POLICY`. */
  readonly claimPolicy?: Pick<ClaimPolicy, 'pollReuseWindowMs' | 'leaseMs'>;
}

/** Why a rule stopped before it drained: it is still owed (`remaining`) and the next run continues. */
export type StopReason = 'maxBatches' | 'maxAttempts' | 'deadline' | 'aborted' | 'busy';

/** Counts only: no id, no hash, no URL. */
export interface RuleResult {
  /** Rows deleted (delete rules). */
  readonly deleted?: number;
  /** Rows whose `ip_hash` was set to NULL (hash rules). */
  readonly nulled?: number;
  readonly batches: number;
  readonly durationMs: number;
  /** Rows still owed after the run (capped at `REMAINING_CAP`); absent when it could not be counted. */
  readonly remaining?: number;
  readonly remainingCapped?: true;
  readonly stopped?: StopReason;
  /** `closed_postings` only: boards whose postings were left for the next run because a commit holds the board row, the board has a live lease, or its rows were locked (D19-1). */
  readonly skippedBoards?: number;
  /** The rule ended with an error (SQLSTATE or error name); the committed batches stay. */
  readonly error?: { readonly code: string };
}

/** One table's size, as the planner and the file system know it: no scan. */
export interface TableGrowth {
  /** `pg_class.reltuples` (ESTIMATED: the last vacuum or analyze); null when the table was never analyzed. */
  readonly estimatedRows: number | null;
  /** `pg_total_relation_size` (heap, TOAST and indexes), exact and O(1). */
  readonly bytes: number;
}

/**
 * D19 (f), (h): the growth of the tables the purge does NOT purge, from the catalog only (no table is scanned). Names only the tables; no host, no id.
 * `robotsCacheHosts` is the one bounded count: `robots_cache` has one row per host, so its row count is its host count, read with a `LIMIT` of `GROWTH_HOST_CAP`.
 */
export interface GrowthReport {
  readonly estimated: true;
  readonly tables: Readonly<Record<string, TableGrowth>>;
  readonly robotsCacheHosts: { readonly count: number; readonly capped: boolean };
}

export interface PurgeSummary {
  readonly startedAt: string;
  readonly finishedAt: string;
  /** Set (and the rules empty, nothing touched) when another purge holds the purge lock. */
  readonly skipped?: 'already_running';
  readonly rules: Record<string, RuleResult>;
  /** 'skipped': the budget was spent before the telemetry ran. */
  readonly growth: GrowthReport | 'skipped' | null;
  readonly errors: { readonly rule: string; readonly code: string }[];
}
