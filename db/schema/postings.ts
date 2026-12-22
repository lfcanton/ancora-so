import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  index,
  integer,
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
    /** Internal only, never shown, deleted when the posting closes (§3). */
    descExcerpt: text('desc_excerpt'),
    descHash: text('desc_hash'),
    atsPostedAt: timestamp('ats_posted_at', { withTimezone: true }),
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
    check('postings_team_raw_check', sql`${t.teamRaw} IS NULL OR char_length(${t.teamRaw}) <= ${sql.raw(String(TEAM_RAW_MAX))}`),
    check('postings_input_hash_check', sql`${t.inputHash} ~ '^[0-9a-f]{64}$'`),
  ],
);
