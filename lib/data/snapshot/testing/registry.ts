/**
 * Test registration helpers for the snapshot seams (row W10a, tests only).
 *
 * Unit/route tests install an in-memory reader (`SNAPSHOT_TEST_READER_KEY`) or
 * port factory (`SNAPSHOT_TEST_PORTS_KEY`) scoped to the test, then reset them
 * afterwards so no live seam leaks into another test. These globals are never
 * set in production; `adapters.ts` throws `not_configured` without them.
 */
import {
  SNAPSHOT_TEST_PORTS_KEY,
  type DefaultSnapshotPorts,
  type SnapshotEnv,
} from '../adapters';
import {
  resetSnapshotRequestCacheForTests,
  SNAPSHOT_TEST_READER_KEY,
} from '../request';
import type { SnapshotReader } from '../reader';

type Holder = Record<string, unknown>;

function holder(): Holder {
  return globalThis as unknown as Holder;
}

export function installTestSnapshotReader(reader: SnapshotReader | null): void {
  const target = holder();
  if (reader === null) {
    delete target[SNAPSHOT_TEST_READER_KEY];
  } else {
    target[SNAPSHOT_TEST_READER_KEY] = reader;
  }
  resetSnapshotRequestCacheForTests();
}

export function installTestSnapshotPorts(
  factory: ((env: SnapshotEnv) => DefaultSnapshotPorts) | null,
): void {
  const target = holder();
  if (factory === null) {
    delete target[SNAPSHOT_TEST_PORTS_KEY];
  } else {
    target[SNAPSHOT_TEST_PORTS_KEY] = factory;
  }
  resetSnapshotRequestCacheForTests();
}

export function resetTestSnapshotSeams(): void {
  installTestSnapshotReader(null);
  installTestSnapshotPorts(null);
}
