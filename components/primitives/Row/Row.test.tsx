// @vitest-environment jsdom
import { createRef } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Checkbox } from '../Checkbox';
import { Count } from '../Count';
import { Mark } from '../Mark';
import { Row } from './Row';
import { RowList } from '../RowList';

afterEach(() => {
  cleanup();
});

describe('Row', () => {
  test('link row exposes the title as a stretched link and shows aria-current when selected', () => {
    render(
      <RowList in="panel">
        <Row
          href="/jobs/1"
          title="Senior product designer"
          subtitle="Northstar Studio"
          selected
        />
      </RowList>,
    );
    const link = screen.getByRole('link', { name: 'Senior product designer' });
    expect(link.getAttribute('href')).toBe('/jobs/1');
    expect(link.className).toContain('jb:after:absolute');
    expect(link.className).toContain('jb:after:inset-[0px]');
    const row = document.querySelector('[data-row]') as HTMLElement;
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.className).toContain('jb:bg-fill-selected');
    expect(row.className).toContain('jb:rounded-row');
  });

  test('selected look follows RowList placement: raised + hairline on the page', () => {
    render(
      <RowList in="page">
        <Row density="compact" title="All roles" selected onClick={() => {}} />
      </RowList>,
    );
    const row = document.querySelector('[data-row]') as HTMLElement;
    expect(row.getAttribute('aria-current')).toBe('true');
    expect(row.className).toContain('jb:bg-surface-raised');
    expect(row.className).toContain('jb:ring-1');
    expect(row.className).toContain('jb:ring-border-hairline');
    expect(screen.getByRole('button', { name: 'All roles' })).toBeTruthy();
  });

  test('pressed marks the stretched button row with aria-pressed', () => {
    render(
      <RowList in="page">
        <Row density="compact" title="All roles" pressed onClick={() => {}} />
      </RowList>,
    );
    const pressed = screen.getByRole('button', { name: 'All roles' });
    expect(pressed.getAttribute('aria-pressed')).toBe('true');
    cleanup();
    render(
      <RowList in="page">
        <Row density="compact" title="All roles" pressed={false} onClick={() => {}} />
      </RowList>,
    );
    expect(screen.getByRole('button', { name: 'All roles' }).getAttribute('aria-pressed')).toBe(
      'false',
    );
  });

  test('disclosure button row exposes aria-expanded and aria-controls on the stretched button', () => {
    render(
      <RowList in="panel">
        <Row
          density="compact"
          title="Lumen Health"
          expanded
          controls="company-panel"
          onClick={() => {}}
        />
      </RowList>,
    );
    const button = screen.getByRole('button', { name: 'Lumen Health' });
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-controls')).toBe('company-panel');
  });

  test('button row calls onClick from the keyboard-accessible button named by its title', async () => {
    const onClick = vi.fn();
    render(
      <RowList in="page">
        <Row density="compact" title="All roles" onClick={onClick} />
      </RowList>,
    );
    const button = screen.getByRole('button', { name: 'All roles' });
    const user = userEvent.setup();
    await user.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
    button.focus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  test('muted zero-count option is not hoverable and keeps its action at 56 %', () => {
    const html = renderToStaticMarkup(
      <RowList in="page">
        <Row
          density="compact"
          title="Intern"
          muted
          actions={<Checkbox aria-label="Intern" disabled />}
        />
      </RowList>,
    );
    expect(html).toContain('jb:text-text-tertiary');
    expect(html).toContain('jb:cursor-default');
    expect(html).toContain('jb:opacity-56');
    expect(html).not.toContain('jb:hover:bg-surface-well');
    expect(html).not.toContain('jb:hover:bg-fill-hover');
  });

  test('muted row with href or onClick is inert plain text, with no link or button', async () => {
    const onClick = vi.fn();
    render(
      <RowList in="page">
        <Row
          density="compact"
          title="Intern with link"
          muted
          href="/jobs/intern"
        />
        <Row
          density="compact"
          title="Intern with action"
          muted
          onClick={onClick}
          actions={<Checkbox aria-label="Intern" disabled />}
        />
      </RowList>,
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('button')).toBeNull();
    const linkTitle = screen.getByText('Intern with link');
    const actionTitle = screen.getByText('Intern with action');
    expect(linkTitle.tagName.toLowerCase()).toBe('span');
    expect(actionTitle.tagName.toLowerCase()).toBe('span');
    const user = userEvent.setup();
    await user.click(linkTitle);
    await user.click(actionTitle);
    expect(onClick).not.toHaveBeenCalled();
  });

  test('link row with onClick keeps its href, exposes the link ref and calls the handler only for unmodified clicks', async () => {
    const onClick = vi.fn((event: { preventDefault: () => void }) => {
      event.preventDefault();
    });
    const linkRef = createRef<HTMLAnchorElement>();
    render(
      <RowList in="panel">
        <Row
          href="/jobs/1"
          linkRef={linkRef}
          onClick={onClick}
          title="Senior product designer"
          subtitle="Northstar Studio"
        />
      </RowList>,
    );
    const link = screen.getByRole('link', { name: 'Senior product designer' });
    expect(link.getAttribute('href')).toBe('/jobs/1');
    expect(linkRef.current).toBe(link);

    const user = userEvent.setup();
    await user.click(link);
    expect(onClick).toHaveBeenCalledTimes(1);
    expect(onClick.mock.calls[0][0].preventDefault).toBeTypeOf('function');

    fireEvent.click(link, { ctrlKey: true });
    fireEvent.click(link, { metaKey: true });
    fireEvent.click(link, { button: 1 });
    expect(onClick).toHaveBeenCalledTimes(1);

    link.focus();
    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(2);
    expect(linkRef.current).toBe(link);
  });

  test('checkbox row exposes exactly one native checkbox labelled by the whole row, toggles from the label and Space, with no stretched button', async () => {
    render(
      <RowList in="page">
        <Row
          density="compact"
          title="Senior"
          col={<Count>12</Count>}
          checkbox={{}}
        />
      </RowList>,
    );
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(1);
    expect(screen.queryByRole('button')).toBeNull();
    const label = checkboxes[0].closest('label') as HTMLElement;
    expect(label).not.toBeNull();
    expect(screen.getByText('Senior').closest('label')).toBe(label);
    expect(screen.getByText('12').closest('label')).toBe(label);

    const user = userEvent.setup();
    await user.click(screen.getByText('Senior'));
    expect(checkboxes[0].checked).toBe(true);

    checkboxes[0].focus();
    await user.keyboard(' ');
    expect(checkboxes[0].checked).toBe(false);
    expect(document.activeElement).toBe(checkboxes[0]);
  });

  test('checkbox rows with long labels keep each title inside its own label and toggle only their own checkbox', async () => {
    const longTitle =
      'Senior product designer, growth and monetisation platforms, remote across Europe';
    render(
      <RowList in="page">
        <Row density="compact" title={longTitle} col={<Count>12</Count>} checkbox={{}} />
        <Row density="compact" title="Product designer" col={<Count>8</Count>} checkbox={{}} />
      </RowList>,
    );
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(2);
    const labels = Array.from(
      document.querySelectorAll<HTMLLabelElement>('[data-row-label]'),
    );
    expect(labels).toHaveLength(2);
    expect(screen.getByText(longTitle).closest('label')).toBe(labels[0]);
    expect(labels[0].contains(checkboxes[0])).toBe(true);
    expect(labels[0].contains(checkboxes[1])).toBe(false);
    expect(screen.getByText('Product designer').closest('label')).toBe(labels[1]);
    expect(labels[1].contains(checkboxes[1])).toBe(true);

    const user = userEvent.setup();
    await user.click(screen.getByText(longTitle));
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(false);
    await user.click(screen.getByText('Product designer'));
    expect(checkboxes[0].checked).toBe(true);
    expect(checkboxes[1].checked).toBe(true);
  });

  test('checkbox row supports trailing and leading placements', () => {
    const { rerender } = render(
      <RowList in="panel">
        <Row density="compact" title="Trailing" checkbox={{}} />
      </RowList>,
    );
    const trailing = screen.getByRole('checkbox') as HTMLInputElement;
    const trailingTitle = screen.getByText('Trailing');
    expect(
      trailingTitle.compareDocumentPosition(trailing) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    rerender(
      <RowList in="panel">
        <Row
          density="compact"
          title="Leading"
          checkbox={{ placement: 'leading' }}
        />
      </RowList>,
    );
    const leading = screen.getByRole('checkbox') as HTMLInputElement;
    const leadingTitle = screen.getByText('Leading');
    expect(
      leading.compareDocumentPosition(leadingTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test('still suppresses hover but stays a normal row', () => {
    const html = renderToStaticMarkup(
      <RowList in="panel">
        <Row density="compact" title="Still row" still />
      </RowList>,
    );
    expect(html).not.toContain('jb:hover:bg-fill-hover');
    expect(html).toContain('data-still="true"');
  });

  test('loading is a static skeleton at the real height with no animation', () => {
    const html = renderToStaticMarkup(
      <RowList in="panel">
        <Row
          loading
          lead={<Mark of="initial" size={32} name="Northstar Studio" />}
        />
      </RowList>,
    );
    expect(html).toContain('data-loading="true"');
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('data-row-skeleton=""');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('jb:animate-');
    expect(html).not.toContain('data-row-lead');
  });

  test('title wraps and is never truncated', () => {
    const html = renderToStaticMarkup(
      <RowList in="panel">
        <Row title="A very long title that wraps" subtitle="Second line" />
      </RowList>,
    );
    expect(html).toContain('jb:break-words');
    expect(html).not.toContain('jb:truncate');
    expect(html).not.toContain('jb:whitespace-nowrap');
    expect(html).not.toContain('jb:text-ellipsis');
  });
});
