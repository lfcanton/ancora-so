// @vitest-environment jsdom
import { createRef, type ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { toCoverageCompany } from '../../../lib/companies/toCoverage';
import type { CoverageCompany } from '../CoverageList/types';
import {
  CHECKING_COMPANY,
  FULL_FACTS_COMPANY,
  NO_WIKIDATA_COMPANY,
  SUBSET_CREDIT_COMPANY,
  UNREACHABLE_COMPANY,
} from '../CoverageList/fixtures';
import { CompanyPanel } from './CompanyPanel';

const CAP_FIXTURE_NOW = '2026-12-20T12:00:00.000Z';

function cappedCompany(maxRoles?: number): CoverageCompany {
  return toCoverageCompany(
    {
      id: 'co-capped',
      name: 'Northstar Studio',
      country: 'DE',
      country_name: 'Germany',
      website: 'northstar.example',
      industry: 'Software & SaaS',
      founded: 2018,
      headquarters: 'Berlin',
      size: '51–200',
      size_year: 2025,
      boards: [
        {
          ats: 'Greenhouse',
          tier: 'active',
          cadence: '15 min',
          verified_at: '2026-12-20T10:48:00.000Z',
          expires_at: '2026-12-20T18:48:00.000Z',
        },
      ],
      open_roles: 8,
      roles: Array.from({ length: 8 }, (_, index) => ({
        id: `r${index + 1}`,
        title: `Product Designer ${index + 1}`,
        locations: [{ city: 'Berlin' }],
        level: 'Senior',
      })),
    },
    { now: CAP_FIXTURE_NOW, ...(maxRoles !== undefined ? { maxRoles } : {}) },
  );
}

afterEach(() => {
  cleanup();
});

describe('CompanyPanel', () => {
  test('renders logo, name, status, links, roles, facts and the Wikidata credit', () => {
    render(<CompanyPanel company={FULL_FACTS_COMPANY} onClose={() => {}} />);
    const panel = screen.getByRole('complementary', { name: 'Lumen Health' });
    expect(panel).toBeTruthy();
    expect(
      within(panel).getByRole('heading', { level: 2, name: 'Lumen Health' }),
    ).toBeTruthy();
    expect(
      panel.querySelector('[data-mark-size="44"]'),
    ).not.toBeNull();
    expect(panel.querySelector('[data-company-status="active"]')?.textContent).toContain(
      'Checked 2 h ago at Greenhouse · every 15 min',
    );
    expect(panel.querySelector('[data-mark-of="status"]')?.getAttribute('data-mark-status')).toBe(
      'fresh',
    );

    const website = within(panel).getByRole('link', { name: /lumenhealth\.example/ });
    expect(website.getAttribute('href')).toBe('https://lumenhealth.example');
    expect(website.getAttribute('rel')).toBe('noopener noreferrer');
    expect(website.getAttribute('target')).toBe('_blank');
    const glassdoor = within(panel).getByRole('link', {
      name: /Reviews on Glassdoor/,
    });
    expect(glassdoor.getAttribute('href')).toContain('glassdoor.com');
    expect(glassdoor.getAttribute('rel')).toBe('noopener noreferrer');
    expect(glassdoor.getAttribute('target')).toBe('_blank');

    const rolesHeading = within(panel).getByRole('heading', {
      level: 3,
      name: /Open design roles\s*2/,
    });
    expect(rolesHeading).toBeTruthy();
    expect(
      within(panel).getByRole('link', { name: 'Senior Product Designer' }),
    ).toBeTruthy();
    expect(
      within(panel).getByRole('link', { name: 'Product Designer, Patient App' }),
    ).toBeTruthy();

    for (const label of [
      'Industry',
      'Founded',
      'Headquarters',
      'Size',
      'Country',
      'Hiring system',
    ]) {
      expect(within(panel).getByText(label)).toBeTruthy();
    }
    expect(within(panel).getByText('Health')).toBeTruthy();
    expect(within(panel).getByText('201–500 people')).toBeTruthy();
    expect(within(panel).getByText('Germany')).toBeTruthy();
    expect(panel.querySelector('[data-wikidata-credit]')?.textContent).toBe(
      'Founded, headquarters and size from Wikidata (CC0), size as of 2025.',
    );
  });

  test('credit names only the Wikidata fields supplied and "Not stated" fills absent facts', () => {
    render(<CompanyPanel company={SUBSET_CREDIT_COMPANY} onClose={() => {}} />);
    const subset = screen.getByRole('complementary', { name: 'Fjordpay' });
    expect(subset.querySelector('[data-wikidata-credit]')?.textContent).toBe(
      'Founded and headquarters from Wikidata (CC0).',
    );
    const notStated = within(subset).getAllByText('Not stated');
    expect(notStated.length).toBeGreaterThanOrEqual(1);
    cleanup();

    render(<CompanyPanel company={NO_WIKIDATA_COMPANY} onClose={() => {}} />);
    const none = screen.getByRole('complementary', {
      name: 'Northwind Mobility',
    });
    expect(none.querySelector('[data-wikidata-credit]')).toBeNull();
    expect(none.querySelector('[data-company-links]')?.textContent).toContain(
      'Not stated',
    );
    const values = Array.from(
      none.querySelectorAll('[data-fact-value]'),
    ).map((node) => node.textContent);
    expect(values).toEqual([
      'Not stated',
      'Not stated',
      'Not stated',
      'Not stated',
      'Germany',
      'Personio',
    ]);
  });

  test('checking and unreachable statuses and their role empty copy', () => {
    render(<CompanyPanel company={CHECKING_COMPANY} onClose={() => {}} />);
    const checking = screen.getByRole('complementary', { name: 'Meridian Games' });
    expect(checking.querySelector('[data-company-status="checking"]')?.textContent).toBe(
      'First check pending at Recruitee · every 1 h',
    );
    expect(within(checking).getByText("We haven't read its roles yet.")).toBeTruthy();
    cleanup();

    render(<CompanyPanel company={UNREACHABLE_COMPANY} onClose={() => {}} />);
    const unreachable = screen.getByRole('complementary', { name: 'Parcelo' });
    expect(
      unreachable.querySelector('[data-company-status="unreachable"]')?.textContent,
    ).toBe(
      'Unreachable for 30 h · its roles are hidden until we can check again · every 30 min',
    );
    expect(
      within(unreachable).getByText(
        "Hidden while we can't reach its hiring page, so nothing shown can be out of date.",
      ),
    ).toBeTruthy();
  });

  test('capped roles say "Showing 5 of 8" under the rows and link to the Roles search for the company', () => {
    const capped = cappedCompany();
    expect(capped.openRoles).toBe(8);
    expect(capped.roles).toHaveLength(5);
    render(<CompanyPanel company={capped} onClose={() => {}} />);
    const panel = screen.getByRole('complementary', { name: 'Northstar Studio' });
    expect(
      within(panel).getByRole('heading', {
        level: 3,
        name: /Open design roles\s*8/,
      }),
    ).toBeTruthy();
    const rowLinks = Array.from(
      panel.querySelectorAll('[data-company-roles] [data-row-link]'),
    );
    expect(rowLinks).toHaveLength(5);
    for (const link of rowLinks) {
      expect(link.getAttribute('href')).toMatch(/^\/jobs\//);
    }
    expect(within(panel).getByText('Showing 5 of 8')).toBeTruthy();
    const seeAll = within(panel).getByRole('link', {
      name: 'See all roles at Northstar Studio',
    });
    expect(seeAll.getAttribute('href')).toBe('/?region=all&q=Northstar+Studio');
    expect(panel.querySelector('[data-wikidata-credit]')?.textContent).toContain(
      'Wikidata (CC0)',
    );
  });

  test('the shown count comes from the rows, not a constant cap', () => {
    const capped = cappedCompany(3);
    expect(capped.roles).toHaveLength(3);
    expect(capped.openRoles).toBe(8);
    render(<CompanyPanel company={capped} onClose={() => {}} />);
    const panel = screen.getByRole('complementary', { name: 'Northstar Studio' });
    expect(
      within(panel).getByRole('heading', {
        level: 3,
        name: /Open design roles\s*8/,
      }),
    ).toBeTruthy();
    expect(
      panel.querySelectorAll('[data-company-roles] [data-row-link]'),
    ).toHaveLength(3);
    expect(within(panel).getByText('Showing 3 of 8')).toBeTruthy();
  });

  test('uncapped roles and zero open roles show nothing extra; hidden states stay unchanged', () => {
    render(<CompanyPanel company={FULL_FACTS_COMPANY} onClose={() => {}} />);
    const uncapped = screen.getByRole('complementary', { name: 'Lumen Health' });
    expect(uncapped.querySelector('[data-company-roles-cap]')).toBeNull();
    expect(within(uncapped).queryByText(/^Showing /)).toBeNull();
    expect(
      within(uncapped).queryByRole('link', { name: /^See all roles at / }),
    ).toBeNull();
    cleanup();

    const noRoles: CoverageCompany = {
      ...FULL_FACTS_COMPANY,
      id: 'co-none',
      name: 'Quiet Studio',
      openRoles: 0,
      roles: [],
    };
    render(<CompanyPanel company={noRoles} onClose={() => {}} />);
    const empty = screen.getByRole('complementary', { name: 'Quiet Studio' });
    expect(within(empty).getByText('No open design roles right now.')).toBeTruthy();
    expect(empty.querySelector('[data-company-roles-cap]')).toBeNull();
    cleanup();

    for (const hidden of [CHECKING_COMPANY, UNREACHABLE_COMPANY]) {
      render(<CompanyPanel company={hidden} onClose={() => {}} />);
      const panel = screen.getByRole('complementary', { name: hidden.name });
      expect(panel.querySelector('[data-company-roles-cap]')).toBeNull();
      expect(
        within(panel).queryByRole('link', { name: /^See all roles at / }),
      ).toBeNull();
      cleanup();
    }
  });

  test('the empty state follows openCount when roles are not attached', () => {
    const missingRoles: CoverageCompany = {
      ...FULL_FACTS_COMPANY,
      id: 'co-missing',
      name: 'Northstar Studio',
      openRoles: 3,
      roles: [],
    };
    render(<CompanyPanel company={missingRoles} onClose={() => {}} />);
    const panel = screen.getByRole('complementary', { name: 'Northstar Studio' });
    expect(
      within(panel).queryByText('No open design roles right now.'),
    ).toBeNull();
    expect(within(panel).getByText('Showing 0 of 3')).toBeTruthy();
    expect(
      within(panel)
        .getByRole('link', { name: 'See all roles at Northstar Studio' })
        .getAttribute('href'),
    ).toBe('/?region=all&q=Northstar+Studio');
  });

  test('uses the supplied LinkComponent for the Roles link', () => {
    function CustomLink({
      href,
      children,
      ...rest
    }: {
      href: string;
      children?: ReactNode;
      [key: string]: unknown;
    }) {
      return (
        <a href={href} data-custom-link="" {...rest}>
          {children}
        </a>
      );
    }

    render(
      <CompanyPanel
        company={cappedCompany()}
        onClose={() => {}}
        LinkComponent={CustomLink}
      />,
    );
    const seeAll = screen.getByRole('link', {
      name: 'See all roles at Northstar Studio',
    });
    expect(seeAll.getAttribute('data-custom-link')).not.toBeNull();
    expect(seeAll.getAttribute('href')).toBe('/?region=all&q=Northstar+Studio');
  });

  test('focuses the heading on open; Close and Escape call onClose and return focus', async () => {
    const user = userEvent.setup();
    const opener = document.createElement('button');
    opener.textContent = 'Open Lumen Health';
    document.body.appendChild(opener);
    opener.focus();
    const returnFocusRef = createRef<HTMLElement>();
    returnFocusRef.current = opener;
    const onClose = vi.fn();
    render(
      <CompanyPanel
        company={FULL_FACTS_COMPANY}
        onClose={onClose}
        returnFocusRef={returnFocusRef}
      />,
    );
    const heading = screen.getByRole('heading', { level: 2, name: 'Lumen Health' });
    expect(document.activeElement).toBe(heading);

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);

    onClose.mockClear();
    heading.focus();
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  test('Escape outside the panel does not close it', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <div>
        <button type="button">Outside</button>
        <CompanyPanel company={FULL_FACTS_COMPANY} onClose={onClose} />
      </div>,
    );
    const outside = screen.getByRole('button', { name: 'Outside' });
    outside.focus();
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });
});
