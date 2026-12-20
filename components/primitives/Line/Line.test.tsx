import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Line } from './Line';

const AC_K18_COPY =
  "Data delayed. Last update 8 h ago. Roles we couldn't recheck in the last 8 hours are hidden.";

describe('Line', () => {
  test('quiet renders one sentence without a status dot', () => {
    const html = renderToStaticMarkup(<Line tone="quiet">Added Level Senior</Line>);
    expect(html).toContain('data-tone="quiet"');
    expect(html).toContain('Added Level Senior');
    expect(html).not.toContain('data-line-dot');
  });

  test('notice carries the AC-K18 copy and a decorative amber dot', () => {
    const html = renderToStaticMarkup(
      <Line tone="notice" wraps>
        {AC_K18_COPY}
      </Line>,
    );
    expect(html).toContain('data-tone="notice"');
    expect(html).toContain('Data delayed. Last update 8 h ago.');
    expect(html).toContain('recheck in the last 8 hours are hidden.');
    const dotStart = html.lastIndexOf('<span', html.indexOf('data-line-dot'));
    const dot = html.slice(dotStart, html.indexOf('data-line-text'));
    expect(dot).toContain('aria-hidden="true"');
    expect(dot).toContain('data-line-dot');
  });

  test('renders the optional mark before the sentence and the action after it', () => {
    const html = renderToStaticMarkup(
      <Line
        tone="quiet"
        mark={<span data-testid="mark">check</span>}
        action={<button type="button">Undo</button>}
      >
        Saved
      </Line>,
    );
    const markIndex = html.indexOf('data-line-mark');
    const textIndex = html.indexOf('data-line-text');
    const actionIndex = html.indexOf('data-line-action');
    expect(markIndex).toBeGreaterThan(-1);
    expect(textIndex).toBeGreaterThan(markIndex);
    expect(actionIndex).toBeGreaterThan(textIndex);
    expect(html).toContain('Saved');
    expect(html).toContain('Undo');
  });
});
