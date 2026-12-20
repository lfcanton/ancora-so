import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Checkbox } from './Checkbox';

describe('Checkbox', () => {
  test('renders a 14 px box (12 px content + 1 px border each side) with a clickable label', () => {
    const html = renderToStaticMarkup(<Checkbox label="Salary published" />);
    expect(html).toContain('<label');
    expect(html).toContain('type="checkbox"');
    expect(html).toContain('jb:size-12');
    expect(html).toContain('jb:box-content');
    expect(html).toContain('jb:border');
    expect(html).toContain('jb:appearance-none');
    expect(html).toContain('Salary published');
    expect(html).toContain('jb:border-border-field');
    expect(html).toContain('jb:bg-surface-raised');
  });

  test('is neutral when on with a primary-foreground check', () => {
    const html = renderToStaticMarkup(<Checkbox label="On" defaultChecked />);
    expect(html).toContain('jb:bg-primary');
    expect(html).toContain('jb:border-primary');
    expect(html).toContain('jb:text-primary-foreground');
    expect(html).toContain('M2.5 6.2 5 8.7 9.5 3.5');
    expect(html).toContain('checked=""');
  });

  test('renders an indeterminate dash and exposes a mixed state', () => {
    const html = renderToStaticMarkup(<Checkbox label="Level" indeterminate />);
    expect(html).toContain('aria-checked="mixed"');
    expect(html).toContain('jb:bg-primary');
    expect(html).toContain('M3 6h6');
    expect(html).not.toContain('M2.5 6.2 5 8.7 9.5 3.5');
  });

  test('draws the focus ring on the box', () => {
    const html = renderToStaticMarkup(<Checkbox label="Focus" />);
    expect(html).toContain('jb:has-[input:focus-visible]:before:absolute');
    expect(html).toContain(
      'jb:has-[input:focus-visible]:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]',
    );

    const forced = renderToStaticMarkup(
      <Checkbox label="Focus" data-state="focus" />,
    );
    expect(forced).toContain('data-state="focus"');
    expect(forced).toContain('jb:data-[state=focus]:before:absolute');
  });

  test('shows disabled at 56 percent and without a pointer cursor', () => {
    const html = renderToStaticMarkup(<Checkbox label="Disabled" disabled />);
    expect(html).toContain('disabled=""');
    expect(html).toContain('jb:opacity-56');
    expect(html).toContain('jb:cursor-not-allowed');
  });

  test('requires an accessible name through label, aria-label or aria-labelledby', () => {
    const ariaLabel = renderToStaticMarkup(<Checkbox aria-label="Salary published" />);
    expect(ariaLabel).toContain('aria-label="Salary published"');
    expect(ariaLabel).toContain('type="checkbox"');

    const labelledBy = renderToStaticMarkup(
      <Checkbox aria-labelledby="salary-heading" />,
    );
    expect(labelledBy).toContain('aria-labelledby="salary-heading"');

    // @ts-expect-error a checkbox requires label, aria-label or aria-labelledby
    const unnamed = <Checkbox />;
    expect(unnamed).toBeTruthy();
  });
});
