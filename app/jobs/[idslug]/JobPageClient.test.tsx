// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { getJob, type JobPayload } from '@/lib/data';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '@/lib/data/fixture';
import { canonicalJobPath, toJobFacts, unavailableTimestamp } from '@/lib/job-page';
import UnavailableJobClient from './UnavailableJobClient';
import JobPageClient from './JobPageClient';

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

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function payloadFor(id: string): JobPayload {
  const result = getJob(id, { now: FIXTURE_NOW });
  if (result.status !== 'ok') {
    throw new Error(`Expected ok for ${id}, got ${result.status}`);
  }
  return result.data;
}

function renderJob(id = 'p1') {
  const payload = payloadFor(id);
  const facts = toJobFacts(payload);
  const canonicalPath = canonicalJobPath(payload.job.id, payload.job.title);
  const utils = render(
    <JobPageClient
      facts={facts}
      serverNow={FIXTURE_NOW}
      verifiedAt={payload.receipt.verified_at}
      allRolesHref="/"
      canonicalPath={canonicalPath}
    />,
  );
  return { ...utils, payload, facts, canonicalPath };
}

describe('JobPageClient', () => {
  test('one main, one h1, header with no current tab, breadcrumb link and JSON-LD', () => {
    const { container, facts, canonicalPath } = renderJob('p1');
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole('heading', { level: 1, name: facts.title }),
    ).toBeTruthy();

    const nav = screen.getByRole('navigation', { name: 'Main' });
    for (const label of ['Roles', 'Companies']) {
      expect(
        within(nav).getByRole('link', { name: label }).getAttribute('aria-current'),
      ).toBeNull();
    }
    expect(within(nav).queryByRole('link', { name: 'About' })).toBeNull();

    const footer = screen.getByRole('contentinfo');
    expect(
      within(footer).getByRole('link', { name: 'About' }).getAttribute('href'),
    ).toBe('/about');
    expect(
      within(footer).getByRole('link', { name: 'Privacy' }).getAttribute('href'),
    ).toBe('/about#about-privacy');
    expect(
      within(footer).getByRole('link', { name: 'About' }).getAttribute('aria-current'),
    ).toBeNull();

    const breadcrumb = screen.getByRole('navigation', { name: 'Breadcrumb' });
    expect(
      within(breadcrumb).getByRole('link', { name: 'Roles' }).getAttribute('href'),
    ).toBe('/');
    expect(
      breadcrumb.querySelector('[aria-current="page"]')?.textContent,
    ).toBe(facts.title);

    const scripts = Array.from(
      container.querySelectorAll('script[type="application/ld+json"]'),
    );
    expect(scripts).toHaveLength(1);
    const jsonLd = JSON.parse(scripts[0].textContent ?? '{}');
    expect(jsonLd['@type']).toBe('BreadcrumbList');
    expect(jsonLd.itemListElement).toEqual([
      { '@type': 'ListItem', position: 1, name: 'Roles', item: 'https://ancora.so/' },
      {
        '@type': 'ListItem',
        position: 2,
        name: facts.title,
        item: `https://ancora.so${canonicalPath}`,
      },
    ]);
    expect(scripts[0].textContent).not.toContain('JobPosting');
  });

  test('SSR HTML prints the absolute UTC fallback and no relative age or fresh dot', () => {
    const payload = payloadFor('p1');
    const facts = toJobFacts(payload);
    const html = renderToStaticMarkup(
      <JobPageClient
        facts={facts}
        serverNow={FIXTURE_NOW}
        verifiedAt={payload.receipt.verified_at}
        allRolesHref="/"
        canonicalPath="/jobs/p1-senior-product-designer"
      />,
    );
    expect(html).toContain('checked ');
    expect(html).toContain('Dec 20, 10:48 UTC');
    expect(html).not.toMatch(/\b\d+\s+(?:min|h|d)\s+ago\b/);
    expect(html).not.toContain('data-mark-status="fresh"');
    expect(html).not.toContain('time not stated');
  });

  test('client computes the receipt age against the serverNow clock and ticks every minute', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T12:00:00.000Z'));
    const { container } = renderJob('p1');
    const receipt = container.querySelector('[data-receipt="open"]') as HTMLElement;
    expect(receipt.textContent).toContain('checked 2 h ago');
    expect(receipt.querySelector('[data-mark-status="fresh"]')).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(60 * 60 * 1000);
    });
    expect(receipt.textContent).toContain('checked 3 h ago');
  });

  test('actions: one /out link per location, rel attributes, no target on primary, honest disabled report', () => {
    const { container } = renderJob('p22');
    const outLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('a[href^="/out/"]'),
    );
    expect(outLinks).toHaveLength(3);
    expect(outLinks.map((link) => link.getAttribute('href'))).toEqual([
      '/out/p22?loc=0',
      '/out/p22?loc=1',
      '/out/p22?loc=2',
    ]);
    const primary = outLinks[0];
    expect(primary.getAttribute('rel')).toBe('nofollow noopener');
    expect(primary.hasAttribute('target')).toBe(false);
    for (const link of outLinks.slice(1)) {
      expect(link.getAttribute('rel')).toBe('nofollow noopener noreferrer');
    }

    const companyLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('[data-company-links] a'),
    );
    expect(companyLinks).toHaveLength(2);
    for (const link of companyLinks) {
      expect(link.getAttribute('rel')).toBe('nofollow noopener noreferrer');
      expect(link.getAttribute('target')).toBe('_blank');
    }
    expect(companyLinks[0].getAttribute('href')).toBe('https://fjordpay.example');
    expect(companyLinks[1].getAttribute('href')).toContain('glassdoor.com');

    expect(container.querySelector('[data-report-note]')).toBeNull();
    expect(container.textContent).not.toContain(
      'No other open design roles here right now.',
    );
  });

  test('wires Report as closed: sends {id} with credentials omit, shows sending then the API answer, keeps focus on the status', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ status: 'sent' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    renderJob('p22');

    const report = screen.getByRole('button', { name: 'Report as closed' });
    expect((report as HTMLButtonElement).disabled).toBe(false);
    expect(report.getAttribute('aria-describedby')).toBeNull();
    fireEvent.click(report);

    const sending = screen.getByRole('status');
    expect(sending.textContent).toBe('Sending…');
    expect(document.activeElement).toBe(sending);
    expect(screen.queryByRole('button', { name: 'Report as closed' })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/report-closed');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(JSON.parse(String(init.body))).toEqual({ id: 'p22' });

    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        "Thanks. We'll recheck this role.",
      ),
    );
    expect(document.activeElement).toBe(screen.getByRole('status'));
  });

  test('only the API answer sent shows sent; limited, unavailable, ignored, error and network failure show their honest copy', async () => {
    const cases: Array<{
      label: string;
      mock: () => Promise<unknown>;
      expected: string;
    }> = [
      {
        label: 'limited',
        mock: async () => ({ json: async () => ({ status: 'limited' }) }),
        expected: "You've reported a lot today. Try again tomorrow.",
      },
      {
        label: 'unavailable',
        mock: async () => ({ json: async () => ({ status: 'unavailable' }) }),
        expected:
          "Reporting a closed job is coming soon. We haven't saved anything.",
      },
      {
        label: 'ignored',
        mock: async () => ({ json: async () => ({ status: 'ignored' }) }),
        expected:
          "That didn't go through. We haven't saved anything. Try again.",
      },
      {
        label: 'error body',
        mock: async () => ({ json: async () => ({ status: 'error' }) }),
        expected:
          "That didn't go through. We haven't saved anything. Try again.",
      },
      {
        label: 'aborted network',
        mock: async () => {
          throw new TypeError('Failed to fetch');
        },
        expected:
          "That didn't go through. We haven't saved anything. Try again.",
      },
      {
        label: 'unreadable body',
        mock: async () => ({
          json: async () => {
            throw new SyntaxError('bad json');
          },
        }),
        expected:
          "That didn't go through. We haven't saved anything. Try again.",
      },
    ];
    for (const item of cases) {
      vi.stubGlobal('fetch', vi.fn(item.mock));
      const { container, unmount } = renderJob('p1');
      fireEvent.click(
        screen.getByRole('button', { name: 'Report as closed' }),
      );
      await waitFor(() =>
        expect(screen.getByRole('status').textContent, item.label).toBe(
          item.expected,
        ),
      );
      expect(container.textContent, item.label).not.toContain(
        "Thanks. We'll recheck this role.",
      );
      unmount();
      vi.unstubAllGlobals();
    }
  });
});

