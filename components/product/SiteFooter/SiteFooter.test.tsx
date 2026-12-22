// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { SiteFooter } from './SiteFooter';

afterEach(() => {
  cleanup();
});

describe('SiteFooter', () => {
  test('is one contentinfo landmark with About and Privacy links and no navigation landmark', () => {
    render(<SiteFooter />);
    const footers = screen.getAllByRole('contentinfo');
    expect(footers).toHaveLength(1);
    expect(screen.queryByRole('navigation')).toBeNull();
    const footer = footers[0];
    const about = within(footer).getByRole('link', { name: 'About' });
    const privacy = within(footer).getByRole('link', { name: 'Privacy' });
    expect(about.getAttribute('href')).toBe('/about');
    expect(privacy.getAttribute('href')).toBe('/about#about-privacy');
    expect(about.getAttribute('aria-current')).toBeNull();
    expect(privacy.getAttribute('aria-current')).toBeNull();
    expect(footer.textContent).toBe('AboutPrivacy');
  });

  test('marks About as the current page only when current is about', () => {
    const { rerender } = render(<SiteFooter current="about" />);
    const about = screen.getByRole('link', { name: 'About' });
    const privacy = screen.getByRole('link', { name: 'Privacy' });
    expect(about.getAttribute('aria-current')).toBe('page');
    expect(privacy.getAttribute('aria-current')).toBeNull();

    rerender(<SiteFooter current={null} />);
    expect(
      screen.getByRole('link', { name: 'About' }).getAttribute('aria-current'),
    ).toBeNull();
  });

  test('uses a custom LinkComponent for both links and forwards href and aria-current', () => {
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

    render(<SiteFooter LinkComponent={CustomLink} current="about" />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const link of links) {
      expect(link.getAttribute('data-custom-link')).not.toBeNull();
    }
    expect(links[0].getAttribute('href')).toBe('/about');
    expect(links[0].getAttribute('aria-current')).toBe('page');
    expect(links[1].getAttribute('href')).toBe('/about#about-privacy');
    expect(links[1].getAttribute('aria-current')).toBeNull();
  });

  test('prints no copyright year, rights claim or extra text', () => {
    render(<SiteFooter />);
    const footer = screen.getByRole('contentinfo');
    expect(footer.textContent).toBe('AboutPrivacy');
    expect(footer.textContent).not.toMatch(/©|copyright|rights|\d{4}/i);
  });
});
