import { describe, expect, test } from 'vitest';
import { FIXTURE_NOW } from '../data/fixture';
import { resolveRoute } from '../filters';
import {
  createRolesState,
  historyIntent,
  reduce,
} from './controller';
import {
  dropActionFor,
  EMPTY_NO_DROP_LINE,
  suggestDrop,
} from './empty';
import { loadResults } from './load';

function stateFor(search: string, bucket: 'Europe' | 'all' = 'Europe') {
  const route = resolveRoute({
    pathname: '/',
    params: new URLSearchParams(search),
    regionFromLocation: bucket,
  });
  return createRolesState(route, { regionFromLocation: bucket });
}

function suggest(search: string, bucket: 'Europe' | 'all' = 'Europe') {
  const state = stateFor(search, bucket);
  const view = loadResults(state, {
    now: FIXTURE_NOW,
    regionBucket: bucket,
  });
  return {
    state,
    view,
    result: suggestDrop(state, {
      now: FIXTURE_NOW,
      regionBucket: bucket,
    }),
  };
}

describe('suggestDrop', () => {
  test('picks the widest single filter drop and applies it as one history push', () => {
    const { state, view, result } = suggest(
      '?levels=Senior&modes=onsite',
    );
    expect(view.status).toBe('empty');
    expect(view.total).toBe(0);
    expect(result.suggestion).toEqual({
      key: 'modes',
      label: 'Work mode',
      count: 8,
    });
    expect(result.line).toBe(
      'No roles match. Widest filter to drop: Work mode (8 roles).',
    );

    const next = reduce(state, dropActionFor(state, 'modes'));
    expect(next.filters.modes).toEqual([]);
    expect(next.filters.levels).toEqual(['Senior']);
    expect(historyIntent(state, next)).toBe('push');
    expect(
      loadResults(next, { now: FIXTURE_NOW, regionBucket: 'Europe' }).total,
    ).toBe(8);
  });

  test('ties keep the filter order of the rail', () => {
    const levelCity = suggest('?levels=Staff&cities=Berlin');
    expect(levelCity.view.total).toBe(0);
    expect(levelCity.result.suggestion).toEqual({
      key: 'levels',
      label: 'Level',
      count: 3,
    });
    expect(levelCity.result.line).toBe(
      'No roles match. Widest filter to drop: Level (3 roles).',
    );

    const countryCity = suggest('?cities=Berlin&countries=NL');
    expect(countryCity.view.total).toBe(0);
    expect(countryCity.result.suggestion).toEqual({
      key: 'countries',
      label: 'Country',
      count: 3,
    });
  });

  test('every drop yielding zero names no filter', () => {
    const { view, result } = suggest(
      '?levels=Senior&modes=onsite&posted=24h',
    );
    expect(view.total).toBe(0);
    expect(result.suggestion).toBeNull();
    expect(result.line).toBe(EMPTY_NO_DROP_LINE);
    expect(result.line).toBe('No roles are open in this scope right now.');
  });

  test('the text query is a droppable filter and its action pushes once', () => {
    const { state, result } = suggest('?q=zzzz');
    expect(result.suggestion).toEqual({
      key: 'q',
      label: 'Search',
      count: 24,
    });
    expect(result.line).toBe(
      'No roles match. Widest filter to drop: Search (24 roles).',
    );
    const next = reduce(state, dropActionFor(state, 'q'));
    expect(next.q).toBe('');
    expect(next.source).toBe('local');
    expect(historyIntent(state, next)).toBe('push');
  });

  test('the location-default region is a droppable filter when it is the cause', () => {
    const response = resolveRoute({
      pathname: '/',
      params: new URLSearchParams(''),
      regionFromLocation: 'Latin America',
    });
    const state = createRolesState(response, {
      regionFromLocation: 'Latin America',
    });
    const result = suggestDrop(state, {
      now: FIXTURE_NOW,
      regionBucket: 'Latin America',
    });
    expect(result.suggestion?.key).toBe('region');
    expect(result.suggestion?.label).toBe('Region');
    expect(result.line).toMatch(/^No roles match\. Widest filter to drop: Region /);

    const withoutRegion = reduce(state, dropActionFor(state, 'region'));
    expect(withoutRegion.filters.region).toBe('all');
    expect(withoutRegion.explicitRegion).toBe(true);
    expect(withoutRegion.source).toBe('local');
    expect(historyIntent(state, withoutRegion)).toBe('push');
    expect(
      loadResults(withoutRegion, {
        now: FIXTURE_NOW,
        regionBucket: 'Europe',
      }).total,
    ).toBe(26);
  });
});
