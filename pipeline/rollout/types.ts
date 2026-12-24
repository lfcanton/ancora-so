/**
 * Shapes of the rollout (row D10c, contract C6). No `pg` import: `RolloutClient` is the small structural interface a `pg.Client` satisfies
 * (the same convention as `pipeline/commit/types.ts` and `pipeline/clustering/types.ts`). It is a connected CLIENT, never a pool: the sweep
 * holds a session advisory lock on it for the whole run, and every activation opens its own transaction on it.
 */
export interface RolloutClient {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/** The label of the pointer before anything was ever activated (migration 0000 inserts it). No classification ever carries it. */
export const BOOTSTRAP_VERSION = '0';

/** The largest relative change of the visible count a version may cause and still be activated (C6, GB-23): 5 %, as a fraction. */
export const MAX_VISIBLE_DELTA = 0.05;
