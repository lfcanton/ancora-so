/**
 * Env switch and production-adapter seam of the snapshot reader (row W10a, live adapters D14b-5).
 *
 * `SNAPSHOT_SOURCE` is `fixture` by default (the bundled fixture source keeps
 * working unchanged) and `live` asks for the published snapshot. The
 * production adapters are the Upstash REST read pointer (`KV_REST_API_URL`,
 * `KV_REST_API_READ_ONLY_TOKEN`, `redisPointer.ts`) and a fetch to the
 * allow-listed Blob origin (`SNAPSHOT_BLOB_ORIGIN`, `blobFetch.ts`). Without
 * that configuration `createDefaultSnapshotPorts` throws `not_configured` and
 * the reader fails closed. Tests install in-memory ports through
 * `lib/data/snapshot/testing/` or, for the browser e2e, through the
 * documented globalThis test-port factory (never used in production).
 *
 * No network client library and no `next/*` live in `lib/`.
 */
import { SnapshotError, type BlobPort, type PointerPort } from './ports';
import { createHttpBlobPort } from './blobFetch';
import {
  KV_REST_API_READ_ONLY_TOKEN_ENV,
  KV_REST_API_URL_ENV,
  createRedisPointerPort,
} from './redisPointer';

export const SNAPSHOT_SOURCE_ENV = 'SNAPSHOT_SOURCE';
export const SNAPSHOT_BLOB_ORIGIN_ENV = 'SNAPSHOT_BLOB_ORIGIN';
export { KV_REST_API_READ_ONLY_TOKEN_ENV, KV_REST_API_URL_ENV };

/**
 * Global test seam for a fake live source in a real Next server process
 * (e2e preload). Production code never sets it; when absent the real adapters
 * are built from the environment.
 */
export const SNAPSHOT_TEST_PORTS_KEY = '__ancoraSnapshotTestPortsV1__';

export type SnapshotSourceMode = 'fixture' | 'live';
export type SnapshotEnv = Readonly<Record<string, string | undefined>>;

/**
 * `SNAPSHOT_SOURCE=fixture` or unset is the fixture source. `live` is the
 * published snapshot. Any other non-empty value is treated as live so a typo
 * fails closed instead of silently serving the fictional fixture.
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
 * Production adapter entry point. A test-installed factory wins (e2e preload);
 * otherwise the env must carry the read-only Upstash token, the Upstash URL
 * and the exact Blob origin. Missing or invalid configuration throws
 * `not_configured`, so `SNAPSHOT_SOURCE=live` without adapters fails closed.
 */
export function createDefaultSnapshotPorts(env: SnapshotEnv = process.env): DefaultSnapshotPorts {
  const holder = globalThis as unknown as Record<string, unknown>;
  const factory = holder[SNAPSHOT_TEST_PORTS_KEY];
  if (typeof factory === 'function') {
    return (factory as TestPortsFactory)(env);
  }
  const origin = snapshotBlobOrigin(env);
  const url = env[KV_REST_API_URL_ENV];
  const token = env[KV_REST_API_READ_ONLY_TOKEN_ENV];
  if (origin === null) {
    throw new SnapshotError(
      'not_configured',
      'snapshot not_configured: SNAPSHOT_BLOB_ORIGIN must be an exact https origin',
    );
  }
  if (typeof url !== 'string' || url.trim() === '') {
    throw new SnapshotError('not_configured', 'snapshot not_configured: KV_REST_API_URL is required');
  }
  if (typeof token !== 'string' || token.trim() === '') {
    throw new SnapshotError(
      'not_configured',
      'snapshot not_configured: KV_REST_API_READ_ONLY_TOKEN is required',
    );
  }
  const pointer = createRedisPointerPort({ url: url.trim(), token: token.trim() });
  const blobs = createHttpBlobPort({ allowedOrigin: origin });
  return { pointer, blobs };
}
