/**
 * Per-request snapshot seam for the web routes (row W10a).
 *
 * `openRequestSnapshot()` returns the fixture source when `SNAPSHOT_SOURCE`
 * is fixture (the default, AC-RD-13) and otherwise opens one `PinnedSnapshot`
 * from the live reader. Every route calls it once per request, passes
 * `source` to `lib/data` and awaits `ensureDetails(ids)` before reading
 * details. When the live source cannot load, the result is typed `ok: false`;
 * routes fail closed to the unavailable/delayed states.
 *
 * No network client library here: the live reader is built from the adapter
 * seam in `adapters.ts` (`redisPointer.ts` and `blobFetch.ts`, both plain
 * `fetch`).
 */
import { FIXTURE_SOURCE } from '../fixture';
import { requestNow } from '../source';
import type { SnapshotSource } from '../source';
import type { Pointer } from '../schema';
import {
  createDefaultSnapshotPorts,
  isFixtureSource,
  snapshotBlobOrigin,
} from './adapters';
import { asSnapshotError, SnapshotError } from './ports';
import {
  SnapshotReader,
  type PinnedSnapshot,
} from './reader';

/** Global test seam for a prebuilt reader (unit/route tests). Never set in production. */
export const SNAPSHOT_TEST_READER_KEY = '__ancoraSnapshotTestReaderV1__';

/**
 * The process-wide default reader (pointer memo 30 s, core/pack caches). Held
 * on globalThis so separate Next route bundles in one server process (page,
 * generateMetadata, proxy) share one pointer memo and the same pinned
 * generation for a request; the memo stays per reader instance as designed.
 */
export const SNAPSHOT_DEFAULT_READER_KEY = '__ancoraSnapshotDefaultReaderV1__';

export interface OpenRequestSnapshot {
  readonly ok: true;
  readonly source: SnapshotSource;
  readonly generation: number;
  readonly cutAt: string;
  readonly pinned: PinnedSnapshot;
  ensureDetails(ids: readonly string[]): Promise<boolean>;
}

export interface FailedRequestSnapshot {
  readonly ok: false;
  readonly error: SnapshotError;
  /** The pointer when it was read and the core then failed; null when the pointer itself failed. */
  readonly pointer: Pointer | null;
  readonly cutAt: string | null;
  readonly generation: number | null;
}

export type RequestSnapshot = OpenRequestSnapshot | FailedRequestSnapshot;

function fixtureSnapshot(): OpenRequestSnapshot {
  const manifest = FIXTURE_SOURCE.manifest;
  const pinned: PinnedSnapshot = {
    generation: manifest.generation,
    cutAt: manifest.cut_at,
    source: FIXTURE_SOURCE,
    ensureDetails: async () => true,
    get detailError(): SnapshotError | null {
      return null;
    },
  };
  return {
    ok: true,
    source: FIXTURE_SOURCE,
    generation: manifest.generation,
    cutAt: manifest.cut_at,
    pinned,
    ensureDetails: (ids) => pinned.ensureDetails(ids),
  };
}

function isReaderLike(value: unknown): value is SnapshotReader {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { open?: unknown }).open === 'function'
  );
}

function getTestReader(): SnapshotReader | null {
  const holder = globalThis as unknown as Record<string, unknown>;
  const reader = holder[SNAPSHOT_TEST_READER_KEY];
  return isReaderLike(reader) ? reader : null;
}

function getDefaultReader(): SnapshotReader {
  const holder = globalThis as unknown as Record<string, unknown>;
  const existing = holder[SNAPSHOT_DEFAULT_READER_KEY];
  if (isReaderLike(existing)) return existing;
  const ports = createDefaultSnapshotPorts(process.env);
  const created = new SnapshotReader({
    pointer: ports.pointer,
    blobs: ports.blobs,
    now: requestNow,
    allowedOrigin: snapshotBlobOrigin(process.env),
  });
  holder[SNAPSHOT_DEFAULT_READER_KEY] = created;
  return created;
}

/** Test hook: drop the cached default reader (for env/port changes between tests). */
export function resetSnapshotRequestCacheForTests(): void {
  const holder = globalThis as unknown as Record<string, unknown>;
  delete holder[SNAPSHOT_DEFAULT_READER_KEY];
}

/**
 * Drop the pointer memo of the process-wide reader(s) without creating one
 * (row W10b, AC-RD-10). A cold process has nothing memoised; a warm one must
 * see the next pointer on its next request. The installed test reader (when
 * present) is invalidated too, so it follows the same route contract.
 */
export function invalidateDefaultSnapshotPointerMemo(): void {
  const holder = globalThis as unknown as Record<string, unknown>;
  const testReader = getTestReader();
  if (
    testReader !== null &&
    typeof testReader.invalidatePointerMemo === 'function'
  ) {
    testReader.invalidatePointerMemo();
  }
  const existing = holder[SNAPSHOT_DEFAULT_READER_KEY];
  if (
    isReaderLike(existing) &&
    existing !== testReader &&
    typeof existing.invalidatePointerMemo === 'function'
  ) {
    existing.invalidatePointerMemo();
  }
}

/**
 * Open the snapshot for one request. Fixture mode returns the bundled fixture
 * synchronously behind a resolved promise; live mode opens one pinned
 * snapshot, whose generation stays fixed for the whole request.
 */
export async function openRequestSnapshot(): Promise<RequestSnapshot> {
  if (isFixtureSource()) return fixtureSnapshot();

  let reader: SnapshotReader;
  try {
    reader = getTestReader() ?? getDefaultReader();
  } catch (error) {
    return {
      ok: false,
      error: asSnapshotError(error),
      pointer: null,
      cutAt: null,
      generation: null,
    };
  }

  let result;
  try {
    result = await reader.open();
  } catch (error) {
    return {
      ok: false,
      error: asSnapshotError(error),
      pointer: null,
      cutAt: null,
      generation: null,
    };
  }
  if (!result.ok) {
    return {
      ok: false,
      error: result.error,
      pointer: result.pointer,
      cutAt: result.pointer?.cut_at ?? null,
      generation: result.pointer?.generation ?? null,
    };
  }
  const { snapshot } = result;
  return {
    ok: true,
    source: snapshot.source,
    generation: snapshot.generation,
    cutAt: snapshot.cutAt,
    pinned: snapshot,
    ensureDetails: (ids) => snapshot.ensureDetails(ids),
  };
}

/**
 * The detail ids a job route makes ready before `getJob`: the posting itself
 * and, for a confirmed closure, its similar open roles from the tombstone.
 */
export function jobDetailIds(source: SnapshotSource, id: string): string[] {
  const tombstone = source.tombstones.entries.find((entry) => entry.id === id);
  return tombstone ? [id, ...tombstone.similar_ids] : [id];
}
