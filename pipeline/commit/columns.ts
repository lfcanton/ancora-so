/**
 * The allow-lists between the camel-cased keys of the pure machines and the snake-cased columns
 * of the tables (D5b decision 5, backlog 183 and 184c). SQL is built ONLY from these lists, never
 * from the names of the keys a patch happens to carry, so a key that is not listed here cannot
 * reach a statement. `columns.test.ts` proves the lists are total over the machines' key lists
 * and that every column exists in the Drizzle tables.
 *
 * Pure: no `pg`, no clock. Types are the Postgres array types the set-based statements cast to.
 */
import type { PatchColumnKey as BoardPatchColumnKey } from '../scheduling/types.ts';
import type { PatchColumnKey as PostingPatchColumnKey } from '../lifecycle/types.ts';

/** `boards` columns the tier machine's patch may set. Total over `PATCH_COLUMN_KEYS` of `pipeline/scheduling`. */
export const BOARD_PATCH_COLUMNS = {
  tier: 'tier',
  nextDueAt: 'next_due_at',
  lastFetchAt: 'last_fetch_at',
  lastHealthyFetchAt: 'last_healthy_fetch_at',
  lastJobCount: 'last_job_count',
  consecutiveFailures: 'consecutive_failures',
  notFoundCount: 'not_found_count',
  firstNotFoundAt: 'first_not_found_at',
  lastInScopeSeenAt: 'last_in_scope_seen_at',
  blockedByRobots: 'blocked_by_robots',
  cadenceSeconds: 'cadence_seconds',
} as const satisfies Record<BoardPatchColumnKey, string>;

/** The derived suspect cache (decision 3): written by the commit next to the tier machine's patch, never by the machine. */
export const BOARD_CACHE_COLUMNS = {
  suspectStreak: 'suspect_streak',
  suspectSince: 'suspect_since',
} as const;

export type BoardColumnKey = BoardPatchColumnKey | keyof typeof BOARD_CACHE_COLUMNS;

/** Every key the board UPDATE may set, in the order the statement lists them. */
export const BOARD_COLUMNS: { readonly [K in BoardColumnKey]: string } = { ...BOARD_PATCH_COLUMNS, ...BOARD_CACHE_COLUMNS };
export const BOARD_COLUMN_KEYS = Object.keys(BOARD_COLUMNS) as BoardColumnKey[];

/** The columns of the lifecycle plan's patches. Total over `PATCH_COLUMN_KEYS` of `pipeline/lifecycle`. */
export const POSTING_PATCH_COLUMNS = {
  lifecycle: { column: 'lifecycle', type: 'text' },
  missCount: { column: 'miss_count', type: 'int' },
  closedAt: { column: 'closed_at', type: 'timestamptz' },
  lastSeenAt: { column: 'last_seen_at', type: 'timestamptz' },
} as const satisfies Record<PostingPatchColumnKey, { column: string; type: PgArrayType }>;

export type PgArrayType = 'text' | 'int' | 'timestamptz';

/** The Postgres type of a content column that travels as JSON text and is rebuilt by the statement (`postingWrites.ts`). */
export type PgJsonColumnType = 'text[]' | 'jsonb';

/**
 * The content columns a present, open posting is refreshed from (keys of `NormalizedPosting`, which
 * are also the Drizzle keys of `postings`). The two description columns are separate: they follow
 * `clearDescription` and `descriptionNeeded`, not just the input hash.
 */
