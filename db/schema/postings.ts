import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';
import { boards } from './boards.ts';
import { inList } from './sql.ts';

/** Posting lifecycle (architecture §4.2). Classification is a separate dimension. */
export const LIFECYCLES = ['open', 'missing', 'closed'] as const;

/** `ats_revision` is the feed's own change stamp, verbatim; at most this long (D7a). */
export const ATS_REVISION_MAX = 256;

/**
 * A stamp that is empty or only whitespace, as a Postgres regular expression (written with the
 * regex's own escapes, so no non-ASCII character sits in this file). The set is exactly what JS
 * `trim()` removes (the core's `nonBlank`): tab, line feed, vertical tab, form feed, carriage return,
 * space, U+00A0, U+1680, U+2000 to U+200A, U+2028, U+2029, U+202F, U+205F, U+3000 and U+FEFF.
 * `btrim` would only strip the ASCII space, and `[[:space:]]` depends on the database locale, so
 * neither agrees with the core. `db/migrations.db.test.ts` proves this set equal to `trim()` over the
 * whole BMP, and that the migration file and the snapshot carry the same text.
 */
export const ATS_REVISION_BLANK_PATTERN = '^[\\t\\n\\v\\f\\r \\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff]*$';

/** `team_raw` is the feed's team text, at most this long (D8a, backlog 167). */
export const TEAM_RAW_MAX = 500;

/**
 * `requisition_id` is the feed's requisition id (C4), at most this long. It is the core's own limit
 * (`LIMITS.requisitionId`, `pipeline/core/rawPosting.ts`, proved equal in `db/migrations.db.test.ts`): the database
 * must never be stricter than the core, because a posting the core accepts and the table refuses would roll
 * back the whole board's commit (D9a, ambiguity 1: the brief said 200, the core says 256).
 */
export const REQUISITION_ID_MAX = 256;

/** `locations_raw` holds at most this many entries: the core's `LIMITS.locations` (`pipeline/core/rawPosting.ts`). */
export const LOCATIONS_RAW_MAX = 100;

/**
 * `ats_posted_raw` is the feed's own relative posted-date text ("Posted 30+ Days Ago"), at most this long: the core's `LIMITS.postedRaw`
 * (`pipeline/core/rawPosting.ts`; the table must never be stricter than the core, D9a).
 */
export const ATS_POSTED_RAW_MAX = 200;

/** `desc_excerpt` holds the first 8,000 characters only (architecture §3). */
export const DESC_EXCERPT_MAX = 8000;

