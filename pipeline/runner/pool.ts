/** Small helpers over the structural pool (row D15a): a one-statement query that never holds a connection across an await of anything else. */
import { withClient } from '../core/checkout.ts';
import type { RunnerPool } from './types.ts';

export interface QueryDb {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/** Each `query` borrows a connection for that one statement and gives it back (destroyed when the statement threw: a failed connection is not reused). */
export function pooledQuery(pool: RunnerPool): QueryDb {
  return {
    async query(text, values) {
      return withClient(pool, async (client, guard) => {
        try {
          return await client.query(text, values);
        } catch (error) {
          if (isConnectionError(error)) guard.markBroken();
          throw error;
        }
      });
    },
  };
}

/** A SQL error leaves the connection usable; anything without a SQLSTATE (a socket error, a timeout of the driver) does not. */
export function isConnectionError(error: unknown): boolean {
  return !(typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string' && /^[0-9A-Z]{5}$/.test((error as { code: string }).code));
}
