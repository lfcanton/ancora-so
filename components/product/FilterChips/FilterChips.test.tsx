// @vitest-environment jsdom
import { useRef, useState } from 'react';
import { renderToString } from 'react-dom/server';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  allRolesFilters,
  defaultFilters,
  type FilterState,
} from '../../../lib/filters';
import { AskField } from '../AskField';
import { SAMPLE_ASK_CONTEXT } from '../AskField/fixtures';
import { SAMPLE_FACETS } from '../FilterRail/fixtures';
import { FilterChips } from './FilterChips';

afterEach(() => {
  cleanup();
});

function Harness({
  initial,
  railFolded,
  onOpenRail,
  onChange,
  wireSearchRef = true,
}: {
  initial: FilterState;
  railFolded?: boolean;
  onOpenRail?: () => void;
  onChange?: (next: FilterState) => void;
  wireSearchRef?: boolean;
}) {
  const [filters, setFilters] = useState(initial);
  const searchInputRef = useRef<HTMLInputElement>(null);
  return (
    <div>
      <AskField
        filters={filters}
        onFiltersChange={() => {}}
        query=""
        onQueryChange={() => {}}
        context={SAMPLE_ASK_CONTEXT}
        inputRef={wireSearchRef ? searchInputRef : undefined}
      />
      <FilterChips
        filters={filters}
        onFiltersChange={(next) => {
          onChange?.(next);
          setFilters(next);
        }}
        facets={SAMPLE_FACETS}
        regionFromLocation="Europe"
        railFolded={railFolded}
        onOpenRail={onOpenRail}
        searchInputRef={wireSearchRef ? searchInputRef : undefined}
      />
    </div>
  );
}

