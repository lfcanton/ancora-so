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

/** Statements the loader may run for one report, whatever the data: pinned by a test (sections x savepoint pair + their queries + the transaction). */
export const MAX_STATEMENTS = 40;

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
