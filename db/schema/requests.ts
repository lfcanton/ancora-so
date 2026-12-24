import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  date,
  index,
  pgTable,
  primaryKey,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import { fetches } from './boards.ts';
import { postings } from './postings.ts';
import { inList } from './sql.ts';

export const RECHECK_STATUSES = ['pending', 'concluded'] as const;

/**
 * Report-closed requests, drained from Redis (C3, W7). A request stays `pending` until a
 * conclusive observation of its board (healthy, or an accepted suspect); `ip_hash` is
 * nulled after 7 days (AC-P9).
 */
export const recheckRequests = pgTable(
  'recheck_requests',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    postingId: bigint('posting_id', { mode: 'number' })
      .notNull()
      .references(() => postings.id, { onDelete: 'cascade' }),
    status: text('status').notNull().default('pending'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull().defaultNow(),
    concludedAt: timestamp('concluded_at', { withTimezone: true }),
    /** The conclusive fetch; set null when that fetch is purged after 30 days. */
    concludedFetchId: bigint('concluded_fetch_id', { mode: 'number' }).references(() => fetches.id, {
      onDelete: 'set null',
    }),
    /** Salted IP hash, 16 hex characters (lib/requests/ipHash.ts). */
    ipHash: text('ip_hash'),
  },
  (t) => [
    index('recheck_requests_posting_id_requested_at_idx').on(t.postingId, t.requestedAt),
    index('recheck_requests_pending_idx')
      .on(t.postingId)
      .where(sql`${t.status} = 'pending'`),
    // Deleting a fetch (D19) sets this column NULL on the requests that name it: without an index every deleted fetch would scan the table.
    index('recheck_requests_concluded_fetch_id_idx')
      .on(t.concludedFetchId)
      .where(sql`${t.concludedFetchId} IS NOT NULL`),
    index('recheck_requests_ip_hash_idx')
      .on(t.requestedAt)
      .where(sql`${t.ipHash} IS NOT NULL`),
    check('recheck_requests_status_check', inList(t.status, RECHECK_STATUSES)),
    check('recheck_requests_concluded_check', sql`(${t.status} = 'concluded') = (${t.concludedAt} IS NOT NULL)`),
    check('recheck_requests_ip_hash_check', sql`${t.ipHash} IS NULL OR ${t.ipHash} ~ '^[0-9a-f]{16}$'`),
  ],
);

/** Company suggestions (W7, AC-C2): stored with status `new`; kept until handled. */
export const suggestions = pgTable(
  'suggestions',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    name: text('name').notNull(),
    /** Normalised (https, no credentials); a duplicate answers "sent" without a new row. */
    careersUrl: text('careers_url').notNull().unique('suggestions_careers_url_uq'),
    note: text('note'),
    status: text('status').notNull().default('new'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    ipHash: text('ip_hash'),
  },
  (t) => [
    index('suggestions_ip_hash_idx')
      .on(t.createdAt)
      .where(sql`${t.ipHash} IS NOT NULL`),
    check('suggestions_name_check', sql`char_length(${t.name}) BETWEEN 2 AND 120`),
    check('suggestions_note_check', sql`${t.note} IS NULL OR char_length(${t.note}) <= 500`),
    check('suggestions_ip_hash_check', sql`${t.ipHash} IS NULL OR ${t.ipHash} ~ '^[0-9a-f]{16}$'`),
  ],
);

/** Metric counters drained from Redis (architecture §6); keys are validated upstream. */
export const counters = pgTable(
  'counters',
  {
    day: date('day', { mode: 'string' }).notNull(),
    kind: text('kind').notNull(),
    key: text('key').notNull(),
    n: bigint('n', { mode: 'number' }).notNull().default(0),
  },
  (t) => [
    primaryKey({ name: 'counters_pk', columns: [t.day, t.kind, t.key] }),
    check('counters_n_check', sql`${t.n} >= 0`),
  ],
);

/** Redis drain idempotency (C3): the insert is guarded by the unique `batch_id`. */
export const drainedBatches = pgTable('drained_batches', {
  batchId: text('batch_id').primaryKey(),
  drainedAt: timestamp('drained_at', { withTimezone: true }).notNull().defaultNow(),
});
