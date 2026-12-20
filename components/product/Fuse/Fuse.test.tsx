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

  test('receipt carries its meaning with the checked wording', () => {
    render(<Fuse variant="receipt" age={10 / 60} />);
    const fuse = document.querySelector('[data-fuse="receipt"]') as HTMLElement;
    expect(fuse.getAttribute('data-fuse-tone')).toBe('best');
    expect(fuse.textContent).toBe('checked 10 min ago');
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
