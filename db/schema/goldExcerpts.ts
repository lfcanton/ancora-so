import { sql } from 'drizzle-orm';
import { check, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** The most characters (code points) a stored excerpt may hold. */
export const GOLD_EXCERPT_MAX_CHARS = 2000;

/**
 * The private description excerpts of the gold set (row D11a, AC-Q3, J3). PRIVATE BY DESIGN: a posting's description is the employer's text and the repository must never hold it, so the public
 * records in `eval/gold/` carry labels, titles and a pointer, and the 2,000-character excerpt a labeller or the model eval reads lives only here. Exclude this table from every dump, snapshot and
 * backup that leaves the database. `id` is the gold record's id (`g` and four digits), a plain text key that references no table: the posting it came from may be purged (D19) and the excerpt
 * must outlive it. Nothing in the web, the snapshot or CI reads it yet (D11b reads it with a CI secret on trusted branches).
 */
export const goldExcerpts = pgTable(
  'gold_excerpts',
  {
    id: text('id').primaryKey(),
    excerpt: text('excerpt').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('gold_excerpts_id_check', sql`${t.id} ~ '^g[0-9]{4}$'`),
    check('gold_excerpts_excerpt_check', sql`char_length(${t.excerpt}) <= ${sql.raw(String(GOLD_EXCERPT_MAX_CHARS))}`),
  ],
);
