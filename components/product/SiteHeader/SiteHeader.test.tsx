// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { PRODUCT_NAME, SiteHeader } from './SiteHeader';

afterEach(() => {
  cleanup();
  Object.defineProperty(window, 'scrollY', {
    value: 0,
    writable: true,
    configurable: true,
  });
  vi.restoreAllMocks();
});

function setScrollY(value: number) {
  Object.defineProperty(window, 'scrollY', {
    value,
    writable: true,
    configurable: true,
  });
}

describe('SiteHeader', () => {
  test('shows the product name as a link home and the right-hand nav with aria-current', () => {
    const { rerender } = render(<SiteHeader current="roles" />);
    expect(PRODUCT_NAME).toBe('ancora');
    const name = screen.getByRole('link', { name: 'ancora' });
    expect(name.getAttribute('href')).toBe('/');

    const nav = screen.getByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Roles' }).getAttribute('href')).toBe('/');
    expect(
      within(nav).getByRole('link', { name: 'Companies' }).getAttribute('href'),
    ).toBe('/companies');
    expect(within(nav).getByRole('link', { name: 'About' }).getAttribute('href')).toBe(
      '/about',
    );
    expect(
      within(nav).getByRole('link', { name: 'Roles' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      within(nav).getByRole('link', { name: 'Companies' }).getAttribute('aria-current'),
    ).toBeNull();
    expect(
      within(nav).getByRole('link', { name: 'About' }).getAttribute('aria-current'),
    ).toBeNull();

    rerender(<SiteHeader current="companies" />);
    expect(
      within(nav).getByRole('link', { name: 'Companies' }).getAttribute('aria-current'),
    ).toBe('page');
    expect(
      within(nav).getByRole('link', { name: 'Roles' }).getAttribute('aria-current'),
    ).toBeNull();

    rerender(<SiteHeader current="about" />);
    expect(
      within(nav).getByRole('link', { name: 'About' }).getAttribute('aria-current'),
    ).toBe('page');

    rerender(<SiteHeader current={null} />);
    for (const label of ['Roles', 'Companies', 'About']) {
      expect(
        within(nav).getByRole('link', { name: label }).getAttribute('aria-current'),
      ).toBeNull();
    }
  });

  test('brand lockup is the Laguna logomark plus the Montserrat wordmark, named ancora', () => {
    render(<SiteHeader current="roles" />);
    const name = screen.getByRole('link', { name: 'ancora' });
    const mark = name.querySelector('[data-site-header-mark]');
    expect(mark).not.toBeNull();
    expect(mark?.getAttribute('viewBox')).toBe('0 0 340 340');
    expect(mark?.getAttribute('aria-hidden')).toBe('true');
    expect(mark?.getAttribute('fill')).toBe('var(--jb-color-brand-mark)');
    expect(mark?.querySelectorAll('path')).toHaveLength(2);
    expect(mark?.querySelectorAll('polygon')).toHaveLength(2);
    const wordmark = name.querySelector('[data-site-header-name-text]');
    expect(wordmark?.textContent).toBe('ancora');
    expect(name.className).toContain('jb:font-brand');
    expect(name.className).toContain('jb:font-bold');
    expect(name.className).toContain('jb:tracking-brand');
    expect(name.className).toContain('jb:text-text-primary');
  });

  test('rail toggle keeps its place, names its state, controls the rail and fires onToggle', async () => {
    const user = userEvent.setup();
    const onToggle = vi.fn();
    const { rerender } = render(
      <SiteHeader
        current="roles"
        railToggle={{ open: true, onToggle, controls: 'filters' }}
      />,
    );
    const toggle = screen.getByRole('button', { name: 'Hide filters' });
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    expect(toggle.getAttribute('aria-controls')).toBe('filters');
    await user.click(toggle);
    expect(onToggle).toHaveBeenCalledTimes(1);

    rerender(
      <SiteHeader
        current="roles"
        railToggle={{ open: false, onToggle, controls: 'filters' }}
      />,
    );
    const closed = screen.getByRole('button', { name: 'Show filters' });
    expect(closed.getAttribute('aria-pressed')).toBe('false');
    expect(closed.getAttribute('aria-controls')).toBe('filters');
  });

  test('the rail toggle has a tooltip on keyboard focus', async () => {
    const user = userEvent.setup();
    render(
      <SiteHeader
        current="roles"
        railToggle={{ open: false, onToggle: vi.fn(), controls: 'filters' }}
      />,
    );
    await user.tab();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Show filters' }),
    );
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toBe('Show filters');
  });

  test('Tab order is rail toggle, product name, then the nav tabs', async () => {
    const user = userEvent.setup();
    render(
      <SiteHeader
        current="roles"
        railToggle={{ open: true, onToggle: vi.fn(), controls: 'filters' }}
      />,
    );
    const expected = [
      screen.getByRole('button', { name: 'Hide filters' }),
      screen.getByRole('link', { name: 'ancora' }),
      screen.getByRole('link', { name: 'Roles' }),
      screen.getByRole('link', { name: 'Companies' }),
      screen.getByRole('link', { name: 'About' }),
    ];
    for (const element of expected) {
      await user.tab();
      expect(document.activeElement).toBe(element);
    }
  });

  test('pages without a rail keep a non-interactive spacer in the toggle slot', () => {
    const { container } = render(<SiteHeader current="about" />);
    expect(screen.queryByRole('button')).toBeNull();
    const spacer = container.querySelector('[data-site-header-spacer]');
    expect(spacer).not.toBeNull();
    expect(spacer?.getAttribute('aria-hidden')).toBe('true');
  });

  test('uses a custom name and LinkComponent for the name and nav links', () => {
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
      <SiteHeader
        current="roles"
        name="Northstar Studio"
        LinkComponent={CustomLink}
      />,
    );
    const name = screen.getByRole('link', { name: 'Northstar Studio' });
    expect(name.textContent).toBe('Northstar Studio');
    expect(name.getAttribute('data-custom-link')).not.toBeNull();
    expect(document.querySelectorAll('[data-custom-link]')).toHaveLength(4);
  });

  test('adds one passive scroll listener and removes it on unmount', () => {
    setScrollY(0);
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount } = render(<SiteHeader current="roles" />);
    const scrollCalls = addSpy.mock.calls.filter(([type]) => type === 'scroll');
    expect(scrollCalls).toHaveLength(1);
    expect(scrollCalls[0][2]).toEqual({ passive: true });
    const listener = scrollCalls[0][1];
    unmount();
    const removed = removeSpy.mock.calls.filter(([type]) => type === 'scroll');
    expect(removed).toHaveLength(1);
    expect(removed[0][1]).toBe(listener);
  });

  test('marks scrolled only once content has scrolled under the header', () => {
    setScrollY(0);
    const { container } = render(<SiteHeader current="roles" />);
    const header = container.querySelector('[data-site-header]');
    expect(header?.getAttribute('data-scrolled')).toBe('false');

    act(() => {
      setScrollY(120);
      window.dispatchEvent(new Event('scroll'));
    });
    expect(header?.getAttribute('data-scrolled')).toBe('true');

    act(() => {
      setScrollY(0);
      window.dispatchEvent(new Event('scroll'));
    });
    expect(header?.getAttribute('data-scrolled')).toBe('false');
  });

  test('starts scrolled when the page is already scrolled on mount', () => {
    setScrollY(180);
    const { container } = render(<SiteHeader current="roles" />);
    expect(
      container.querySelector('[data-site-header]')?.getAttribute('data-scrolled'),
    ).toBe('true');
  });
});
