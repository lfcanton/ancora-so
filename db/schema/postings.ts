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
    /** Internal only, never shown, deleted when the posting closes (§3). */
    descExcerpt: text('desc_excerpt'),
    descHash: text('desc_hash'),
    atsPostedAt: timestamp('ats_posted_at', { withTimezone: true }),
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
    check('postings_input_hash_check', sql`${t.inputHash} ~ '^[0-9a-f]{64}$'`),
  ],
);
