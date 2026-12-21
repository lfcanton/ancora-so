import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, test, vi } from 'vitest';

const navigationMocks = vi.hoisted(() => ({
  notFound: vi.fn((): never => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  permanentRedirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/navigation', () => ({
  notFound: navigationMocks.notFound,
  permanentRedirect: navigationMocks.permanentRedirect,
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

import Page, { dynamic, generateMetadata } from './page';

function props(
  idslug: string,
  searchParams: Record<string, string | string[]> = {},
) {
  return {
    params: Promise.resolve({ idslug }),
    searchParams: Promise.resolve(searchParams),
  };
}

beforeEach(() => {
  navigationMocks.notFound.mockClear();
  navigationMocks.permanentRedirect.mockClear();
});

describe('job facts page route', () => {
  test('is force-dynamic and renders an open job in the server HTML', async () => {
    expect(dynamic).toBe('force-dynamic');
    const element = (await Page(
      props('p1-senior-product-designer'),
    )) as ReactElement;
    const html = renderToStaticMarkup(element);
    expect(html).toContain('Senior Product Designer');
    expect(html).toContain('Lumen Health');
    expect(html).toContain('/out/p1?loc=0');
    expect(html).not.toContain('careers.lumenhealth');
    expect(html).toContain('BreadcrumbList');
    expect(html).not.toContain('JobPosting');
    expect(html).toContain('Dec 20, 10:48 UTC');
    expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
    expect(navigationMocks.notFound).not.toHaveBeenCalled();
    expect(navigationMocks.permanentRedirect).not.toHaveBeenCalled();
  });

  test('wrong slug permanently redirects to the canonical path keeping the query', async () => {
    await expect(
      Page(
        props('p1-old-title', {
          levels: 'Senior',
          roles: ['product', 'uxui'],
        }),
      ),
    ).rejects.toThrow(
      'NEXT_REDIRECT:/jobs/p1-senior-product-designer?levels=Senior&roles=product&roles=uxui',
    );
    expect(navigationMocks.permanentRedirect).toHaveBeenCalledWith(
      '/jobs/p1-senior-product-designer?levels=Senior&roles=product&roles=uxui',
    );
  });

  test('malformed path and unknown id call notFound()', async () => {
    await expect(Page(props('no-slug'))).rejects.toThrow('NEXT_NOT_FOUND');
    expect(navigationMocks.notFound).toHaveBeenCalledTimes(1);
    navigationMocks.notFound.mockClear();

    await expect(Page(props('p404-missing'))).rejects.toThrow(
      'NEXT_NOT_FOUND',
    );
    expect(navigationMocks.notFound).toHaveBeenCalledTimes(1);
  });

  test('generateMetadata returns the canonical metadata for the route params', async () => {
    const metadata = await generateMetadata({
      params: Promise.resolve({ idslug: 'p1-senior-product-designer' }),
    });
    expect(metadata.title).toBe(
      'Senior Product Designer at Lumen Health · Job Board',
    );
    expect(metadata.alternates).toEqual({
      canonical: 'https://ancora.so/jobs/p1-senior-product-designer',
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });

  test('a mixed-case slug permanently redirects to the canonical path (W4a-2)', async () => {
    await expect(
      Page(props('p1-Senior-Product-Designer')),
    ).rejects.toThrow('NEXT_REDIRECT:/jobs/p1-senior-product-designer');
    expect(navigationMocks.permanentRedirect).toHaveBeenCalledWith(
      '/jobs/p1-senior-product-designer',
    );
  });

  test('closed job renders the closed state with similar open roles, no Apply and the field link', async () => {
    const element = (await Page(
      props('p99-senior-product-designer-checkout'),
    )) as ReactElement;
    const html = renderToStaticMarkup(element);
    expect(html).toContain('Closed on Dec 17 · no longer at Pantry &amp; Co');
    expect(html).toContain('Similar open roles');
    expect(html).toContain('see all roles');
    expect(html).toContain('href="/"');
    expect(html).toContain('href="/jobs/');
    expect(html).not.toContain('/out/');
    expect(html).not.toContain('Open posting');
    expect(html).not.toContain('Report as closed');
  });

  test('unavailable job renders the contracts copy with an absolute UTC fallback and no fresh dot or Apply', async () => {
    const element = (await Page(props('p18-senior-product-designer'))) as ReactElement;
    const html = renderToStaticMarkup(element);
    expect(html).toContain("We can&#x27;t confirm this role is still open");
    expect(html).toContain('Last checked');
    expect(html).toContain('UTC');
    expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
    expect(html).not.toContain('data-mark-status="fresh"');
    expect(html).not.toContain('/out/');
    expect(html).not.toContain('Open posting');
    expect(html).toContain('see all roles');
  });

  test('known-unavailable job also renders the unavailable state with the last check time', async () => {
    const element = (await Page(props('p98-anything'))) as ReactElement;
    const html = renderToStaticMarkup(element);
    expect(html).toContain("We can&#x27;t confirm this role is still open");
    expect(html).toContain('Last checked Dec 20, 02:00 UTC');
    expect(html).not.toContain('/out/');
  });
});
