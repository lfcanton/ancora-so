// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
  allRolesFilters,
  defaultFilters,
  reset,
  type FilterFacets,
  type FilterState,
  type Region,
} from '../../../lib/filters';
import { FilterChips } from '../FilterChips';
import { FilterRail, type FilterRailProps } from './FilterRail';
import {
  SAMPLE_FACETS,
  SAMPLE_REGION_FROM_LOCATION,
  sampleChangedState,
  sampleDefaultState,
  sampleMixedLevelState,
} from './fixtures';

afterEach(() => {
  cleanup();
});

function Harness({
  initial = sampleDefaultState(),
  facets = SAMPLE_FACETS,
  status = 'ready',
  regionFromLocation = SAMPLE_REGION_FROM_LOCATION,
  onChange,
  ...rest
}: {
  initial?: FilterState;
  facets?: FilterFacets;
  status?: FilterRailProps['status'];
  regionFromLocation?: Region | null;
  onChange?: (next: FilterState) => void;
} & Pick<FilterRailProps, 'onClose' | 'menuMode' | 'onReset' | 'canReset'>) {
  const [value, setValue] = useState(initial);
  return (
    <FilterRail
      value={value}
      onChange={(next) => {
        onChange?.(next);
        setValue(next);
      }}
      facets={facets}
      status={status}
      regionFromLocation={regionFromLocation}
      {...rest}
    />
  );
}

function trigger(name: RegExp) {
  return screen.getByRole('button', { name }) as HTMLButtonElement;
}

describe('FilterRail order and groups', () => {
  test('renders the AC-K6 order with fieldsets, legends and disclosure triggers, and no Reset by default', () => {
    render(<Harness />);
    const rail = screen.getByRole('complementary', { name: 'Filters' });

    const heading = within(rail).getByRole('heading', { name: 'Filters' });
    const allRoles = within(rail).getByRole('button', { name: /All roles/ });
    const salary = within(rail).getByRole('checkbox', {
      name: /Salary published/,
    });
    const workMode = within(rail).getByRole('group', { name: 'Work mode' });
    const role = within(rail).getByRole('group', { name: 'Role' });
    const level = within(rail).getByRole('group', { name: 'Level' });
    const more = within(rail).getByRole('group', { name: 'More filters' });

    expect(heading.compareDocumentPosition(allRoles)).toBeTruthy();
    expect(
      allRoles.compareDocumentPosition(salary) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      salary.compareDocumentPosition(workMode) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      workMode.compareDocumentPosition(role) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      role.compareDocumentPosition(level) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      level.compareDocumentPosition(more) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    expect(within(rail).queryByRole('button', { name: 'Reset' })).toBeNull();
    expect(within(rail).getByRole('button', { name: /All roles\s*42/ })).toBeTruthy();
    expect(
      within(rail).getByRole('checkbox', { name: /Salary published\s*19/ }) as HTMLInputElement,
    ).toBeTruthy();

    for (const name of [
      /Remote open to/,
      /^Country/,
      /^City/,
      /^Industry/,
      /^Type/,
      /^Date posted/,
      /^Source/,
    ]) {
      const control = trigger(name);
      expect(control.getAttribute('aria-expanded')).toBe('false');
      const controls = control.getAttribute('aria-controls');
      expect(controls).toBeTruthy();
      expect(document.getElementById(controls as string)).toBeTruthy();
    }

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(rail).queryByText('Design ops')).toBeTruthy();
  });

  test('date posted and region radio sets expose radiogroup roles', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    await user.click(trigger(/^Date posted/));
    const postedGroup = screen.getByRole('radiogroup', { name: 'Date posted' });
    expect(within(postedGroup).getAllByRole('radio')).toHaveLength(5);
    expect(
      within(postedGroup).getByRole('radio', { name: /Any time/ }).getAttribute(
        'aria-checked',
      ),
    ).toBe('true');
    await user.keyboard('{Escape}');

    await user.click(trigger(/^Country/));
    const regionGroup = screen.getByRole('radiogroup', { name: 'Region' });
    expect(within(regionGroup).getAllByRole('radio')).toHaveLength(6);
    expect(
      within(regionGroup).getByRole('radio', { name: /All of Europe/ }).getAttribute(
        'aria-checked',
      ),
    ).toBe('true');
  });
});

