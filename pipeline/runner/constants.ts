/**
 * Every number of the runner (row D15a) is a named constant here, in data: no literal is buried in a function. A deploy that needs another value passes
 * `RunnerOptions` (`types.ts`), validated in ONE place (`options.ts`); these are the defaults and the limits.
 */
const MINUTE = 60_000;

/** Boards processed at once by one shard (the per-host permits already bound the load per host: this only bounds the connections and the memory). */
export const DEFAULT_WORKERS = 4;
export const MAX_WORKERS = 16;

/** AC-P7: each ingest shard finishes within 15 minutes. At the budget no new board starts and a running fetch is aborted through its signal. */
export const SHARD_BUDGET_MS = 15 * MINUTE;
export const MAX_SHARD_BUDGET_MS = 60 * MINUTE;

/**
 * The dispatch deadline (C3, D6-5): a board is fetched only when at least this much of its lease is left when the fetch would start; otherwise it is dropped
 * unfetched and its lease is released. `claimBoards` already refuses a board with less than its own `minRemainingLeaseMs` (60 s) at the claim, so this guards the time
 * a board spent waiting in the shard's queue.
 */
export const MIN_FETCH_WINDOW_MS = 2 * MINUTE;

/**
 * A request is sent only when `now + requestBudgetMs` still fits before the lease deadline (the lease end minus `commitMarginMs`): the request's own time budget, the
 * guard's 20 s timeout (`DEFAULT_ETIQUETTE.requestTimeoutMs`). Checked immediately BEFORE each dispatch, after the permit is held (D15a-2).
 */
export const REQUEST_BUDGET_MS = 20_000;

/** D15c-1: how long a request already in flight at the end of a slice may run on (the adapters' own polite-stop margin, `DETAIL_TIME_MARGIN_MS`: a test pins the equality). */
export const SLICE_GRACE_MS = 20_000;

/** The longest a post-commit lock wait (`lock_timeout`) may last, however much budget is left (D15a-8): a company lock, a table lock of a sweep batch. */
export const MAX_LOCK_WAIT_MS = 5_000;

/** At most this many boards per shard are repaired by the classification detection drain (D15a-4), at the start and again at the end. */
export const CLASSIFICATION_DRAIN_LIMIT = 25;

/** The fetch is aborted this long BEFORE the lease ends, so the commit that records the abort still holds a valid lease. */
export const COMMIT_MARGIN_MS = 30_000;

/** An `UnchangedMismatchError` is retried this many times with a freshly loaded `known` map (backlog 196), then reported as a failed board. */
export const UNCHANGED_RETRIES = 1;

/** At most this many staged candidate versions are kept current per board (each costs one scoped sweep per board per run); the rest are reported, not swept. */
export const MAX_CANDIDATE_VERSIONS = 3;

/** At the end of a shard, at most this many companies that are owed a cluster recompute (a marker, or keys built by older rules) are repaired, shard by company id. */
export const CLUSTER_DRAIN_LIMIT = 25;

/** The longest text of an error message that reaches a summary. */
export const ERROR_TEXT_MAX = 200;

/** The most reopened postings a summary lists by name (AC-F4: the log holds every event up to this cap; `reopened.total` is always the full count and `truncated` says when the log is cut). */
export const REOPENED_LISTED_MAX = 5000;

/** The longest `RUN_ID` (it becomes `boards.lease_owner` and `fetches.run_id`; the claim refuses a longer one). */
export const MAX_RUN_ID_LENGTH_CHARS = 200;

/** The most waves one run claims (D15b): each wave claims at least one board and a board claimed by this run is not claimed again by it, so this is only the last guard. `cost/constants.ts` names the same number for the planner. */
export const DEFAULT_MAX_WAVES = 50;
export const MAX_WAVES_LIMIT = 1000;
