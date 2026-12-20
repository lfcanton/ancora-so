// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SAMPLE_NOW, SAMPLE_ROWS } from '../JobRow/fixtures';
import { ROLES_LIST_PROMISE, RolesList } from './RolesList';

afterEach(() => {
  cleanup();
});

describe('RolesList', () => {
  test('shows the Roles count header, the promise, the column header and the job rows', () => {
    render(
      <RolesList
        rows={SAMPLE_ROWS.slice(0, 3)}
        selectedId="p2"
        now={SAMPLE_NOW}
      />,
    );
    const heading = screen.getByRole('heading', { name: /Roles\s*3/ });
    expect(heading).toBeTruthy();
    expect(screen.getByText(ROLES_LIST_PROMISE)).toBeTruthy();
    expect(screen.getByText('Role')).toBeTruthy();
    expect(screen.getByText('Location')).toBeTruthy();
    expect(screen.getByText('Level')).toBeTruthy();
    expect(screen.getByText('Salary')).toBeTruthy();
    expect(screen.getByText('Posted')).toBeTruthy();
    expect(screen.getByText('Checked')).toBeTruthy();
    expect(document.querySelector('[data-roles-header]')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Senior Product Designer' })).toBeTruthy();
    const rows = document.querySelectorAll('[data-row]');
    expect(rows).toHaveLength(3);
    expect(rows[1].getAttribute('aria-current')).toBe('true');
    expect(rows[0].getAttribute('aria-current')).toBeNull();
  });

  test('passes matched locations and onOpen to the rows', () => {
    const onOpen = vi.fn((_row, event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    render(
      <RolesList
        rows={[SAMPLE_ROWS[3]]}
        matchedLocations={{ p4: 'Amsterdam' }}
        onOpen={onOpen}
        now={SAMPLE_NOW}
      />,
    );
    expect(screen.getByText('Amsterdam, Rotterdam +1')).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: 'Senior UX Researcher' }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe('p4');
  });

  test('loading shows static skeleton rows and a polite Loading roles… status', () => {
    render(<RolesList status="loading" now={SAMPLE_NOW} />);
    expect(screen.getByText('Loading roles…')).toBeTruthy();
    const status = document.querySelector('[data-roles-status]') as HTMLElement;
    expect(status.getAttribute('role')).toBe('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    const skeleton = document.querySelectorAll('[data-row][data-loading="true"]');
    expect(skeleton.length).toBeGreaterThan(0);
    expect(screen.queryByRole('link')).toBeNull();
    expect(document.querySelector('[data-roles-header]')).toBeNull();
  });

  test('loading accepts a skeleton row count and can leave the live region to the page', () => {
    render(
      <RolesList
        status="loading"
        skeletonRows={8}
        statusLive={false}
        now={SAMPLE_NOW}
      />,
    );
    expect(
      document.querySelectorAll('[data-row][data-loading="true"]'),
    ).toHaveLength(8);
    const status = document.querySelector('[data-roles-status]') as HTMLElement;
    expect(status.textContent).toBe('Loading roles…');
    expect(status.getAttribute('role')).toBeNull();
    expect(status.getAttribute('aria-live')).toBeNull();
  });

  test('empty reuses EmptyState with the copy and actions it is given', () => {
    render(
      <RolesList
        status="empty"
        count={0}
        emptyDescription="Removing the level filter would show 4 roles."
        emptyActions={<button type="button">Clear all filters</button>}
      />,
    );
    expect(screen.getByRole('heading', { name: 'No roles match' })).toBeTruthy();
    expect(screen.getByText('Removing the level filter would show 4 roles.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Clear all filters' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: /Roles\s*0/ })).toBeTruthy();
  });

  test('error reuses EmptyState with an alert and Try again calls onRetry', () => {
    const onRetry = vi.fn();
    render(<RolesList status="error" onRetry={onRetry} />);
    const alert = screen.getByRole('alert');
    expect(within(alert).getByRole('heading', { name: 'Roles could not load' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  test('a null count hides the heading count while keeping the rows and accessible column text', () => {
    render(
      <RolesList
        rows={[SAMPLE_ROWS[0]]}
        count={null}
        now={SAMPLE_NOW}
      />,
    );
    const heading = screen.getByRole('heading', { level: 2, name: 'Roles' });
    expect(heading.textContent).toBe('Roles');
    expect(screen.queryByText('1')).toBeNull();
    expect(screen.getByText('Location:')).toBeTruthy();
    expect(screen.getByText('Checked:')).toBeTruthy();
  });

  test('renders the data-delayed banner slot between the promise and the rows', () => {
    render(
      <RolesList
        rows={[SAMPLE_ROWS[0]]}
        now={SAMPLE_NOW}
        delayedBanner={<p role="status">Data delayed. Last update 7 h ago.</p>}
      />,
    );
    const banner = screen.getByText('Data delayed. Last update 7 h ago.');
    expect(banner.closest('[data-roles-delayed]')).not.toBeNull();
    expect(screen.getByRole('link', { name: 'Senior Product Designer' })).toBeTruthy();
  });
});
