// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  defaultFilters,
  type FilterState,
  type FilterStatus,
} from '../../../lib/filters';
import { AskField } from '../AskField';
import { SAMPLE_ASK_CONTEXT } from '../AskField/fixtures';
import { SAMPLE_FACETS } from '../FilterRail/fixtures';
import { StickyBar } from './StickyBar';

const INPUT_NAME = 'Describe the role you want, or search title and company';

let frames: FrameRequestCallback[] = [];

beforeEach(() => {
  frames = [];
  Object.defineProperty(window, 'requestAnimationFrame', {
    value: (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    },
    writable: true,
    configurable: true,
  });
  Object.defineProperty(window, 'cancelAnimationFrame', {
    value: () => {},
    writable: true,
    configurable: true,
  });
  Object.defineProperty(window, 'scrollY', {
    value: 0,
    writable: true,
    configurable: true,
  });
});

afterEach(() => {
  cleanup();
});

function flushFrames() {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback(16);
}

function mockRectTop(element: HTMLElement, top: number) {
  element.getBoundingClientRect = () =>
    ({
      x: 0,
      y: top,
      top,
      left: 0,
      right: 600,
      bottom: top + 100,
      width: 600,
      height: 100,
      toJSON: () => ({}),
    }) as DOMRect;
}

function Harness({
  initial,
  showCompactAlert = false,
  includeCompactAlert = false,
  status = 'ready',
  withExternalField = false,
  onCommit,
}: {
  initial: FilterState;
  showCompactAlert?: boolean;
  includeCompactAlert?: boolean;
  status?: FilterStatus;
  withExternalField?: boolean;
  onCommit?: (query: string) => void;
}) {
  const [filters, setFilters] = useState(initial);
  const [query, setQuery] = useState('');
  const [externalFilters, setExternalFilters] = useState(defaultFilters('all'));
  return (
    <div>
      {withExternalField ? (
        <AskField
          filters={externalFilters}
          onFiltersChange={setExternalFilters}
          query=""
          onQueryChange={() => {}}
          context={SAMPLE_ASK_CONTEXT}
        />
      ) : null}
      <StickyBar
        askField={{
          filters,
          onFiltersChange: setFilters,
          query,
          onQueryChange: setQuery,
          onCommit,
          context: SAMPLE_ASK_CONTEXT,
          status,
        }}
        filterChips={{
          filters,
          onFiltersChange: setFilters,
          facets: SAMPLE_FACETS,
          regionFromLocation: 'Europe',
        }}
        compactAlert={
          includeCompactAlert ? (
            <button type="button">Email me these roles</button>
          ) : undefined
        }
        showCompactAlert={showCompactAlert}
      />
      <output data-testid="state">{JSON.stringify({ filters, query })}</output>
    </div>
  );
}

function readState() {
  return JSON.parse(screen.getByTestId('state').textContent ?? '{}') as {
    filters: FilterState;
    query: string;
  };
}

async function scrollTo(y: number, root: HTMLElement, top = 0) {
  mockRectTop(root, top);
  Object.defineProperty(window, 'scrollY', {
    value: y,
    writable: true,
    configurable: true,
  });
  await act(async () => {
    window.dispatchEvent(new Event('scroll'));
    flushFrames();
  });
}

describe('StickyBar quick return', () => {
  test('stays at rest at the top; hides the search on the first downward move once stuck and returns on any upward move', async () => {
    const { container } = render(
      <Harness
        initial={{
          ...defaultFilters('Europe'),
          roles: ['product'],
        }}
      />,
    );
    const root = container.querySelector<HTMLElement>('[data-sticky-bar]')!;
    const search = container.querySelector<HTMLElement>(
      '[data-sticky-bar-search]',
    )!;
    expect(root.getAttribute('data-stuck')).toBe('false');
    expect(root.getAttribute('data-search-hidden')).toBe('false');
    expect(search.getAttribute('data-hidden')).toBe('false');

    // Before the bar is stuck a downward move does not hide the search.
    await scrollTo(260, root, 20);
    expect(root.getAttribute('data-stuck')).toBe('false');
    expect(root.getAttribute('data-search-hidden')).toBe('false');

    await scrollTo(280, root, 0);
    expect(root.getAttribute('data-stuck')).toBe('true');
    expect(root.getAttribute('data-search-hidden')).toBe('true');
    expect(search.getAttribute('data-hidden')).toBe('true');

    // 10b-4: a reversal inside the ±2 px dead band does not flip the search.
    await scrollTo(278, root, 0);
    expect(root.getAttribute('data-search-hidden')).toBe('true');
    await scrollTo(276, root, 0);
    expect(root.getAttribute('data-search-hidden')).toBe('true');

    await scrollTo(270, root, 0);
    expect(root.getAttribute('data-stuck')).toBe('true');
    expect(root.getAttribute('data-search-hidden')).toBe('false');
    expect(search.getAttribute('data-hidden')).toBe('false');
  });

  test('never hides while the search field has focus, even on downward scroll', async () => {
    const { container } = render(
      <Harness
        initial={{
          ...defaultFilters('Europe'),
          roles: ['product'],
        }}
      />,
    );
    const root = container.querySelector<HTMLElement>('[data-sticky-bar]')!;
    const input = screen.getByRole('searchbox', { name: INPUT_NAME });
    await act(async () => {
      input.focus();
    });

    await scrollTo(120, root, 0);
    expect(root.getAttribute('data-stuck')).toBe('true');
    expect(root.getAttribute('data-search-hidden')).toBe('false');
    await scrollTo(360, root, 0);
    expect(root.getAttribute('data-search-hidden')).toBe('false');

    // Once focus leaves the search, a downward move hides it again.
    await act(async () => {
      input.blur();
    });
    await scrollTo(420, root, 0);
    expect(root.getAttribute('data-search-hidden')).toBe('true');
  });

  test('loads with aria-busy when the status is loading', () => {
    render(
      <Harness
        initial={defaultFilters('Europe')}
        status="loading"
      />,
    );
    expect(
      screen.getByRole('searchbox', { name: INPUT_NAME }).getAttribute(
        'aria-busy',
      ),
    ).toBe('true');
  });
});

