import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import RolesPage from './(roles)/RolesPage';
import { rolesMetadata } from './(roles)/metadata';
import { bucketRegionFromSlug } from './(roles)/routeState';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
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

describe('roles page server renderer', () => {
  test('resolves the bucket default region and renders the full list in SSR HTML with no relative checked age', () => {
    const html = renderToStaticMarkup(
      <RolesPage
        searchParams={{}}
        pathname="/"
        regionBucket="europe"
        now={FIXTURE_NOW}
      />,
    );
    expect(html).toContain('data-region-bucket="Europe"');
    expect(html).toContain('Senior Product Designer');
    expect(html).not.toMatch(/(?:checked\s+)?\d+\s+(?:min|h|d)\s+ago/i);
  });

  test('metadata comes from scope copy; the root stays indexable', () => {
    const root = rolesMetadata({ searchParams: {}, pathname: '/' });
    expect(root.title).toBe('Design roles · Job Board');
    expect(root.robots).toBeUndefined();
    const bucket = rolesMetadata({
      searchParams: { roles: 'research' },
      pathname: '/',
      regionBucket: 'europe',
    });
    expect(bucket.title).toBe('UX research roles · Job Board');
    expect(bucket.robots).toBeUndefined();
    expect(bucketRegionFromSlug('europe')).toBe('Europe');
    expect(bucketRegionFromSlug('mars')).toBeNull();
  });
});
