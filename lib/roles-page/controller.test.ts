import { describe, expect, test } from 'vitest';
import {
  MULTI_FILTER_KEYS,
  activeFilterCount,
  defaultFilters,
  resolveRoute,
  type FilterState,
  type Region,
  type ResolvedRoute,
} from '../filters';
import {
  TAXONOMY,
  TAXONOMY_REVISION,
  liveFields,
  rolesOfField,
} from '../taxonomy';
import {
  canonicalUrl,
  createRolesState,
  historyIntent,
  reduce,
  toRoute,
} from './controller';

const fieldKey = liveFields(TAXONOMY)[0].key;
const roleKey = rolesOfField(fieldKey, TAXONOMY)[0].key;

function routeFrom(
  url: string,
  regionFromLocation: Region | null = 'all',
): ResolvedRoute {
  const parsed = new URL(url, 'https://example.test');
  return resolveRoute({
    pathname: parsed.pathname,
    params: parsed.searchParams,
    regionFromLocation,
  });
}

function withFilters(
  filters: FilterState,
  patch: Partial<FilterState>,
): FilterState {
  return { ...filters, ...patch };
}

describe('roles controller state and transitions', () => {
  test('createRolesState holds one state with scope, filters, text, entry and region flags', () => {
    const route = routeFrom(`/?roles=${roleKey}&q=senior`, 'Europe');
    const state = createRolesState(route, { regionFromLocation: 'Europe' });
    expect(state.scope.fields).toEqual([fieldKey]);
    expect(state.scope.roles).toEqual([roleKey]);
    expect(state.filters.roles).toEqual([roleKey]);
    expect(state.q).toBe('senior');
    expect(state.explicitRegion).toBe(false);
    expect(state.resolvedRegion).toBe('Europe');
    expect(state.entry.scope).toEqual(state.scope);
    expect(state.entry.filters).toEqual(state.filters);
    expect(state.entry.q).toBe('senior');
    expect(state.entry.explicitRegion).toBe(false);
    expect(toRoute(state)).toEqual({
      scope: state.scope,
      filters: state.filters,
      q: 'senior',
      hasExplicitRegion: false,
    });
  });

  test('setFilters keeps one adapter between filters and scope; fields never count as a chip', () => {
    const state = createRolesState(routeFrom('/'), {
      regionFromLocation: 'all',
    });
    expect(activeFilterCount(state.filters, 'all')).toBe(0);
    expect(MULTI_FILTER_KEYS).not.toContain('fields');
    expect('fields' in state.filters).toBe(false);

    const whole = reduce(state, { type: 'toggleField', field: fieldKey });
    expect(whole.scope.fields).toEqual([fieldKey]);
    expect(whole.scope.roles).toEqual([]);
    expect(whole.filters.roles).toEqual([]);
    expect(activeFilterCount(whole.filters, 'all')).toBe(0);
    expect('fields' in whole.filters).toBe(false);
    expect(canonicalUrl(whole)).toBe('/');

    const narrowed = reduce(state, { type: 'toggleRole', role: roleKey });
    expect(narrowed.scope.fields).toEqual([fieldKey]);
    expect(narrowed.scope.roles).toEqual([roleKey]);
    expect(narrowed.filters.roles).toEqual([roleKey]);
    expect(activeFilterCount(narrowed.filters, 'all')).toBe(1);

    const viaRail = reduce(narrowed, {
      type: 'setFilters',
      filters: withFilters(narrowed.filters, { levels: ['Senior'] }),
    });
    expect(viaRail.scope.roles).toEqual([roleKey]);
    expect(viaRail.filters.roles).toEqual([roleKey]);
    expect(viaRail.filters.levels).toEqual(['Senior']);

    const cleared = reduce(viaRail, { type: 'clearNarrowing' });
    expect(cleared.scope.fields).toEqual([fieldKey]);
    expect(cleared.scope.roles).toEqual([]);
    expect(cleared.filters.roles).toEqual([]);
    expect(cleared.filters.levels).toEqual(['Senior']);
  });

  test('rail and chips edits clear or narrow the same scope without a second copy', () => {
    const state = createRolesState(routeFrom('/'), {
      regionFromLocation: 'all',
    });
    const railAdded = reduce(state, {
      type: 'setFilters',
      filters: withFilters(state.filters, { roles: [roleKey] }),
    });
    expect(railAdded.scope.fields).toEqual([fieldKey]);
    expect(railAdded.scope.roles).toEqual([roleKey]);
    expect(railAdded.filters.roles).toEqual([roleKey]);

    const chipRemoved = reduce(railAdded, {
      type: 'setFilters',
      filters: withFilters(railAdded.filters, { roles: [] }),
    });
    expect(chipRemoved.scope.fields).toEqual([fieldKey]);
    expect(chipRemoved.scope.roles).toEqual([]);
    expect(chipRemoved.filters.roles).toEqual([]);
  });

  test('explicit region stays explicit; a location default stays implicit until chosen', () => {
    const implicit = createRolesState(routeFrom('/?levels=Senior', 'Europe'), {
      regionFromLocation: 'Europe',
    });
    expect(implicit.explicitRegion).toBe(false);
    expect(implicit.resolvedRegion).toBe('Europe');
    expect(canonicalUrl(implicit)).toBe('/?levels=Senior');

    const implicitEdited = reduce(implicit, {
      type: 'setFilters',
      filters: withFilters(implicit.filters, { levels: ['Mid'] }),
    });
    expect(implicitEdited.explicitRegion).toBe(false);
    expect(canonicalUrl(implicitEdited)).toBe('/?levels=Mid');

    const chosen = reduce(implicit, {
      type: 'setFilters',
      filters: withFilters(implicit.filters, { region: 'North America' }),
    });
    expect(chosen.explicitRegion).toBe(true);
    expect(chosen.resolvedRegion).toBe('North America');
    expect(canonicalUrl(chosen)).toContain('region=North+America');

    const chosenAll = reduce(chosen, {
      type: 'setFilters',
      filters: withFilters(chosen.filters, { region: 'all' }),
    });
    expect(chosenAll.explicitRegion).toBe(true);
    expect(chosenAll.resolvedRegion).toBe('all');
    expect(canonicalUrl(chosenAll)).toContain('region=all');

    const explicit = createRolesState(routeFrom('/?region=Europe', 'Europe'), {
      regionFromLocation: 'Europe',
    });
    expect(explicit.explicitRegion).toBe(true);
    expect(canonicalUrl(explicit)).toBe('/?region=Europe');
    const explicitEdited = reduce(explicit, {
      type: 'setFilters',
      filters: withFilters(explicit.filters, { levels: ['Senior'] }),
    });
    expect(explicitEdited.explicitRegion).toBe(true);
    expect(canonicalUrl(explicitEdited)).toBe(
      '/?levels=Senior&region=Europe',
    );
  });

  test('reset restores the entry scope, filters, text and explicit-region flag; unchanged reset is a no-op', () => {
    const route = routeFrom(
      `/?roles=${roleKey}&levels=Senior&q=lead`,
      'Europe',
    );
    const initial = createRolesState(route, { regionFromLocation: 'Europe' });
    expect(initial.explicitRegion).toBe(false);
    expect(initial.resolvedRegion).toBe('Europe');

    const untouched = reduce(initial, { type: 'reset' });
    expect(untouched).toBe(initial);
    expect(historyIntent(initial, untouched)).toBe('none');

    let next = reduce(initial, {
      type: 'setFilters',
      filters: withFilters(initial.filters, {
        levels: ['Mid'],
        region: 'North America',
      }),
    });
    expect(next.explicitRegion).toBe(true);
    next = reduce(next, { type: 'toggleField', field: fieldKey });
    next = reduce(next, { type: 'clearNarrowing' });
    next = reduce(next, { type: 'setText', text: 'senior', commit: true });
    expect(next.q).toBe('senior');

    const resetState = reduce(next, { type: 'reset' });
    expect(resetState.scope).toEqual(initial.scope);
    expect(resetState.filters).toEqual(initial.filters);
    expect(resetState.q).toBe(initial.q);
    expect(resetState.explicitRegion).toBe(false);
    expect(resetState.resolvedRegion).toBe('Europe');
    expect(historyIntent(next, resetState)).toBe('push');
  });

  test('routeChanged replaces state from the parsed route, keeps the entry baseline and never pushes', () => {
    const initial = createRolesState(routeFrom('/?levels=Senior', 'Europe'), {
      regionFromLocation: 'Europe',
    });
    const edited = reduce(initial, {
      type: 'setFilters',
      filters: withFilters(initial.filters, { levels: [] }),
    });
    const backRoute = routeFrom('/?region=all&q=lead', 'Europe');
    const afterBack = reduce(edited, {
      type: 'routeChanged',
      route: backRoute,
    });
    expect(afterBack.q).toBe('lead');
    expect(afterBack.explicitRegion).toBe(true);
    expect(afterBack.resolvedRegion).toBe('all');
    expect(afterBack.entry.q).toBe('');
    expect(afterBack.entry.filters.levels).toEqual(['Senior']);
    expect(historyIntent(edited, afterBack)).toBe('none');
    expect(afterBack.source).toBe('route');

    const resetState = reduce(afterBack, { type: 'reset' });
    expect(resetState.filters.levels).toEqual(['Senior']);
    expect(resetState.explicitRegion).toBe(false);
    expect(resetState.resolvedRegion).toBe('Europe');
    expect(historyIntent(afterBack, resetState)).toBe('push');
  });

  test('routeChanged to the state already shown keeps the same state (peek pop no-op)', () => {
    const url = `/?roles=${roleKey}&levels=Senior`;
    const state = createRolesState(routeFrom(url, 'Europe'), {
      regionFromLocation: 'Europe',
    });
    const same = reduce(state, {
      type: 'routeChanged',
      route: routeFrom(url, 'Europe'),
    });
    expect(same).toBe(state);
  });
});

