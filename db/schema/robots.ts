import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

/** The most characters a cached robots.txt body may hold (RFC 9309 asks for 500 KiB parsed; 512 KiB of characters leaves room). */
export const ROBOTS_BODY_MAX_CHARS = 524_288;

/**
 * The robots.txt of each host we request, cached for 24 h (architecture §4.7, C2, row D3b).
 * One row per host, upserted on a refresh. The RAW text is kept (not the parsed rules), so a
 * parser fix applies without a refetch; `body` is NULL for a 4xx answer (no robots.txt: allow
 * all, RFC 9309 §2.3.1.3). `expires_at` is `fetched_at` plus the TTL, both written by the
 * pipeline from its injected clock, never from the database's. D19 purges rows past `expires_at`.
 */
export const robotsCache = pgTable(
  'robots_cache',
  {
    /** Lower-case host (`boards-api.greenhouse.io`): robots.txt governs per host (§4.7). */
    host: text('host').primaryKey(),
    fetchedAt: timestamp('fetched_at', { withTimezone: true }).notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    /** The HTTP status that produced this row (2xx with a body, 4xx without). */
    httpStatus: integer('http_status'),
    body: text('body'),
  },
  (t) => [
    index('robots_cache_expires_at_idx').on(t.expiresAt),
    check('robots_cache_host_check', sql`${t.host} <> '' AND ${t.host} = lower(${t.host})`),
    check('robots_cache_http_status_check', sql`${t.httpStatus} IS NULL OR ${t.httpStatus} BETWEEN 100 AND 599`),
    check('robots_cache_body_check', sql`${t.body} IS NULL OR char_length(${t.body}) <= ${sql.raw(String(ROBOTS_BODY_MAX_CHARS))}`),
    check('robots_cache_expiry_check', sql`${t.expiresAt} > ${t.fetchedAt}`),
  ],
);