describe('W11-2 rendered facts page with a future verified_at', () => {
  const OFFSETS = [
    { label: '+4:59', seconds: 4 * 60 + 59, fresh: true },
    { label: '+5:00', seconds: 5 * 60, fresh: true },
    { label: '+5:01', seconds: 5 * 60 + 1, fresh: false },
    { label: '+6 min', seconds: 6 * 60, fresh: false },
    { label: '+1 day', seconds: 24 * 60 * 60, fresh: false },
  ] as const;

  function sourceWithFutureReceipt(verifiedAt: string) {
    const source = structuredClone(FIXTURE_SOURCE);
    source.receipts.members.p5 = {
      verified_at: verifiedAt,
      expires_at: new Date(
        Date.parse(verifiedAt) + 8 * 60 * 60 * 1000,
      ).toISOString(),
    };
    return source;
  }

  test.each(OFFSETS)(
    'W11-2 rendered facts page $label: open with fresh dot and 1 min up to +5:00; unavailable with no time, no fresh dot, no "1 min" beyond',
    ({ seconds, fresh }) => {
      const nowMs = Date.parse(FIXTURE_NOW);
      const verifiedAt = new Date(nowMs + seconds * 1000).toISOString();
      const result = getJob('p5', {
        now: FIXTURE_NOW,
        source: sourceWithFutureReceipt(verifiedAt),
      });
      if (fresh) {
        expect(result.status).toBe('ok');
        if (result.status !== 'ok') return;
        vi.useFakeTimers();
        vi.setSystemTime(new Date(FIXTURE_NOW));
        const facts = toJobFacts(result.data);
        const { container, unmount } = render(
          <JobPageClient
            facts={facts}
            serverNow={FIXTURE_NOW}
            verifiedAt={result.data.receipt.verified_at}
            allRolesHref="/"
            canonicalPath={canonicalJobPath('p5', facts.title)}
          />,
        );
        const receipt = container.querySelector(
          '[data-receipt="open"]',
        ) as HTMLElement;
        expect(receipt.textContent).toContain('1 min ago');
        expect(receipt.querySelector('[data-mark-status="fresh"]')).not.toBeNull();
        expect(container.querySelector('a[href^="/out/"]')).not.toBeNull();
        unmount();
        vi.useRealTimers();
      } else {
        expect(result.status).toBe('unavailable');
        if (result.status !== 'unavailable') return;
        const { container } = render(
          <UnavailableJobClient
            serverNow={FIXTURE_NOW}
            timestamp={unavailableTimestamp(result)}
          />,
        );
        expect(
          screen.getByRole('heading', {
            name: "We can't confirm this role is still open",
          }),
        ).toBeTruthy();
        expect(container.querySelector('[data-mark-status="fresh"]')).toBeNull();
        expect(container.textContent).not.toContain('1 min');
        expect(container.textContent).not.toContain('Open posting');
        expect(container.querySelector('a[href^="/out/"]')).toBeNull();
        expect(container.textContent).toContain('Last checked time not stated.');
      }
    },
  );
});
