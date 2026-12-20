import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  test('renders a section heading, a decorative 32 px icon and calm copy', () => {
    const html = renderToStaticMarkup(
      <EmptyState
        icon="search"
        title="No roles match"
        description="Removing the level filter would show 4 roles."
      />,
    );
    expect(html).toContain('<h3 ');
    expect(html).toContain('No roles match');
    expect(html).toContain('Removing the level filter would show 4 roles.');
    const iconStart = html.lastIndexOf('<span', html.indexOf('data-empty-icon'));
    const icon = html.slice(iconStart, html.indexOf('<h3 '));
    expect(icon).toContain('aria-hidden="true"');
    expect(icon).toContain('width="32"');
    expect(icon).toContain('height="32"');
    expect(icon).not.toContain('role="img"');
  });

  test('gone uses h1 for a closed job', () => {
    const html = renderToStaticMarkup(
      <EmptyState kind="gone" title="This role has closed" description="It is no longer open." />,
    );
    expect(html).toContain('data-kind="gone"');
    expect(html).toContain('<h1 ');
    expect(html).not.toContain('<h3 ');
  });

  test('allows overriding the heading element while keeping the defaults', () => {
    const overridden = renderToStaticMarkup(
      <EmptyState as="h2" title="No roles match" description="Try a wider search." />,
    );
    expect(overridden).toContain('<h2 ');
    expect(overridden).not.toContain('<h3 ');

    const gone = renderToStaticMarkup(
      <EmptyState kind="gone" as="h2" title="This role has closed" />,
    );
    expect(gone).toContain('<h2 ');
    expect(gone).not.toContain('<h1 ');
  });

  test('keeps actions in reading order, secondary first and primary last', () => {
    const html = renderToStaticMarkup(
      <EmptyState
        title="No roles match"
        description="Removing the level filter would show 4 roles."
        actions={
          <>
            <button type="button">Clear all filters</button>
            <button type="button">Clear level</button>
          </>
        }
      />,
    );
    const allIndex = html.indexOf('Clear all filters');
    const levelIndex = html.indexOf('Clear level');
    expect(allIndex).toBeGreaterThan(-1);
    expect(levelIndex).toBeGreaterThan(allIndex);
  });

  test('omits the actions container when there is no offer', () => {
    const html = renderToStaticMarkup(
      <EmptyState
        icon="rotate-cw"
        title="Nothing we can vouch for right now"
        description="Our last update is late."
      />,
    );
    expect(html).not.toContain('data-empty-actions');
  });
});
