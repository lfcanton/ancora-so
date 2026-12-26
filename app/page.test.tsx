import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '@/lib/data/fixture';
import type { SnapshotSource } from '@/lib/data/source';
import RolesPage from './(roles)/RolesPage';
import { robotsForViewStatus, rolesMetadata } from './(roles)/metadata';
import { bucketRegionFromSlug } from './(roles)/routeState';
import {
  ROLES_DELAYED_EMPTY_TITLE,
  ROLES_ERROR_TITLE,
} from './(roles)/RolesPageClient';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }),
  usePathname: () => '/',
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

async function renderRoles(
  props: Parameters<typeof RolesPage>[0],
): Promise<string> {
  return renderToStaticMarkup(await RolesPage(props));
}

describe('roles page server renderer', () => {
  test('resolves the bucket default region and renders the full list in SSR HTML with no relative checked age', async () => {
    const html = await renderRoles({
      searchParams: {},
      pathname: '/',
      regionBucket: 'europe',
      now: FIXTURE_NOW,
    });
    expect(html).toContain('data-region-bucket="Europe"');
    expect(html).toContain('Senior Product Designer');
    expect(html).not.toMatch(/(?:checked\s+)?\d+\s+(?:min|h|d)\s+ago/i);
  });

  test('SSR delayed prints the neutral UTC cut time and keeps the rows', async () => {
    const cutAt = new Date(
      Date.parse(FIXTURE_NOW) - 7 * 60 * 60 * 1000,
    ).toISOString();
    const delayedSource: SnapshotSource = {
      ...FIXTURE_SOURCE,
      manifest: { ...FIXTURE_SOURCE.manifest, cut_at: cutAt },
    };
    const html = await renderRoles({
      searchParams: {},
      pathname: '/',
      regionBucket: 'europe',
      now: FIXTURE_NOW,
      source: delayedSource,
    });
    expect(html).toContain('data-roles-delayed=""');
    expect(html).toContain('Data delayed, last update Dec 20, 05:00 UTC');
    expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
    expect(html).toContain('data-row-link=""');
  });

  test('SSR delayed-empty uses its own state, never the no-match line or a zero count', async () => {
    const cutAt = new Date(
      Date.parse(FIXTURE_NOW) - 7 * 60 * 60 * 1000,
    ).toISOString();
    const delayedSource: SnapshotSource = {
      ...FIXTURE_SOURCE,
      manifest: { ...FIXTURE_SOURCE.manifest, cut_at: cutAt },
    };
    const later = new Date(
      Date.parse(FIXTURE_NOW) + 24 * 60 * 60 * 1000,
    ).toISOString();
    const html = await renderRoles({
      searchParams: {},
      pathname: '/',
      regionBucket: 'europe',
      now: later,
      source: delayedSource,
    });
    const htmlText = html.replace(/&#x27;/g, "'");
    expect(htmlText).toContain(ROLES_DELAYED_EMPTY_TITLE);
    expect(htmlText).toContain('Data delayed, last update Dec 20, 05:00 UTC.');
    expect(html).not.toContain('No roles match');
    expect(html).not.toContain('Widest filter to drop');
    expect(html).not.toContain('data-row-link');
    const headings = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map(
      (match) => match[1].replace(/<[^>]+>/g, ''),
    );
    const rolesHeading = headings.find((heading) => heading.startsWith('Roles'));
    expect(rolesHeading).toBe('Roles');
    expect(rolesHeading).not.toMatch(/\d/);
    const delayedEmptyMeta = rolesMetadata({
      searchParams: {},
      pathname: '/',
      regionBucket: 'europe',
      now: later,
      source: delayedSource,
    });
    expect(delayedEmptyMeta.robots).toEqual({ index: false });
  });

  test('SSR error from loadResults renders the error state with no partial list', async () => {
    const brokenSource: SnapshotSource = {
      ...FIXTURE_SOURCE,
      manifest: { ...FIXTURE_SOURCE.manifest, taxonomy_revision: 'broken' },
    };
    const html = await renderRoles({
      searchParams: {},
      pathname: '/',
      regionBucket: 'europe',
      now: FIXTURE_NOW,
      source: brokenSource,
    });
    expect(html.replace(/&#x27;/g, "'")).toContain(ROLES_ERROR_TITLE);
    expect(html).toContain('Try again');
    expect(html).not.toContain('data-row-link');
    expect(html).not.toContain('Data delayed');
    expect(html).not.toContain('No roles match');
  });

  test('SSR drops a row whose expires_at has passed at request time', async () => {
    const baseMs = Date.parse(FIXTURE_NOW);
    const active = FIXTURE_SOURCE.results.rows
      .map((row) => ({
        row,
        expiresAt: Date.parse(
          FIXTURE_SOURCE.receipts.members[row.id].expires_at,
        ),
      }))
      .filter((item) => item.expiresAt > baseMs)
      .sort((a, b) => a.expiresAt - b.expiresAt);
    const first = active[0];
    const href = `href="${first.row.href}"`;
    const before = await renderRoles({
      searchParams: { q: first.row.title },
      pathname: '/',
      regionBucket: 'europe',
      now: FIXTURE_NOW,
    });
    expect(before).toContain(href);
    const after = await renderRoles({
      searchParams: { q: first.row.title },
      pathname: '/',
      regionBucket: 'europe',
      now: new Date(first.expiresAt + 1000).toISOString(),
    });
    expect(after).not.toContain(href);
  });

  test('metadata comes from scope copy; the root stays indexable', () => {
    const root = rolesMetadata({
      searchParams: {},
      pathname: '/',
      now: FIXTURE_NOW,
    });
    expect(root.title).toBe('Design roles · ancora');
    expect(root.robots).toBeUndefined();
    const bucket = rolesMetadata({
      searchParams: { roles: 'research' },
      pathname: '/',
      regionBucket: 'europe',
      now: FIXTURE_NOW,
    });
    expect(bucket.title).toBe('UX research roles · ancora');
    expect(bucket.robots).toBeUndefined();
    expect(bucketRegionFromSlug('europe')).toBe('Europe');
    expect(bucketRegionFromSlug('mars')).toBeNull();
  });

  test('SSR error and unavailable metadata are noindex, including internal bucket rewrites', () => {
    const brokenSource: SnapshotSource = {
      ...FIXTURE_SOURCE,
      manifest: { ...FIXTURE_SOURCE.manifest, taxonomy_revision: 'broken' },
    };
    const rootError = rolesMetadata({
      searchParams: {},
      pathname: '/',
      now: FIXTURE_NOW,
      source: brokenSource,
    });
    expect(rootError.robots).toEqual({ index: false });
    const bucketError = rolesMetadata({
      searchParams: { roles: 'research' },
      pathname: '/',
      regionBucket: 'europe',
      now: FIXTURE_NOW,
      source: brokenSource,
    });
    expect(bucketError.robots).toEqual({ index: false });
    expect(robotsForViewStatus('error')).toEqual({ index: false });
    expect(robotsForViewStatus('unavailable')).toEqual({ index: false });
    expect(robotsForViewStatus('ready')).toBeUndefined();
    expect(robotsForViewStatus('empty')).toBeUndefined();
    expect(robotsForViewStatus('empty', true)).toEqual({ index: false });
    expect(robotsForViewStatus('ready', true)).toBeUndefined();
  });
});
