import { sql } from 'drizzle-orm';
import { bigint, check, index, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { inList } from './sql.ts';

/** `bootstrap`: the first activation, from the bootstrap pointer `'0'`. `activate`: any later activation. `rollback`: a switch back to a label that was live. */
export const POLICY_ACTIVATION_KINDS = ['bootstrap', 'activate', 'rollback'] as const;

/**
 * The append-only audit trail of `active_policy_version` (row D10c, fix round; contract C6). One row per switch of the pointer, written in the SAME transaction
 * as the pointer UPDATE by `activateVersion` and `rollbackVersion` (never by anything else). It answers two questions the pointer cannot: "was this label ever
 * live?" (a rollback target must have an earlier `bootstrap` or `activate` row; a label that was only staged is not one), and "on what evidence and what numbers
 * was it switched on?" (`evidence` is the evidence object as given, `report` the validation numbers the decision read: coverage, deltaPct, comparison set size,
 * baseline). Nothing updates or deletes a row: a trigger refuses both (migration 0009) and a source test greps the code for it. `'0'` is the bootstrap pointer value
 * and never a label that was activated, so it is never `version`.
 */
export const policyActivations = pgTable(
  'policy_activations',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedByDefaultAsIdentity(),
    /** The label the pointer was switched TO. */
    version: text('version').notNull(),
    /** The label it held before. */
    previousVersion: text('previous_version').notNull(),
    kind: text('kind').notNull(),
    /** The evidence object as given to the activation (null for a rollback: the escape hatch needs none). */
    evidence: jsonb('evidence'),
    /** The validation numbers the switch read (coverage, deltaPct, comparison set size, baseline). */
    report: jsonb('report'),
    /** `clock_timestamp()`: the moment of the write, while the pointer row lock is held. */
    activatedAt: timestamp('activated_at', { withTimezone: true }).notNull().default(sql`clock_timestamp()`),
  },
  (t) => [
    index('policy_activations_version_kind_idx').on(t.version, t.kind),
    check('policy_activations_kind_check', inList(t.kind, POLICY_ACTIVATION_KINDS)),
    check('policy_activations_version_check', sql`${t.version} <> '' AND ${t.version} <> '0' AND ${t.previousVersion} <> '' AND ${t.version} <> ${t.previousVersion}`),
    check('policy_activations_bootstrap_check', sql`(${t.kind} = 'bootstrap') = (${t.previousVersion} = '0')`),
  ],
);
