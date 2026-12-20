import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Surface } from './Surface';

describe('Surface', () => {
  test('renders its children as a div by default and honours the as element', () => {
    const div = renderToStaticMarkup(<Surface>Body</Surface>);
    expect(div).toContain('<div ');
    expect(div).toContain('Body');

    const section = renderToStaticMarkup(<Surface as="section">Body</Surface>);
    expect(section).toContain('<section ');
    expect(section).toContain('data-surface=""');
    expect(section).toContain('data-tone="raised"');
  });

  test('exposes raised, well and selected states without changing semantics', () => {
    const raised = renderToStaticMarkup(<Surface tone="raised">Raised</Surface>);
    expect(raised).toContain('data-tone="raised"');
    expect(raised).not.toContain('data-selected="true"');

    const well = renderToStaticMarkup(<Surface tone="well">Well</Surface>);
    expect(well).toContain('data-tone="well"');

    const selected = renderToStaticMarkup(
      <Surface tone="raised" selected>
        Selected
      </Surface>,
    );
    expect(selected).toContain('data-selected="true"');
    expect(selected).toContain('data-tone="raised"');
    expect(selected).toContain('Selected');
  });

  test('passes native attributes and the accessible name through', () => {
    const html = renderToStaticMarkup(
      <Surface as="section" aria-label="Roles" id="roles-panel">
        Roles
      </Surface>,
    );
    expect(html).toContain('aria-label="Roles"');
    expect(html).toContain('id="roles-panel"');
  });
});
