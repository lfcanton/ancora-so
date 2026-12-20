// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test } from 'vitest';

import { Field } from '../Field';
import { Menu, type MenuItem } from './Menu';

afterEach(() => {
  cleanup();
});

const SINGLE_ITEMS: MenuItem[] = [
  { value: 'fintech', label: 'Fintech', count: 2 },
  { value: 'health', label: 'Health', count: 2 },
  { value: 'tools', label: 'Design tools', count: 1 },
];

const MULTI_ITEMS: MenuItem[] = [
  { value: 'remote', label: 'Remote', count: 12 },
  { value: 'hybrid', label: 'Hybrid', count: 8 },
  { value: 'onsite', label: 'On-site', count: 5 },
];

const SEARCH_ITEMS: MenuItem[] = [
  { value: 'de', label: 'Germany', count: 8 },
  { value: 'fr', label: 'France', count: 6 },
  { value: 'es', label: 'Spain', count: 5 },
];

const THIRTY_ITEMS: MenuItem[] = Array.from({ length: 30 }, (_, index) => ({
  value: `country-${index}`,
  label: `Country ${index + 1}`,
  count: 30 - index,
}));

describe('Menu', () => {
  test('pure disclosure ARIA, panel surface and item geometry classes', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Industry"
        selection="single"
        defaultValue="health"
        items={SINGLE_ITEMS}
        trigger={<Field as="select" label="Industry" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Industry/ });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.getAttribute('aria-haspopup')).toBeNull();
    const controlledId = trigger.getAttribute('aria-controls');
    expect(controlledId).toBeTruthy();
    const controlled = document.getElementById(controlledId as string) as HTMLElement;
    expect(controlled).not.toBeNull();
    expect(controlled.getAttribute('role')).toBe('radiogroup');
    expect(controlled.getAttribute('aria-label')).toBe('Industry');
    const panel = controlled.closest('[data-menu-panel]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.hidden).toBe(true);
    expect(panel.getAttribute('role')).not.toBe('dialog');

    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(panel.hidden).toBe(false);
    expect(panel.getAttribute('role')).toBeNull();
    expect(panel.className).toContain('jb:bg-surface-raised');
    expect(panel.className).toContain('jb:border-border-float');
    expect(panel.className).toContain('jb:shadow-float');
    expect(panel.className).toContain('jb:rounded-card');
    expect(panel.className).toContain('jb:fixed');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();

    const radiogroup = screen.getByRole('radiogroup', { name: 'Industry' });
    expect(controlled).toBe(radiogroup);
    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(radios[1].getAttribute('aria-checked')).toBe('true');
    expect(radios[0].getAttribute('aria-checked')).toBe('false');
    expect(radios[0].getAttribute('aria-label')).toBe('Fintech, 2');
    expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
    for (const item of panel.querySelectorAll<HTMLElement>('[data-menu-item]')) {
      expect(item.className).toContain('jb:h-(--jb-row-height-compact)');
      expect(item.className).toContain('jb:rounded-row');
    }
  });

  test('opens with Enter, arrow keys move items, picking keeps focus and Esc returns to trigger', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Industry"
        selection="single"
        items={SINGLE_ITEMS}
        trigger={<Field as="select" label="Industry" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Industry/ });
    trigger.focus();
    await user.keyboard('{Enter}');

    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const options = screen.getAllByRole('radio');
    expect(document.activeElement).toBe(options[0]);
    expect(options[0].tabIndex).toBe(0);
    expect(options[1].tabIndex).toBe(-1);
    expect(options[2].tabIndex).toBe(-1);

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(options[1]);
    expect(options[1].tabIndex).toBe(0);
    expect(options[0].tabIndex).toBe(-1);
    await user.keyboard(' ');
    expect(options[1].getAttribute('aria-checked')).toBe('true');
    expect(options[0].getAttribute('aria-checked')).toBe('false');
    expect(document.activeElement).toBe(options[1]);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(options[0]);
    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  test('multi-select is a group of Checkbox controls with roving tabindex and counts in names', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Work mode"
        selection="multiple"
        items={MULTI_ITEMS}
        trigger={<Field as="select" label="Work mode" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Work mode/ });
    expect(trigger.getAttribute('aria-haspopup')).toBeNull();
    const controlledId = trigger.getAttribute('aria-controls') as string;
    await user.click(trigger);

    const group = screen.getByRole('group', { name: 'Work mode' });
    expect(document.getElementById(controlledId)).toBe(group);
    const checkboxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(checkboxes).toHaveLength(3);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(screen.queryByRole('option')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Remote, 12' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Hybrid, 8' })).toBeTruthy();
    expect(document.activeElement).toBe(checkboxes[0]);
    expect(checkboxes.filter((checkbox) => checkbox.tabIndex === 0)).toHaveLength(1);
    expect(checkboxes[0].tabIndex).toBe(0);
    expect(checkboxes[1].tabIndex).toBe(-1);

    // One native checkbox per row, with the whole row as its label and a leading box.
    const row = checkboxes[0].closest('[data-menu-item]') as HTMLElement;
    const label = checkboxes[0].closest('label') as HTMLElement;
    expect(label).not.toBeNull();
    expect(row.contains(label)).toBe(true);
    expect(row.querySelectorAll('input[type="checkbox"]')).toHaveLength(1);
    expect(label.textContent).toContain('Remote');
    expect(label.textContent).toContain('12');
    const remoteText = screen.getByText('Remote');
    expect(
      checkboxes[0].compareDocumentPosition(remoteText) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await user.click(checkboxes[0]);
    expect(checkboxes[0].checked).toBe(true);
    expect(document.activeElement).toBe(checkboxes[0]);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(checkboxes[1]);
    expect(checkboxes[1].tabIndex).toBe(0);
    expect(checkboxes[0].tabIndex).toBe(-1);
    await user.keyboard(' ');
    expect(checkboxes[1].checked).toBe(true);
    expect(document.activeElement).toBe(checkboxes[1]);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    expect(document.getElementById(trigger.getAttribute('aria-controls') as string)?.closest('[data-menu-panel]')?.hasAttribute('hidden')).toBe(false);
  });

  test('search Field at the top filters items and the empty state reads No match', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Country"
        searchable
        searchPlaceholder="Search country…"
        items={SEARCH_ITEMS}
        trigger={<Field as="select" label="Country" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Country/ });
    await user.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search country' });
    expect(document.activeElement).toBe(search);
    expect(search.tabIndex).toBe(0);
    const radios = screen.getAllByRole('radio');
    expect(radios.filter((radio) => radio.tabIndex === 0)).toHaveLength(1);
    expect(radios[0].tabIndex).toBe(0);
    expect(radios[1].tabIndex).toBe(-1);
    expect(radios[2].tabIndex).toBe(-1);

    await user.keyboard('ger');
    expect(screen.getAllByRole('radio')).toHaveLength(1);
    expect(screen.getByRole('radio').textContent).toContain('Germany');

    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('radio'));
    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    await user.click(trigger);
    const searchAgain = screen.getByRole('searchbox', { name: 'Search country' });
    await user.keyboard('zzz');
    expect(screen.getByRole('status').textContent).toBe('No match');
    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(document.activeElement).toBe(searchAgain);
  });

  test('Tab out closes the menu from a middle item and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Industry"
        selection="single"
        items={SINGLE_ITEMS}
        trigger={<Field as="select" label="Industry" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Industry/ });
    await user.click(trigger);
    const options = screen.getAllByRole('radio');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(options[1]);
    await user.keyboard('{Tab}');

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  test('30-item search menu closes on Tab out within two presses', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Country"
        searchable
        searchPlaceholder="Search country…"
        items={THIRTY_ITEMS}
        trigger={<Field as="select" label="Country" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Country/ });
    await user.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search country' });
    expect(document.activeElement).toBe(search);
    expect(screen.getAllByRole('radio').filter((radio) => radio.tabIndex === 0)).toHaveLength(1);

    await user.keyboard('{Tab}');
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[0]);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.keyboard('{Tab}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  test('search input keeps Home, End, ArrowLeft and ArrowRight for text editing', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Country"
        searchable
        searchPlaceholder="Search country…"
        items={SEARCH_ITEMS}
        trigger={<Field as="select" label="Country" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Country/ });
    await user.click(trigger);
    const search = screen.getByRole('searchbox', {
      name: 'Search country',
    }) as HTMLInputElement;
    await user.type(search, 'an');
    expect(search.value).toBe('an');
    expect(document.activeElement).toBe(search);

    for (const key of ['Home', 'End', 'ArrowLeft', 'ArrowRight']) {
      const notCancelled = fireEvent.keyDown(search, { key });
      expect(notCancelled, `${key} must not be prevented`).toBe(true);
      expect(document.activeElement, `${key} keeps focus in the search`).toBe(search);
      expect(document.activeElement).not.toBe(screen.getAllByRole('radio')[0]);
    }

    await user.keyboard('{Home}');
    expect(document.activeElement).toBe(search);
    expect(search.selectionStart).toBe(0);
    await user.keyboard('X');
    expect(search.value).toBe('Xan');
    expect(document.activeElement).toBe(search);

    await user.keyboard('{End}');
    expect(document.activeElement).toBe(search);
    expect(search.selectionStart).toBe(3);
    await user.keyboard('Y');
    expect(search.value).toBe('XanY');
    expect(document.activeElement).toBe(search);
  });

  test('ArrowDown from the search moves to the first item and ArrowUp from the first returns to the search', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Country"
        searchable
        searchPlaceholder="Search country…"
        items={SEARCH_ITEMS}
        trigger={<Field as="select" label="Country" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Country/ });
    await user.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search country' });
    expect(document.activeElement).toBe(search);

    await user.keyboard('{ArrowDown}');
    const radios = screen.getAllByRole('radio');
    expect(document.activeElement).toBe(radios[0]);

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(search);

    await user.keyboard('{ArrowUp}');
    expect(document.activeElement).toBe(search);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
  });

  test('Esc in the search closes the menu and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Country"
        searchable
        searchPlaceholder="Search country…"
        items={SEARCH_ITEMS}
        trigger={<Field as="select" label="Country" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Country/ });
    await user.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search country' });
    await user.type(search, 'sp');
    expect(document.activeElement).toBe(search);

    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  test('an outside press closes without blocking the clicked button focus or click', async () => {
    const user = userEvent.setup();
    function Demo() {
      const [clicked, setClicked] = useState(false);
      return (
        <>
          <Menu
            label="Industry"
            selection="single"
            items={SINGLE_ITEMS}
            trigger={<Field as="select" label="Industry" placeholder="Any" />}
          />
          <button type="button" onClick={() => setClicked(true)}>
            {clicked ? 'Clicked' : 'Outside'}
          </button>
        </>
      );
    }
    render(<Demo />);

    const trigger = screen.getByRole('button', { name: /Industry/ });
    const outside = screen.getByRole('button', { name: 'Outside' });
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    let mousedownPrevented: boolean | null = null;
    outside.addEventListener('mousedown', (event) => {
      mousedownPrevented = event.defaultPrevented;
    });
    await user.click(outside);

    expect(mousedownPrevented).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(outside);
    expect(outside.textContent).toBe('Clicked');
  });

  test('a press on non-focusable page area closes the menu and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Industry"
        selection="single"
        items={SINGLE_ITEMS}
        trigger={<Field as="select" label="Industry" placeholder="Any" />}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Industry/ });
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    fireEvent.mouseDown(document.body);

    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  test('shows "No match" when a search filters everything out and clears back', async () => {
    const user = userEvent.setup();
    render(
      <Menu
        label="Country"
        searchable
        searchPlaceholder="Search country…"
        items={SEARCH_ITEMS}
        trigger={<Field as="select" label="Country" placeholder="Any" />}
      />,
    );
    const trigger = screen.getByRole('button', { name: /Country/ });
    await user.click(trigger);
    const search = screen.getByRole('searchbox', { name: 'Search country' });
    await user.type(search, 'zzz');
    expect(screen.getByRole('status').textContent).toBe('No match');
    const clear = screen.getByRole('button', { name: 'Clear' });
    await user.click(clear);
    expect(document.activeElement).toBe(search);
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  });

  test('inline mode closes on click, not mousedown, so a lower trigger receives its tap', async () => {
    const user = userEvent.setup();
    render(
      <div>
        <Menu
          inline
          label="Industry"
          selection="single"
          items={SINGLE_ITEMS}
          trigger={<Field as="select" label="Industry" placeholder="Any" />}
        />
        <Menu
          inline
          label="Work mode"
          selection="multiple"
          items={MULTI_ITEMS}
          trigger={<Field as="select" label="Work mode" placeholder="Any" />}
        />
      </div>,
    );
    const industry = screen.getByRole('button', { name: /Industry/ });
    const workMode = screen.getByRole('button', { name: /Work mode/ });
    await user.click(industry);
    expect(industry.getAttribute('aria-expanded')).toBe('true');

    fireEvent.mouseDown(workMode);
    expect(industry.getAttribute('aria-expanded')).toBe('true');

    await user.click(workMode);
    expect(industry.getAttribute('aria-expanded')).toBe('false');
    expect(workMode.getAttribute('aria-expanded')).toBe('true');
  });

  test('inline mode renders in place inside a dialog and Escape closes the innermost control only', async () => {
    const user = userEvent.setup();
    function DialogDemo() {
      const [dialogEscapes, setDialogEscapes] = useState(0);
      return (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Filters"
          onKeyDown={(event) => {
            if (event.key === 'Escape') setDialogEscapes((count) => count + 1);
          }}
        >
          <Menu
            inline
            label="Industry"
            selection="single"
            items={SINGLE_ITEMS}
            trigger={<Field as="select" label="Industry" placeholder="Any" />}
          />
          <output data-testid="dialog-escapes">{dialogEscapes}</output>
        </div>
      );
    }
    render(<DialogDemo />);
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    const trigger = screen.getByRole('button', { name: /Industry/ });
    await user.click(trigger);

    const panel = dialog.querySelector('[data-menu-panel]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.hasAttribute('data-menu-inline')).toBe(true);
    expect(panel.closest('[role="dialog"]')).toBe(dialog);
    expect(document.body.contains(panel)).toBe(true);
    expect(screen.getAllByRole('radio')).toHaveLength(3);
    expect(document.activeElement).toBe(screen.getAllByRole('radio')[0]);

    await user.keyboard('{Escape}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(screen.getByTestId('dialog-escapes').textContent).toBe('0');

    // With the menu collapsed the Escape is no longer handled by it.
    await user.keyboard('{Escape}');
    expect(screen.getByTestId('dialog-escapes').textContent).toBe('1');
  });

  test('keyboard open with every option disabled keeps the menu collapsed on the trigger', async () => {
    const user = userEvent.setup();
    const disabledItems = SINGLE_ITEMS.map((item) => ({ ...item, disabled: true }));
    render(
      <Menu
        label="Industry"
        selection="single"
        items={disabledItems}
        trigger={<Field as="select" label="Industry" placeholder="Any" />}
      />,
    );
    const trigger = screen.getByRole('button', { name: /Industry/ });
    trigger.focus();
    await user.keyboard('{Enter}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
    expect(screen.queryAllByRole('radio')).toHaveLength(0);

    await user.keyboard('{ArrowDown}');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);
  });

  test('Tab away from the trigger while expanded closes the menu', async () => {
    const user = userEvent.setup();
    render(
      <>
        <Menu
          label="Industry"
          selection="single"
          items={SINGLE_ITEMS}
          trigger={<Field as="select" label="Industry" placeholder="Any" />}
        />
        <button type="button">After</button>
      </>,
    );
    const trigger = screen.getByRole('button', { name: /Industry/ });
    await user.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    await user.tab();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    const panel = document.querySelector('[data-menu-panel]') as HTMLElement;
    expect(panel.contains(document.activeElement)).toBe(false);
  });

  test('live updates recover focus to a valid option or close when the focused option disappears', async () => {
    const user = userEvent.setup();
    function LiveMenu({ items }: { items: MenuItem[] }) {
      return (
        <Menu
          label="Industry"
          selection="single"
          items={items}
          trigger={<Field as="select" label="Industry" placeholder="Any" />}
        />
      );
    }
    const { rerender } = render(<LiveMenu items={SINGLE_ITEMS} />);
    const trigger = screen.getByRole('button', { name: /Industry/ });
    await user.click(trigger);
    await user.keyboard('{ArrowDown}');
    expect((document.activeElement as HTMLElement).getAttribute('data-value')).toBe('health');

    // Disable the focused option: focus moves to another enabled option.
    rerender(
      <LiveMenu
        items={SINGLE_ITEMS.map((item) =>
          item.value === 'health' ? { ...item, disabled: true } : item,
        )}
      />,
    );
    const afterDisable = document.activeElement as HTMLElement;
    expect(afterDisable.getAttribute('role')).toBe('radio');
    expect((afterDisable as HTMLButtonElement).disabled).toBe(false);
    expect(afterDisable.getAttribute('data-value')).toBe('tools');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // Remove the focused option: focus moves to the remaining enabled option.
    rerender(
      <LiveMenu
        items={SINGLE_ITEMS.filter((item) => item.value !== 'tools').map((item) =>
          item.value === 'health' ? { ...item, disabled: true } : item,
        )}
      />,
    );
    const afterRemove = document.activeElement as HTMLElement;
    expect(afterRemove.getAttribute('data-value')).toBe('fintech');
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    // No valid options remain: the menu closes and focus returns to the trigger.
    rerender(
      <LiveMenu
        items={SINGLE_ITEMS.map((item) => ({ ...item, disabled: true }))}
      />,
    );
    await waitFor(() => {
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });
    expect(document.activeElement).toBe(trigger);
  });
});
