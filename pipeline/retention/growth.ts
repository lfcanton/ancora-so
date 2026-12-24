import { transaction, type Context } from './batch.ts';
import type { GrowthReport } from './types.ts';

/** D19 (f), (h): the tables the purge does not purge, and the cap of the one bounded count. */
export const GROWTH_TABLES = ['host_permits', 'robots_cache', 'model_spend', 'counters', 'drained_batches', 'attempts', 'reservations'] as const;
export const GROWTH_HOST_CAP = 10_000;

/**
 * The catalog only: `pg_class.reltuples` (an ESTIMATE, -1 before the first analyze) and `pg_total_relation_size` (O(1)) per table, and a LIMITed count of `robots_cache` rows (one row per
 * host, so its rows are its hosts) that reads at most `GROWTH_HOST_CAP + 1` rows. No table is scanned (`volume.db.test.ts` pins the plans). `$1` the table names, `$2` the cap.
 */
export const GROWTH_TABLES_SQL = `
  SELECT c.relname, c.reltuples::float8 AS estimated_rows, pg_total_relation_size(c.oid)::float8 AS bytes
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[])`;
export const GROWTH_HOSTS_SQL = `SELECT count(*)::int AS n FROM (SELECT 1 FROM robots_cache LIMIT $1::int) s`;

/** Runs inside a batch-style transaction: the statement timeout of the purge applies to it. */
export async function measureGrowth(context: Context): Promise<GrowthReport> {
  return transaction(context, async () => {
    const rows = (await context.client.query(GROWTH_TABLES_SQL, [[...GROWTH_TABLES]])).rows;
    const hosts = Number((await context.client.query(GROWTH_HOSTS_SQL, [GROWTH_HOST_CAP + 1])).rows[0]?.n ?? 0);
    const tables: Record<string, { estimatedRows: number | null; bytes: number }> = {};
    for (const name of GROWTH_TABLES) {
      const row = rows.find((candidate) => candidate.relname === name);
      if (row === undefined) continue;
      const estimate = Number(row.estimated_rows);
      tables[name] = { estimatedRows: estimate < 0 ? null : Math.round(estimate), bytes: Number(row.bytes) };
    }
    return { estimated: true as const, tables, robotsCacheHosts: { count: Math.min(hosts, GROWTH_HOST_CAP), capped: hosts > GROWTH_HOST_CAP } };
  });
}
