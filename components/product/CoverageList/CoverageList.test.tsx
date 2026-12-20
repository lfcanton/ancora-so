// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SAMPLE_COMPANIES } from './fixtures';
import {
  CoverageList,
  COVERAGE_EMPTY_TITLE,
  COVERAGE_ERROR_TITLE,
} from './CoverageList';
import {
  filterCoverageCompanies,
  formatCadence,
  formatCoverageChecked,
  groupCoverageCompanies,
  normalizeCompanyText,
} from './format';

afterEach(() => {
  cleanup();
});

describe('CoverageList', () => {
  test('groups companies by status in order, each header with a count and the fixed column labels', () => {
    render(<CoverageList companies={SAMPLE_COMPANIES} />);
    const headings = screen.getAllByRole('heading', { level: 2 });
    const groupHeadings = headings.filter((heading) =>
      /Unreachable|Checking|Checked in the last 8 hours/.test(
        heading.textContent ?? '',
      ),
    );
    expect(groupHeadings.map((heading) => heading.textContent)).toEqual([
      'Unreachable1',
      'Checking1',
      'Checked in the last 8 hours4',
    ]);
    for (const label of [
      'Company',
      'Hiring system',
      'Country',
      'Open roles',
      'Last checked',
      'Status',
    ]) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    expect(screen.getByText('Parcelo')).toBeTruthy();
    expect(screen.getByText('Meridian Games')).toBeTruthy();
    expect(screen.getByText('Diseño Norte')).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(
      SAMPLE_COMPANIES.length,
    );
    expect(screen.getByRole('heading', { name: /Companies\s*6/ })).toBeTruthy();
  });

  test('Open roles reads "–" unless the company is active (R18)', () => {
    render(<CoverageList companies={SAMPLE_COMPANIES} />);
    const rowFor = (name: string) =>
      screen.getByRole('button', { name }).closest('li') as HTMLElement;
    const inactive = rowFor('Parcelo');
    expect(
      inactive.querySelector('[data-coverage-col="open"]')?.textContent,
    ).toBe('–');
    expect(
      inactive.querySelector('[data-coverage-col="open"] span')?.getAttribute('title'),
    ).toBe('Hidden until we can check');
    const checking = rowFor('Meridian Games');
    expect(
      checking.querySelector('[data-coverage-col="open"]')?.textContent,
    ).toBe('–');
    const active = rowFor('Lumen Health');
    expect(
      active.querySelector('[data-coverage-col="open"]')?.textContent,
    ).toBe('2');
    const activeOne = rowFor('Northwind Mobility');
    expect(
      activeOne.querySelector('[data-coverage-col="open"]')?.textContent,
    ).toBe('1');
  });

  test('status cell names and dots match each status', () => {
    render(<CoverageList companies={SAMPLE_COMPANIES} />);
    const rowFor = (name: string) =>
      screen.getByRole('button', { name }).closest('li') as HTMLElement;
    expect(
      rowFor('Parcelo').querySelector('[data-coverage-col="status"]')?.textContent,
    ).toBe('Unreachable');
    expect(
      rowFor('Meridian Games').querySelector('[data-coverage-col="status"]')
        ?.textContent,
    ).toBe('Checking');
    expect(
      rowFor('Lumen Health').querySelector('[data-coverage-col="status"]')
        ?.textContent,
    ).toBe('Active');
    expect(
      rowFor('Lumen Health').querySelector('[data-mark-of="status"]')
        ?.getAttribute('data-mark-status'),
    ).toBe('fresh');
    expect(
      rowFor('Parcelo').querySelector('[data-mark-of="status"]')
        ?.getAttribute('data-mark-status'),
    ).toBe('closed');
    expect(
      rowFor('Meridian Games').querySelector('[data-mark-of="status"]')
        ?.getAttribute('data-mark-status'),
    ).toBe('checking');
  });

  test('company name is a stretched disclosure button with aria-expanded, aria-controls and selected aria-current', () => {
    const onOpen = vi.fn();
    const { rerender } = render(
      <CoverageList
        companies={SAMPLE_COMPANIES}
        panelId="company-panel"
        selectedId="lumen"
        onOpen={onOpen}
      />,
    );
    const button = screen.getByRole('button', { name: 'Lumen Health' });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe('company-panel');
    expect(button.closest('li')?.getAttribute('aria-current')).toBe('true');
    const other = screen.getByRole('button', { name: 'Fjordpay' });
    expect(other.getAttribute('aria-expanded')).toBe('false');
    expect(other.getAttribute('aria-controls')).toBe('company-panel');
    expect(other.closest('li')?.getAttribute('aria-current')).toBeNull();

    fireEvent.click(other);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe('fjordpay');

    rerender(
      <CoverageList
        companies={SAMPLE_COMPANIES}
        panelId="company-panel"
        selectedId={null}
        onOpen={onOpen}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Lumen Health' }).getAttribute('aria-expanded'),
    ).toBe('false');
    expect(
      screen.getByRole('button', { name: 'Lumen Health' }).closest('li')?.getAttribute(
        'aria-current',
      ),
    ).toBeNull();
  });

  test('search is accent- and case-insensitive and filters groups and counts', () => {
    const { rerender } = render(
      <CoverageList companies={SAMPLE_COMPANIES} query="diseno" />,
    );
    expect(screen.getByRole('button', { name: 'Diseño Norte' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Lumen Health' })).toBeNull();
    expect(screen.getByRole('heading', { name: /Companies\s*1/ })).toBeTruthy();

    rerender(<CoverageList companies={SAMPLE_COMPANIES} query="DISEÑO" />);
    expect(screen.getByRole('button', { name: 'Diseño Norte' })).toBeTruthy();

    rerender(<CoverageList companies={SAMPLE_COMPANIES} query="  PARCELO  " />);
    expect(screen.getByRole('button', { name: 'Parcelo' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Unreachable\s*1/ })).toBeTruthy();
  });

  test('no match shows the quoted query and Suggest it opens the form', () => {
    const onSuggest = vi.fn();
    render(
      <CoverageList
        companies={SAMPLE_COMPANIES}
        query="Acme Robotics"
        onSuggest={onSuggest}
      />,
    );
    const message = screen.getByText(/No company called “Acme Robotics” yet\./);
    expect(message).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Companies\s*0/ })).toBeTruthy();
    const suggest = screen.getByRole('button', { name: 'Suggest it' });
    fireEvent.click(suggest);
    expect(onSuggest).toHaveBeenCalledTimes(1);
    expect(onSuggest.mock.calls[0][0]).toBe(suggest);
  });

  test('loading shows skeleton rows and a polite Loading companies… status', () => {
    render(<CoverageList status="loading" />);
    expect(screen.getByText('Loading companies…')).toBeTruthy();
    const status = document.querySelector('[data-coverage-status]') as HTMLElement;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(
      document.querySelectorAll('[data-row][data-loading="true"]').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole('button')).toBeNull();
    expect(document.querySelector('[data-coverage-header]')).toBeNull();
  });

  test('empty and error states use EmptyState copy and Try again calls onRetry', () => {
    render(<CoverageList companies={[]} status="empty" />);
    expect(screen.getByRole('heading', { name: COVERAGE_EMPTY_TITLE })).toBeTruthy();
    cleanup();

    const onRetry = vi.fn();
    render(<CoverageList status="error" onRetry={onRetry} />);
    const alert = screen.getByRole('alert');
    expect(
      within(alert).getByRole('heading', { name: COVERAGE_ERROR_TITLE }),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe('Coverage formatting helpers', () => {
  test('normalizes accents and case, groups in status order and formats cadence and age', () => {
    expect(normalizeCompanyText('Diseño Norte')).toBe('diseno norte');
    const filtered = filterCoverageCompanies(SAMPLE_COMPANIES, 'DISENO');
    expect(filtered.map((company) => company.name)).toEqual(['Diseño Norte']);
    const groups = groupCoverageCompanies(SAMPLE_COMPANIES);
    expect(groups.map((group) => [group.status, group.label, group.companies.length])).toEqual([
      ['unreachable', 'Unreachable', 1],
      ['checking', 'Checking', 1],
      ['active', 'Checked in the last 8 hours', 4],
    ]);
    expect(formatCadence('15 min')).toBe('every 15 min');
    expect(formatCadence('every 1 h')).toBe('every 1 h');
    expect(formatCadence(null)).toBe('');
    expect(formatCoverageChecked(SAMPLE_COMPANIES[2])).toBe(
      '2 h ago · every 15 min',
    );
    expect(formatCoverageChecked(SAMPLE_COMPANIES[1])).toBe('Not yet · every 1 h');
  });
});
