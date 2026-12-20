import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { ICON_NAMES, ICON_SIZES, Icon } from '@/components/primitives/Icon/Icon';

describe('Icon', () => {
  test('renders every icon at every size with currentColor', () => {
    for (const name of ICON_NAMES) {
      for (const size of ICON_SIZES) {
        const html = renderToStaticMarkup(<Icon name={name} size={size} />);
        expect(html).toContain('<svg');
        expect(html).toContain(`width="${size}"`);
        expect(html).toContain(`height="${size}"`);
        expect(html).toContain('stroke="currentColor"');
      }
    }
  });

  test('uses stroke 2 at 14 px and below, 1.75 at 16 px and above', () => {
    for (const size of ICON_SIZES) {
      const html = renderToStaticMarkup(<Icon name="search" size={size} />);
      const expected = size <= 14 ? '2' : '1.75';
      expect(html).toContain(`stroke-width="${expected}"`);
    }
    expect(renderToStaticMarkup(<Icon name="search" />)).toContain('stroke-width="1.75"');
  });

  test('is aria-hidden by default and exposed when labelled', () => {
    const decorative = renderToStaticMarkup(<Icon name="bell" />);
    expect(decorative).toContain('aria-hidden="true"');
    expect(decorative).not.toContain('role="img"');

    const labelled = renderToStaticMarkup(<Icon name="bell" label="Email alerts" />);
    expect(labelled).toContain('role="img"');
    expect(labelled).toContain('aria-label="Email alerts"');
    expect(labelled).not.toContain('aria-hidden="true"');
  });
});
