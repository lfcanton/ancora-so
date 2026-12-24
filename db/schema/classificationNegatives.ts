import { sql } from 'drizzle-orm';
import { bigint, check, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { postings } from './postings.ts';

/**
 * The negative marker of a rules sweep (row D10c, migration 0009; contract C6 amendment bg). A posting the rules read as
 * `out_of_scope` writes NO `classifications` row (it would be a row that can never be visible, and the model never sees it);
 * this table records that the sweep of `version` SAW the posting and what it saw, so coverage ("every open posting has an answer
 * for this version") can be proved without a row that pretends to be a classification.
 *
 * One row per `(posting_id, version)`; a posting is in AT MOST ONE of `classifications` and this table for a version (the sweep
 * deletes the stale row of the other table in the same batch). `input_hash` is the posting's hash the answer was computed from:
 * an edited posting has a new hash, so its negative is stale exactly like a classification is. `visible_postings` NEVER reads
 * this table: a negative is a statement about visibility only through the absence of a classification row.
 */
export const classificationNegatives = pgTable(
  'classification_negatives',
  {
    postingId: bigint('posting_id', { mode: 'number' })
      .notNull()
      .references(() => postings.id, { onDelete: 'cascade' }),
    /** The rules version label (C6), as in `classifications.version`. */
    version: text('version').notNull(),
    /** The posting's `input_hash` this answer was computed from (C6). */
    inputHash: text('input_hash').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ name: 'classification_negatives_pk', columns: [t.postingId, t.version] }),
    check('classification_negatives_input_hash_check', sql`${t.inputHash} ~ '^[0-9a-f]{64}$'`),
  ],
);
