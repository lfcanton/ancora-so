// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  CHECKING_COMPANY,
  FULL_FACTS_COMPANY,
  NO_WIKIDATA_COMPANY,
  SUBSET_CREDIT_COMPANY,
  UNREACHABLE_COMPANY,
} from '../CoverageList/fixtures';
import { CompanyPanel } from './CompanyPanel';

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
