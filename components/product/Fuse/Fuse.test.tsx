// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, test } from 'vitest';
import { Fuse, formatFuseAge, fuseTone } from './Fuse';

afterEach(() => {
  cleanup();
});

describe('Fuse', () => {
  test('formats ages in minutes, hours and days and picks its tone thresholds', () => {
    expect(formatFuseAge(10 / 60)).toBe('10 min');
    expect(formatFuseAge(0)).toBe('1 min');
    expect(formatFuseAge(3)).toBe('3 h');
    expect(formatFuseAge(7)).toBe('7 h');
    expect(formatFuseAge(72)).toBe('3 d');
    expect(fuseTone(10 / 60)).toBe('best');
    expect(fuseTone(1)).toBe('default');
    expect(fuseTone(6)).toBe('default');
    expect(fuseTone(7)).toBe('late');
  });

  test('column shows only the age (JobRow owns the one Checked prefix) and an aria-hidden bar', () => {
    render(<Fuse age={3} />);
    const fuse = document.querySelector('[data-fuse="column"]') as HTMLElement;
    expect(fuse).not.toBeNull();
    expect(fuse.getAttribute('data-fuse-tone')).toBe('default');
    expect(fuse.textContent).toBe('3 h ago');
    expect(fuse.querySelector('[data-fuse-prefix]')).toBeNull();
    const bar = fuse.querySelector('[data-fuse-bar]') as HTMLElement;
    expect(bar.getAttribute('aria-hidden')).toBe('true');
    expect(bar.querySelector('[data-fuse-fill]')).not.toBeNull();
  });

  test('receipt carries its meaning with the checked wording and puts the bar on its own line', () => {
    render(<Fuse variant="receipt" age={10 / 60} />);
    const fuse = document.querySelector('[data-fuse="receipt"]') as HTMLElement;
    expect(fuse.getAttribute('data-fuse-tone')).toBe('best');
    expect(fuse.textContent).toBe('checked 10 min ago');
    // J205 O2: the outer box is flattened so the receipt text stays inline,
    // and the bar sits in its own full-width line under the receipt text.
    expect(fuse.className).toContain('jb:contents');
    const text = fuse.querySelector('[data-fuse-text]') as HTMLElement;
    expect(text.textContent).toBe('checked 10 min ago');
    const line = fuse.querySelector('[data-fuse-bar-line]') as HTMLElement;
    expect(line).not.toBeNull();
    expect(line.getAttribute('aria-hidden')).toBe('true');
    expect(line.className).toContain('jb:w-full');
    const bar = line.querySelector('[data-fuse-bar]') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(bar.getAttribute('data-fuse-label')).toBe('10 min ago');
    expect(bar.querySelector('[data-fuse-fill]')).not.toBeNull();
  });

  test('receipt suffix stays in the text run before the bar line', () => {
    render(<Fuse variant="receipt" age={3} suffix=" at Lever" />);
    const fuse = document.querySelector('[data-fuse="receipt"]') as HTMLElement;
    expect(fuse.textContent).toBe('checked 3 h ago at Lever');
    expect(fuse.querySelector('[data-fuse-text]')?.textContent).toBe(
      'checked 3 h ago',
    );
    expect(fuse.querySelector('[data-fuse-bar-line]')?.textContent).toBe('');
  });

  test('column keeps its own grid, direct bar and no receipt line', () => {
    render(<Fuse age={3} />);
    const fuse = document.querySelector('[data-fuse="column"]') as HTMLElement;
    expect(fuse.className).toContain('jb:inline-grid');
    expect(fuse.className).not.toContain('jb:contents');
    expect(fuse.querySelector('[data-fuse-bar-line]')).toBeNull();
    const bar = fuse.querySelector('[data-fuse-bar]') as HTMLElement;
    expect(bar.parentElement).toBe(fuse);
    expect(bar.className).toContain('jb:w-full');
    expect(bar.hasAttribute('data-fuse-label')).toBe(false);
  });

  test('7 h turns late; the bar fill ratio is capped at 8 hours', () => {
    const { rerender } = render(<Fuse age={7} />);
    let fuse = document.querySelector('[data-fuse]') as HTMLElement;
    expect(fuse.getAttribute('data-fuse-tone')).toBe('late');
    let fill = fuse.querySelector('[data-fuse-fill]') as HTMLElement;
    expect(Number(fill.style.getPropertyValue('--jb-fuse-ratio'))).toBeCloseTo(7 / 8);
    rerender(<Fuse age={20} />);
    fuse = document.querySelector('[data-fuse]') as HTMLElement;
    fill = fuse.querySelector('[data-fuse-fill]') as HTMLElement;
    expect(Number(fill.style.getPropertyValue('--jb-fuse-ratio'))).toBe(1);
  });

  test('SSR fallback renders an absolute time with no relative wording', () => {
    render(<Fuse age={null} fallback="Dec 20, 10:42 UTC" />);
    const fuse = document.querySelector('[data-fuse="column"]') as HTMLElement;
    expect(fuse.textContent).toContain('Dec 20, 10:42 UTC');
    expect(fuse.textContent).not.toContain('ago');
    expect(fuse.textContent).not.toContain('min');
    expect(fuse.textContent).not.toContain(' h');
  });
});
