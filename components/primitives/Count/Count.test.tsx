import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Count } from './Count';

describe('Count', () => {
  test('renders a tabular number in text-tertiary', () => {
    const html = renderToStaticMarkup(<Count>27</Count>);
    expect(html).toContain('jb:tabular-nums');
    expect(html).toContain('jb:text-text-tertiary');
    expect(html).toContain('>27</span>');
  });

  test('renders an optional screen-reader label with a number', () => {
    const html = renderToStaticMarkup(<Count label="Roles">27</Count>);
    expect(html).toContain('jb:sr-only');
    expect(html).toContain('Roles ');
    expect(html).toContain('>27</span>');
  });

  test('renders the dot form with and without a screen-reader label', () => {
    const unlabelled = renderToStaticMarkup(<Count as="dot" />);
    expect(unlabelled).toContain('jb:size-6');
    expect(unlabelled).toContain('jb:rounded-pill');
    expect(unlabelled).toContain('jb:bg-current');
    expect(unlabelled).toContain('aria-hidden="true"');

    const labelled = renderToStaticMarkup(<Count as="dot" label="New" />);
    expect(labelled).toContain('jb:sr-only');
    expect(labelled).toContain('New');
    expect(labelled).not.toContain('aria-hidden="true" class="jb:inline-flex');
  });
});
