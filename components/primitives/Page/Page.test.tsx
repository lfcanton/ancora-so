import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Page } from './Page';

describe('Page', () => {
  test('renders a main frame with a raised panel body and forwards the width', () => {
    const html = renderToStaticMarkup(
      <Page width="reading">
        <h1>Roles</h1>
      </Page>,
    );
    expect(html).toContain('<main ');
    expect(html).toContain('data-width="reading"');
    expect(html).toContain('data-surface=""');
    expect(html).toContain('data-tone="raised"');
    expect(html).toContain('<h1>Roles</h1>');
  });

  test('defaults to full width and accepts an accessible name', () => {
    const html = renderToStaticMarkup(
      <Page aria-label="Roles page">Content</Page>,
    );
    expect(html).toContain('data-width="full"');
    expect(html).toContain('aria-label="Roles page"');
    expect(html).toContain('Content');
  });
});
