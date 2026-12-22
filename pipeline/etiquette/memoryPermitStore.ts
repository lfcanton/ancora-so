/**
 * The in-memory `PermitStore` (tests and local runs). JavaScript is single-threaded and every
 * method mutates synchronously before it returns, so each call is atomic, like the advisory-lock
 * transaction of the Postgres store.
 */
import { assertPermitId, PARK_ID, type PermitStore, type TryAcquireRequest, type TryAcquireResult } from './permitStore.ts';

export interface MemoryPermitStore extends PermitStore {
  /** Rows held for `host`, expired ones included (to prove the purge). */
  rowCount(host: string): number;
}

export function createMemoryPermitStore(): MemoryPermitStore {
  /** host -> request id (or the park id) -> expires_at in ms. */
  const rows = new Map<string, Map<string, number>>();
  const hostRows = (host: string): Map<string, number> => {
    let found = rows.get(host);
    if (!found) {
      found = new Map();
      rows.set(host, found);
    }
    return found;
  };
  const purge = (host: string, nowMs: number): void => {
    const own = hostRows(host);
    for (const [id, expires] of own) if (expires <= nowMs) own.delete(id);
  };
  const live = (host: string): number => [...hostRows(host).keys()].filter((id) => id !== PARK_ID).length;

  return {
    async tryAcquire({ host, requestId, now, ttlMs, maxPermits }: TryAcquireRequest): Promise<TryAcquireResult> {
      assertPermitId(requestId);
      const nowMs = now.getTime();
      purge(host, nowMs);
      const own = hostRows(host);
      const park = own.get(PARK_ID);
      if (park !== undefined) return { kind: 'parked', until: new Date(park) };
      if (live(host) >= maxPermits) return { kind: 'full' };
      if (own.has(requestId)) throw new RangeError(`permit ${requestId} is already held on ${host}`);
      own.set(requestId, nowMs + ttlMs);
      return { kind: 'acquired', expiresAt: new Date(nowMs + ttlMs) };
    },
    async release(host, requestId) {
      if (requestId === PARK_ID) return;
      hostRows(host).delete(requestId);
    },
    async park(host, until, now) {
      if (until.getTime() <= now.getTime()) return;
      const own = hostRows(host);
      own.set(PARK_ID, Math.max(own.get(PARK_ID) ?? 0, until.getTime()));
    },
    async parkedUntil(host, now) {
      purge(host, now.getTime());
      const park = hostRows(host).get(PARK_ID);
      return park === undefined ? null : new Date(park);
    },
    async liveCount(host, now) {
      purge(host, now.getTime());
      return live(host);
    },
    rowCount: (host) => hostRows(host).size,
  };
}
