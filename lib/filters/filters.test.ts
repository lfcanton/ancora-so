import { describe, expect, test } from 'vitest';
import {
  activeFilterCount,
  addCountry,
  allRolesFilters,
  countryRegionsFromFacets,
  defaultFilters,
  differsFromDefault,
  isAllRoles,
  isDefault,
  LEVEL_NOT_STATED,
  LEVEL_SECTIONS,
  levelSectionState,
  regionOptionLabel,
  reset,
  resolveRegionFromLocation,
  setCountries,
  setPosted,
  setRegion,
  setSalaryOnly,
  setValues,
  toggleCountry,
  toggleLevelSection,
  toggleSalaryOnly,
  toggleValue,
  type FilterState,
  type Region,
} from './index';

const COUNTRY_REGIONS: Record<string, Region> = {
  DE: 'Europe',
  ES: 'Europe',
  FR: 'Europe',
  US: 'North America',
  CA: 'North America',
  NZ: 'Asia-Pacific',
};

function stateFrom(base: FilterState, patch: Partial<FilterState>): FilterState {
  return { ...base, ...patch };
}

describe('defaultFilters', () => {
  test('derives the default region from location and leaves every filter empty', () => {
    const state = defaultFilters('Europe');
    expect(state).toEqual({
      roles: [],
      levels: [],
      modes: [],
      remoteFrom: [],
      countries: [],
      cities: [],
      industries: [],
      types: [],
      sources: [],
      region: 'Europe',
      posted: 'any',
      salaryOnly: false,
    });
  });

  test('an unknown location (IP) means Worldwide', () => {
    expect(defaultFilters(null).region).toBe('all');
    expect(defaultFilters(undefined).region).toBe('all');
    expect(defaultFilters('').region).toBe('all');
    expect(defaultFilters('Mars').region).toBe('all');
    expect(resolveRegionFromLocation('Europe')).toBe('Europe');
    expect(resolveRegionFromLocation('north america')).toBe('North America');
  });

  test('the default view is not the All roles view when the region is known', () => {
    expect(isDefault(defaultFilters('Europe'), 'Europe')).toBe(true);
    expect(isAllRoles(defaultFilters('Europe'))).toBe(false);
    expect(isAllRoles(allRolesFilters())).toBe(true);
    expect(allRolesFilters().region).toBe('all');
  });
});

describe('defaults, shared URL defaults and Reset', () => {
  test('a shared URL whose filters are that URL default keeps them as the baseline', () => {
    const sharedDefault: FilterState = {
      ...defaultFilters('Europe'),
      roles: ['research'],
      modes: ['remote'],
      remoteFrom: ['Europe'],
    };
    expect(isDefault(sharedDefault, sharedDefault)).toBe(true);
    expect(differsFromDefault(sharedDefault, sharedDefault)).toBe(false);
    expect(reset(sharedDefault)).toEqual(sharedDefault);

    const changed = toggleValue(sharedDefault, 'roles', 'product');
    expect(differsFromDefault(changed, sharedDefault)).toBe(true);
    expect(reset(sharedDefault)).toEqual(sharedDefault);
  });

  test('a shared URL that encodes the default view is still the default', () => {
    const encodedDefault = stateFrom(defaultFilters('Europe'), { region: 'Europe' });
    expect(isDefault(encodedDefault, 'Europe')).toBe(true);
    expect(defaultFilters('Europe')).toEqual(encodedDefault);
  });

  test('any filter differs from the default and reset restores it without mutating the input', () => {
    const baseline = defaultFilters('Europe');
    const changed = setSalaryOnly(
      toggleValue(baseline, 'roles', 'product'),
      true,
    );
    expect(differsFromDefault(changed, 'Europe')).toBe(true);
    expect(isDefault(changed, 'Europe')).toBe(false);

    const restored = reset('Europe');
    expect(restored).toEqual(baseline);
    expect(restored).not.toBe(baseline);
    expect(restored.roles).not.toBe(baseline.roles);
    expect(isDefault(restored, 'Europe')).toBe(true);
  });

  test('reset accepts a baseline state and returns a copy', () => {
    const baseline = defaultFilters('North America');
    expect(reset(baseline)).toEqual(baseline);
    expect(reset(baseline)).not.toBe(baseline);
  });
});

