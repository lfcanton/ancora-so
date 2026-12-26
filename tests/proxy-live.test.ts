import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import { SnapshotReader } from '@/lib/data/snapshot/reader';
import {
  InMemoryBlobPort,
  InMemoryPointerPort,
  createControlledClock,
} from '@/lib/data/snapshot/testing/fakes';
import {
  installTestSnapshotReader,
  resetTestSnapshotSeams,
} from '@/lib/data/snapshot/testing/registry';
import {
  FAKE_LIVE_ORIGIN,
  buildFixtureLivePublication,
  loadPublicationIntoBlobs,
} from './__tests__/liveSnapshot';
import { proxy } from '../proxy';
import { CLOSED_REWRITE_HEADER } from '../lib/internalToken';

const PUBLICATION = buildFixtureLivePublication();
const OPEN_PATH = '/jobs/p1-senior-product-designer';
const CLOSED_PATH = '/jobs/p99-senior-product-designer-checkout';

function install(blobMutator?: (blobs: InMemoryBlobPort) => void) {
  const pointer = new InMemoryPointerPort(PUBLICATION.pointerJson);
  const blobs = loadPublicationIntoBlobs(PUBLICATION);
  blobMutator?.(blobs);
  const clock = createControlledClock(FIXTURE_NOW);
  installTestSnapshotReader(
    new SnapshotReader({
      pointer,
      blobs,
      now: clock.now,
      allowedOrigin: FAKE_LIVE_ORIGIN,
    }),
  );
  return { pointer, blobs };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXTURE_NOW));
  vi.stubEnv('SNAPSHOT_SOURCE', 'live');
});

afterEach(() => {
  resetTestSnapshotSeams();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('proxy with SNAPSHOT_SOURCE=live', () => {
  test('an open job passes through and a confirmed closure still rewrites to the internal 410 route', async () => {
    install();
    const open = await proxy(new NextRequest(`http://localhost:3100${OPEN_PATH}`));
    expect(open.headers.get('x-middleware-next')).toBe('1');
    expect(open.headers.get('x-middleware-rewrite')).toBeNull();

    const closed = await proxy(
      new NextRequest(`http://localhost:3100${CLOSED_PATH}`),
    );
    const target = closed.headers.get('x-middleware-rewrite') ?? '';
    expect(target).toContain('/job-closed/p99-senior-product-designer-checkout');
    expect(closed.headers.get(`x-middleware-request-${CLOSED_REWRITE_HEADER}`)).toBeTruthy();
  });

  test('when the core cannot load the proxy fails open to the page (which renders unavailable)', async () => {
    install((blobs) => {
      blobs.files.delete(PUBLICATION.pointer.core.url);
    });
    const response = await proxy(
      new NextRequest(`http://localhost:3100${CLOSED_PATH}`),
    );
    expect(response.headers.get('x-middleware-next')).toBe('1');
    expect(response.headers.get('x-middleware-rewrite')).toBeNull();
  });
});
