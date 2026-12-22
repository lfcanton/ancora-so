import { sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';

/**
 * `column IN ('a', 'b', …)` for a check constraint. The values are constants
 * from this repository (never user input); a single quote is doubled anyway.
 */
export function inList(column: AnyPgColumn, values: readonly string[]): SQL {
  const literals = values.map((value) => sql.raw(`'${value.replaceAll("'", "''")}'`));
  return sql`${column} IN (${sql.join(literals, sql.raw(', '))})`;
}
