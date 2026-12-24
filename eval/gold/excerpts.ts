/**
 * The private excerpts of the gold set (row D11a, AC-Q3, J3). An excerpt is the first 2,000 characters of a posting's description, kept ONLY in the `gold_excerpts` table (migration 0013).
 * This table is PRIVATE BY DESIGN and must be excluded from any dump or snapshot that leaves the database; an excerpt is NEVER written to a file of the repository. Nothing in CI or at runtime
 * reads it yet (D11b does). The functions take a structural client (`pg.Client`, `pg.PoolClient` and the tests' stand-ins satisfy it), so this file imports no driver.
 */
import { GOLD_EXCERPT_MAX_CHARS } from '../../db/schema/goldExcerpts.ts';

export { GOLD_EXCERPT_MAX_CHARS };

export interface ExcerptClient {
  query(text: string, values?: readonly unknown[]): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
}

const GOLD_ID = /^g\d{4}$/;

/** At most `limit` code points of `text`, cut on a code-point boundary (never inside a surrogate pair); NUL characters (which PostgreSQL refuses) are dropped first. */
export function cutExcerpt(text: string, limit: number = GOLD_EXCERPT_MAX_CHARS): string {
  const clean = text.replaceAll('\u0000', '');
  let out = '';
  let points = 0;
  for (const point of clean) {
    if (points >= limit) break;
    out += point;
    points += 1;
  }
  return out;
}

/** Stores (or replaces) the excerpt of one gold record. Returns the number of characters (code points) stored. */
export async function saveExcerpt(client: ExcerptClient, id: string, text: string): Promise<number> {
  if (!GOLD_ID.test(id)) throw new RangeError('a gold id is "g" and four digits');
  const excerpt = cutExcerpt(text);
  if (excerpt === '') throw new RangeError('an excerpt cannot be empty');
  await client.query(
    `INSERT INTO gold_excerpts (id, excerpt) VALUES ($1, $2)
     ON CONFLICT (id) DO UPDATE SET excerpt = EXCLUDED.excerpt`,
    [id, excerpt],
  );
  return Array.from(excerpt).length;
}

/** The excerpts of the given ids, in ONE statement. An id with no excerpt is absent from the map. */
export async function loadExcerpts(client: ExcerptClient, ids: readonly string[]): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const result = await client.query(`SELECT id, excerpt FROM gold_excerpts WHERE id = ANY($1::text[])`, [unique]);
  for (const row of result.rows) out.set(row.id as string, row.excerpt as string);
  return out;
}
