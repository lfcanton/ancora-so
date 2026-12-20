import { describe, expect, test } from 'vitest';
import {
  allRolesFilters,
  resolveRoute,
  type FilterState,
  type Region,
  type RouteState,
} from '../filters';
import type { Scope } from '../scope';
import type { Taxonomy } from '../taxonomy';
import { THREE_FIELD_TAXONOMY } from '../../tests/fixtures/taxonomy';
import { createRolesState, toRoute } from './controller';
import { resultsCacheKey } from './cacheKey';

const taxonomy = THREE_FIELD_TAXONOMY;
const firstField = taxonomy.fields[0].key;
const secondField = taxonomy.fields[1].key;
const firstRole = taxonomy.roles[0].key;
const secondRole = taxonomy.roles[1].key;

function routeState(
  url: string,
  regionFromLocation: Region = 'Europe',
  routeTaxonomy: Taxonomy = taxonomy,
): RouteState {
  const parsed = new URL(url, 'https://example.test');
  const resolved = resolveRoute(
    {
      pathname: parsed.pathname,
      params: parsed.searchParams,
      regionFromLocation,
    },
    routeTaxonomy,
  );
  return toRoute(
    createRolesState(resolved, {
      regionFromLocation,
      taxonomy: routeTaxonomy,
    }),
  );
}

function input(overrides: Partial<Parameters<typeof resultsCacheKey>[0]> = {}) {
  return {
    route: routeState(`/?roles=${firstRole}&levels=Senior&region=Europe`),
    bucket: 'Europe' as Region,
    snapshotRevision: '4',
    taxonomyRevision: taxonomy.revision,
    taxonomy,
    ...overrides,
  };
}

describe('resultsCacheKey', () => {
  test('equal inputs are byte-equal and repeated calls are stable', () => {
    const a = input();
    const b = input();
    expect(resultsCacheKey(a)).toBe(resultsCacheKey(b));
    expect(resultsCacheKey(a)).toBe(resultsCacheKey(a));
    expect(typeof resultsCacheKey(a)).toBe('string');
  });

  test('two states differing in any one part give different keys', () => {
    const base = resultsCacheKey(input());

    expect(
      resultsCacheKey(
        input({ route: routeState(`/?roles=${firstRole}&region=Europe`) }),
      ),
    ).not.toBe(base);
    expect(
      resultsCacheKey(
        input({
          route: routeState(
            `/?roles=${firstRole},${secondRole}&levels=Senior&region=Europe`,
          ),
        }),
      ),
    ).not.toBe(base);
    expect(
      resultsCacheKey(
        input({
          route: routeState(
            `/?roles=${firstRole}&levels=Senior&region=Europe&q=senior`,
          ),
        }),
      ),
    ).not.toBe(base);

    const explicit = input();
    const implicitRoute: RouteState = {
      ...explicit.route,
      hasExplicitRegion: false,
    };
    expect(
      resultsCacheKey(input({ route: implicitRoute })),
    ).not.toBe(base);

    expect(resultsCacheKey(input({ bucket: 'all' }))).not.toBe(base);
    expect(
      resultsCacheKey(input({ snapshotRevision: '5' })),
    ).not.toBe(base);
    expect(
      resultsCacheKey(input({ taxonomyRevision: 'next' })),
    ).not.toBe(base);

    const otherPath = routeState(
      `/${secondField}-jobs?roles=${firstRole}&levels=Senior&region=Europe`,
    );
    expect(resultsCacheKey(input({ route: otherPath }))).not.toBe(base);
  });

  test('property: equal states under reordered inputs are byte-equal; any bucket or revision separates them', () => {
    let seed = 0x5eed1234;
    const next = (limit: number): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed % limit;
    };
    const regions: Region[] = [
      'Europe',
      'North America',
      'Latin America',
      'Asia-Pacific',
      'Middle East & Africa',
      'all',
    ];
    const filterChoices: Partial<FilterState>[] = [
      {},
      { levels: ['Senior'] },
      { modes: ['remote', 'hybrid'] },
      { countries: ['DE', 'FR'] },
      { cities: ['Berlin', 'Paris'] },
      { posted: '7d' },
      { salaryOnly: true },
    ];
    const qChoices = ['', 'senior', 'lead'];

    for (let iteration = 0; iteration < 120; iteration += 1) {
      const fields = [firstField, secondField].filter(() => next(2) === 1);
      const roles = [firstRole, secondRole].filter(
        () => fields.length > 0 && next(3) === 1,
      );
      const scope: Scope = { fields, roles };
      const filters: FilterState = {
        ...allRolesFilters(),
        ...filterChoices[next(filterChoices.length)],
      };
      filters.roles = [];
      const route: RouteState = {
        scope,
        filters,
        q: qChoices[next(qChoices.length)],
        hasExplicitRegion: next(2) === 1,
      };
      const bucket = regions[next(regions.length)];
      const snapshotRevision = String(next(5));
      const taxonomyRevision = taxonomy.revision;

      const reordered: RouteState = {
        scope: {
          fields: [...scope.fields].reverse(),
          roles: [...scope.roles].reverse(),
        },
        filters: {
          ...filters,
          levels: [...filters.levels].reverse(),
          countries: [...filters.countries].reverse(),
          cities: [...filters.cities].reverse(),
          modes: [...filters.modes].reverse(),
        },
        q: route.q,
        hasExplicitRegion: route.hasExplicitRegion,
      };

      const key = resultsCacheKey({
        route,
        bucket,
        snapshotRevision,
        taxonomyRevision,
        taxonomy,
      });
      expect(
        resultsCacheKey({
          route: reordered,
          bucket,
          snapshotRevision,
          taxonomyRevision,
          taxonomy,
        }),
      ).toBe(key);
      expect(
        resultsCacheKey({
          route,
          bucket: bucket === 'all' ? 'Europe' : 'all',
          snapshotRevision,
          taxonomyRevision,
          taxonomy,
        }),
      ).not.toBe(key);
      expect(
        resultsCacheKey({
          route,
          bucket,
          snapshotRevision: `${snapshotRevision}x`,
          taxonomyRevision,
          taxonomy,
        }),
      ).not.toBe(key);
      expect(
        resultsCacheKey({
          route,
          bucket,
          snapshotRevision,
          taxonomyRevision: `${taxonomyRevision}x`,
          taxonomy,
        }),
      ).not.toBe(key);
    }
  });
});
