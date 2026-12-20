import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, test } from 'vitest';
import { Tag } from './Tag';

describe('Tag', () => {
  test('renders every tone with its colour and no fill', () => {
    const sample = renderToStaticMarkup(
      <div>
        <Tag>Seen Dec 18</Tag>
        <Tag tone="quiet">First seen</Tag>
        <Tag tone="overdue">Posted 60+ days ago</Tag>
        <Tag tone="moment">New</Tag>
      </div>,
    );

    expect(sample).toContain('jb:py-2');
    expect(sample).toContain('jb:text-xs');
    expect(sample).toContain('jb:text-text-secondary');
    expect(sample).toContain('jb:text-text-tertiary');
    expect(sample).toContain('jb:text-status-amber');
    expect(sample).toContain('jb:text-accent-moment');
    expect(sample).toContain('Seen Dec 18');
    expect(sample).toContain('First seen');
    expect(sample).toContain('Posted 60+ days ago');
    expect(sample).toContain('New');
    expect(sample).not.toMatch(/jb:bg-(?!current)/);
  });

  test('overdue carries a dot; the other tones do not', () => {
    const overdue = renderToStaticMarkup(
      <Tag tone="overdue">Posted 60+ days ago</Tag>,
    );
    expect(overdue).toContain('jb:size-6');
    expect(overdue).toContain('jb:bg-current');
    expect(overdue).toContain('aria-hidden="true"');

    const moment = renderToStaticMarkup(<Tag tone="moment">New</Tag>);
    expect(moment).not.toContain('jb:size-6');
  });
});