describe('defaults, Reset and All roles', () => {
  test('Reset appears only when the view differs and returns to the default view', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial={sampleChangedState()} onChange={onChange} />);
    const resetButton = screen.getByRole('button', { name: 'Reset' });
    await user.click(resetButton);
    expect(onChange).toHaveBeenLastCalledWith(defaultFilters('Europe'));
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
  });

  test('All roles clears every filter and selects Worldwide (not styled when the default region is chosen)', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness initial={sampleChangedState()} onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: /All roles/ }));
    expect(onChange).toHaveBeenLastCalledWith(allRolesFilters());
    expect(onChange.mock.calls.at(-1)?.[0].region).toBe('all');

    cleanup();
    render(<Harness initial={sampleDefaultState()} />);
    const allRolesButton = screen.getByRole('button', { name: /All roles/ });
    const allRolesRow = allRolesButton.closest('[data-row]');
    expect(allRolesRow?.getAttribute('data-selected')).toBeNull();
    expect(allRolesButton.getAttribute('aria-pressed')).toBe('false');
  });

  test('All roles is selected in the Worldwide empty view', () => {
    render(<Harness initial={allRolesFilters()} />);
    const allRolesButton = screen.getByRole('button', { name: /All roles/ });
    const allRolesRow = allRolesButton.closest('[data-row]');
    expect(allRolesRow?.getAttribute('data-selected')).toBe('true');
    expect(allRolesButton.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });

  test('reset uses regionFromLocation and unknown location falls back to Worldwide', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Harness
        initial={sampleChangedState()}
        regionFromLocation={null}
        onChange={onChange}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onChange).toHaveBeenLastCalledWith(defaultFilters(null));
    expect(reset(null).region).toBe('all');
  });

  test('onReset replaces onChange(reset(...)) when provided', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onReset = vi.fn();
    render(
      <FilterRail
        value={sampleChangedState()}
        onChange={onChange}
        onReset={onReset}
        facets={SAMPLE_FACETS}
        status="ready"
        regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(onChange).not.toHaveBeenCalled();
  });

  test('canReset hides Reset even when the value differs from the default (shared-link entry)', () => {
    render(
      <FilterRail
        value={sampleChangedState()}
        onChange={() => {}}
        canReset={false}
        facets={SAMPLE_FACETS}
        status="ready"
        regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
      />,
    );
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();

    cleanup();
    render(
      <FilterRail
        value={sampleDefaultState()}
        onChange={() => {}}
        canReset
        facets={SAMPLE_FACETS}
        status="ready"
        regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
      />,
    );
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });

  test('Reset moves focus to the rail first control instead of body when it hides', async () => {
    const user = userEvent.setup();
    render(<Harness initial={sampleChangedState()} />);
    const resetButton = screen.getByRole('button', { name: 'Reset' });
    resetButton.focus();
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    const firstControl = screen.getByRole('button', { name: /All roles/ });
    expect(document.activeElement).toBe(firstControl);
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('states: loading, failed and zero counts', () => {
  test('loading and failed show no counts and do not disable zero-count options', () => {
    for (const status of ['loading', 'failed'] as const) {
      render(<Harness status={status} />);
      const rail = screen.getByRole('complementary', { name: 'Filters' });
      expect(within(rail).queryByText('42')).toBeNull();
      expect(within(rail).queryByText('19')).toBeNull();
      expect(within(rail).queryByText('17')).toBeNull();
      expect(within(rail).queryByText('0')).toBeNull();
      const designOps = within(rail).getByRole('checkbox', {
        name: /Design ops/,
      }) as HTMLInputElement;
      expect(designOps.disabled).toBe(false);
      cleanup();
    }
  });

  test('ready shows counts, disables unchecked zero-count options and keeps checked zero-count options enabled', () => {
    render(<Harness />);
    const rail = screen.getByRole('complementary', { name: 'Filters' });
    expect(within(rail).getAllByText('42').length).toBeGreaterThan(0);
    expect(within(rail).getByRole('checkbox', { name: /Salary published\s*19/ })).toBeTruthy();
    const designOps = within(rail).getByRole('checkbox', {
      name: /Design ops/,
    }) as HTMLInputElement;
    expect(designOps.disabled).toBe(true);
    const director = within(rail).getByRole('checkbox', {
      name: /Director\+\s*0/,
    }) as HTMLInputElement;
    expect(director.disabled).toBe(true);

    cleanup();
    render(
      <Harness
        initial={{ ...sampleDefaultState(), roles: ['ops'], levels: ['Director+'] }}
      />,
    );
    const checkedOps = screen.getByRole('checkbox', {
      name: /Design ops/,
    }) as HTMLInputElement;
    expect(checkedOps.checked).toBe(true);
    expect(checkedOps.disabled).toBe(false);
    const checkedDirector = screen.getByRole('checkbox', {
      name: /Director\+\s*0/,
    }) as HTMLInputElement;
    expect(checkedDirector.checked).toBe(true);
    expect(checkedDirector.disabled).toBe(false);
  });
});

describe('Level sections', () => {
  test('mixed state uses the native indeterminate property and syncs as the section is toggled', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Harness
        initial={sampleMixedLevelState()}
        onChange={onChange}
      />,
    );
    const section = screen.getByRole('checkbox', {
      name: /Individual contributor/,
    }) as HTMLInputElement;
    expect(section.indeterminate).toBe(true);
    expect(section.getAttribute('aria-checked')).toBe('mixed');
    expect(section.checked).toBe(false);

    await user.click(section);
    expect(section.indeterminate).toBe(false);
    expect(section.checked).toBe(true);
    expect(section.getAttribute('aria-checked')).toBeNull();
    const last = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(last.levels).toEqual(
      expect.arrayContaining(['Junior', 'Mid', 'Senior', 'Staff', 'Principal']),
    );

    await user.click(section);
    expect(section.indeterminate).toBe(false);
    expect(section.checked).toBe(false);
    const none = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(none.levels).not.toContain('Senior');
    expect(none.levels).not.toContain('Junior');
  });

  test('section from none selects the whole section; Not stated stays independent', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const levelGroup = screen.getByRole('group', { name: 'Level' });
    const management = within(levelGroup).getByRole('checkbox', {
      name: /Management/,
    }) as HTMLInputElement;
    expect(management.indeterminate).toBe(false);
    expect(management.checked).toBe(false);
    await user.click(management);
    const after = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(after.levels).toEqual(
      expect.arrayContaining(['Manager', 'Head', 'Director+']),
    );
    expect(after.levels).not.toContain('Not stated');

    const notStated = within(levelGroup).getByRole('checkbox', {
      name: /Not stated/,
    }) as HTMLInputElement;
    await user.click(notStated);
    expect((onChange.mock.calls.at(-1)?.[0] as FilterState).levels).toContain(
      'Not stated',
    );
  });

  test('level options and section rows are single native checkboxes with the whole row as label', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const senior = screen.getByRole('checkbox', { name: /Senior\s*17/ }) as HTMLInputElement;
    expect(senior.closest('label')).toBeTruthy();
    expect(screen.getByText('Senior').closest('label')).toBe(senior.closest('label'));
    await user.click(screen.getByText('Senior'));
    expect(senior.checked).toBe(true);
    expect(document.activeElement).toBe(senior);
  });
});

