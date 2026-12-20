import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Tabs } from './Tabs';

describe('Tabs', () => {
  test('renders a nav of links with aria-current and the selected-on-ground look', () => {
    const html = renderToStaticMarkup(
      <Tabs
        label="Primary"
        items={[
          { label: 'Roles', active: true, link: '#roles', count: 27 },
          { label: 'Companies', active: false, link: '#companies' },
        ]}
      />,
    );

    expect(html).toContain('<nav aria-label="Primary"');
    expect(html).toContain('href="#roles"');
    expect(html).toContain('href="#companies"');

    const roles = html.slice(html.indexOf('href="#roles"'));
    expect(roles).toContain('aria-current="page"');
    expect(roles).toContain('jb:bg-surface-chosen');
    expect(roles).toContain('jb:ring-1');
    expect(roles).toContain('jb:ring-border-hairline');
    expect(roles).toContain('>27</span>');

    const companies = html.slice(html.indexOf('href="#companies"'));
    expect(companies).not.toContain('aria-current');
    expect(companies).toContain('jb:bg-transparent');
    expect(companies).toContain('jb:hover:bg-fill-hover');
  });
});
