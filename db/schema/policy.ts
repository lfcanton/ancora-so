import { sql } from 'drizzle-orm';
import { bigint, boolean, check, jsonb, pgSequence, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** Generation numbers `g` of the snapshot contract (C1). */
export const snapshotGeneration = pgSequence('snapshot_generation_seq', { startWith: 1 });

/**
 * The fence of C1: one row, `UPDATE snapshot_pointer SET g, cut_at WHERE cut_at < $cut`.
 * A trigger (migration 0000) makes `cut_at` monotonic even for a writer that skips the WHERE.
 * The migration inserts the row with `g = 0` and `cut_at = '-infinity'`.
 */
export const snapshotPointer = pgTable(
  'snapshot_pointer',
  {
    id: boolean('id').primaryKey().default(true),
    g: bigint('g', { mode: 'number' }).notNull(),
    cutAt: timestamp('cut_at', { withTimezone: true }).notNull(),
  },
  (t) => [check('snapshot_pointer_single_row_check', sql`${t.id}`), check('snapshot_pointer_g_check', sql`${t.g} >= 0`)],
);

/**
 * C6: the one switch behind classification rollouts, and the single source of truth for what is
 * current (D1a-1): a classification is current when `classifications.version` equals this row's
 * `version`. Activation and rollback are one UPDATE of this row; no classification row is
 * rewritten. A single row; the migration inserts it with version `'0'`, so nothing is
 * activated until D10c flips it. `field_policy` holds the
 * per-field policy flags (AC-Q6 rollback and field disable) as `{ field: boolean }`.
 */
export const activePolicyVersion = pgTable(
  'active_policy_version',
  {
    id: boolean('id').primaryKey().default(true),
    version: text('version').notNull(),
    fieldPolicy: jsonb('field_policy').notNull().default(sql`'{}'::jsonb`),
    activatedAt: timestamp('activated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check('active_policy_version_single_row_check', sql`${t.id}`)],
);
