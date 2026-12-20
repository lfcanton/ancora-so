// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Chip } from './Chip';

afterEach(() => {
  cleanup();
});

describe('Chip', () => {
  test('filter shows property in secondary, value in primary, a 4 px pair gap and a shadow hairline', () => {
    const html = renderToStaticMarkup(
      <Chip as="filter" property="Level" value="Senior" onRemove={() => {}} />,
    );
    expect(html).toContain('Level');
    expect(html).toContain('Senior');
    expect(html).toContain('jb:h-(--jb-control-height)');
    expect(html).toContain('jb:rounded-pill');
    expect(html).toContain('jb:gap-(--jb-inline-pair)');
    expect(html).toContain('jb:text-text-secondary');
    expect(html).toContain('jb:text-text-primary');
    expect(html).toContain('jb:ring-1');
    expect(html).toContain('jb:ring-border-hairline');
    const root = html.slice(0, html.indexOf('>') + 1);
    expect(root).not.toContain('jb:border');
  });

  test('remove button has accessible name "Remove {property} {value}" and calls onRemove on click and Enter', async () => {
    const onRemove = vi.fn();
    render(
      <Chip as="filter" property="Level" value="Senior" onRemove={onRemove} />,
    );
    const button = screen.getByRole('button', { name: 'Remove Level Senior' });
    const user = userEvent.setup();
    await user.click(button);
    expect(onRemove).toHaveBeenCalledTimes(1);

    button.focus();
    await user.keyboard('{Enter}');
    expect(onRemove).toHaveBeenCalledTimes(2);
  });

  test('tag is a static sm 24 label with no remove button and a shadow hairline', () => {
    const html = renderToStaticMarkup(<Chip as="tag">Figma</Chip>);
    expect(html).toContain('Figma');
    expect(html).toContain('jb:h-(--jb-control-height-small)');
    expect(html).toContain('jb:rounded-pill');
    expect(html).toContain('jb:ring-1');
    expect(html).toContain('jb:ring-border-hairline');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('jb:border');
  });
});
