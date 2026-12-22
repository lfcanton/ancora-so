/**
 * The Postgres `PermitStore`, on the EXISTING `host_permits(host, request_id, expires_at)` table
 * (no migration; `db/schema/boards.ts`). The only file of `pipeline/` that imports `pg`.
 *
 * Atomicity: every `tryAcquire` and `park` is one transaction that first takes
 * `pg_advisory_xact_lock(hashtext(host))`, so two processes serialise per host and the 4-permit
 * count cannot be raced. The lock is released by the commit or rollback (transaction-scoped),
 * so a crashed process cannot leave it held. Time is the injected `now`, never `now()` in SQL.
 * `hashtext` collisions only make two hosts share a lock (a little contention, never a wrong
 * answer).
 */
import type { Pool } from 'pg';
import { assertPermitId, PARK_ID, type PermitStore, type TryAcquireRequest, type TryAcquireResult } from './permitStore.ts';

/** What the store needs from a pool: `pg.Pool` satisfies it. A pool, not one client: concurrent acquires need several connections. */
export type PgPoolLike = Pick<Pool, 'connect' | 'query'>;

type Query = (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export function createPgPermitStore(pool: PgPoolLike): PermitStore {
  /** Runs `work` in one transaction holding the per-host advisory lock. */
  async function locked<T>(host: string, work: (query: Query) => Promise<T>): Promise<T> {
    const client = await pool.connect();
    // A connection whose BEGIN or ROLLBACK failed may still hold a transaction (and its advisory
    // lock): it must not go back to the pool, so it is destroyed instead (backlog 172).
    let broken = false;
    try {
      try {
        await client.query('BEGIN');
      } catch (error) {
        broken = true;
        throw error;
      }
      try {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [host]);
        const result = await work((text, values) => client.query(text, values));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {
          broken = true;
        });
        throw error;
      }
    } finally {
      client.release(broken);
    }
  }

  return {
    async tryAcquire({ host, requestId, now, ttlMs, maxPermits }: TryAcquireRequest): Promise<TryAcquireResult> {
      assertPermitId(requestId);
      return locked(host, async (query) => {
        // Purge for THIS host only: expired permits and an expired park.
        await query('DELETE FROM host_permits WHERE host = $1 AND expires_at <= $2', [host, now]);
        const park = await query('SELECT expires_at FROM host_permits WHERE host = $1 AND request_id = $2', [host, PARK_ID]);
        if (park.rows.length > 0) return { kind: 'parked', until: park.rows[0].expires_at as Date };
        const count = await query('SELECT count(*)::int AS live FROM host_permits WHERE host = $1 AND request_id <> $2', [host, PARK_ID]);
        if ((count.rows[0].live as number) >= maxPermits) return { kind: 'full' };
        const expiresAt = new Date(now.getTime() + ttlMs);
        await query('INSERT INTO host_permits (host, request_id, expires_at) VALUES ($1, $2, $3)', [host, requestId, expiresAt]);
        return { kind: 'acquired', expiresAt };
      });
    },

    async release(host, requestId) {
      if (requestId === PARK_ID) return;
      await pool.query('DELETE FROM host_permits WHERE host = $1 AND request_id = $2', [host, requestId]);
    },

    async park(host, until, now) {
      if (until.getTime() <= now.getTime()) return;
      await locked(host, async (query) => {
        await query(
          `INSERT INTO host_permits (host, request_id, expires_at) VALUES ($1, $2, $3)
           ON CONFLICT (host, request_id) DO UPDATE SET expires_at = GREATEST(host_permits.expires_at, EXCLUDED.expires_at)`,
          [host, PARK_ID, until],
        );
      });
    },

    async parkedUntil(host, now) {
      const result = await pool.query('SELECT expires_at FROM host_permits WHERE host = $1 AND request_id = $2 AND expires_at > $3', [host, PARK_ID, now]);
      return result.rows.length > 0 ? (result.rows[0].expires_at as Date) : null;
    },

    async liveCount(host, now) {
      const result = await pool.query('SELECT count(*)::int AS live FROM host_permits WHERE host = $1 AND request_id <> $2 AND expires_at > $3', [host, PARK_ID, now]);
      return result.rows[0].live as number;
    },
  };
}