describe('StickyBar wiring and slots', () => {
  test('removing the last chip focuses this bar search input, not another AskField', async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          ...defaultFilters('Europe'),
          roles: ['product'],
        }}
        withExternalField
      />,
    );
    const searchers = screen.getAllByRole('searchbox', { name: INPUT_NAME });
    expect(searchers).toHaveLength(2);
    const stickyInput = searchers[1];

    await user.click(
      screen.getByRole('button', { name: 'Remove Region Europe · from your location' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Remove Role Product design' }),
    );
    expect(document.activeElement).toBe(stickyInput);
  });

  test('removing the last chip while the search is hidden returns the search and focuses it', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Harness initial={defaultFilters('Europe')} />,
    );
    const root = container.querySelector<HTMLElement>('[data-sticky-bar]')!;
    await scrollTo(260, root, 0);
    expect(root.getAttribute('data-search-hidden')).toBe('true');

    await user.click(
      screen.getByRole('button', { name: 'Remove Region Europe · from your location' }),
    );
    expect(root.getAttribute('data-search-hidden')).toBe('false');
    expect(document.activeElement).toBe(
      screen.getByRole('searchbox', { name: INPUT_NAME }),
    );
  });

  test('removing a chip while hidden keeps the search hidden when another chip remains', async () => {
    const user = userEvent.setup();
    const { container } = render(
      <Harness
        initial={{
          ...defaultFilters('Europe'),
          roles: ['product'],
          modes: ['remote'],
        }}
      />,
    );
    const root = container.querySelector<HTMLElement>('[data-sticky-bar]')!;
    await scrollTo(260, root, 0);
    expect(root.getAttribute('data-search-hidden')).toBe('true');

    await user.click(
      screen.getByRole('button', { name: 'Remove Role Product design' }),
    );
    expect(readState().filters.roles).toEqual([]);
    expect(root.getAttribute('data-search-hidden')).toBe('true');
  });

  test('the compact alert slot renders only when showCompactAlert is true, at the end of the chip row', () => {
    const { rerender, container } = render(
      <Harness
        initial={defaultFilters('Europe')}
        includeCompactAlert
        showCompactAlert={false}
      />,
    );
    expect(
      screen.queryByRole('button', { name: 'Email me these roles' }),
    ).toBeNull();

    rerender(
      <Harness
        initial={defaultFilters('Europe')}
        includeCompactAlert
        showCompactAlert
      />,
    );
    const alert = screen.getByRole('button', {
      name: 'Email me these roles',
    });
    const row = container.querySelector<HTMLElement>(
      '[data-sticky-chips-row]',
    )!;
    const chips = row.querySelector('[data-filter-chips]');
    expect(chips).not.toBeNull();
    expect(
      chips!.compareDocumentPosition(alert) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test('trims the trailing typed space from query before passing it on while keeping the draft', async () => {
    const user = userEvent.setup();
    render(<Harness initial={defaultFilters('all')} />);
    const input = screen.getByRole('searchbox', { name: INPUT_NAME });
    await user.type(input, 'figma ');
    expect(readState().query).toBe('figma');
    expect((input as HTMLInputElement).value).toBe('figma ');
  });

  test('forwards AskField onCommit through the bar', async () => {
    const user = userEvent.setup();
    const onCommit = vi.fn();
    render(
      <Harness initial={defaultFilters('all')} onCommit={onCommit} />,
    );
    const input = screen.getByRole('searchbox', { name: INPUT_NAME });
    await user.type(input, 'figma');
    await user.keyboard('{Enter}');
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith('figma');
  });
});
