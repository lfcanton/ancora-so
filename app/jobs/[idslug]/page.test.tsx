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
      canonical: '/jobs/p1-senior-product-designer',
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });
  });
});
