// @vitest-environment jsdom
import type { ComponentProps } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { RowList } from '../../primitives/RowList';
import {
  JobRow,
  formatShortDate,
  isPostedOverdue,
  locationSummary,
  orderLocations,
} from './JobRow';
import { COUNTRY_ONLY_ROWS, makeRoleRow, REMOTE_ONLY_ROWS, SAMPLE_NOW, SAMPLE_ROWS } from './fixtures';

afterEach(() => {
  cleanup();
});

function renderRow(
  props: Partial<ComponentProps<typeof JobRow>> = {},
) {
  return render(
    <RowList in="panel">
      <JobRow row={SAMPLE_ROWS[0]} now={SAMPLE_NOW} {...props} />
    </RowList>,
  );
}

describe('JobRow', () => {
  test('renders the role as a stretched real link with company, place, columns and fuse', () => {
    renderRow();
    const link = screen.getByRole('link', { name: 'Senior Product Designer' });
    expect(link.getAttribute('href')).toBe('#job-p1');
    expect(screen.getByText('Lumen Health')).toBeTruthy();
    expect(screen.getByText('Berlin')).toBeTruthy();
    expect(screen.getByText('Hybrid')).toBeTruthy();
    expect(screen.getAllByText('Senior').length).toBeGreaterThan(0);
    expect(screen.getAllByText('€75k–90k / year').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Dec 18').length).toBeGreaterThan(0);
    expect(screen.getByText('3 h ago')).toBeTruthy();
    for (const label of ['Location:', 'Level:', 'Salary:', 'Posted:', 'Checked:']) {
      expect(screen.getByText(label)).toBeTruthy();
    }
    const checkedCell = document.querySelector(
      '[data-job-col="checked"]',
    ) as HTMLElement;
    // The whole cell's accessible text (including sr-only text) carries one
    // "Checked" prefix, from JobRow, and never Fuse's old duplicate "checked".
    expect(checkedCell.textContent).toBe('Checked: 3 h ago');
    expect(checkedCell.textContent?.match(/checked/gi)).toHaveLength(1);
    expect(checkedCell.querySelector('[data-fuse-prefix]')).toBeNull();
    expect(document.querySelector('img')).not.toBeNull();
  });

  test('puts the filter-matched location first and joins extra locations with +n', () => {
    expect(orderLocations(['Rotterdam', 'Amsterdam', 'Utrecht'], 'Amsterdam')).toEqual([
      'Amsterdam',
      'Rotterdam',
      'Utrecht',
    ]);
    expect(locationSummary(['Rotterdam', 'Amsterdam', 'Utrecht'], 'Amsterdam')).toBe(
      'Amsterdam, Rotterdam +1',
    );
    renderRow({
      row: SAMPLE_ROWS[3],
      matchedLocation: 'Amsterdam',
    });
    expect(screen.getByText('Amsterdam, Rotterdam +1')).toBeTruthy();
  });

  test('unknowns read "{Field} not stated" and remote eligibility has its own wording', () => {
    renderRow({ row: SAMPLE_ROWS[5] });
    expect(screen.getByText('Location not stated')).toBeTruthy();
    expect(screen.getByText('Work mode not stated')).toBeTruthy();
    expect(screen.getAllByText('Level not stated').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Salary not stated').length).toBeGreaterThan(0);

    cleanup();
    const remoteUnknown = makeRoleRow({
      id: 'r1',
      title: 'Remote designer',
      company: 'Remote Co',
      workMode: 'remote',
      remoteFrom: null,
    });
    renderRow({ row: remoteUnknown });
    expect(screen.getByText('Remote · eligibility not stated')).toBeTruthy();

    cleanup();
    renderRow({ row: SAMPLE_ROWS[7] });
    expect(screen.getByText('Remote · anywhere')).toBeTruthy();

    cleanup();
    renderRow({ row: SAMPLE_ROWS[8] });
    expect(screen.getByText('Remote · from Spain')).toBeTruthy();
  });

  test('remote-only rows show the new place text where cities would be, without repeating the region', () => {
    const expected = [
      'Remote · Germany, France',
      'Remote · Europe',
      'Remote · Not stated',
      'Remote · Germany, Spain, France +1',
    ] as const;
    for (const [index, text] of expected.entries()) {
      const { container, unmount } = render(
        <RowList in="panel">
          <JobRow row={REMOTE_ONLY_ROWS[index]} now={SAMPLE_NOW} />
        </RowList>,
      );
      const places = container.querySelector('[data-job-location]') as HTMLElement;
      expect(places.textContent).toBe(text);
      expect(
        places.className.includes('jb:text-text-tertiary'),
        `${text} is stated, not unknown`,
      ).toBe(false);
      const workMode = container.querySelector('[data-job-work-mode]') as HTMLElement;
      expect(workMode.textContent).toBe('Remote');
      const locationColumn = container.querySelector(
        '[data-job-col="location"]',
      ) as HTMLElement;
      expect(
        (locationColumn.textContent?.match(/Europe/g) ?? []).length,
        text,
      ).toBe(text === 'Remote · Europe' ? 1 : 0);
      unmount();
    }
  });

  test('country-only rows show the country names with no Remote prefix and the stated work mode', () => {
    const expected = [
      ['Poland', 'Work mode not stated'],
      ['Canada, United States', 'Hybrid'],
    ] as const;
    for (const [index, [place, mode]] of expected.entries()) {
      const { container, unmount } = render(
        <RowList in="panel">
          <JobRow row={COUNTRY_ONLY_ROWS[index]} now={SAMPLE_NOW} />
        </RowList>,
      );
      const places = container.querySelector('[data-job-location]') as HTMLElement;
      expect(places.textContent).toBe(place);
      expect(places.textContent).not.toContain('Remote');
      expect(places.className.includes('jb:text-text-tertiary')).toBe(false);
      const workMode = container.querySelector('[data-job-work-mode]') as HTMLElement;
      expect(workMode.textContent).toBe(mode);
      unmount();
    }
  });

  test('remote roles with cities keep the city place text and the remote-from work-mode line', () => {
    const { container } = render(
      <RowList in="panel">
        <JobRow row={SAMPLE_ROWS[8]} now={SAMPLE_NOW} />
      </RowList>,
    );
    expect(
      (container.querySelector('[data-job-location]') as HTMLElement).textContent,
    ).toBe('Madrid, Barcelona');
    expect(
      (container.querySelector('[data-job-work-mode]') as HTMLElement).textContent,
    ).toBe('Remote · from Spain');
  });

  test('without a posted date the first-seen date shows a First seen trigger and explanation', () => {
    renderRow({ row: SAMPLE_ROWS[2] });
    const trigger = screen.getByRole('button', { name: 'First seen' });
    expect(screen.getAllByText('Dec 16').length).toBeGreaterThan(0);
    expect(trigger).toBeTruthy();
    expect(screen.queryByRole('tooltip')).toBeNull();
    act(() => {
      trigger.focus();
    });
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip.textContent).toContain("didn't give a date");
    fireEvent.keyDown(trigger, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  test('60+ days old shows the delayed-dot line; recent rows do not', () => {
    renderRow({ row: SAMPLE_ROWS[4] });
    const tagText = screen.getByText('Posted 60+ days ago');
    expect(tagText.querySelector('[aria-hidden="true"]')).not.toBeNull();
    expect(isPostedOverdue('2026-10-15T09:00:00Z', SAMPLE_NOW)).toBe(true);
    expect(isPostedOverdue('2026-12-18T09:00:00Z', SAMPLE_NOW)).toBe(false);

    cleanup();
    renderRow();
    expect(screen.queryByText('Posted 60+ days ago')).toBeNull();
  });

  test('selected marks aria-current and onOpen receives the row while the link keeps its href', () => {
    const onOpen = vi.fn((_row, event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    renderRow({ selected: true, onOpen });
    const row = document.querySelector('[data-row]') as HTMLElement;
    expect(row.getAttribute('aria-current')).toBe('true');
    const link = screen.getByRole('link', { name: 'Senior Product Designer' });
    fireEvent.click(link);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe('p1');
    expect(link.getAttribute('href')).toBe('#job-p1');

    cleanup();
    renderRow();
    expect(
      (document.querySelector('[data-row]') as HTMLElement).getAttribute(
        'aria-current',
      ),
    ).toBeNull();
  });

  test('null checkedAgeMinutes renders the absolute fallback with no relative wording', () => {
    renderRow({
      row: {
        ...SAMPLE_ROWS[0],
        checkedAgeMinutes: null,
        checkedFallback: 'Dec 20, 10:42 UTC',
      },
    });
    const fuse = document.querySelector('[data-fuse="column"]') as HTMLElement;
    expect(fuse.textContent).toContain('Dec 20, 10:42 UTC');
    const checkedCell = document.querySelector(
      '[data-job-col="checked"]',
    ) as HTMLElement;
    expect(checkedCell.textContent).toBe('Checked: Dec 20, 10:42 UTC');
    expect(fuse.textContent).not.toContain('ago');
    expect(isPostedOverdue('2026-12-18T09:00:00Z', 'not-a-time')).toBe(false);
  });

  test('formats short absolute dates and falls back to initials without a logo', () => {
    expect(formatShortDate('2026-12-18T09:00:00Z')).toBe('Dec 18');
    expect(formatShortDate('not-a-date')).toBe('');
    renderRow({ row: { ...SAMPLE_ROWS[0], logo: null } });
    expect(screen.getByText('LH')).toBeTruthy();
    expect(document.querySelector('img')).toBeNull();
  });
});
