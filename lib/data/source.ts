import { FIXTURE_NOW } from './fixture';
import { isFixtureSource, snapshotSourceMode } from './snapshot/adapters';
import type {
  CompanyBlob,
  DetailBlob,
  HealthRecord,
  Manifest,
  Receipts,
  ResultsBlob,
  TombstoneBlob,
} from './schema';

/**
 * Everything a pinned generation exposes to the data layer. The fixture
 * module implements this shape; the snapshot reader builds it from a
 * verified `CoreBlob` plus the lazily loaded detail packs.
 */
export interface SnapshotSource {
  manifest: Manifest;
  results: ResultsBlob;
  receipts: Receipts;
  details: Record<string, DetailBlob>;
  companies: CompanyBlob;
  tombstones: TombstoneBlob;
  health: HealthRecord;
}

/**
 * True while the default snapshot source is the bundled fixture. Derived from
 * `SNAPSHOT_SOURCE` (default fixture; `live` asks for the published snapshot)
 * so W10 flips the source with one env setting.
 */
export const SOURCE_IS_FIXTURE: boolean =
  snapshotSourceMode() === 'fixture';

const FIXTURE_BASE_MS = Date.parse(FIXTURE_NOW);

function elapsedSinceProcessStartMs(): number {
  if (typeof process === 'undefined' || typeof process.uptime !== 'function') {
    return 0;
  }
  const uptimeS = process.uptime();
  if (!Number.isFinite(uptimeS)) return 0;
  return Math.max(0, uptimeS * 1000);
}

/**
 * Request-time clock for server callers (one call per request, passed down).
 * With the fixture source it returns FIXTURE_NOW plus the real time elapsed
 * since the server process started (`process.uptime()`), one anchor shared by
 * every route bundle, so the page and /api/roles never disagree. The sample
 * ages like a live snapshot and never empties because of the calendar. With a
 * live source (`SNAPSHOT_SOURCE=live`) it returns the wall clock.
 */
export function requestNow(): Date {
  if (!isFixtureSource()) return new Date();
  return new Date(FIXTURE_BASE_MS + elapsedSinceProcessStartMs());
}
