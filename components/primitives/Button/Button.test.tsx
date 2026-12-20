// @vitest-environment jsdom
import type { MouseEvent as ReactMouseEvent, ReactElement } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { Button } from './Button';

afterEach(() => {
  cleanup();
});

describe('Button', () => {
  test('renders every variant with its own look', () => {
    const primary = renderToStaticMarkup(<Button variant="primary">Open posting</Button>);
    expect(primary).toContain('jb:bg-primary');
    expect(primary).toContain('jb:text-primary-foreground');
    expect(primary).toContain('jb:border-primary');
    expect(primary).toContain('Open posting');

    const secondary = renderToStaticMarkup(<Button>Report as closed</Button>);
    expect(secondary).toContain('jb:bg-surface-raised');
    expect(secondary).toContain('jb:border-border-hairline');
    expect(secondary).toContain('jb:hover:bg-fill-hover');

    const ghost = renderToStaticMarkup(
      <Button variant="ghost">Reset</Button>,
    );
    expect(ghost).toContain('jb:bg-transparent');
    expect(ghost).toContain('jb:hover:bg-fill-hover');

    const link = renderToStaticMarkup(
      <Button variant="link">See all roles</Button>,
    );
    expect(link).toContain('jb:underline');
    expect(link).toContain('jb:px-[0px]');
  });

  test('renders every size at its control height, all as pills', () => {
    const defaultSize = renderToStaticMarkup(<Button>Default</Button>);
    expect(defaultSize).toContain('jb:h-(--jb-control-height)');
    expect(defaultSize).toContain('jb:px-12');
    expect(defaultSize).toContain('jb:rounded-pill');
    expect(defaultSize).toContain('jb:text-button-label');

    const small = renderToStaticMarkup(<Button size="small">Small</Button>);
    expect(small).toContain('jb:h-(--jb-control-height-small)');
    expect(small).toContain('jb:px-8');

    const large = renderToStaticMarkup(<Button size="large">Large</Button>);
    expect(large).toContain('jb:h-(--jb-control-height-large)');
    expect(large).toContain('jb:px-16');
    expect(large).toContain('jb:text-ui');

    const icon = renderToStaticMarkup(
      <Button size="icon" icon="search" aria-label="Search" />,
    );
    expect(icon).toContain('jb:size-(--jb-control-height)');
    expect(icon).toContain('jb:rounded-pill');
    expect(icon).toContain('jb:p-[0px]');
    expect(icon).toContain('aria-label="Search"');

    const iconSm = renderToStaticMarkup(
      <Button size="icon-sm" icon="x" aria-label="Close" />,
    );
    expect(iconSm).toContain('jb:size-(--jb-control-height-small)');
    expect(iconSm).toContain('jb:rounded-pill');
  });

  test('icon-only sizes require a type-level aria-label and wrap in a tooltip', () => {
    const html = renderToStaticMarkup(
      <Button size="icon" icon="bell" aria-label="Email alerts" />,
    );
    expect(html).toContain('aria-label="Email alerts"');
    // Tooltip wrapper is always present; the role="tooltip" node appears on hover/focus.
    expect(html).toContain('jb:relative jb:inline-flex');
  });

  test('icon-only tooltip can add a shortcut hint beside the accessible name', () => {
    const html = renderToStaticMarkup(
      <Button
        size="icon"
        icon="chevron-up"
        aria-label="Previous role"
        tooltip="Previous (K)"
      />,
    );
    expect(html).toContain('aria-label="Previous role"');
    expect(html).not.toContain('tooltip="');
  });

  test('icon-only tooltip keeps aria-label as the name and shows tooltip text in the bubble', async () => {
    const user = userEvent.setup();
    render(
      <Button
        size="icon"
        icon="chevron-up"
        aria-label="Previous role"
        tooltip="Previous (K)"
      />,
    );
    const button = screen.getByRole('button', { name: 'Previous role' });
    expect(button.getAttribute('aria-label')).toBe('Previous role');
    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Previous (K)');
  });

  test('icon-only tooltip defaults the bubble to the accessible label', async () => {
    const user = userEvent.setup();
    render(<Button size="icon" icon="bell" aria-label="Email alerts" />);
    const button = screen.getByRole('button', { name: 'Email alerts' });
    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(screen.getByRole('tooltip').textContent).toBe('Email alerts');
  });

  test('ignores tooltip on a text button', async () => {
    const user = userEvent.setup();
    render(
      <Button tooltip="Shortcut hint">
        Save role
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Save role' });
    await user.tab();
    expect(document.activeElement).toBe(button);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  test.skip('type check: icon-only without aria-label fails', () => {
    // @ts-expect-error icon-only sizes require an accessible name
    const invalid = <Button size="icon" icon="x" />;
    expect(invalid).toBeTruthy();
  });

  test('supports href, rendering an anchor styled as a button', () => {
    const html = renderToStaticMarkup(
      <Button href="/jobs" variant="primary">
        Open roles
      </Button>,
    );
    expect(html).toContain('<a ');
    expect(html).toContain('href="/jobs"');
    expect(html).not.toContain('<button');
    expect(html).toContain('jb:bg-primary');
  });

  test('has hover, active, focus, disabled and loading states', () => {
    const primary = renderToStaticMarkup(<Button variant="primary">Primary</Button>);
    expect(primary).toContain('jb:active:scale-97');
    expect(primary).toContain('jb:focus-visible:before:absolute');
    expect(primary).toContain(
      'jb:focus-visible:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-halo-cta)]',
    );

    const secondary = renderToStaticMarkup(<Button>Secondary</Button>);
    expect(secondary).toContain(
      'jb:focus-visible:before:[box-shadow:inset_0_0_0_var(--jb-focus-ring-width)_var(--jb-color-focus-ring)]',
    );

    const disabled = renderToStaticMarkup(<Button disabled>Disabled</Button>);
    expect(disabled).toContain('disabled=""');
    expect(disabled).toContain('jb:disabled:opacity-56');

    const loading = renderToStaticMarkup(
      <Button loading icon="plus">
        Saving
      </Button>,
    );
    expect(loading).toContain('aria-busy="true"');
    expect(loading).toContain('aria-disabled="true"');
    expect(loading).not.toContain(' disabled=""');
    expect(loading).toContain('jb:animate-spin');
    expect(loading).toContain('<svg');
  });

  test('loading ignores clicks while staying focusable', () => {
    const onClick = vi.fn();
    const loading = renderToStaticMarkup(
      <Button loading onClick={onClick}>
        Saving
      </Button>,
    );
    expect(loading).toContain('aria-disabled="true"');
    expect(loading).not.toContain('disabled=""');
    expect(loading).not.toContain('tabindex="-1"');

    const element = Button({ loading: true, onClick, children: 'Saving' }) as ReactElement<{
      onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
    }>;
    expect(element.props.onClick).toBeTypeOf('function');

    const event = {
      preventDefault: vi.fn(),
      stopPropagation: vi.fn(),
    } as unknown as ReactMouseEvent<HTMLButtonElement>;
    element.props.onClick?.(event);
    expect(onClick).not.toHaveBeenCalled();
    expect(event.preventDefault).toHaveBeenCalled();
  });

  test('shows the optional leading icon at 14 px', () => {
    const withoutIcon = renderToStaticMarkup(<Button>No icon</Button>);
    expect(withoutIcon).not.toContain('<svg');

    const withIcon = renderToStaticMarkup(
      <Button icon="plus">Add role</Button>,
    );
    expect(withIcon).toContain('<svg');
    expect(withIcon).toContain('width="14"');
    expect(withIcon).toContain('height="14"');
  });
});
