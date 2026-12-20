import { describe, expect, test } from 'vitest';
import {
  MULTI_FILTER_KEYS,
  allRolesFilters,
  type FilterState,
  type Region,
} from '../filters';
import type { Scope } from '../scope';
import type { Taxonomy } from '../taxonomy';
import { THREE_FIELD_TAXONOMY } from '../../tests/fixtures/taxonomy';
import { alertInterestKey } from './alertKey';

const taxonomy: Taxonomy = THREE_FIELD_TAXONOMY;
const fields = taxonomy.fields.map((field) => field.key);
const roles = taxonomy.roles.map((role) => role.key);

function baseInput() {
  const scope: Scope = { fields: [fields[0]], roles: [roles[0]] };
  const filters: FilterState = {
    ...allRolesFilters(),
    roles: [roles[0]],
    levels: ['Senior'],
    region: 'Europe',
  };
  return {
    scope,
    filters,
    q: 'senior',
    region: 'Europe' as Region,
    taxonomy,
  };
}

describe('alertInterestKey', () => {
  test('is stable and independent of parameter order', () => {
    const base = baseInput();
    const permuted = {
      ...base,
      scope: {
        fields: [fields[1], fields[0]],
        roles: [roles[1], roles[0]],
      },
      filters: {
        ...base.filters,
        roles: [roles[1], roles[0]],
        levels: ['Senior'],
        countries: [],
      },
    };
    const canonical = alertInterestKey(base);
    expect(alertInterestKey(permuted)).toBe(
      alertInterestKey({
        ...base,
        scope: {
          fields: [fields[0], fields[1]],
          roles: [roles[0], roles[1]],
        },
        filters: {
          ...base.filters,
          roles: [roles[0], roles[1]],
        },
      }),
    );
    expect(canonical).toBe(alertInterestKey(baseInput()));
  });

  test('includes scope, every filter, text and the effective region', () => {
    const base = baseInput();
    const key = alertInterestKey(base);

    expect(
      alertInterestKey({ ...base, scope: { fields: [], roles: [] } }),
    ).not.toBe(key);
    expect(
      alertInterestKey({
        ...base,
        scope: { fields: [fields[0]], roles: [roles[0], roles[1]] },
      }),
    ).not.toBe(key);
    expect(alertInterestKey({ ...base, q: 'lead' })).not.toBe(key);

    const sample: Partial<FilterState> = {
      levels: ['Mid'],
      modes: ['remote'],
      remoteFrom: ['Anywhere'],
      countries: ['DE'],
      cities: ['Berlin'],
      industries: ['Health'],
      types: ['Full-time'],
      sources: ['Lever'],
      posted: '7d',
      salaryOnly: true,
      region: 'all',
    };
    for (const filterKey of MULTI_FILTER_KEYS) {
      if (filterKey === 'roles') continue;
      expect(
        alertInterestKey({
          ...base,
          filters: {
            ...base.filters,
            [filterKey]: sample[filterKey],
          },
        }),
        filterKey,
      ).not.toBe(key);
    }

    const locationDefault: FilterState = {
      ...allRolesFilters(),
      region: 'all',
    };
    const resolvedInEurope = alertInterestKey({
      ...base,
      scope: { fields: [], roles: [] },
      filters: locationDefault,
      q: '',
      region: 'Europe',
    });
    const resolvedElsewhere = alertInterestKey({
      ...base,
      scope: { fields: [], roles: [] },
      filters: locationDefault,
      q: '',
      region: 'North America',
    });
    expect(resolvedInEurope).not.toBe(resolvedElsewhere);
    expect(
      alertInterestKey({
        ...base,
        scope: { fields: [], roles: [] },
        filters: locationDefault,
        q: '',
        region: 'europe',
      }),
    ).toBe(resolvedInEurope);
  });
});
