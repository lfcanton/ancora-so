/**
 * W10a-2: one request is pinned to one generation across generateMetadata and
 * the page render. React `cache()` is per request in Next; in Vitest the
 * `react` client build's cache is not request-scoped, so this test replaces it
 * with a memoised stand-in for one request scope and changes the pointer
 * between the metadata call and the page render.
 */
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import { SnapshotReader } from '@/lib/data/snapshot/reader';
import {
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

const requestCache = vi.hoisted(() => {
  const maps: Array<Map<string, unknown>> = [];
  return {
    maps,
    reset(): void {
      for (const map of maps) map.clear();
    },
  };
});

vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return {
    ...actual,
    cache: <T extends (...args: never[]) => unknown>(fn: T): T => {
      const memo = new Map<string, unknown>();
      requestCache.maps.push(memo);
      return ((...args: never[]) => {
        const key = JSON.stringify(args);
        if (!memo.has(key)) memo.set(key, fn(...args));
        return memo.get(key);
      }) as T;
    },
  };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
  notFound: vi.fn((): never => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  permanentRedirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => new Headers()),
}));

import RootPage, {
  generateMetadata as rootGenerateMetadata,
} from '../app/page';
import JobPage, {
  generateMetadata as jobGenerateMetadata,
} from '../app/jobs/[idslug]/page';

const PUBLICATION = buildFixtureLivePublication();

function installLive() {
  const pointer = new InMemoryPointerPort(PUBLICATION.pointerJson);
  const blobs = loadPublicationIntoBlobs(PUBLICATION);
  const clock = createControlledClock(FIXTURE_NOW);
  installTestSnapshotReader(
    new SnapshotReader({
      pointer,
      blobs,
      now: clock.now,
      allowedOrigin: FAKE_LIVE_ORIGIN,
    }),
  );
  return { pointer, blobs, clock };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXTURE_NOW));
  vi.stubEnv('SNAPSHOT_SOURCE', 'live');
  requestCache.reset();
});

afterEach(() => {
  resetTestSnapshotSeams();
  requestCache.reset();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('W10a-2 one request pins one generation', () => {
  test('the pointer changes between generateMetadata and the Roles page render: both see the same generation', async () => {
    const live = installLive();
    const metadata = await rootGenerateMetadata({
      searchParams: Promise.resolve({}),
    });
    expect(metadata.robots).toBeUndefined();

    // The pointer moves to a broken generation after the metadata render and
    // the reader's 30 s memo lapses before the page render.
    live.pointer.setPointer('{"v":1,"broken":true}');
    live.clock.advance(31_000);
    vi.setSystemTime(new Date(Date.parse(FIXTURE_NOW) + 31_000));

    const html = renderToStaticMarkup(
      await RootPage({ searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain('Senior Product Designer');
    expect(html).toContain('data-row-link');
    expect(html).not.toContain("Roles can't be confirmed right now");
    expect(html).not.toContain("We couldn't load roles");
    expect(live.pointer.reads).toHaveLength(1);
  });

  test('the pointer changes between generateMetadata and the job page render: both see the same generation', async () => {
    const live = installLive();
    const metadata = await jobGenerateMetadata({
      params: Promise.resolve({ idslug: 'p1-senior-product-designer' }),
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });

    live.pointer.setPointer('{"v":1,"broken":true}');
    live.clock.advance(31_000);
    vi.setSystemTime(new Date(Date.parse(FIXTURE_NOW) + 31_000));

    const html = renderToStaticMarkup(
      await JobPage({
        params: Promise.resolve({ idslug: 'p1-senior-product-designer' }),
        searchParams: Promise.resolve({}),
      }),
    );
    expect(html).toContain('Senior Product Designer');
    expect(html).toContain('/out/p1?loc=0');
    expect(html).not.toContain('data-job-state="unavailable"');
    expect(live.pointer.reads).toHaveLength(1);
  });
});