describe('toggle helpers', () => {
  test('toggleValue adds and removes without mutating the previous state', () => {
    const first = defaultFilters('Europe');
    const added = toggleValue(first, 'roles', 'product');
    expect(added.roles).toEqual(['product']);
    expect(first.roles).toEqual([]);
    const two = toggleValue(added, 'roles', 'uxui');
    expect(two.roles).toEqual(['product', 'uxui']);
    const removed = toggleValue(two, 'roles', 'product');
    expect(removed.roles).toEqual(['uxui']);
    const none = toggleValue(removed, 'roles', 'uxui');
    expect(none.roles).toEqual([]);
  });

  test('setValues replaces a list once and setPosted / salary helpers update single values', () => {
    const base = defaultFilters('Europe');
    expect(setValues(base, 'levels', ['Senior', 'Senior', 'Mid']).levels).toEqual([
      'Senior',
      'Mid',
    ]);
    expect(setPosted(base, '7d').posted).toBe('7d');
    expect(setSalaryOnly(base, true).salaryOnly).toBe(true);
    expect(toggleSalaryOnly(base).salaryOnly).toBe(true);
    expect(toggleSalaryOnly(toggleSalaryOnly(base)).salaryOnly).toBe(false);
  });
});

describe('Level sections', () => {
  test('sections match J35: Individual contributor and Management, plus Not stated', () => {
    expect(LEVEL_SECTIONS.map((section) => section.label)).toEqual([
      'Individual contributor',
      'Management',
    ]);
    expect(LEVEL_SECTIONS[0].levels).toEqual([
      'Junior',
      'Mid',
      'Senior',
      'Staff',
      'Principal',
    ]);
    expect(LEVEL_SECTIONS[1].levels).toEqual(['Manager', 'Head', 'Director+']);
    expect(LEVEL_NOT_STATED).toBe('Not stated');
  });

  test('section state is none, mixed or all', () => {
    const base = defaultFilters('Europe');
    expect(levelSectionState(base, 'individual-contributor')).toBe('none');
    expect(levelSectionState({ ...base, levels: ['Senior'] }, 'individual-contributor')).toBe(
      'mixed',
    );
    expect(
      levelSectionState(
        { ...base, levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'] },
        'individual-contributor',
      ),
    ).toBe('all');
    expect(levelSectionState({ ...base, levels: ['Manager', 'Head'] }, 'management')).toBe(
      'mixed',
    );
  });

  test('section toggle: none -> all, mixed -> all, all -> none; other sections and Not stated stay', () => {
    const base = { ...defaultFilters('Europe'), levels: ['Head', LEVEL_NOT_STATED] };
    const all = toggleLevelSection(base, 'individual-contributor');
    expect(all.levels).toEqual(
      expect.arrayContaining(['Head', LEVEL_NOT_STATED, 'Junior', 'Mid', 'Senior', 'Staff', 'Principal']),
    );
    expect(levelSectionState(all, 'individual-contributor')).toBe('all');
    expect(levelSectionState(all, 'management')).toBe('mixed');

    const none = toggleLevelSection(all, 'individual-contributor');
    expect(none.levels).toEqual(expect.arrayContaining(['Head', LEVEL_NOT_STATED]));
    expect(none.levels).not.toContain('Senior');
    expect(levelSectionState(none, 'individual-contributor')).toBe('none');

    const fromMixed = toggleLevelSection({ ...base, levels: ['Mid', 'Head'] }, 'individual-contributor');
    expect(levelSectionState(fromMixed, 'individual-contributor')).toBe('all');
    expect(fromMixed.levels).toContain('Head');
  });
});

describe('Region and country rules', () => {
  test('changing the region drops countries outside it', () => {
    const state = stateFrom(defaultFilters('Europe'), {
      region: 'Europe',
      countries: ['DE', 'ES', 'US'],
    });
    const northAmerica = setRegion(state, 'North America', COUNTRY_REGIONS);
    expect(northAmerica.region).toBe('North America');
    expect(northAmerica.countries).toEqual(['US']);

    const europe = setRegion(northAmerica, 'Europe', COUNTRY_REGIONS);
    expect(europe.countries).toEqual([]);

    const spain = stateFrom(defaultFilters('Europe'), {
      region: 'Europe',
      countries: ['ES', 'DE'],
    });
    expect(setRegion(spain, 'Europe', COUNTRY_REGIONS).countries).toEqual(['ES', 'DE']);
    expect(setRegion(spain, 'Europe').countries).toEqual([]);
  });

  test('Worldwide keeps every country and unknown location starts Worldwide', () => {
    const state = stateFrom(defaultFilters('Europe'), {
      region: 'Europe',
      countries: ['DE', 'US', 'NZ'],
    });
    const worldwide = setRegion(state, 'all', COUNTRY_REGIONS);
    expect(worldwide.region).toBe('all');
    expect(worldwide.countries).toEqual(['DE', 'US', 'NZ']);
  });

  test('addCountry: the first country sets its own region', () => {
    const canada = addCountry(defaultFilters('Europe'), 'CA', COUNTRY_REGIONS);
    expect(canada.region).toBe('North America');
    expect(canada.countries).toEqual(['CA']);

    const germany = addCountry(defaultFilters('Europe'), 'DE', COUNTRY_REGIONS);
    expect(germany.region).toBe('Europe');
    expect(germany.countries).toEqual(['DE']);

    const fromWorldwide = addCountry(defaultFilters('all'), 'CA', COUNTRY_REGIONS);
    expect(fromWorldwide.region).toBe('North America');
    expect(fromWorldwide.countries).toEqual(['CA']);
  });

  test('addCountry: a second country from another region sets Worldwide and keeps both', () => {
    const germany = addCountry(defaultFilters('Europe'), 'DE', COUNTRY_REGIONS);
    const both = addCountry(germany, 'CA', COUNTRY_REGIONS);
    expect(both.region).toBe('all');
    expect(both.countries).toEqual(['DE', 'CA']);

    const third = addCountry(both, 'NZ', COUNTRY_REGIONS);
    expect(third.region).toBe('all');
    expect(third.countries).toEqual(['DE', 'CA', 'NZ']);
  });

  test('addCountry: another country in the same region, or a duplicate, just adds once', () => {
    const germany = addCountry(defaultFilters('Europe'), 'DE', COUNTRY_REGIONS);
    const spain = addCountry(germany, 'ES', COUNTRY_REGIONS);
    expect(spain.region).toBe('Europe');
    expect(spain.countries).toEqual(['DE', 'ES']);

    const duplicate = addCountry(spain, 'DE', COUNTRY_REGIONS);
    expect(duplicate.region).toBe('Europe');
    expect(duplicate.countries).toEqual(['DE', 'ES']);
  });

  test('addCountry: explicit region override feeds the parser without a map entry', () => {
    const us = addCountry(defaultFilters('Europe'), 'US', {}, 'North America');
    expect(us.region).toBe('North America');
    expect(us.countries).toEqual(['US']);
  });

  test('addCountry: unknown countryRegions adds the country without changing the region', () => {
    const first = addCountry(defaultFilters('Europe'), 'ZZ');
    expect(first.region).toBe('Europe');
    expect(first.countries).toEqual(['ZZ']);

    const added = addCountry(first, 'YY', COUNTRY_REGIONS);
    expect(added.region).toBe('Europe');
    expect(added.countries).toEqual(['ZZ', 'YY']);

    const worldwide = addCountry(defaultFilters('all'), 'ZZ');
    expect(worldwide.region).toBe('all');
    expect(worldwide.countries).toEqual(['ZZ']);
  });

  test('picking Germany then the United States sets Worldwide and keeps both countries', () => {
    const germany = toggleCountry(defaultFilters('Europe'), 'DE', COUNTRY_REGIONS);
    expect(germany.region).toBe('Europe');
    expect(germany.countries).toEqual(['DE']);

    const both = toggleCountry(germany, 'US', COUNTRY_REGIONS);
    expect(both.region).toBe('all');
    expect(both.countries).toEqual(['DE', 'US']);

    const worldwide = stateFrom(defaultFilters('Europe'), { region: 'all', countries: ['DE'] });
    expect(toggleCountry(worldwide, 'US', COUNTRY_REGIONS).countries).toEqual(['DE', 'US']);
    const removed = toggleCountry(worldwide, 'DE', COUNTRY_REGIONS);
    expect(removed.countries).toEqual([]);
    expect(removed.region).toBe('all');
  });

  test('toggleCountry adds the first country with its own region and removal does not restore a region', () => {
    const canada = toggleCountry(defaultFilters('Europe'), 'CA', COUNTRY_REGIONS);
    expect(canada.region).toBe('North America');
    expect(canada.countries).toEqual(['CA']);

    const both = toggleCountry(canada, 'US', COUNTRY_REGIONS);
    expect(both.region).toBe('North America');
    expect(both.countries).toEqual(['CA', 'US']);

    const removed = toggleCountry(both, 'CA', COUNTRY_REGIONS);
    expect(removed.region).toBe('North America');
    expect(removed.countries).toEqual(['US']);

    const germany = toggleCountry(defaultFilters('Europe'), 'DE', COUNTRY_REGIONS);
    const worldwide = toggleCountry(germany, 'US', COUNTRY_REGIONS);
    expect(worldwide.region).toBe('all');
    expect(worldwide.countries).toEqual(['DE', 'US']);
    const removedUs = toggleCountry(worldwide, 'US', COUNTRY_REGIONS);
    expect(removedUs.region).toBe('all');
    expect(removedUs.countries).toEqual(['DE']);
  });

  test('picking Germany then a region radio keeps Germany only inside the new region', () => {
    const germany = toggleCountry(defaultFilters('Europe'), 'DE', COUNTRY_REGIONS);

    const europe = setRegion(germany, 'Europe', COUNTRY_REGIONS);
    expect(europe.region).toBe('Europe');
    expect(europe.countries).toEqual(['DE']);

    const northAmerica = setRegion(germany, 'North America', COUNTRY_REGIONS);
    expect(northAmerica.region).toBe('North America');
    expect(northAmerica.countries).toEqual([]);
  });

  test('toggling another country in the same region leaves the region as it is', () => {
    const germany = toggleCountry(defaultFilters('Europe'), 'DE', COUNTRY_REGIONS);
    const spain = toggleCountry(germany, 'ES', COUNTRY_REGIONS);
    expect(spain.region).toBe('Europe');
    expect(spain.countries).toEqual(['DE', 'ES']);
  });

  test('setCountries handles menu arrays and sets Worldwide keeping every selected country', () => {
    const europe = stateFrom(defaultFilters('Europe'), {
      region: 'Europe',
      countries: ['DE', 'ES'],
    });
    const next = setCountries(europe, ['DE', 'ES', 'CA'], COUNTRY_REGIONS);
    expect(next.region).toBe('all');
    expect(next.countries).toEqual(['DE', 'ES', 'CA']);
  });

  test('countryRegionsFromFacets maps codes to regions', () => {
    const facets = {
      countries: [
        { value: 'DE', label: 'Germany', count: 3, region: 'Europe' as const },
        { value: 'US', label: 'United States', count: 2, region: 'North America' as const },
      ],
    };
    expect(countryRegionsFromFacets(facets)).toEqual({
      DE: 'Europe',
      US: 'North America',
    });
  });

  test('region labels for the Country menu', () => {
    expect(regionOptionLabel('Europe')).toBe('All of Europe');
    expect(regionOptionLabel('all')).toBe('Anywhere');
  });
});

describe('activeFilterCount', () => {
  test('excludes the default region from location', () => {
    expect(activeFilterCount(defaultFilters('Europe'), 'Europe')).toBe(0);
    expect(activeFilterCount(defaultFilters(null), null)).toBe(0);
  });

  test('counts every selected filter value, a non-default region, posted and salary', () => {
    let state = defaultFilters('Europe');
    expect(activeFilterCount(state, 'Europe')).toBe(0);
    state = toggleValue(state, 'roles', 'product');
    state = toggleValue(state, 'roles', 'uxui');
    state = toggleValue(state, 'levels', 'Senior');
    state = setPosted(state, '7d');
    state = setSalaryOnly(state, true);
    expect(activeFilterCount(state, 'Europe')).toBe(5);
    expect(activeFilterCount(setRegion(state, 'North America', COUNTRY_REGIONS), 'Europe')).toBe(6);
    expect(activeFilterCount(setRegion(state, 'all', COUNTRY_REGIONS), 'Europe')).toBe(6);
    expect(activeFilterCount(state, null)).toBe(6);
  });
});