describe('historyIntent', () => {
  test('scope and filter changes push one canonical entry', () => {
    const initial = createRolesState(routeFrom('/'), {
      regionFromLocation: 'all',
    });
    const narrowed = reduce(initial, { type: 'toggleRole', role: roleKey });
    expect(historyIntent(initial, narrowed)).toBe('push');
    expect(canonicalUrl(narrowed)).toBe(`/?roles=${roleKey}`);

    const filtered = reduce(narrowed, {
      type: 'setFilters',
      filters: withFilters(narrowed.filters, { levels: ['Senior'] }),
    });
    expect(historyIntent(narrowed, filtered)).toBe('push');

    const regionChanged = reduce(filtered, {
      type: 'setFilters',
      filters: withFilters(filtered.filters, { region: 'Europe' }),
    });
    expect(historyIntent(filtered, regionChanged)).toBe('push');
  });

  test('typing text replaces; a committed text change pushes; equal canonical URLs are none', () => {
    const initial = createRolesState(routeFrom('/'), {
      regionFromLocation: 'all',
    });
    const typed = reduce(initial, {
      type: 'setText',
      text: 'senior',
      commit: false,
    });
    expect(historyIntent(initial, typed)).toBe('replace');
    expect(canonicalUrl(typed)).toBe('/?q=senior');

    const typedMore = reduce(typed, {
      type: 'setText',
      text: 'senior lead',
      commit: false,
    });
    expect(historyIntent(typed, typedMore)).toBe('replace');

    const committed = reduce(typed, {
      type: 'setText',
      text: 'senior lead',
      commit: true,
    });
    expect(historyIntent(typed, committed)).toBe('push');

    const padded = reduce(typed, {
      type: 'setText',
      text: '  senior  ',
      commit: true,
    });
    expect(historyIntent(typed, padded)).toBe('none');

    const same = reduce(typed, {
      type: 'setText',
      text: 'senior',
      commit: true,
    });
    expect(same).not.toBe(typed);
    expect(same.qCommitted).toBe(true);
    expect(historyIntent(typed, same)).toBe('none');

    const repeated = reduce(same, {
      type: 'setText',
      text: 'senior',
      commit: true,
    });
    expect(repeated).toBe(same);
  });
});

describe('entry baseline and revision-safe controller surface', () => {
  test('taxonomy revision is carried by the controller context', () => {
    const state = createRolesState(routeFrom('/'), {
      regionFromLocation: 'all',
    });
    expect(state.taxonomy.revision).toBe(TAXONOMY_REVISION);
    expect(state.filters).toEqual(defaultFilters('all'));
  });
});
