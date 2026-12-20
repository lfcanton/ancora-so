import { beforeEach, describe, expect, test, vi } from 'vitest';

const requestHeaders = vi.hoisted(() => ({ current: new Headers() }));

vi.mock('next/headers', () => ({
  headers: vi.fn(async () => requestHeaders.current),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn(() => {
    throw new Error('NEXT_NOT_FOUND');
  }),
}));

vi.mock('next/link', () => ({
  default: () => null,
}));

import { generateMetadata } from './page';

function metadataFor(
  bucket: string,
  searchParams: Record<string, string> = {},
) {
  return generateMetadata({
    params: Promise.resolve({ bucket }),
    searchParams: Promise.resolve(searchParams),
  });
}

beforeEach(() => {
  requestHeaders.current = new Headers();
});

describe('bucket page metadata (noindex unless the proxy rewrote it)', () => {
  test('an internal proxy rewrite (x-jb-region-bucket header) stays indexable', async () => {
    requestHeaders.current = new Headers({ 'x-jb-region-bucket': 'europe' });
    const metadata = await metadataFor('europe', { roles: 'research' });
    expect(metadata.title).toBe('UX research roles · Job Board');
    expect(metadata.robots).toBeUndefined();
  });

  test('a direct bucket request without the rewrite header is noindex', async () => {
    const metadata = await metadataFor('europe', { roles: 'research' });
    expect(metadata.title).toBe('UX research roles · Job Board');
    expect(metadata.robots).toEqual({ index: false });
  });

  test('an unknown bucket is always noindex and not found', async () => {
    requestHeaders.current = new Headers({ 'x-jb-region-bucket': 'mars' });
    const metadata = await metadataFor('mars');
    expect(metadata.title).toBe('Not found · Job Board');
    expect(metadata.robots).toEqual({ index: false });
  });
});
