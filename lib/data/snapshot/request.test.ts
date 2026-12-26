import { afterEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '../fixture';
import { SOURCE_IS_FIXTURE } from '../source';
import { getJob, getResults, requestNow } from '../index';
import { openRequestSnapshot } from './request';
import { createDefaultSnapshotPorts, parseBlobOrigin } from './adapters';
import {
  InMemoryPointerPort,
  createControlledClock,
} from './testing/fakes';
import {
  installTestSnapshotPorts,
  installTestSnapshotReader,
  resetTestSnapshotSeams,
} from './testing/registry';
import {
  FAKE_LIVE_ORIGIN,
  buildFixtureLivePublication,
  loadPublicationIntoBlobs,
} from '../../../tests/__tests__/liveSnapshot';

const PUBLICATION = buildFixtureLivePublication();
const CORE_URL = PUBLICATION.pointer.core.url;

afterEach(() => {
  resetTestSnapshotSeams();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('openRequestSnapshot: fixture and live seam', () => {
  test('default fixture source works with no ports or network (AC-RD-13)', async () => {
    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.source).toBe(FIXTURE_SOURCE);
    expect(opened.generation).toBe(FIXTURE_SOURCE.manifest.generation);
    expect(opened.cutAt).toBe(FIXTURE_SOURCE.manifest.cut_at);
    expect(await opened.ensureDetails(['p1'])).toBe(true);
    const result = getResults({}, { now: FIXTURE_NOW, source: opened.source });
    expect(result.status).toBe('ok');
  });

  test('live mode without adapters or test seams fails closed with not_configured', async () => {
    vi.stubEnv('SNAPSHOT_SOURCE', 'live');
    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(false);
    if (opened.ok) return;
    expect(opened.error.kind).toBe('not_configured');
    expect(opened.cutAt).toBeNull();
    expect(() => createDefaultSnapshotPorts({})).toThrow(/not_configured/);
  });

  test('live mode after SNAPSHOT_SOURCE=live uses the installed reader and wall clock', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2030-01-02T03:04:05.000Z'));
    vi.stubEnv('SNAPSHOT_SOURCE', 'live');
    // requestNow reads the wall clock in live mode, not the fixture clock.
    expect(requestNow().toISOString()).toBe('2030-01-02T03:04:05.000Z');

    const pointer = new InMemoryPointerPort(PUBLICATION.pointerJson);
    const blobs = loadPublicationIntoBlobs(PUBLICATION);
    const clock = createControlledClock('2030-01-02T03:04:05.000Z');
    const { SnapshotReader } = await import('./reader');
    const reader = new SnapshotReader({
      pointer,
      blobs,
      now: clock.now,
      allowedOrigin: FAKE_LIVE_ORIGIN,
    });
    installTestSnapshotReader(reader);

    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.source.manifest.generation).toBe(PUBLICATION.pointer.generation);
    expect(pointer.reads).toHaveLength(1);
    expect(blobs.fetches.map((call) => call.url)).toEqual([CORE_URL]);
    expect(await opened.ensureDetails(['p1'])).toBe(true);
    // All member receipts are far in the future past 2030: the data layer
    // applies expiry per request against the live clock (fail closed).
    const stale = getResults({}, { now: '2030-01-02T03:04:05.000Z', source: opened.source });
    expect(stale.status).toBe('ok');
    if (stale.status === 'ok') expect(stale.data.rows).toHaveLength(0);
    const job = getJob('p1', { now: '2030-01-02T03:04:05.000Z', source: opened.source });
    expect(job.status).toBe('unavailable');
  });

  test('the test port factory seam feeds the default live reader (e2e preload mechanism)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXTURE_NOW));
    vi.stubEnv('SNAPSHOT_SOURCE', 'live');
    vi.stubEnv('SNAPSHOT_BLOB_ORIGIN', FAKE_LIVE_ORIGIN);
    const pointer = new InMemoryPointerPort(PUBLICATION.pointerJson);
    const blobs = loadPublicationIntoBlobs(PUBLICATION);
    installTestSnapshotPorts(() => ({ pointer, blobs }));

    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (!opened.ok) return;
    expect(opened.source.results).toEqual(FIXTURE_SOURCE.results);
    expect(pointer.reads).toHaveLength(1);
    expect(blobs.fetches.map((call) => call.url)).toEqual([CORE_URL]);
    expect(pointer.countFetchCalls).toEqual([FIXTURE_NOW.slice(0, 10)]);
    expect(await opened.ensureDetails(['p1'])).toBe(true);
  });

  test('fixture mode ignores an installed live reader and keeps the fixture source', async () => {
    const pointer = new InMemoryPointerPort(PUBLICATION.pointerJson);
    const blobs = loadPublicationIntoBlobs(PUBLICATION);
    const clock = createControlledClock(FIXTURE_NOW);
    const { SnapshotReader } = await import('./reader');
    installTestSnapshotReader(
      new SnapshotReader({
        pointer,
        blobs,
        now: clock.now,
        allowedOrigin: FAKE_LIVE_ORIGIN,
      }),
    );
    const opened = await openRequestSnapshot();
    expect(opened.ok).toBe(true);
    if (opened.ok) expect(opened.source).toBe(FIXTURE_SOURCE);
    expect(pointer.reads).toHaveLength(0);
    expect(blobs.fetches).toHaveLength(0);
  });

  test('SOURCE_IS_FIXTURE is true by default and derived from SNAPSHOT_SOURCE at module load', async () => {
    expect(SOURCE_IS_FIXTURE).toBe(true);
    vi.stubEnv('SNAPSHOT_SOURCE', 'live');
    vi.resetModules();
    const liveSource = await import('../source');
    expect(liveSource.SOURCE_IS_FIXTURE).toBe(false);
    vi.unstubAllEnvs();
    vi.resetModules();
    const fixtureSource = await import('../source');
    expect(fixtureSource.SOURCE_IS_FIXTURE).toBe(true);
  });

  test('origin parsing rejects http and non-origin values', () => {
    expect(parseBlobOrigin(FAKE_LIVE_ORIGIN)).toBe(FAKE_LIVE_ORIGIN);
    expect(parseBlobOrigin('http://127.0.0.1:3000')).toBeNull();
    expect(parseBlobOrigin('https://blob.example.com/')).toBeNull();
  });
});
