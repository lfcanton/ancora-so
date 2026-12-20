import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Section } from './Section';

describe('Section', () => {
  test('uses the right heading level by default and allows an override', () => {
    expect(renderToStaticMarkup(<Section level="page" title="Roles" />)).toContain(
      '<h1 ',
    );
    expect(renderToStaticMarkup(<Section level="group" title="Roles" />)).toContain(
      '<h2 ',
    );
    expect(renderToStaticMarkup(<Section level="label" title="Filters" />)).toContain(
      '<h3 ',
    );
    expect(
      renderToStaticMarkup(<Section level="group" as="h4" title="Level" />),
    ).toContain('<h4 ');
  });

  test('keeps the title, count and description together in the heading', () => {
    const html = renderToStaticMarkup(
      <Section
        level="group"
        title="Roles"
        count={27}
        description="Every role here was checked at its source in the last 8 hours."
      />,
    );
    const heading = html.slice(html.indexOf('<h2 '), html.indexOf('</h2>'));
    expect(heading).toContain('Roles');
    expect(heading).toContain('>27</span>');
    expect(html).toContain('Every role here was checked at its source in the last 8 hours.');
  });

  test('renders actions after the heading and description, and omits the count when absent', () => {
    const html = renderToStaticMarkup(
      <Section
        level="group"
        title="Filters"
        description="Narrow the list."
        actions={<button type="button">Reset</button>}
      />,
    );
    const headingEnd = html.indexOf('</h2>');
    const resetIndex = html.indexOf('Reset');
    expect(resetIndex).toBeGreaterThan(headingEnd);
    expect(html).not.toContain('tabular-nums');
  });
});
