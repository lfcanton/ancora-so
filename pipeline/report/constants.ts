/** Constants of the weekly report (row D20). Pure: no I/O. Every window is ELAPSED time (hours of milliseconds), never a calendar interval (the D14a and D19 lesson). */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
export const WEEK_MS = 7 * DAY_MS;

/** Report format version (the JSON shape). */
export const REPORT_VERSION = 1;

/** The kinds of `counters` the report reads (architecture §6). Other kinds (`spend`, written by the spend guard) are never engagement. */
export const COUNTER_KINDS = ['view', 'click', 'alert'] as const;
export type CounterKind = (typeof COUNTER_KINDS)[number];

/** The monthly views window of "cost per view": the 30 complete UTC days before the day of `now`. */
export const MONTH_DAYS = 30;

/** An uncertain hold is listed once it is older than this (the guard's own stale-sent window, `STALE_SENT_MS`: a test pins the two equal). */
export const HOLD_MIN_AGE_MS = HOUR_MS;

/** A source without a healthy fetch in this long, while it has active boards, needs a human. */
export const SOURCE_SILENCE_MS = DAY_MS;

/** AC-P5: a board unreachable for more than this is listed; for more than the long window it needs a human. */
export const UNREACHABLE_MS = DAY_MS;
export const UNREACHABLE_LONG_MS = WEEK_MS;

/** Lists in the report are bounded; the totals beside them are exact. */
export const LIST_CAP = 25;
export const BIGGEST_TABLES = 10;

/** Neon free plan storage (architecture §1): the size the database is compared with. */
export const DB_SIZE_LIMIT_BYTES = 1_073_741_824;

/** Report sections, each run under its own savepoint (`pipeline/report/load.ts`): engagement, boards, fetches, postings, money, retention, policy. A test pins the number against the loader. */
export const REPORT_SECTIONS = 7;
/**
 * Statements of the loader on the HEALTHY path, the most it can run whatever the data (row D27c): the transaction (BEGIN and the closing ROLLBACK), a SAVEPOINT and a RELEASE per section, and the 25 queries of
 * the sections, the statement that counts the open postings of switched-off sources included (it only runs when a source is off). Pinned by a test: a new statement is a deliberate change of this number.
 */
export const HEALTHY_STATEMENTS = 41;
/**
 * The most statements the loader may run when sections FAIL: a section that fails runs `ROLLBACK TO SAVEPOINT` before its `RELEASE`, one more statement than a healthy one. The worst case is every section failing
 * at its last statement (the statement that failed counts as run), so the limit is the healthy path plus one per section (row D27c: it was 40, and a section failing at its last statement made 41).
 */
export const MAX_STATEMENTS = HEALTHY_STATEMENTS + REPORT_SECTIONS;

/** The tiers of a board, in lifecycle order (architecture §4.1). Matches `BOARD_TIERS` in `db/schema/boards.ts` (a test pins it). */
export const TIERS = ['candidate', 'watching', 'active', 'dormant', 'gone'] as const;
export const OUTCOMES = ['healthy', 'suspect', 'failed', 'not_found'] as const;
export const SPEND_KINDS = ['core', 'optional', 'eval'] as const;

/**
 * Row D27b, the fleet guard (`pipeline/scheduling/fleetGuard.ts`). The report package imports nothing of another package, so the two numbers it reads are copied here and a test pins them equal
 * to the guard's own: the marker the commit writes at the start of a held fetch row's `error`, and how long a hold lasts from the first not-found sighting.
 */
export const FLEET_HOLD_AUDIT_PREFIX = 'fleet_guard_hold:';
export const FLEET_HOLD_MAX_MS = 7 * DAY_MS;

/**
 * Row D27d, converging boards. A big board whose details are fetched a slice at a time ends each run as `failed` / `details_deferred` until its last slice. The commit writes that run's fetch row with an `error` that starts
 * with the classifier's marker (`DETAILS_DEFERRED_MARKER`, `pipeline/core/classifyFetch.ts`) and a fixed grammar: `details_deferred added=A owed=N stored=K` (`A` the postings the run newly completed, `N` ends in `+` when it is only a floor, `K` the postings kept as presence only). The report package imports
 * nothing of another package, so the marker and the grammar are copied here and a test pins them against the classifier's own text.
 */
export const DETAILS_DEFERRED_MARKER = 'details_deferred';
export const DETAILS_DEFERRED_GRAMMAR = '^details_deferred added=([0-9]+) owed=([0-9]+)(\\+?) stored=([0-9]+)';
/** A board is CONVERGING when its last healthy fetch is older than a capped run of this window (the runs of a converging board are 15 minutes apart, so a day holds dozens). */
export const CONVERGING_WINDOW_MS = DAY_MS;
/** A converging board is STALLED (it needs a human) when it had at least this many capped runs in the window and its LATEST TWO both made no progress (see `CONVERGING_SQL`: progress is the board getting closer to complete, not details fetched). One run with nothing added, or a single zero run after progress, is a busy shard, not a stall (backlog 257 j). */
export const STALLED_MIN_RUNS = 2;

// ---------------------------------------------------------------------------------------------------------------------------------------
// The Blob publication lines (row D14b-4, AC-PUB-22): copies of the publisher's constants (the report imports nothing of `pipeline/publish`; `publication.test.ts` pins each equal to its source).
// ---------------------------------------------------------------------------------------------------------------------------------------
/** The governor's lines (`pipeline/publish/governor.ts`): alert, degrade (cadence 4 h, the sweep and the audit paused), hard cap. */
export const BLOB_LINES = Object.freeze({ alert: 1_200, degrade: 1_450, hardCap: 1_600 });
/** The governor's rolling window (a test pins it equal to the ledger's own: the report imports nothing of `pipeline/publish`). */
export const BLOB_WINDOW_MS = 31 * DAY_MS;
/** The advanced operations Vercel Blob Hobby allows a month (research 1c). */
export const BLOB_ADVANCED_ALLOWANCE = 2_000;
/** The simple operations (cache misses) it allows a day: 10,000 a month (research 1b). */
export const BLOB_SIMPLE_PER_DAY = 322;
export const NO_BLOB_CALLS = 'no Blob call is recorded yet: nothing was published through the ledger (D14b)';
export const NO_BLOBS = 'no Blob file is recorded in the ledger yet (D14b)';
export const NO_BLOBGET = 'no drained blobget counters yet (D16)';
export const NO_GENERATIONS = 'no generation is recorded in the ledger yet (D14b)';
export const SKIPPED_NOT_RECORDED = 'a run that stops before its intent writes nothing to Postgres; the last attempt is only in Redis (snapshot:attempt), which the probe reads (D21)';
export const DEGRADED_NOT_RECORDED = 'the degraded cadence is decided per run and is not recorded in Postgres; only whether the window is over the line NOW is known';
export const MONTHLY_CHECKLIST = 'Once a month, compare the window above with the Vercel usage page (a human step: Vercel has no usage API).';

