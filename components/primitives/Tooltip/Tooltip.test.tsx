import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { TOOLTIP_DELAY_MS, Tooltip, tooltipRepeatsLabel } from './Tooltip';

describe('Tooltip', () => {
  test('renders a relative wrapper around the trigger, closed at rest', () => {
    const html = renderToStaticMarkup(
      <Tooltip content="Email alerts">
        <button type="button" aria-label="Email alerts">
          bell
        </button>
      </Tooltip>,
    );
    expect(html).toContain('jb:relative jb:inline-flex');
    expect(html).toContain('<button');
    expect(html).toContain('aria-label="Email alerts"');
    expect(html).not.toContain('role="tooltip"');
    expect(html).not.toContain('aria-describedby');
    expect(TOOLTIP_DELAY_MS).toBeGreaterThan(0);
  });

  test('preserves an existing aria-describedby on the trigger', () => {
    const html = renderToStaticMarkup(
      <Tooltip content="More filters">
        <button type="button" aria-describedby="existing-hint">
          sliders
        </button>
      </Tooltip>,
    );
    expect(html).toContain('aria-describedby="existing-hint"');
    expect(html).not.toContain('role="tooltip"');
  });

  test('skips aria-describedby when the tooltip text repeats the trigger aria-label', () => {
    expect(tooltipRepeatsLabel('Email alerts', 'Email alerts')).toBe(true);
    expect(tooltipRepeatsLabel('More filters', 'Email alerts')).toBe(false);
    expect(tooltipRepeatsLabel('Email alerts', undefined)).toBe(false);
  });
});
