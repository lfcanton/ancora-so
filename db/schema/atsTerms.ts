import { boolean, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/**
 * Per-source terms switch (J102, architecture §4.6). `allow_summary` is false until a
 * source's terms check passes; turning it off drops summaries for that source without
 * touching its postings. A source with no row here counts as false (the safe default).
 */
export const atsTerms = pgTable('ats_terms', {
  ats: text('ats').primaryKey(),
  allowSummary: boolean('allow_summary').notNull().default(false),
  termsCheckedAt: timestamp('terms_checked_at', { withTimezone: true }),
  notes: text('notes'),
});
