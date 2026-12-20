// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test } from 'vitest';
import { Mark, markInitials, MARK_SIZES } from './Mark';

afterEach(() => {
  cleanup();
});

describe('Mark', () => {
  test('source renders a decorative raster image with a 22 % radius and hairline shadow', () => {
    const html = renderToStaticMarkup(
      <Mark of="source" size={32} src="/logo.png" name="Northstar Studio" />,
    );
    expect(html).toContain('<img');
    expect(html).toContain('src="/logo.png"');
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('border-radius:22%');
    expect(html).toContain('jb:ring-1');
    expect(html).toContain('jb:ring-border-hairline');
    expect(html).toContain('jb:size-32');
    expect(html).toContain('jb:object-cover');
  });

  test('falls back to initials when the image is missing or fails to load', () => {
    const missing = renderToStaticMarkup(
      <Mark of="source" size={32} name="Northstar Studio" />,
    );
    expect(missing).not.toContain('<img');
    expect(missing).toContain('NS');
    expect(missing).toContain('data-mark-fallback="true"');

    render(
      <Mark of="source" size={32} src="/broken.png" name="Northstar Studio" />,
    );
    expect(document.querySelector('img')).not.toBeNull();
    fireEvent.error(document.querySelector('img') as HTMLImageElement);
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('NS')).toBeTruthy();
    expect(
      document.querySelector('[data-mark-fallback="true"]'),
    ).not.toBeNull();
  });

  test('initial shows one letter at 16 and 24, two at 32 and 44, never below 12 px', () => {
    expect(markInitials('Northstar Studio', 16)).toBe('N');
    expect(markInitials('Northstar Studio', 24)).toBe('N');
    expect(markInitials('Northstar Studio', 32)).toBe('NS');
    expect(markInitials('Northstar Studio', 44)).toBe('NS');
    expect(markInitials('Acme', 32)).toBe('AC');
    expect(markInitials('   ', 24)).toBe('?');

    for (const size of MARK_SIZES) {
      const html = renderToStaticMarkup(
        <Mark of="initial" size={size} name="Northstar Studio" />,
      );
      const expected = size >= 32 ? 'NS' : 'N';
      expect(html).toContain(`>${expected}<`);
      expect(html).toContain('jb:bg-surface-well');
      expect(html).toContain('jb:text-text-secondary');
      expect(html).toContain('jb:font-medium');
      expect(html).not.toContain('text-2xs');
    }

    const small = renderToStaticMarkup(
      <Mark of="initial" size={16} name="Northstar Studio" />,
    );
    expect(small).toContain('jb:text-xs');
    const large = renderToStaticMarkup(
      <Mark of="initial" size={44} name="Northstar Studio" />,
    );
    expect(large).toContain('jb:text-ui');
  });

  test('status dots are decorative 6 px dots with a hollow checking ring', () => {
    const fresh = renderToStaticMarkup(
      <Mark of="status" status="fresh" />,
    );
    expect(fresh).toContain('aria-hidden="true"');
    expect(fresh).toContain('jb:size-6');
    expect(fresh).toContain('jb:rounded-pill');
    expect(fresh).toContain('jb:bg-status-green');

    const delayed = renderToStaticMarkup(
      <Mark of="status" status="delayed" />,
    );
    expect(delayed).toContain('jb:bg-status-amber');

    const closed = renderToStaticMarkup(<Mark of="status" status="closed" />);
    expect(closed).toContain('jb:bg-status-error');

    const checking = renderToStaticMarkup(
      <Mark of="status" status="checking" />,
    );
    expect(checking).toContain('jb:bg-transparent');
    expect(checking).toContain('jb:ring-1');
    expect(checking).toContain('jb:ring-text-tertiary');
    expect(checking).toContain('jb:ring-inset');
  });
});
