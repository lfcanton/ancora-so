// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  RECHECK_DAILY_LIMIT,
  SUGGEST_DAILY_LIMIT,
} from '@/lib/requests/rateLimit';
import {
  CONTACT_EMAIL,
  CONTROLLER_DETAILS,
  CONTROLLER_DETAILS_MISSING_LINE,
  DATA_IS_SAMPLE,
} from '@/lib/site';
import {
  ABOUT_CANONICAL,
  ABOUT_DESCRIPTION,
  ABOUT_TITLE,
  AboutPage,
  aboutMetadata,
  PRIVACY_DRAFT_LINE,
  SAMPLE_DATA_SENTENCE,
} from './page';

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
});

function pageText(container: HTMLElement): string {
  return (container.textContent ?? '').replace(/\s+/g, ' ');
}

describe('About page', () => {
  test('metadata: indexable, absolute canonical and og:url from lib/site', () => {
    const metadata = aboutMetadata();
    expect(ABOUT_TITLE).toBe('About · ancora');
    expect(metadata.title).toBe(ABOUT_TITLE);
    expect(metadata.description).toBe(ABOUT_DESCRIPTION);
    expect(metadata.alternates).toEqual({
      canonical: 'https://ancora.so/about',
    });
    expect(metadata.openGraph).toMatchObject({
      title: ABOUT_TITLE,
      description: ABOUT_DESCRIPTION,
      type: 'website',
      url: 'https://ancora.so/about',
    });
    expect(metadata.robots).toEqual({ index: true, follow: true });
    expect(ABOUT_CANONICAL).toBe('/about');
  });

  test('one main, banner and contentinfo landmarks, one h1 and headings in order', () => {
    const { container } = render(<AboutPage />);
    expect(screen.getAllByRole('main')).toHaveLength(1);
    expect(container.querySelectorAll('header')).toHaveLength(1);
    expect(container.querySelectorAll('main')).toHaveLength(1);
    expect(screen.getAllByRole('contentinfo')).toHaveLength(1);
    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).queryByRole('link', { name: 'About' })).toBeNull();
    expect(within(nav).getByRole('link', { name: 'Roles' }).getAttribute('href')).toBe(
      '/',
    );
    expect(
      within(nav).getByRole('link', { name: 'Companies' }).getAttribute('href'),
    ).toBe('/companies');
    expect(
      within(nav).getByRole('link', { name: 'Roles' }).getAttribute('aria-current'),
    ).toBeNull();

    const footer = screen.getByRole('contentinfo');
    const aboutLink = within(footer).getByRole('link', { name: 'About' });
    expect(aboutLink.getAttribute('href')).toBe('/about');
    expect(aboutLink.getAttribute('aria-current')).toBe('page');
    const privacyLink = within(footer).getByRole('link', { name: 'Privacy' });
    expect(privacyLink.getAttribute('href')).toBe('/about#about-privacy');
    expect(privacyLink.getAttribute('aria-current')).toBeNull();

    const headings = screen.getAllByRole('heading');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(
      'About ancora',
    );
    const levels = headings.map((heading) =>
      Number(heading.tagName.slice(1)),
    );
    expect(levels[0]).toBe(1);
    for (let index = 1; index < levels.length; index += 1) {
      expect(levels[index]).toBeLessThanOrEqual(levels[index - 1] + 1);
    }
    expect(
      headings
        .filter((heading) => heading.tagName === 'H2')
        .map((heading) => heading.textContent),
    ).toEqual([
      'How it works',
      'What we don’t do',
      'Data credits',
      'Privacy notice',
    ]);
  });

  test('sample-data sentence comes from DATA_IS_SAMPLE and disappears when false', () => {
    expect(DATA_IS_SAMPLE).toBe(true);
    const withSample = render(<AboutPage />);
    expect(
      pageText(withSample.container).includes(SAMPLE_DATA_SENTENCE),
    ).toBe(true);
    expect(SAMPLE_DATA_SENTENCE).toContain('in development');
    expect(SAMPLE_DATA_SENTENCE).toContain('sample data');
    withSample.unmount();

    const live = render(<AboutPage dataIsSample={false} />);
    expect(live.container.querySelector('[data-about-sample]')).toBeNull();
    expect(pageText(live.container)).not.toContain('sample data');
  });

  test('AC-B1: sources, 8 h check rule, cadence, exclusions and credits are stated', () => {
    const { container } = render(<AboutPage />);
    const text = pageText(container);
    expect(text).toContain('public job feeds that companies publish through their applicant tracking systems');
    expect(text).toContain('robots.txt');
    expect(text).toContain('polite rates');
    expect(text).toContain('This is not running yet.');
    expect(text).toContain('We never use LinkedIn, ever.');
    expect(text).toContain('we do not copy descriptions');
    expect(text).toContain('last healthy fetch of the company’s board');
    expect(text).toContain(
      'A posting we have not been able to check in the last 8 hours is hidden from the list, and its page says “We can\'t confirm this role is still open”.',
    );
    expect(text).toContain('Confirmed closures are removed');
    expect(text).toContain('HTTP 410');
    expect(text).toContain(
      'Boards will be checked on their own cadence, which the Companies page shows once the pipeline is live.',
    );
    // The pipeline is not live: no numeric cadence is promised.
    expect(text).not.toMatch(/every \d+\s*(h|hours?|days?)\b/i);
    expect(container.querySelector('[data-about-cadence] a')?.getAttribute('href')).toBe(
      '/companies',
    );

    for (const exclusion of [
      'No LinkedIn, ever.',
      'No copied descriptions',
      'No scraping behind logins.',
      'No accounts.',
      'No ads.',
    ]) {
      expect(text, exclusion).toContain(exclusion);
    }

    const credits = container.querySelector('[data-about-credits]');
    expect(credits?.textContent).toContain('GeoNames');
    expect(credits?.textContent).toContain(
      'will supply the place names we use to match locations to countries and cities',
    );
    expect(credits?.textContent).toContain('Wikidata');
    expect(credits?.textContent).toContain(
      'will supply company facts such as founding year, headquarters and size',
    );
    expect(
      credits?.querySelector('a[href="https://www.geonames.org/"]')?.textContent,
    ).toContain('GeoNames');
    expect(
      credits?.querySelector('a[href="https://www.wikidata.org/"]')?.textContent,
    ).toContain('Wikidata');
  });

  test('sources are scoped to the plan and say the pipeline is not running yet', () => {
    expect(DATA_IS_SAMPLE).toBe(true);
    const { container } = render(<AboutPage dataIsSample={true} />);
    const sources = container.querySelector<HTMLElement>('[data-about-sources]');
    if (!sources) throw new Error('missing sources section');
    const copy = pageText(sources);
    expect(copy).toContain(
      'ancora is built to read only the public job feeds that companies publish through their applicant tracking systems, to respect each site’s robots.txt and to fetch at polite rates.',
    );
    expect(copy).toContain('This is not running yet.');
    expect(copy).not.toContain('We read only public job feeds');
    expect(copy).not.toContain('We respect robots.txt');
  });

  test('cadence is scoped to the pipeline going live and claims no live cadence', () => {
    expect(DATA_IS_SAMPLE).toBe(true);
    const { container } = render(<AboutPage dataIsSample={true} />);
    const cadence = container.querySelector<HTMLElement>('[data-about-cadence]');
    if (!cadence) throw new Error('missing cadence section');
    const copy = pageText(cadence);
    expect(copy).toContain(
      'Boards will be checked on their own cadence, which the Companies page shows once the pipeline is live.',
    );
    expect(copy).not.toContain('Boards are checked');
    expect(copy).not.toMatch(/every \d+\s*(h|hours?|days?)\b/i);
    expect(cadence.querySelector('a')?.getAttribute('href')).toBe('/companies');
  });

  test('credits are scoped to the plan and say the data is not in use yet (sample data)', () => {
    expect(DATA_IS_SAMPLE).toBe(true);
    const { container } = render(<AboutPage dataIsSample={true} />);
    const note = container.querySelector<HTMLElement>('[data-about-credits-note]');
    if (!note) throw new Error('missing credits note');
    const credits = container.querySelector<HTMLElement>('[data-about-credits]');
    if (!credits) throw new Error('missing credits list');
    const text = pageText(container);
    expect(pageText(note)).toContain(
      'ancora is built to use GeoNames place names (CC BY 4.0) and Wikidata company facts (CC0). Neither is in use yet: the companies and roles shown today are sample data.',
    );
    expect(text).not.toContain('supplies the place names');
    expect(text).not.toContain('supplies company facts');
    expect(
      credits.querySelector('a[href="https://www.geonames.org/"]')?.textContent,
    ).toContain('GeoNames');
    expect(
      credits.querySelector('a[href="https://www.wikidata.org/"]')?.textContent,
    ).toContain('Wikidata');
  });

  test('AC-B2 draft line, controller contact and the operator legal name from CONTROLLER_DETAILS', () => {
    expect(CONTROLLER_DETAILS).toEqual({
      legalName: 'Luis Fernando Cantón Balcázar',
      postalAddress: null,
    });
    expect(CONTROLLER_DETAILS_MISSING_LINE).toBe(
      'Operator details: added before launch.',
    );
    const { container } = render(<AboutPage />);
    const text = pageText(container);
    expect(PRIVACY_DRAFT_LINE).toBe('This notice is a draft pending legal review.');
    expect(container.querySelector('[data-privacy-draft]')?.textContent).toBe(
      PRIVACY_DRAFT_LINE,
    );
    expect(text).not.toContain(CONTROLLER_DETAILS_MISSING_LINE);
    const details = container.querySelector('[data-controller-details]');
    expect(details?.textContent).toBe('Luis Fernando Cantón Balcázar');
    expect(details?.textContent).not.toContain('·');
    expect(text).toContain(CONTACT_EMAIL);
    const mailLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('a[href^="mailto:"]'),
    );
    expect(mailLinks.length).toBeGreaterThanOrEqual(2);
    for (const link of mailLinks) {
      expect(link.getAttribute('href')).toBe(`mailto:${CONTACT_EMAIL}`);
    }
    expect(container.textContent).not.toContain('legal review is pending');
  });

  test('controller block prints the missing line when details are null, the name alone when the address is null, and name · address only when non-null', () => {
    const missing = render(<AboutPage controllerDetails={null} />);
    expect(
      missing.container.querySelector('[data-controller-details]')?.textContent,
    ).toBe(CONTROLLER_DETAILS_MISSING_LINE);
    missing.unmount();

    const nameOnly = render(
      <AboutPage
        controllerDetails={{
          legalName: 'Example Legal Name SL',
          postalAddress: null,
        }}
      />,
    );
    expect(
      nameOnly.container.querySelector('[data-controller-details]')?.textContent,
    ).toBe('Example Legal Name SL');
    expect(pageText(nameOnly.container)).not.toContain(
      CONTROLLER_DETAILS_MISSING_LINE,
    );
    nameOnly.unmount();

    const withAddress = render(
      <AboutPage
        controllerDetails={{
          legalName: 'Example Legal Name SL',
          postalAddress: 'test-value',
        }}
      />,
    );
    expect(
      withAddress.container.querySelector('[data-controller-details]')
        ?.textContent,
    ).toBe('Example Legal Name SL · test-value');
    expect(pageText(withAddress.container)).not.toContain(
      CONTROLLER_DETAILS_MISSING_LINE,
    );
  });

  test('AC-B2 privacy notice: both 7-day salted IP hashes, suggestion text, country, counters and retention', () => {
    const { container } = render(<AboutPage />);
    const text = pageText(container);

    const reportHash = container.querySelector('[data-ip-hash="report-closed"]');
    const suggestHash = container.querySelector('[data-ip-hash="suggest-company"]');
    expect(reportHash).not.toBeNull();
    expect(suggestHash).not.toBeNull();
    for (const item of [reportHash, suggestHash]) {
      const copy = (item?.textContent ?? '').replace(/\s+/g, ' ');
      expect(copy).toContain('salted hash of your IP address');
      expect(copy).toContain('HMAC with a daily salt');
      expect(copy).toContain('kept 7 days, then deleted');
      expect(copy).toContain('used only to limit abuse');
      expect(copy).toContain('legitimate interest');
      expect(copy).toContain('Not live yet');
    }
    expect((reportHash?.textContent ?? '').replace(/\s+/g, ' ')).toContain(
      'Reporting a closed job',
    );
    expect((suggestHash?.textContent ?? '').replace(/\s+/g, ' ')).toContain(
      'Suggesting a company',
    );
    expect(text).toContain('raw IP address is never stored');

    expect(text).toContain('keep the company name, careers URL and optional note you send until the suggestion has been handled');
    expect(text).toContain(
      'When the site is hosted, the country of the request is read to choose the default region for the results page and is not stored.',
    );
    expect(text).not.toContain('the rest is live today');
    expect(text).toContain(
      'the rest describes what happens when the site is hosted.',
    );
    expect(text).toContain(
      'aggregated counters that carry no identifier: views per region, click-outs and alert interest',
    );
    expect(text).toContain('Salted IP hashes are kept for 7 days and then deleted.');
    expect(text).toContain(
      'Suggestion text is kept until the suggestion has been handled.',
    );
  });

  test('AC-B2 processors: no processor receives data today; all five not live yet', () => {
    const { container } = render(<AboutPage />);
    const text = pageText(container);
    expect(container.querySelector('[data-processors-intro]')?.textContent).toBe(
      'No processor receives data today because nothing is deployed.',
    );
    const vercel = (
      container.querySelector('[data-processor="vercel"]')?.textContent ?? ''
    ).replace(/\s+/g, ' ');
    expect(vercel).toMatch(/Vercel\s*—\s*hosting\s*\(not live yet\)\./);
    expect(vercel).toContain('not live yet');
    expect(vercel).not.toMatch(/\(live\)/);

    for (const [name, expected] of [
      ['upstash', /Upstash/],
      ['neon', /Neon/],
      ['github', /GitHub/],
      ['anthropic', /Anthropic/],
    ] as const) {
      const item = container.querySelector(`[data-processor="${name}"]`);
      const copy = (item?.textContent ?? '').replace(/\s+/g, ' ');
      expect(copy, name).toMatch(expected);
      expect(copy, name).toContain('data pipeline goes live');
      expect(copy, name).toContain('not live yet');
    }
    const anthropic = (
      container.querySelector('[data-processor="anthropic"]')?.textContent ?? ''
    ).replace(/\s+/g, ' ');
    expect(anthropic).toContain('model calls on posting text with personal data removed');
    expect(text).toContain('rate-limit and counter storage');
    expect(text).toContain('automated pipeline runs');
  });

  test('rate-limit sentences follow RECHECK_DAILY_LIMIT and SUGGEST_DAILY_LIMIT', () => {
    const { container } = render(<AboutPage />);
    const report = (
      container.querySelector('[data-ip-hash="report-closed"]')?.textContent ?? ''
    ).replace(/\s+/g, ' ');
    const suggest = (
      container.querySelector('[data-ip-hash="suggest-company"]')?.textContent ?? ''
    ).replace(/\s+/g, ' ');
    expect(report).toContain(`at most ${RECHECK_DAILY_LIMIT} reports a day`);
    expect(suggest).toContain(`at most ${SUGGEST_DAILY_LIMIT} suggestions a day`);
  });

  test('AC-B2 rights, no cookies and no device storage claim', () => {
    const { container } = render(<AboutPage />);
    const text = pageText(container);
    for (const right of [
      'access',
      'rectification',
      'erasure',
      'restriction of processing',
      'objection',
      'complain to a supervisory authority',
    ]) {
      expect(text, right).toContain(right);
    }
    expect(text).toContain(`email ${CONTACT_EMAIL}`);

    expect(text).toContain(
      'We set no cookies, and nothing is stored on your device today.',
    );
    expect(text).not.toMatch(/local\s*storage|localStorage|sessionStorage/i);
    expect(text).not.toMatch(/first[- ]visit marker/i);
    expect(text).not.toMatch(/we use cookies|sets? cookies/i);
  });
});
