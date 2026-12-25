import { sql } from 'drizzle-orm';
import { boolean, check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { ATS_REVISION_BLANK_PATTERN } from './postings.ts';

/** The longest reason a source switch may carry (`ats_terms.disabled_reason`): the audit trail of `npm run source -- disable`. */
export const DISABLED_REASON_MAX = 500;

/**
 * Per-source terms switch (J102, architecture §4.6) and per-source OFF switch (row D27a, J134 c).
 *
 *  - `allow_summary` is false until a source's terms check passes; turning it off drops summaries for that source without touching its postings. A source with no row here
 *    counts as false (the safe default).
 *  - `enabled` (default true) is the whole-source off switch: while it is false the claim, the shard plan and the cost model never take a board of the source, and `visible_postings`
 *    hides every posting of it, at once and reversibly (nothing is deleted, no tier or due time is reset). A source with NO row counts as ENABLED here (the opposite default of
 *    `allow_summary`: switching a source off is the explicit act, writing a row). `disabled_at` and `disabled_reason` are the audit trail: both NULL while enabled, both set
 *    (reason not blank, at most 500 characters) while disabled. Written only by `scripts/source.ts`.
 */
export const atsTerms = pgTable(
  'ats_terms',
  {
    ats: text('ats').primaryKey(),
    allowSummary: boolean('allow_summary').notNull().default(false),
    termsCheckedAt: timestamp('terms_checked_at', { withTimezone: true }),
    notes: text('notes'),
    enabled: boolean('enabled').notNull().default(true),
    disabledAt: timestamp('disabled_at', { withTimezone: true }),
    disabledReason: text('disabled_reason'),
  },
  (t) => [
    check(
      'ats_terms_enabled_check',
      sql`(${t.enabled} AND ${t.disabledAt} IS NULL AND ${t.disabledReason} IS NULL) OR (NOT ${t.enabled} AND ${t.disabledAt} IS NOT NULL AND ${t.disabledReason} IS NOT NULL AND char_length(${t.disabledReason}) BETWEEN 1 AND ${sql.raw(String(DISABLED_REASON_MAX))} AND ${t.disabledReason} !~ '${sql.raw(ATS_REVISION_BLANK_PATTERN)}')`,
    ),
  ],
);
