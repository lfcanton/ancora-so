import { sql } from 'drizzle-orm';
import { bigint, check, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { companies } from './companies.ts';
import { inList } from './sql.ts';

/** Why a company's clusters are owed a recompute (row D15a). `pending`: the ingest committed a change and the recompute has not finished; `deferred`: it finished with rows a commit held locked; `failed`: it threw. */
export const CLUSTER_RETRY_REASONS = ['pending', 'deferred', 'failed'] as const;

/**
 * The durable retry marker of the cluster recompute and the memory of which rules built the keys (row D15a, migration 0010; backlog 223e, 232b, 234d).
 * One row per company, written by the ingest runner only (`pipeline/runner/clusters.ts`).
 *
 *  - A recompute of a company runs on its own transaction AFTER the board commit (`recomputeCompanyClusters`), so a crash or a `deferred > 0` result
 *    between the two would leave stale `postings.cluster_key`s with nothing to say so. The runner therefore marks the company (`retry_marked_at`,
 *    `retry_reason`) right after the commit, and clears the mark only when a recompute finished with `deferred = 0` AND nobody re-marked meanwhile
 *    (`retry_marked_at` still equals the instant it read back). The next run of any board of the company, and a bounded drain at the end of each shard,
 *    repeat the recompute of every marked company FIRST.
 *  - `computed_under` is the `FIELD_RULES_VERSION` label of the last COMPLETE recompute (the work mode that clustering compares comes from the fields rules):
 *    a company whose `computed_under` differs from the running label, or that has no row, is also owed a recompute (the "fields version flipped" case).
 *    NULL means "never computed completely".
 * Nothing reads this table in the view or in the web; deleting a company deletes its row.
 */
export const companyClusterState = pgTable(
  'company_cluster_state',
  {
    companyId: bigint('company_id', { mode: 'number' })
      .primaryKey()
      .references(() => companies.id, { onDelete: 'cascade' }),
    /** The fields-rules label of the last recompute that finished with no deferred row; NULL until then. */
    computedUnder: text('computed_under'),
    /** Set while a recompute is owed; NULL when none is. Always set together with `retry_reason`. */
    retryMarkedAt: timestamp('retry_marked_at', { withTimezone: true }),
    retryReason: text('retry_reason'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    index('company_cluster_state_retry_idx').on(t.retryMarkedAt),
    check('company_cluster_state_retry_check', sql`(${t.retryMarkedAt} IS NULL) = (${t.retryReason} IS NULL)`),
    check('company_cluster_state_reason_check', sql`${t.retryReason} IS NULL OR ${inList(t.retryReason, CLUSTER_RETRY_REASONS)}`),
    check('company_cluster_state_label_check', sql`${t.computedUnder} IS NULL OR ${t.computedUnder} <> ''`),
  ],
);
