/**
 * Env switch and production-adapter seam of the snapshot reader (row W10a).
 *
 * `SNAPSHOT_SOURCE` is `fixture` by default (the bundled fixture source keeps
 * working unchanged) and `live` asks for the published snapshot. The
 * production adapters (Upstash REST and a fetch to the allow-listed Blob
 * origin) are row D14b-5; until they exist `createDefaultSnapshotPorts`
 * throws `not_configured` and the reader fails closed. Tests install in-memory
 * ports through `lib/data/snapshot/testing/` or, for the browser e2e, through
 * the documented globalThis test-port factory (never used in production).
 *
 * No network client and no `next/*` live in `lib/`.
 */
import { SnapshotError, type BlobPort, type PointerPort } from './ports';

export const SNAPSHOT_SOURCE_ENV = 'SNAPSHOT_SOURCE';
export const SNAPSHOT_BLOB_ORIGIN_ENV = 'SNAPSHOT_BLOB_ORIGIN';

/**
 * Global test seam for a fake live source in a real Next server process
 * (e2e preload). Production code never sets it; when absent the stub throws.
 */
export const SNAPSHOT_TEST_PORTS_KEY = '__ancoraSnapshotTestPortsV1__';

export type SnapshotSourceMode = 'fixture' | 'live';
export type SnapshotEnv = Readonly<Record<string, string | undefined>>;

/**
 * `SNAPSHOT_SOURCE=fixture` or unset is the fixture source. `live` is the
 * published snapshot. Any other non-empty value is treated as live so a typo
 * fails closed at the stub instead of silently serving the fictional fixture.
 */
export function snapshotSourceMode(env: SnapshotEnv = process.env): SnapshotSourceMode {
  const raw = env[SNAPSHOT_SOURCE_ENV];
  if (raw === undefined || raw === '' || raw === 'fixture') return 'fixture';
  return 'live';
}

export function isFixtureSource(env: SnapshotEnv = process.env): boolean {
  return snapshotSourceMode(env) === 'fixture';
}

/**
 * Parse `SNAPSHOT_BLOB_ORIGIN`: the exact canonical https origin of the
 * immutable files (no path, query, fragment or credentials). Anything else is
 * not an allow-list and every fetch fails closed.
 */
export function parseBlobOrigin(value: string | undefined): string | null {
  if (typeof value !== 'string' || value === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username !== '' || parsed.password !== '') return null;
  if (parsed.hostname === '') return null;
  if (value !== parsed.origin) return null;
  return parsed.origin;
}

export function snapshotBlobOrigin(env: SnapshotEnv = process.env): string | null {
  return parseBlobOrigin(env[SNAPSHOT_BLOB_ORIGIN_ENV]);
}

export interface DefaultSnapshotPorts {
  readonly pointer: PointerPort;
  readonly blobs: BlobPort;
}

type TestPortsFactory = (env: SnapshotEnv) => DefaultSnapshotPorts;

/**
 * Production adapter entry point (row D14b-5 replaces this stub). Without a
 * test-installed factory it throws `not_configured`, so `SNAPSHOT_SOURCE=live`
 * without adapters fails closed instead of serving anything stale.
 */
export function createDefaultSnapshotPorts(env: SnapshotEnv = process.env): DefaultSnapshotPorts {
  const holder = globalThis as unknown as Record<string, unknown>;
  const factory = holder[SNAPSHOT_TEST_PORTS_KEY];
  if (typeof factory === 'function') {
    return (factory as TestPortsFactory)(env);
  }
  throw new SnapshotError(
    'not_configured',
    'snapshot not_configured: live adapters are not configured (row D14b-5)',
  );
}
