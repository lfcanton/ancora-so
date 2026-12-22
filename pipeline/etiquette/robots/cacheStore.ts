/**
 * Where the robots.txt cache lives (architecture §4.7: 24 h, C2). Two implementations behind one
 * interface: the in-memory one here (tests, local runs) and `pgRobotsCacheStore.ts` (the
 * `robots_cache` table of migration 0004, the only robots file that imports `pg`).
 *
 * An entry is the RAW answer, so a parser fix applies without a refetch: the text of a 2xx, or
 * `body: null` for a 4xx (no robots.txt, which RFC 9309 §2.3.1.3 reads as "allow all"). Time is
 * whatever the caller wrote into `fetchedAt` and `expiresAt` (the gate's injected clock): a store
 * never reads a clock and never decides freshness.
 */
import { ROBOTS_BODY_COLUMN_LIMIT } from '../policy.ts';

export interface RobotsCacheEntry {
  /** Lower-case host, the key. */
  readonly host: string;
  readonly fetchedAt: Date;
  readonly expiresAt: Date;
  /** The status that produced the entry; null only when it is not known. */
  readonly httpStatus: number | null;
  /** The raw text (a 2xx), or null (a 4xx: no robots.txt). */
  readonly body: string | null;
}

export interface RobotsCacheStore {
  /** The entry for `host`, expired or not (the caller decides freshness), or null. */
  get(host: string): Promise<RobotsCacheEntry | null>;
  /** Inserts or replaces the entry of `host` (an upsert on the host key). `entry.host` must equal `host`. */
  put(host: string, entry: RobotsCacheEntry): Promise<void>;
}

/** The keys are lower-case hosts, as `URL.hostname` gives them. A key that is not is a bug in the caller. */
export function assertRobotsHost(host: string): void {
  if (host === '' || host !== host.toLowerCase()) {
    throw new RangeError(`robots cache: "${host}" is not a non-empty lower-case host`);
  }
}

/** The same rules the `robots_cache` check constraints enforce, so both stores refuse the same entries. */
export function assertRobotsEntry(host: string, entry: RobotsCacheEntry): void {
  assertRobotsHost(host);
  if (entry.host !== host) throw new RangeError(`robots cache: entry.host "${entry.host}" is not the key "${host}"`);
  if (!Number.isFinite(entry.fetchedAt.getTime()) || !Number.isFinite(entry.expiresAt.getTime())) {
    throw new RangeError('robots cache: fetchedAt and expiresAt must be valid dates');
  }
  if (entry.expiresAt.getTime() <= entry.fetchedAt.getTime()) throw new RangeError('robots cache: expiresAt must be after fetchedAt');
  if (entry.httpStatus !== null && !(Number.isInteger(entry.httpStatus) && entry.httpStatus >= 100 && entry.httpStatus <= 599)) {
    throw new RangeError(`robots cache: ${entry.httpStatus} is not an HTTP status`);
  }
  if (entry.body !== null && entry.body.length > ROBOTS_BODY_COLUMN_LIMIT) {
    throw new RangeError(`robots cache: the body is longer than ${ROBOTS_BODY_COLUMN_LIMIT} characters`);
  }
}

export function createMemoryRobotsCacheStore(): RobotsCacheStore & { readonly size: () => number } {
  const rows = new Map<string, RobotsCacheEntry>();
  const copy = (entry: RobotsCacheEntry): RobotsCacheEntry => ({
    host: entry.host,
    fetchedAt: new Date(entry.fetchedAt.getTime()),
    expiresAt: new Date(entry.expiresAt.getTime()),
    httpStatus: entry.httpStatus,
    body: entry.body,
  });
  return {
    async get(host) {
      assertRobotsHost(host);
      const found = rows.get(host);
      return found ? copy(found) : null;
    },
    async put(host, entry) {
      assertRobotsEntry(host, entry);
      rows.set(host, copy(entry));
    },
    size: () => rows.size,
  };
}
