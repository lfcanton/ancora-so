/**
 * The Postgres `PermitStore`, on the EXISTING `host_permits(host, request_id, expires_at)` table
 * (no migration; `db/schema/boards.ts`). The only file of `pipeline/` that imports `pg`.
 *
 * The gap row of row D7c (`Crawl-delay`, `permitStore.ts`) is a third kind of row in the same
 * table, `request_id = '__gap__'`; it is read and written inside the same locked transaction.
 *
 * Atomicity: every `tryAcquire` and `park` is one transaction that first takes
 * `pg_advisory_xact_lock(hashtext(host))`, so two processes serialise per host and the 4-permit
 * count cannot be raced. The lock is released by the commit or rollback (transaction-scoped),
 * so a crashed process cannot leave it held. Time is the injected `now`, never `now()` in SQL.
 * `hashtext` collisions only make two hosts share a lock (a little contention, never a wrong
 * answer).
 */
import type { Pool, PoolClient } from 'pg';
import { withClient } from '../core/checkout.ts';
import { assertPermitId, GAP_ID, PARK_ID, planAcquire, validDate, type PermitStore, type TryAcquireRequest, type TryAcquireResult } from './permitStore.ts';

/** What the store needs from a pool: `pg.Pool` satisfies it. A pool, not one client: concurrent acquires need several connections. */
export type PgPoolLike = Pick<Pool, 'connect' | 'query'>;

type Query = (text: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

/**
 * An instant as a UTC ISO-8601 string for a `$n::timestamptz` parameter. A `Date` parameter would
 * go through the driver's local-time formatting, which drops the seconds of a historical offset
 * (LMT, before about 1922 in some zones): the same instant must be the same row on every machine.
 * `assertInstant` keeps every instant between year 1 and 9999, where this string is plain.
 */
const ts = (ms: number): string => new Date(ms).toISOString();

export function createPgPermitStore(pool: PgPoolLike): PermitStore {
  /** Runs `work` in one transaction holding the per-host advisory lock. */
  async function locked<T>(host: string, work: (query: Query) => Promise<T>): Promise<T> {
    // The checkout carries an `error` listener (a backend killed while the advisory lock is held fails the running statement, never the process; the lock goes with the backend).
    return withClient<PoolClient, T>(pool, async (client, guard) => {
      // A connection whose BEGIN or ROLLBACK failed may still hold a transaction (and its advisory
      // lock): it must not go back to the pool, so it is destroyed instead (backlog 172).
      try {
        await client.query('BEGIN');
      } catch (error) {
        guard.markBroken();
        throw error;
      }
      try {
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [host]);
        const result = await work((text, values) => client.query(text, values));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {
          guard.markBroken();
        });
        throw error;
      }
    });
  }

  return {
    async tryAcquire(request: TryAcquireRequest): Promise<TryAcquireResult> {
      const { host, requestId, maxPermits } = request;
      assertPermitId(requestId);
      return locked(host, async (query) => {
        // The clock is read HERE, after the advisory lock is held (D7c-1): a long wait for the lock
        // cannot leave a stale instant behind. Invalid instants throw now, before any write (D7c-6).
        const { nowMs, expiresAtMs, gapUntilMs } = planAcquire(request);
        // Purge for THIS host only: expired permits, an expired park and an expired gap.
        await query('DELETE FROM host_permits WHERE host = $1 AND expires_at <= $2::timestamptz', [host, ts(nowMs)]);
        const reserved = await query('SELECT request_id, expires_at FROM host_permits WHERE host = $1 AND request_id IN ($2, $3)', [host, PARK_ID, GAP_ID]);
        const park = reserved.rows.find((row) => row.request_id === PARK_ID);
        if (park) return { kind: 'parked', until: park.expires_at as Date };
        const gap = reserved.rows.find((row) => row.request_id === GAP_ID);
        if (gap && request.ignoreGap !== true) return { kind: 'gap', until: gap.expires_at as Date };
        const count = await query('SELECT count(*)::int AS live FROM host_permits WHERE host = $1 AND request_id NOT IN ($2, $3)', [host, PARK_ID, GAP_ID]);
        if ((count.rows[0].live as number) >= maxPermits) return { kind: 'full' };
        await query('INSERT INTO host_permits (host, request_id, expires_at) VALUES ($1, $2, $3::timestamptz)', [host, requestId, ts(expiresAtMs)]);
        if (gapUntilMs !== null) {
          // With no live gap this writes a fresh row; GREATEST guards "a gap never shortens".
          await query(
            `INSERT INTO host_permits (host, request_id, expires_at) VALUES ($1, $2, $3::timestamptz)
             ON CONFLICT (host, request_id) DO UPDATE SET expires_at = GREATEST(host_permits.expires_at, EXCLUDED.expires_at)`,
            [host, GAP_ID, ts(gapUntilMs)],
          );
        }
        return { kind: 'acquired', expiresAt: new Date(expiresAtMs) };
      });
    },

    async release(host, requestId) {
      if (requestId === PARK_ID || requestId === GAP_ID) return;
      await pool.query('DELETE FROM host_permits WHERE host = $1 AND request_id = $2', [host, requestId]);
    },

    async park(host, until, now) {
      validDate('park until', until);
      validDate('now', now);
      if (until.getTime() <= now.getTime()) return;
      await locked(host, async (query) => {
        await query(
          `INSERT INTO host_permits (host, request_id, expires_at) VALUES ($1, $2, $3::timestamptz)
           ON CONFLICT (host, request_id) DO UPDATE SET expires_at = GREATEST(host_permits.expires_at, EXCLUDED.expires_at)`,
          [host, PARK_ID, ts(until.getTime())],
        );
      });
    },

    async parkedUntil(host, now) {
      const result = await pool.query('SELECT expires_at FROM host_permits WHERE host = $1 AND request_id = $2 AND expires_at > $3::timestamptz', [host, PARK_ID, ts(now.getTime())]);
      return result.rows.length > 0 ? (result.rows[0].expires_at as Date) : null;
    },

    async gapUntil(host, now) {
      const result = await pool.query('SELECT expires_at FROM host_permits WHERE host = $1 AND request_id = $2 AND expires_at > $3::timestamptz', [host, GAP_ID, ts(now.getTime())]);
      return result.rows.length > 0 ? (result.rows[0].expires_at as Date) : null;
    },

    async liveCount(host, now) {
      const result = await pool.query('SELECT count(*)::int AS live FROM host_permits WHERE host = $1 AND request_id NOT IN ($2, $3) AND expires_at > $4::timestamptz', [host, PARK_ID, GAP_ID, ts(now.getTime())]);
      return result.rows[0].live as number;
    },
  };
}