describe('FilterChips rendering', () => {
  test('renders several kinds with property and value, a whole Level section as one chip, default region and no Add filter', () => {
    render(
      <Harness
        initial={{
          ...defaultFilters('Europe'),
          roles: ['product'],
          levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'],
          modes: ['remote'],
          remoteFrom: ['Spain'],
          countries: ['DE'],
          cities: ['Berlin'],
          industries: ['Health'],
          types: ['Full-time'],
          sources: ['Greenhouse'],
          posted: '7d',
          salaryOnly: true,
        }}
      />,
    );
    expect(screen.queryByText('Add filter')).toBeNull();
    expect(
      screen.getByRole('button', {
        name: 'Remove Region Europe · from your location',
      }),
    ).toBeTruthy();
    expect(screen.getByText('Europe · from your location')).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Level Individual contributor' }),
    ).toBeTruthy();
    for (const level of ['Junior', 'Mid', 'Senior', 'Staff', 'Principal']) {
      expect(screen.queryByText(level)).toBeNull();
    }
    expect(
      screen.getByRole('button', { name: 'Remove Role Product design' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Work mode Remote' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Remote from Spain' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Country Germany' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove City Berlin' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Industry Health' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Type Full-time' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Source Greenhouse' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Posted Last 7 d' }),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: 'Remove Salary Published' }),
    ).toBeTruthy();
  });

  test('empty filters render no chips and no Filters button unless the rail is folded', () => {
    render(<Harness initial={allRolesFilters()} />);
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  test('filtersBelowRail renders the Filters button in the first render and hides it from 900 px up, so a phone never gets it late', () => {
    const { container, rerender } = render(
      <FilterChips
        filters={allRolesFilters()}
        onFiltersChange={() => {}}
        facets={SAMPLE_FACETS}
        filtersBelowRail
      />,
    );
    const button = screen.getByRole('button', { name: 'Filters' });
    expect(button.className).toContain('jb:min-[900px]:hidden');
    expect(container.querySelectorAll('[data-filter-chips] button')).toHaveLength(1);
    rerender(
      <FilterChips
        filters={allRolesFilters()}
        onFiltersChange={() => {}}
        facets={SAMPLE_FACETS}
        filtersBelowRail
        railFolded
      />,
    );
    // A folded rail keeps the button at every width.
    expect(screen.getByRole('button', { name: 'Filters' }).className).not.toContain(
      'min-[900px]:hidden',
    );
  });

  test('the server render has the Filters button disabled until hydrated, so a tap before its handler exists is not lost', () => {
    const html = renderToString(
      <FilterChips
        filters={allRolesFilters()}
        onFiltersChange={() => {}}
        facets={SAMPLE_FACETS}
        filtersBelowRail
      />,
    );
    const tag = /<button[^>]*>(?:(?!<\/button>)[\s\S])*Filters<\/button>/.exec(html)?.[0] ?? '';
    expect(tag, 'Filters button is in the server HTML').not.toBe('');
    expect(tag).toMatch(/^<button[^>]*\sdisabled(=|\s|>)/);
    render(
      <FilterChips
        filters={allRolesFilters()}
        onFiltersChange={() => {}}
        facets={SAMPLE_FACETS}
        filtersBelowRail
      />,
    );
    expect(
      (screen.getByRole('button', { name: 'Filters' }) as HTMLButtonElement).disabled,
    ).toBe(false);
  });

  test('region suffix appears only for the default region from location, never for Worldwide', () => {
    render(
      <Harness
        initial={{ ...defaultFilters('Europe'), region: 'North America' }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Remove Region North America' }),
    ).toBeTruthy();
    expect(screen.queryByText(/from your location/)).toBeNull();
    cleanup();

    render(<Harness initial={defaultFilters('all')} />);
    expect(screen.queryByText('Region')).toBeNull();
  });
});

describe('FilterChips removal', () => {
  test('removing a region chip goes Worldwide and keeps picked countries', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const initial = {
      ...defaultFilters('Europe'),
      countries: ['DE', 'FR'],
    };
    render(<Harness initial={initial} onChange={onChange} />);
    await user.click(
      screen.getByRole('button', {
        name: 'Remove Region Europe · from your location',
      }),
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ region: 'all', countries: ['DE', 'FR'] }),
    );
  });

  test('removing a whole Level section removes its levels and leaves other levels', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const initial = {
      ...defaultFilters('Europe'),
      levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal', 'Manager'],
    };
    render(<Harness initial={initial} onChange={onChange} />);
    await user.click(
      screen.getByRole('button', { name: 'Remove Level Individual contributor' }),
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ levels: ['Manager'] }),
    );
  });

  test('removing a single value keeps its neighbours; posted and salary reset', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const initial = {
      ...defaultFilters('Europe'),
      roles: ['product', 'research'],
      posted: '7d' as const,
      salaryOnly: true,
    };
    render(<Harness initial={initial} onChange={onChange} />);
    await user.click(
      screen.getByRole('button', { name: 'Remove Role Product design' }),
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ roles: ['research'] }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Remove Posted Last 7 d' }),
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ posted: 'any' }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Remove Salary Published' }),
    );
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ salaryOnly: false }),
    );
  });

  test('after a remove focus moves to the next chip, then to the search input when none is left', async () => {
    const user = userEvent.setup();
    render(
      <Harness
        initial={{
          ...defaultFilters('Europe'),
          roles: ['product'],
          modes: ['remote'],
        }}
      />,
    );
    expect(screen.getByRole('searchbox')).toBeTruthy();
    await user.click(
      screen.getByRole('button', { name: 'Remove Region Europe · from your location' }),
    );
    expect(
      screen.getByRole('button', { name: 'Remove Role Product design' }),
    ).toBe(document.activeElement);

    await user.keyboard('{Enter}');
    expect(
      screen.getByRole('button', { name: 'Remove Work mode Remote' }),
    ).toBe(document.activeElement);

    await user.keyboard('{Enter}');
    expect(document.activeElement).toBe(
      screen.getByRole('searchbox', {
        name: 'Describe the role you want, or search title and company',
      }),
    );
    expect(screen.queryAllByRole('button', { name: /^Remove / })).toHaveLength(0);
  });

  test('without searchInputRef removing the last chip focuses no other search field', async () => {
    const user = userEvent.setup();
    render(<Harness initial={defaultFilters('Europe')} wireSearchRef={false} />);
    const searchbox = screen.getByRole('searchbox');
    await user.click(
      screen.getByRole('button', { name: 'Remove Region Europe · from your location' }),
    );
    expect(document.activeElement).not.toBe(searchbox);
  });

  test('a parent that commits a removal later still gets focus on the next chip', async () => {
    const user = userEvent.setup();
    function DelayedHarness() {
      const [filters, setFilters] = useState({
        ...defaultFilters('Europe'),
        roles: ['product'],
        modes: ['remote'],
      });
      const searchInputRef = useRef<HTMLInputElement>(null);
      return (
        <div>
          <AskField
            filters={filters}
            onFiltersChange={() => {}}
            query=""
            onQueryChange={() => {}}
            context={SAMPLE_ASK_CONTEXT}
            inputRef={searchInputRef}
          />
          <FilterChips
            filters={filters}
            onFiltersChange={(next) => {
              window.setTimeout(() => setFilters(next), 30);
            }}
            facets={SAMPLE_FACETS}
            regionFromLocation="Europe"
            searchInputRef={searchInputRef}
          />
        </div>
      );
    }
    render(<DelayedHarness />);
    await user.click(
      screen.getByRole('button', {
        name: 'Remove Region Europe · from your location',
      }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Remove Role Product design' }),
      ).toBe(document.activeElement);
    });
  });

  test('a new but equal filters object from a busy parent does not consume pending focus (10b-7)', async () => {
    const user = userEvent.setup();
    function BusyHarness() {
      const [filters, setFilters] = useState({
        ...defaultFilters('Europe'),
        roles: ['product'],
        modes: ['remote'],
      });
      const [busy, setBusy] = useState(false);
      const searchInputRef = useRef<HTMLInputElement>(null);
      const shownFilters = busy ? { ...filters } : filters;
      return (
        <div>
          <AskField
            filters={shownFilters}
            onFiltersChange={() => {}}
            query=""
            onQueryChange={() => {}}
            context={SAMPLE_ASK_CONTEXT}
            inputRef={searchInputRef}
          />
          <FilterChips
            filters={shownFilters}
            onFiltersChange={(next) => {
              setBusy(true);
              window.setTimeout(() => {
                setBusy(false);
                setFilters(next);
              }, 30);
            }}
            facets={SAMPLE_FACETS}
            regionFromLocation="Europe"
            searchInputRef={searchInputRef}
          />
        </div>
      );
    }
    render(<BusyHarness />);
    await user.click(
      screen.getByRole('button', {
        name: 'Remove Region Europe · from your location',
      }),
    );
    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: 'Remove Role Product design' }),
      ).toBe(document.activeElement);
    });
  });

  test('a rejected removal clears its stale pending focus target', async () => {
    const user = userEvent.setup();
    function RejectHarness() {
      const [filters, setFilters] = useState({
        ...defaultFilters('Europe'),
        roles: ['product'],
        modes: ['remote'],
      });
      const rejectNextRef = useRef(true);
      const searchInputRef = useRef<HTMLInputElement>(null);
      return (
        <div>
          <AskField
            filters={filters}
            onFiltersChange={() => {}}
            query=""
            onQueryChange={() => {}}
            context={SAMPLE_ASK_CONTEXT}
            inputRef={searchInputRef}
          />
          <FilterChips
            filters={filters}
            onFiltersChange={(next) => {
              if (rejectNextRef.current) {
                rejectNextRef.current = false;
                return;
              }
              setFilters(next);
            }}
            facets={SAMPLE_FACETS}
            regionFromLocation="Europe"
            searchInputRef={searchInputRef}
          />
          <button
            type="button"
            onClick={() => setFilters((current) => ({ ...current, modes: [] }))}
          >
            Drop modes
          </button>
        </div>
      );
    }
    render(<RejectHarness />);
    await user.click(
      screen.getByRole('button', { name: 'Remove Role Product design' }),
    );
    const dropModes = screen.getByRole('button', { name: 'Drop modes' });
    await user.click(dropModes);
    expect(document.activeElement).toBe(dropModes);
    expect(
      screen.getByRole('button', { name: 'Remove Role Product design' }),
    ).not.toBe(document.activeElement);
  });
});

describe('FilterChips folded rail button', () => {
  test('a ghost Filters button ends the row while folded and calls onOpenRail', async () => {
    const user = userEvent.setup();
    const onOpenRail = vi.fn();
    const { container } = render(
      <Harness
        initial={{ ...defaultFilters('Europe'), roles: ['product'] }}
        railFolded
        onOpenRail={onOpenRail}
      />,
    );
    const filtersButton = screen.getByRole('button', { name: 'Filters' });
    const chips = container.querySelector('[data-filter-chips]');
    const buttons = Array.from(chips?.querySelectorAll('button') ?? []);
    expect(buttons[buttons.length - 1]).toBe(filtersButton);
    await user.click(filtersButton);
    expect(onOpenRail).toHaveBeenCalledTimes(1);
  });

  test('no Filters button while the rail is open', () => {
    render(
      <Harness
        initial={{ ...defaultFilters('Europe'), roles: ['product'] }}
        onOpenRail={() => undefined}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Filters' })).toBeNull();
  });
});
