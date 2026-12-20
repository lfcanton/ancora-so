// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ToolbarGroup, ToolbarIconButton } from './Toolbar';

afterEach(() => {
  cleanup();
});

describe('Toolbar', () => {
  test('ToolbarGroup exposes an accessible group name only when labelled', () => {
    const { rerender } = render(
      <ToolbarGroup label="Header actions">
        <span>Child</span>
      </ToolbarGroup>,
    );
    expect(screen.getByRole('group', { name: 'Header actions' })).toBeTruthy();
    expect(screen.getByText('Child')).toBeTruthy();

    rerender(
      <ToolbarGroup>
        <span>Child</span>
      </ToolbarGroup>,
    );
    expect(screen.queryByRole('group')).toBeNull();
  });

  test('ToolbarIconButton needs a name, shows it as a tooltip on focus and activates from the keyboard', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <ToolbarGroup label="Rail">
        <ToolbarIconButton
          icon="panel-left"
          label="Show filters"
          aria-pressed={false}
          onClick={onClick}
        />
      </ToolbarGroup>,
    );

    const button = screen.getByRole('button', { name: 'Show filters' });
    expect(screen.getByRole('group', { name: 'Rail' })).toBeTruthy();
    expect(button.getAttribute('aria-pressed')).toBe('false');

    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Show filters');

    await user.keyboard('{Enter}');
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  test('ToolbarIconButton passes disabled through and keeps its accessible name', () => {
    render(
      <ToolbarIconButton icon="bell" label="Email alerts" disabled />,
    );
    const button = screen.getByRole('button', { name: 'Email alerts' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
  });
});