export const POSTING_CONTENT_COLUMNS = {
  url: { column: 'url', type: 'text' },
  applyUrl: { column: 'apply_url', type: 'text' },
  titleRaw: { column: 'title_raw', type: 'text' },
  locationRaw: { column: 'location_raw', type: 'text' },
  workplaceRaw: { column: 'workplace_raw', type: 'text' },
  employmentTypeRaw: { column: 'employment_type_raw', type: 'text' },
  salaryRaw: { column: 'salary_raw', type: 'text' },
  departmentRaw: { column: 'department_raw', type: 'text' },
  /** The feed's team text (migration 0006, D8a, backlog 167); part of `input_hash` from hash version 2. */
  teamRaw: { column: 'team_raw', type: 'text' },
  atsPostedAt: { column: 'ats_posted_at', type: 'timestamptz' },
  /**
   * The feed's own RELATIVE posted-date text and the instant it was read (migration 0014, D26d, W-AC4): "Posted Today" is true
   * only at the time it was read, so the two travel and are stored together (a CHECK keeps them both set or both null). Written
   * with the content, never part of `input_hash`, and NOT a reason on their own to rewrite a posting (the text changes every
   * day; a posting is refreshed when its content differs, like every other one).
   */
  atsPostedRaw: { column: 'ats_posted_raw', type: 'text' },
  atsPostedRawAt: { column: 'ats_posted_raw_at', type: 'timestamptz' },
  /**
   * The feed's requisition id, trimmed (migration 0007, D9a; C4). An identity hint outside `input_hash`: like
   * `apply_url` and `ats_posted_at`, a change here with an unchanged hash still triggers a content write.
   */
  requisitionId: { column: 'requisition_id', type: 'text' },
  /**
   * Every listed location in feed order (migration 0007, D9a; C4). Inside `input_hash` from version 3 (`locationsRaw`, D9a-1; `location_raw`, the
   * joined text, is inside it as well). A Postgres `text[]`, carried through the set-based statements as ONE JSON text per row
   * (a nested array cannot travel as an element of `unnest`) and rebuilt IN ORDER by the statement.
   */
  locationsRaw: { column: 'locations_raw', type: 'text', sql: 'text[]' },
  /**
   * The core's structured pay (migration 0007, D9a). Inside `input_hash` from version 3 (`salaryStruct`, D9a-1; `salary_raw` is inside it as well). A Postgres
   * `jsonb`, carried as one JSON text per row (null stays null) and cast by the statement.
   */
  salary: { column: 'salary', type: 'text', sql: 'jsonb' },
  /** The feed's change stamp (D7a, backlog 185). Written with the content, never part of `input_hash`. */
  atsRevision: { column: 'ats_revision', type: 'text' },
  inputHash: { column: 'input_hash', type: 'text' },
} as const satisfies Record<string, { column: string; type: PgArrayType; sql?: PgJsonColumnType }>;

export const POSTING_DESCRIPTION_COLUMNS = {
  descExcerpt: { column: 'desc_excerpt', type: 'text' },
  descHash: { column: 'desc_hash', type: 'text' },
} as const satisfies Record<string, { column: string; type: PgArrayType }>;

export type PostingContentKey = keyof typeof POSTING_CONTENT_COLUMNS;
export type PostingDescriptionKey = keyof typeof POSTING_DESCRIPTION_COLUMNS;

export const POSTING_PATCH_KEYS = Object.keys(POSTING_PATCH_COLUMNS) as PostingPatchColumnKey[];
export const POSTING_CONTENT_KEYS = Object.keys(POSTING_CONTENT_COLUMNS) as PostingContentKey[];
/**
 * The content keys the UPDATE statement assigns under `set_content`. The stamp (`atsRevision`) is NOT
 * among them: it has its own flag (`set_ats_revision`), so a stamp-only change never rewrites a content
 * column (D7a-4: the hash treats NULL and '' alike, so a legacy '' must not be turned into NULL).
 */
export const POSTING_CONTENT_UPDATE_KEYS = POSTING_CONTENT_KEYS.filter((key) => key !== 'atsRevision');

export const POSTING_DESCRIPTION_KEYS = Object.keys(POSTING_DESCRIPTION_COLUMNS) as PostingDescriptionKey[];

/** The `fetches` columns the commit writes (the table's `id` is generated). */
export const FETCH_COLUMNS = {
  boardId: 'board_id',
  pollId: 'poll_id',
  runId: 'run_id',
  startedAt: 'started_at',
  outcome: 'outcome',
  httpStatus: 'http_status',
  jobCount: 'job_count',
  reportedTotal: 'reported_total',
  error: 'error',
} as const;

/** The four outcomes the `fetches_outcome_check` allows; `defer`, `blocked` and `aborted` write no row. */
export const FETCH_ROW_OUTCOMES = ['healthy', 'suspect', 'failed', 'not_found'] as const;
export type FetchRowOutcome = (typeof FETCH_ROW_OUTCOMES)[number];

/** Rows per set-based statement (decision 4). */
export const CHUNK_SIZE = 500;
