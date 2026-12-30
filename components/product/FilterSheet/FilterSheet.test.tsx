// @vitest-environment jsdom
import { useRef, useState, type RefObject } from 'react';
import { renderToString } from 'react-dom/server';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { FilterState, Region } from '../../../lib/filters';
import { Button } from '../../primitives/Button';
import { RAIL_SHEET_MEDIA_QUERY } from '../AppShell';
import { FilterSheet, type FilterSheetProps } from './FilterSheet';
import {
  SAMPLE_FACETS,
  SAMPLE_REGION_FROM_LOCATION,
  sampleChangedState,
  sampleDefaultState,
} from '../FilterRail/fixtures';

let phone = true;
let phoneListeners: Array<() => void> = [];

function setPhone(matches: boolean) {
  phone = matches;
  for (const listener of [...phoneListeners]) listener();
}

beforeEach(() => {
  phone = true;
  phoneListeners = [];
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: phone,
      media: query,
      onchange: null,
      addEventListener: vi.fn((event: string, listener: () => void) => {
        if (event === 'change') phoneListeners.push(listener);
      }),
      removeEventListener: vi.fn((event: string, listener: () => void) => {
        if (event === 'change') {
          phoneListeners = phoneListeners.filter((entry) => entry !== listener);
        }
      }),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
  Object.defineProperty(window, 'scrollTo', {
    writable: true,
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  cleanup();
  document.body.removeAttribute('style');
  document.body.innerHTML = '';
});

function Harness({
  initialOpen = false,
  initial = sampleDefaultState(),
  status = 'ready',
  resultCount = 42,
  regionFromLocation = SAMPLE_REGION_FROM_LOCATION,
  onOpenChange,
  onChange,
  triggerRef: externalTriggerRef,
}: {
  initialOpen?: boolean;
  initial?: FilterState;
  status?: FilterSheetProps['status'];
  resultCount?: number;
  regionFromLocation?: Region | null;
  onOpenChange?: (open: boolean) => void;
  onChange?: (next: FilterState) => void;
  triggerRef?: RefObject<HTMLButtonElement | null>;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [value, setValue] = useState(initial);
  const localTriggerRef = useRef<HTMLButtonElement>(null);
  const triggerRef = externalTriggerRef ?? localTriggerRef;
  return (
    <div>
      <Button ref={triggerRef} variant="secondary" onClick={() => setOpen(true)}>
        Filters
      </Button>
      <Button variant="secondary">Background action</Button>
      <FilterSheet
        open={open}
        onOpenChange={(next) => {
          onOpenChange?.(next);
          setOpen(next);
        }}
        value={value}
        onChange={(next) => {
          onChange?.(next);
          setValue(next);
        }}
        facets={SAMPLE_FACETS}
        status={status}
        regionFromLocation={regionFromLocation}
        resultCount={resultCount}
        triggerRef={triggerRef}
      />
    </div>
  );
}

describe('FilterSheet visibility and props', () => {
  test('renders nothing at 900 px or wider and renders closed on the server', () => {
    phone = false;
    const { container } = render(<Harness initialOpen />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.querySelector('[inert]')).toBeNull();
    expect(document.body.style.position).toBe('');
    expect(window.matchMedia).toHaveBeenCalledWith(RAIL_SHEET_MEDIA_QUERY);

    phone = true;
    const html = renderToString(
      <FilterSheet
        open
        onOpenChange={() => {}}
        value={sampleDefaultState()}
        onChange={() => {}}
        facets={SAMPLE_FACETS}
        status="ready"
        regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
        resultCount={42}
      />,
    );
    expect(html).toBe('');
  });

  test('opens from the Filters button as a modal dialog with header, Reset and foot action', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Filters' });
    await user.click(opener);

    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('heading', { name: 'Filters' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close filters' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    const foot = screen.getByRole('button', { name: 'Show 42 roles' });
    expect(foot).toBeTruthy();

    await user.click(foot);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });

  test('Reset appears only when the view differs and returns to the default view', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Harness
        initialOpen
        initial={sampleChangedState()}
        onChange={onChange}
      />,
    );
    const reset = screen.getByRole('button', { name: 'Reset' });
    await user.click(reset);
    expect(onChange).toHaveBeenLastCalledWith(sampleDefaultState());
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  test('loading and failed show Close in the foot and no counts', async () => {
    const user = userEvent.setup();
    for (const status of ['loading', 'failed'] as const) {
      render(<Harness initialOpen status={status} />);
      const dialog = screen.getByRole('dialog', { name: 'Filters' });
      expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
      expect(dialog.textContent).not.toContain('42');
      expect(dialog.textContent).not.toContain('19');
      expect(screen.queryByRole('button', { name: /Show \d+ roles/ })).toBeNull();
      await user.click(screen.getByRole('button', { name: 'Close' }));
      await waitFor(() => {
        expect(screen.queryByRole('dialog')).toBeNull();
      });
      cleanup();
      document.body.removeAttribute('style');
    }
  });

  test('the foot button says "Show 1 role" for one result and "Show {n} roles" otherwise', () => {
    render(<Harness initialOpen resultCount={1} />);
    expect(screen.getByRole('button', { name: 'Show 1 role' })).toBeTruthy();
    cleanup();
    document.body.removeAttribute('style');

    render(<Harness initialOpen resultCount={0} />);
    expect(screen.getByRole('button', { name: 'Show 0 roles' })).toBeTruthy();
    cleanup();
    document.body.removeAttribute('style');

    render(<Harness initialOpen resultCount={2} />);
    expect(screen.getByRole('button', { name: 'Show 2 roles' })).toBeTruthy();
  });
});

describe('FilterSheet modal behaviour', () => {
  test('marks the background inert, locks scrolling and restores focus, inert, styles and scroll on close', async () => {
    const user = userEvent.setup();
    const scrollTo = vi.fn();
    Object.defineProperty(window, 'scrollTo', {
      writable: true,
      configurable: true,
      value: scrollTo,
    });
    Object.defineProperty(window, 'scrollY', {
      writable: true,
      configurable: true,
      value: 240,
    });
    Object.defineProperty(window, 'innerWidth', {
      writable: true,
      configurable: true,
      value: 390,
    });
    Object.defineProperty(document.documentElement, 'clientWidth', {
      writable: true,
      configurable: true,
      value: 375,
    });
    document.body.style.paddingRight = '4px';

    const { container } = render(<Harness />);
    const opener = screen.getByRole('button', { name: 'Filters' });
    await user.click(opener);

    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy());
    expect(container.hasAttribute('inert')).toBe(true);
    expect(document.body.style.position).toBe('fixed');
    expect(document.body.style.top).toBe('-240px');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.paddingRight).toBe('19px');

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(container.hasAttribute('inert')).toBe(false);
    expect(document.body.style.position).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.paddingRight).toBe('4px');
    expect(scrollTo).toHaveBeenCalledWith(0, 240);
    expect(document.activeElement).toBe(opener);
  });

  test('restores scroll lock and inert on unmount', async () => {
    const scrollTo = vi.fn();
    Object.defineProperty(window, 'scrollTo', {
      writable: true,
      configurable: true,
      value: scrollTo,
    });
    Object.defineProperty(window, 'scrollY', {
      writable: true,
      configurable: true,
      value: 80,
    });
    const { unmount, container } = render(<Harness initialOpen />);
    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy());
    expect(container.hasAttribute('inert')).toBe(true);
    expect(document.body.style.position).toBe('fixed');

    unmount();
    expect(document.body.style.position).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(scrollTo).toHaveBeenCalledWith(0, 80);
    expect(document.body.querySelector('[inert]')).toBeNull();
  });

  test('traps Tab and Shift+Tab cycling through the dialog', async () => {
    const user = userEvent.setup();
    render(<Harness initialOpen />);
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    const closeButton = screen.getByRole('button', { name: 'Close filters' });
    const foot = screen.getByRole('button', { name: 'Show 42 roles' });
    expect(document.activeElement).toBe(dialog);

    await user.tab();
    expect(document.activeElement).toBe(closeButton);

    foot.focus();
    await user.tab();
    expect(document.activeElement).toBe(closeButton);

    closeButton.focus();
    await user.tab({ shift: true });
    expect(document.activeElement).toBe(foot);
    expect(dialog.contains(document.activeElement)).toBe(true);
  });

  // jsdom has no real focus transition during focusout, so this unit test cannot
  // prove the focus-rescue behaviour on its own; the real forward-Tab e2e in
  // e2e/filter-sheet.spec.ts is the guard.
  test('Tab from Close moves on to the next control while its tooltip unmounts', async () => {
    const user = userEvent.setup();
    // jsdom's :focus-visible heuristic misses focus moved by the dialog's own
    // Tab handler; a real browser moves focus from a keyboard Tab and marks it
    // focus-visible, so stub that part for this unit test.
    const originalMatches = Element.prototype.matches;
    Element.prototype.matches = function matches(
      this: Element,
      selector: string,
    ) {
      if (selector === ':focus-visible') return true;
      return originalMatches.call(this, selector);
    } as unknown as typeof Element.prototype.matches;
    try {
      render(<Harness initialOpen />);
      const dialog = screen.getByRole('dialog', { name: 'Filters' });
      expect(document.activeElement).toBe(dialog);

      await user.tab();
      const closeButton = screen.getByRole('button', { name: 'Close filters' });
      expect(document.activeElement).toBe(closeButton);
      expect(screen.getByRole('tooltip')).toBeTruthy();

      await user.tab();
      expect(screen.queryByRole('tooltip')).toBeNull();
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: /All roles/ }),
      );
      expect(document.activeElement).not.toBe(dialog);
    } finally {
      Element.prototype.matches = originalMatches;
    }
  });

  test('Escape closes an open inline Menu first and the sheet on the next press', async () => {
    const user = userEvent.setup();
    render(<Harness initialOpen />);
    const opener = screen.getByRole('button', { name: 'Filters' });
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    const countryTrigger = screen.getByRole('button', { name: /^Country/ });
    await user.click(countryTrigger);
    expect(countryTrigger.getAttribute('aria-expanded')).toBe('true');
    const panel = document.querySelector('[data-menu-panel]:not([hidden])') as HTMLElement;
    expect(panel).toBeTruthy();
    expect(dialog.contains(panel)).toBe(true);
    expect(document.activeElement).toBe(screen.getByRole('searchbox', { name: 'Search country' }));

    await user.keyboard('{Escape}');
    expect(countryTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();
    expect(document.activeElement).toBe(countryTrigger);

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });

  test('marks an explicit inertRoot element inert and restores it on close', async () => {
    const user = userEvent.setup();
    function RootHarness() {
      const appRef = useRef<HTMLDivElement>(null);
      const [open, setOpen] = useState(false);
      return (
        <>
          <div ref={appRef} data-testid="app-root">
            <Button variant="secondary" onClick={() => setOpen(true)}>
              Open sheet
            </Button>
          </div>
          <FilterSheet
            open={open}
            onOpenChange={setOpen}
            value={sampleDefaultState()}
            onChange={() => undefined}
            facets={SAMPLE_FACETS}
            status="ready"
            regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
            resultCount={42}
            inertRoot={appRef}
          />
        </>
      );
    }
    render(<RootHarness />);
    const appRoot = screen.getByTestId('app-root');
    await user.click(screen.getByRole('button', { name: 'Open sheet' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy());
    expect(appRoot.hasAttribute('inert')).toBe(true);
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(appRoot.hasAttribute('inert')).toBe(false);
  });

  test('Reset moves focus to the rail first control inside the sheet and Escape still closes it', async () => {
    const user = userEvent.setup();
    render(<Harness initialOpen initial={sampleChangedState()} />);
    const opener = screen.getByRole('button', { name: 'Filters' });
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    const reset = screen.getByRole('button', { name: 'Reset' });
    reset.focus();
    await user.click(reset);
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: /All roles/ }),
      );
    });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(opener);
  });

  test('after Reset, Tab lands inside the sheet', async () => {
    const user = userEvent.setup();
    render(<Harness initialOpen initial={sampleChangedState()} />);
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: /All roles/ }),
      );
    });

    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(document.body);
  });

  test('onReset replaces onChange(reset) and canReset hides Reset for a shared-link entry', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onReset = vi.fn();
    render(
      <FilterSheet
        open
        onOpenChange={() => {}}
        value={sampleChangedState()}
        onChange={onChange}
        onReset={onReset}
        canReset
        facets={SAMPLE_FACETS}
        status="ready"
        regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
        resultCount={42}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
    cleanup();
    document.body.removeAttribute('style');

    render(
      <FilterSheet
        open
        onOpenChange={() => {}}
        value={sampleChangedState()}
        onChange={onChange}
        canReset={false}
        facets={SAMPLE_FACETS}
        status="ready"
        regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
        resultCount={42}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  test('Escape closes an open inline Menu first even when focus fell to body', async () => {
    const user = userEvent.setup();
    render(<Harness initialOpen />);
    const countryTrigger = screen.getByRole('button', { name: /^Country/ });
    await user.click(countryTrigger);
    expect(countryTrigger.getAttribute('aria-expanded')).toBe('true');
    (document.activeElement as HTMLElement).blur();
    expect(document.activeElement).toBe(document.body);

    await user.keyboard('{Escape}');
    expect(countryTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();
    expect(document.activeElement).toBe(countryTrigger);

    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  test('the document keydown listener is removed once the sheet closes', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<Harness initialOpen onOpenChange={onOpenChange} />);
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(onOpenChange).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(onOpenChange).toHaveBeenCalledTimes(1);
  });

  test('leaving sheet width (<900) while open calls onOpenChange(false) and shrinking back does not reopen', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    render(<Harness onOpenChange={onOpenChange} />);
    await user.click(screen.getByRole('button', { name: 'Filters' }));
    expect(screen.getByRole('dialog', { name: 'Filters' })).toBeTruthy();

    await act(async () => {
      setPhone(false);
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(onOpenChange).toHaveBeenLastCalledWith(false);

    await act(async () => {
      setPhone(true);
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onOpenChange).toHaveBeenLastCalledWith(false);
  });

  test('the scrim closes the sheet', async () => {
    const user = userEvent.setup();
    render(<Harness initialOpen />);
    const scrim = document.querySelector('[data-filter-sheet-scrim]') as HTMLElement;
    expect(scrim).toBeTruthy();
    await user.click(scrim);
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  test('focus stays inside the dialog when Tab reaches the end while an inline Menu is open', async () => {
    const user = userEvent.setup();
    render(<Harness initialOpen />);
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    await user.click(screen.getByRole('button', { name: /^Country/ }));
    const search = screen.getByRole('searchbox', { name: 'Search country' });
    expect(document.activeElement).toBe(search);
    const foot = screen.getByRole('button', { name: 'Show 42 roles' });
    foot.focus();
    await user.tab();
    expect(dialog.contains(document.activeElement)).toBe(true);
    await user.keyboard('{Shift>}{Tab}{/Shift}');
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).toBe(foot);
  });

  test('scrolling the sheet head is sticky and the footer stays in the dialog structure', () => {
    render(<Harness initialOpen />);
    const dialog = screen.getByRole('dialog', { name: 'Filters' });
    const head = dialog.querySelector('[data-filter-rail-head]') as HTMLElement;
    const foot = dialog.querySelector('[data-filter-sheet-foot]') as HTMLElement;
    const scroll = dialog.querySelector('[data-filter-sheet-scroll]') as HTMLElement;
    expect(head).toBeTruthy();
    expect(foot).toBeTruthy();
    expect(scroll.contains(head)).toBe(true);
    expect(scroll.contains(foot)).toBe(false);
  });
});