export const postings = pgTable(
  'postings',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    boardId: bigint('board_id', { mode: 'number' })
      .notNull()
      .references(() => boards.id, { onDelete: 'cascade' }),
    /** Unique per board; postings are upserted by (board_id, external_id) (§4.4). */
    externalId: text('external_id').notNull(),
    url: text('url').notNull(),
    applyUrl: text('apply_url'),
    titleRaw: text('title_raw').notNull(),
    locationRaw: text('location_raw'),
    workplaceRaw: text('workplace_raw'),
    employmentTypeRaw: text('employment_type_raw'),
    salaryRaw: text('salary_raw'),
    /** Adapters fill it for every ATS; part of `input_hash` (research-marketing §5.6). */
    departmentRaw: text('department_raw'),
    /**
     * The feed's team text (Lever `categories.team`), verbatim; null when the feed has none. Part of
     * `input_hash` since `INPUT_HASH_VERSION` 2 (D8a, backlog 167): marketing rules may read it, so a
     * changed team must reclassify the posting.
     */
    teamRaw: text('team_raw'),
    /**
     * The feed's requisition id, trimmed (C4: a requisition id shown in both feeds is one way two postings may
     * merge); null when the feed has none or it is blank. An identity hint, not a description: a feed that stops
     * sending one writes NULL (D9a, migration 0007). NOT part of `input_hash`.
     */
    requisitionId: text('requisition_id'),
    /**
     * Every listed location, in the feed's order (the facts page lists them in this order and `/out/{id}?loc={n}`
     * indexes into it, C1 and C4), blank entries and exact repeats removed. Empty when the feed lists none; then
     * `location_raw` may still hold the feed's single text. `location_raw` stays the joined text, which
     * `input_hash` covers too. Part of `input_hash` from `INPUT_HASH_VERSION` 3 (D9a-1, migration 0007).
     */
    locationsRaw: text('locations_raw').array().notNull().default(sql`'{}'::text[]`),
    /**
     * The core's structured pay as validated, `{min, max, currency, period}` (each member may be JSON null), or
     * NULL when the feed has none. `salary_raw` stays the feed's text (or a rendering of these numbers). Part of `input_hash` from
     * `INPUT_HASH_VERSION` 3 (D9a-1): a changed amount hides the posting until it is reclassified. Nothing here is a base range inferred from OTE or multi-tier text (backlog 214).
     */
    salary: jsonb('salary'),
    /** Internal only, never shown, deleted when the posting closes (§3). */
    descExcerpt: text('desc_excerpt'),
    descHash: text('desc_hash'),
    atsPostedAt: timestamp('ats_posted_at', { withTimezone: true }),
    /**
     * The feed's OWN posted-date text, verbatim, when it is a relative phrase and not a date (Workday: "Posted Today", "Posted 30+ Days
     * Ago"; migration 0014, D26d, W-AC4), and the instant it was READ (`ats_posted_raw_at`). "Posted Today" is true only at the time it
     * was read, so the two are set together or both NULL (`postings_ats_posted_raw_check`). `ats_posted_at` stays NULL for such a posting:
     * the phrase is never turned into a date. Not part of `input_hash`. A reader may only say "listed as '{text}' when checked N ago".
     */
    atsPostedRaw: text('ats_posted_raw'),
    atsPostedRawAt: timestamp('ats_posted_raw_at', { withTimezone: true }),
    /**
     * The feed's change stamp (Greenhouse `updated_at`, verbatim) of the revision whose content is
     * stored; null when the feed has none or the row predates the column. Not part of `input_hash`.
     * An index-then-detail adapter compares it with the listed stamp to skip the detail of an
     * unchanged posting (D7a, backlog 185); `loadKnownPostings` reads it.
     */
    atsRevision: text('ats_revision'),
    firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    lifecycle: text('lifecycle').notNull().default('open'),
    missCount: integer('miss_count').notNull().default(0),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    /** Hash of the classifier inputs (db/inputHash.ts, C6 as amended with department). */
    inputHash: text('input_hash').notNull(),
    clusterKey: text('cluster_key'),
  },
  (t) => [
    unique('postings_board_id_external_id_uq').on(t.boardId, t.externalId),
    index('postings_board_id_lifecycle_idx').on(t.boardId, t.lifecycle),
    // The purge (D19, AC-P9) deletes closed postings 90 days after `closed_at`, oldest first: only closed rows are in this index.
    index('postings_closed_at_idx')
      .on(t.closedAt)
      .where(sql`${t.lifecycle} = 'closed'`),
    check('postings_lifecycle_check', inList(t.lifecycle, LIFECYCLES)),
    check('postings_miss_count_check', sql`${t.missCount} >= 0`),
    // closed_at is set exactly while the posting is closed (AC-F1, AC-F4).
    check('postings_closed_at_check', sql`(${t.lifecycle} = 'closed') = (${t.closedAt} IS NOT NULL)`),
    // The excerpt is deleted when the posting closes (§3, §4.2, AC-P9).
    check('postings_closed_excerpt_check', sql`${t.lifecycle} <> 'closed' OR ${t.descExcerpt} IS NULL`),
    check(
      'postings_desc_excerpt_length_check',
      sql`${t.descExcerpt} IS NULL OR char_length(${t.descExcerpt}) <= ${sql.raw(String(DESC_EXCERPT_MAX))}`,
    ),
    check(
      'postings_ats_revision_check',
      sql`${t.atsRevision} IS NULL OR (char_length(${t.atsRevision}) <= ${sql.raw(String(ATS_REVISION_MAX))} AND ${t.atsRevision} !~ '${sql.raw(ATS_REVISION_BLANK_PATTERN)}')`,
    ),
    check(
      'postings_ats_posted_raw_check',
      sql`(${t.atsPostedRaw} IS NULL) = (${t.atsPostedRawAt} IS NULL) AND (${t.atsPostedRaw} IS NULL OR (char_length(${t.atsPostedRaw}) BETWEEN 1 AND ${sql.raw(String(ATS_POSTED_RAW_MAX))} AND ${t.atsPostedRaw} !~ '${sql.raw(ATS_REVISION_BLANK_PATTERN)}'))`,
    ),
    check('postings_team_raw_check', sql`${t.teamRaw} IS NULL OR char_length(${t.teamRaw}) <= ${sql.raw(String(TEAM_RAW_MAX))}`),
    check(
      'postings_requisition_id_check',
      sql`${t.requisitionId} IS NULL OR (char_length(${t.requisitionId}) BETWEEN 1 AND ${sql.raw(String(REQUISITION_ID_MAX))} AND ${t.requisitionId} !~ '${sql.raw(ATS_REVISION_BLANK_PATTERN)}')`,
    ),
    // A CHECK cannot run a subquery, so it states what it can: at most 100 entries, no NULL entry and no empty one.
    // An entry of only whitespace is the core's business (`nonBlank` in the validator, `trim` in `normalizePosting`).
    check(
      'postings_locations_raw_check',
      sql`cardinality(${t.locationsRaw}) <= ${sql.raw(String(LOCATIONS_RAW_MAX))} AND array_position(${t.locationsRaw}, NULL) IS NULL AND array_position(${t.locationsRaw}, '') IS NULL`,
    ),
    // CASE, not AND, so that `salary - text[]` is never evaluated on a scalar (it raises instead of failing the check).
    check(
      'postings_salary_check',
      sql`${t.salary} IS NULL OR CASE WHEN jsonb_typeof(${t.salary}) = 'object' THEN (${t.salary} ?& ARRAY['min', 'max', 'currency', 'period'] AND (${t.salary} - ARRAY['min', 'max', 'currency', 'period']) = '{}'::jsonb AND jsonb_typeof(${t.salary} -> 'min') IN ('number', 'null') AND jsonb_typeof(${t.salary} -> 'max') IN ('number', 'null') AND jsonb_typeof(${t.salary} -> 'currency') IN ('string', 'null') AND jsonb_typeof(${t.salary} -> 'period') IN ('string', 'null') AND coalesce((${t.salary} ->> 'currency') ~ '^[A-Z]{3}$', true)) ELSE false END`,
    ),
    check('postings_input_hash_check', sql`${t.inputHash} ~ '^[0-9a-f]{64}$'`),
  ],
);
