/**
 * The Postgres `RobotsCacheStore`, on the `robots_cache` table (migration 0004, `db/schema/robots.ts`).
 * With `pgPermitStore.ts`, one of the two files of `pipeline/` that import `pg`. Time is never
 * read here: `fetched_at` and `expires_at` are the values the gate wrote from its injected clock.
 * One statement per call, so no transaction and no lock: an upsert on the host key is atomic.
 */
import type { Pool } from 'pg';
import { assertRobotsEntry, assertRobotsHost, type RobotsCacheEntry, type RobotsCacheStore } from './cacheStore.ts';

export type PgRobotsPoolLike = Pick<Pool, 'query'>;

export function createPgRobotsCacheStore(pool: PgRobotsPoolLike): RobotsCacheStore {
  return {
    async get(host) {
      assertRobotsHost(host);
      const result = await pool.query('SELECT host, fetched_at, expires_at, http_status, body FROM robots_cache WHERE host = $1', [host]);
      if (result.rows.length === 0) return null;
      const row = result.rows[0] as { host: string; fetched_at: Date; expires_at: Date; http_status: number | null; body: string | null };
      return { host: row.host, fetchedAt: row.fetched_at, expiresAt: row.expires_at, httpStatus: row.http_status, body: row.body } satisfies RobotsCacheEntry;
    },

    async put(host, entry) {
      assertRobotsEntry(host, entry);
      await pool.query(
        `INSERT INTO robots_cache (host, fetched_at, expires_at, http_status, body) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (host) DO UPDATE SET fetched_at = EXCLUDED.fetched_at, expires_at = EXCLUDED.expires_at,
                                          http_status = EXCLUDED.http_status, body = EXCLUDED.body`,
        [host, entry.fetchedAt, entry.expiresAt, entry.httpStatus, entry.body],
      );
    },
  };
}
