import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test, vi } from 'vitest';

vi.mock('@/lib/data', () => ({
  getJob: () => ({ status: 'error', message: 'forced failure' }),
  requestNow: () => new Date('2026-12-20T12:00:00.000Z'),
}));

vi.mock('next/navigation', () => ({
  notFound: vi.fn((): never => {
    throw new Error('NEXT_NOT_FOUND');
  }),
  permanentRedirect: vi.fn((url: string): never => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: unknown }) => (
    <a href={href}>{children as never}</a>
  ),
}));

import Page, { generateMetadata } from './page';

describe('job page transient error (W4b-10)', () => {
  test('renders the unavailable state with no check time, no Apply and no fresh dot', async () => {
    const element = (await Page({
      params: Promise.resolve({ idslug: 'p1-senior-product-designer' }),
      searchParams: Promise.resolve({}),
    })) as ReactElement;
    const html = renderToStaticMarkup(element);
    expect(html).toContain("We can&#x27;t confirm this role is still open");
    expect(html).not.toContain('Last checked');
    expect(html).not.toContain('data-mark-status="fresh"');
    expect(html).not.toContain('/out/');
    expect(html).not.toContain('Open posting');
    expect(html).toContain('data-job-state="unavailable"');
    expect(html).toContain('see all roles');

    const metadata = await generateMetadata({
      params: Promise.resolve({ idslug: 'p1-senior-product-designer' }),
    });
    expect(metadata.title).toBe('Role unavailable · Job Board');
    expect(metadata.robots).toEqual({ index: false });
  });
});