describe('menus: disclosure, focus, region and country rules', () => {
  test('multi-select menu stays open while picking, keeps focus on the toggled control, and Esc returns focus to the trigger', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const remoteTrigger = trigger(/Remote open to/);
    await user.click(remoteTrigger);
    expect(remoteTrigger.getAttribute('aria-expanded')).toBe('true');

    const europe = screen.getByRole('checkbox', { name: /^Europe/ }) as HTMLInputElement;
    await user.click(europe);
    expect(europe.checked).toBe(true);
    expect(europe).toBe(document.activeElement);
    expect(remoteTrigger.getAttribute('aria-expanded')).toBe('true');

    const spain = screen.getByRole('checkbox', { name: /^Spain/ }) as HTMLInputElement;
    await user.click(spain);
    expect(spain.checked).toBe(true);
    expect(spain).toBe(document.activeElement);
    expect((onChange.mock.calls.at(-1)?.[0] as FilterState).remoteFrom).toEqual([
      'Europe',
      'Spain',
    ]);
    expect(remoteTrigger.textContent).toContain('2 selected');

    await user.keyboard('{Escape}');
    expect(remoteTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(remoteTrigger).toBe(document.activeElement);
  });

  test('Country menu shows regions (single choice) then countries of the region, and its search covers all countries', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(trigger(/^Country/));

    const regionGroup = screen.getByRole('radiogroup', { name: 'Region' });
    expect(within(regionGroup).getAllByRole('radio')).toHaveLength(6);
    const countries = screen.getByRole('group', { name: 'Countries in Europe' });
    expect(within(countries).queryByText('United States')).toBeNull();
    expect(within(countries).getByText('Germany')).toBeTruthy();

    const search = screen.getByRole('searchbox', { name: 'Search country' });
    await user.type(search, 'united');
    expect(screen.getByRole('checkbox', { name: /United States/ })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: /United Kingdom/ })).toBeTruthy();

    const us = screen.getByRole('checkbox', { name: /United States/ }) as HTMLInputElement;
    await user.click(us);
    const next = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(next.countries).toEqual(['US']);
    expect(next.region).toBe('North America');
    expect(us.checked).toBe(true);
    expect(us).toBe(document.activeElement);
  });

  test('default Europe + picking Canada in the real Country menu sets North America and the chip row shows it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    function RailAndChips() {
      const [value, setValue] = useState(sampleDefaultState());
      return (
        <>
          <FilterRail
            value={value}
            onChange={(next) => {
              onChange(next);
              setValue(next);
            }}
            facets={SAMPLE_FACETS}
            status="ready"
            regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
          />
          <FilterChips
            filters={value}
            onFiltersChange={setValue}
            facets={SAMPLE_FACETS}
            regionFromLocation={SAMPLE_REGION_FROM_LOCATION}
          />
        </>
      );
    }
    render(<RailAndChips />);
    await user.click(trigger(/^Country/));
    const search = screen.getByRole('searchbox', { name: 'Search country' });
    await user.type(search, 'canada');
    await user.click(screen.getByRole('checkbox', { name: /Canada/ }));
    const next = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(next.region).toBe('North America');
    expect(next.countries).toEqual(['CA']);

    const chips = document.querySelector('[data-filter-chips]') as HTMLElement;
    expect(within(chips).getByText('Region')).toBeTruthy();
    expect(within(chips).getByText('North America')).toBeTruthy();
    expect(
      within(chips).getByRole('button', { name: 'Remove Region North America' }),
    ).toBeTruthy();
    expect(within(chips).getByText('Country')).toBeTruthy();
    expect(within(chips).getByText('Canada')).toBeTruthy();
  });

  test('picking Germany then the United States from the search sets Worldwide and keeps both', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(trigger(/^Country/));

    const germany = screen.getByRole('checkbox', { name: /Germany/ }) as HTMLInputElement;
    await user.click(germany);
    expect((onChange.mock.calls.at(-1)?.[0] as FilterState).region).toBe('Europe');
    expect((onChange.mock.calls.at(-1)?.[0] as FilterState).countries).toEqual(['DE']);

    const search = screen.getByRole('searchbox', { name: 'Search country' });
    await user.type(search, 'united');
    const us = screen.getByRole('checkbox', { name: /United States/ }) as HTMLInputElement;
    await user.click(us);

    const next = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(next.region).toBe('all');
    expect(next.countries).toEqual(['DE', 'US']);
    expect(us.checked).toBe(true);

    await user.clear(search);
    expect(
      (screen.getByRole('checkbox', { name: /Germany/ }) as HTMLInputElement).checked,
    ).toBe(true);
    expect(
      (screen.getByRole('checkbox', { name: /United States/ }) as HTMLInputElement).checked,
    ).toBe(true);
    const regionGroup = screen.getByRole('radiogroup', { name: 'Region' });
    expect(
      within(regionGroup).getByRole('radio', { name: /^Worldwide|Anywhere/ }).getAttribute(
        'aria-checked',
      ),
    ).toBe('true');
  });

  test('picking Germany then a region radio keeps it in the same region and drops it outside', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    await user.click(trigger(/^Country/));
    await user.click(screen.getByRole('checkbox', { name: /Germany/ }));
    await user.click(screen.getByRole('radio', { name: /All of Europe/ }));
    const kept = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(kept.region).toBe('Europe');
    expect(kept.countries).toEqual(['DE']);

    await user.click(screen.getByRole('radio', { name: /All of North America/ }));
    const dropped = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(dropped.region).toBe('North America');
    expect(dropped.countries).toEqual([]);
  });

  test('changing the region in the Country menu drops countries outside it', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(
      <Harness
        initial={{ ...sampleDefaultState(), countries: ['DE', 'ES'] }}
        onChange={onChange}
      />,
    );
    await user.click(trigger(/^Country/));
    await user.click(screen.getByRole('radio', { name: /All of North America/ }));
    const next = onChange.mock.calls.at(-1)?.[0] as FilterState;
    expect(next.region).toBe('North America');
    expect(next.countries).toEqual([]);
    expect(screen.getByRole('button', { name: /^Country/ }).textContent).toContain(
      'All of North America',
    );
  });

  test('a default region is not styled as chosen, an open or set trigger is', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const countryTrigger = trigger(/^Country/);
    expect(countryTrigger.getAttribute('data-filled')).toBeNull();
    await user.click(countryTrigger);
    expect(countryTrigger.getAttribute('aria-expanded')).toBe('true');
    await user.keyboard('{Escape}');
    expect(countryTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(countryTrigger.getAttribute('data-filled')).toBeNull();
  });

  test('Tab out of a menu closes it and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    render(<Harness />);
    const sourceTrigger = trigger(/^Source/);
    await user.click(sourceTrigger);
    const last = screen.getAllByRole('checkbox').at(-1) as HTMLInputElement;
    last.focus();
    await user.tab();
    expect(sourceTrigger.getAttribute('aria-expanded')).toBe('false');
    expect(sourceTrigger).toBe(document.activeElement);
  });

  test('inline menu mode renders the panel in place inside the rail', async () => {
    const user = userEvent.setup();
    render(<Harness menuMode="inline" />);
    const rail = screen.getByRole('complementary', { name: 'Filters' });
    await user.click(trigger(/^Country/));
    const panel = document.querySelector('[data-menu-panel]:not([hidden])');
    expect(panel).toBeTruthy();
    expect(rail.contains(panel as Node)).toBe(true);
  });

  test('onClose renders a sheet close button and calls the handler', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(<Harness initial={sampleChangedState()} onClose={onClose} />);
    const close = screen.getByRole('button', { name: 'Close filters' });
    await user.click(close);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Reset' })).toBeTruthy();
  });
});

describe('long labels and keyboard access', () => {
  test('long option labels keep the whole row as one label and toggle only their own checkbox', async () => {
    const user = userEvent.setup();
    render(
      <Harness
        facets={{
          ...SAMPLE_FACETS,
          roles: [
            {
              value: 'long',
              label:
                'Product design, growth, monetisation and international marketplaces',
              count: 12,
            },
            { value: 'short', label: 'UX research', count: 6 },
          ],
        }}
      />,
    );
    const longTitle = screen.getByText(
      'Product design, growth, monetisation and international marketplaces',
    );
    const checkbox = screen.getByRole('checkbox', {
      name: /Product design, growth/,
    }) as HTMLInputElement;
    expect(longTitle.closest('label')).toBe(checkbox.closest('label'));
    await user.click(longTitle);
    expect(checkbox.checked).toBe(true);
    expect(
      (screen.getByRole('checkbox', { name: /UX research/ }) as HTMLInputElement)
        .checked,
    ).toBe(false);
    checkbox.focus();
    await user.keyboard(' ');
    expect(checkbox.checked).toBe(false);
  });
});
