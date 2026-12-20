/**
 * Roles page controller (W3a1). Five invariants:
 * 1. One controller holds scope, filters, text, entry baseline and the region flag.
 * 2. Every request is gated: only the latest token with an equal key is applied.
 * 3. Reset restores the entry baseline; a no-op changes nothing.
 * 4. Page copy comes from scopeCopy(scope) and the taxonomy, never literals.
 * 5. Cache, alert and history keys are canonical: scope, filters, text, region.
 */
import {
  MULTI_FILTER_KEYS,
  resolveRegionFromLocation,
  serialiseRoute,
  type FilterState,
  type Region,
  type ResolvedRoute,
  type RouteState,
} from '../filters';
import {
  clearNarrowing as clearScopeNarrowing,
  normaliseScope,
  toggleField as toggleScopeField,
  toggleRole as toggleScopeRole,
  type Scope,
} from '../scope';
import { TAXONOMY, type Taxonomy } from '../taxonomy';

export type RolesSource = 'route' | 'local';

export interface RolesEntry {
  scope: Scope;
  filters: FilterState;
  q: string;
  explicitRegion: boolean;
  resolvedRegion: Region;
}

export interface RolesState {
  scope: Scope;
  /**
   * The one filter state every control reads. Role narrowing is mirrored from
   * `scope.roles` so the rail, chips and alert see the same selection.
   */
  filters: FilterState;
  q: string;
  entry: RolesEntry;
  explicitRegion: boolean;
  resolvedRegion: Region;
  /** Context kept for pure transitions inside `reduce`. */
  taxonomy: Taxonomy;
  regionFromLocation: Region;
  /** `route` means the state came from a parsed route (never navigates). */
  source: RolesSource;
  /** True when the latest text change was an explicit commit. */
  qCommitted: boolean;
}

export interface RolesStateOptions {
  regionFromLocation?: Region | string | null;
  taxonomy?: Taxonomy;
  /** Entry baseline to keep across a client route remount (not a reload). */
  entry?: RolesEntry;
}

export type RolesAction =
  | { type: 'setFilters'; filters: FilterState }
  | { type: 'toggleField'; field: string }
  | { type: 'toggleRole'; role: string }
  | { type: 'clearNarrowing' }
  | { type: 'setText'; text: string; commit?: boolean }
  | { type: 'reset' }
  | { type: 'routeChanged'; route: ResolvedRoute };

function cloneScope(scope: Scope): Scope {
  return { fields: [...scope.fields], roles: [...scope.roles] };
}

function cloneFilters(filters: FilterState): FilterState {
  return {
    roles: [...filters.roles],
    levels: [...filters.levels],
    modes: [...filters.modes],
    remoteFrom: [...filters.remoteFrom],
    countries: [...filters.countries],
    cities: [...filters.cities],
    industries: [...filters.industries],
    types: [...filters.types],
    sources: [...filters.sources],
    region: filters.region,
    posted: filters.posted,
    salaryOnly: filters.salaryOnly,
  };
}

function cloneEntry(entry: RolesEntry): RolesEntry {
  return {
    scope: cloneScope(entry.scope),
    filters: cloneFilters(entry.filters),
    q: entry.q,
    explicitRegion: entry.explicitRegion,
    resolvedRegion: entry.resolvedRegion,
  };
}

function sameValues(a: readonly string[], b: readonly string[]): boolean {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function sameScope(a: Scope, b: Scope): boolean {
  return (
    sameValues(a.fields, b.fields) && sameValues(a.roles, b.roles)
  );
}

function sameFilters(a: FilterState, b: FilterState): boolean {
  return (
    a.region === b.region &&
    a.posted === b.posted &&
    a.salaryOnly === b.salaryOnly &&
    MULTI_FILTER_KEYS.every((key) => sameValues(a[key], b[key]))
  );
}

function sameEntryState(state: RolesState, entry: RolesEntry): boolean {
  return (
    sameScope(state.scope, entry.scope) &&
    sameFilters(state.filters, entry.filters) &&
    state.q === entry.q &&
    state.explicitRegion === entry.explicitRegion &&
    state.resolvedRegion === entry.resolvedRegion
  );
}

/** True when Reset would change something: state differs from the page entry. */
export function differsFromEntry(state: RolesState): boolean {
  return !sameEntryState(state, state.entry);
}

function stateFromRoute(
  route: ResolvedRoute,
  options: {
    taxonomy: Taxonomy;
    regionFromLocation: Region;
    entry?: RolesEntry;
  },
): RolesState {
  const explicitRegion = route.hasExplicitRegion === true;
  const scope = normaliseScope(route.scope, options.taxonomy).scope;
  const rawFilters = cloneFilters(route.filters);
  const resolvedRegion = resolveRegionFromLocation(
    route.region ??
      (explicitRegion
        ? rawFilters.region
        : (options.regionFromLocation ?? rawFilters.region)),
  );
  rawFilters.roles = [...scope.roles];
  rawFilters.region = resolvedRegion;
  const state: RolesState = {
    scope,
    filters: rawFilters,
    q: route.q,
    entry: {
      scope: cloneScope(scope),
      filters: cloneFilters(rawFilters),
      q: route.q,
      explicitRegion,
      resolvedRegion,
    },
    explicitRegion,
    resolvedRegion,
    taxonomy: options.taxonomy,
    regionFromLocation: options.regionFromLocation,
    source: 'route',
    qCommitted: false,
  };
  return options.entry ? { ...state, entry: cloneEntry(options.entry) } : state;
}

export function createRolesState(
  route: ResolvedRoute,
  options: RolesStateOptions = {},
): RolesState {
  const taxonomy = options.taxonomy ?? TAXONOMY;
  const regionFromLocation = resolveRegionFromLocation(options.regionFromLocation);
  const state = stateFromRoute(route, { taxonomy, regionFromLocation });
  state.entry = options.entry
    ? cloneEntry(options.entry)
    : {
        scope: cloneScope(state.scope),
        filters: cloneFilters(state.filters),
        q: state.q,
        explicitRegion: state.explicitRegion,
        resolvedRegion: state.resolvedRegion,
      };
  return state;
}

function withScope(
  state: RolesState,
  scope: Scope,
): RolesState {
  return {
    ...state,
    scope,
    filters: { ...state.filters, roles: [...scope.roles] },
    source: 'local',
    qCommitted: false,
  };
}

export function reduce(state: RolesState, action: RolesAction): RolesState {
  const taxonomy = state.taxonomy ?? TAXONOMY;

  switch (action.type) {
    case 'setFilters': {
      const nextFilters = cloneFilters(action.filters);
      const nextScope = normaliseScope(
        { fields: state.scope.fields, roles: nextFilters.roles },
        taxonomy,
      ).scope;
      const regionChanged = nextFilters.region !== state.filters.region;
      const explicitRegion = regionChanged ? true : state.explicitRegion;
      const resolvedRegion = regionChanged
        ? resolveRegionFromLocation(nextFilters.region)
        : state.resolvedRegion;
      nextFilters.roles = [...nextScope.roles];
      nextFilters.region = resolvedRegion;
      if (
        sameScope(state.scope, nextScope) &&
        sameFilters(state.filters, nextFilters) &&
        explicitRegion === state.explicitRegion &&
        resolvedRegion === state.resolvedRegion
      ) {
        return state;
      }
      return {
        ...state,
        scope: nextScope,
        filters: nextFilters,
        explicitRegion,
        resolvedRegion,
        source: 'local',
        qCommitted: false,
      };
    }

    case 'toggleField': {
      const nextScope = toggleScopeField(state.scope, action.field, taxonomy);
      if (sameScope(state.scope, nextScope)) return state;
      return withScope(state, nextScope);
    }

    case 'toggleRole': {
      const nextScope = toggleScopeRole(state.scope, action.role, taxonomy);
      if (sameScope(state.scope, nextScope)) return state;
      return withScope(state, nextScope);
    }

    case 'clearNarrowing': {
      const nextScope = clearScopeNarrowing(state.scope, taxonomy);
      if (sameScope(state.scope, nextScope)) return state;
      return withScope(state, nextScope);
    }

    case 'setText': {
      const committed = action.commit === true;
      if (action.text === state.q) {
        if (!committed || state.qCommitted) return state;
        return {
          ...state,
          source: 'local',
          qCommitted: true,
        };
      }
      return {
        ...state,
        q: action.text,
        source: 'local',
        qCommitted: committed,
      };
    }

    case 'reset': {
      if (sameEntryState(state, state.entry)) return state;
      const entry = cloneEntry(state.entry);
      return {
        ...state,
        scope: entry.scope,
        filters: entry.filters,
        q: entry.q,
        explicitRegion: entry.explicitRegion,
        resolvedRegion: entry.resolvedRegion,
        source: 'local',
        qCommitted: true,
      };
    }

    case 'routeChanged': {
      const next = stateFromRoute(action.route, {
        taxonomy,
        regionFromLocation: state.regionFromLocation,
        entry: state.entry,
      });
      // An intercepted peek push/pop (or any history move that lands on the
      // state already shown) must not invalidate the settled view or the
      // request gate. Only take the route's state when it differs.
      if (
        sameScope(state.scope, next.scope) &&
        sameFilters(state.filters, next.filters) &&
        state.q === next.q &&
        state.explicitRegion === next.explicitRegion &&
        state.resolvedRegion === next.resolvedRegion
      ) {
        return state;
      }
      return next;
    }

    default:
      return state;
  }
}

/** The input serialiseRoute reads, built from controller state. */
export function toRoute(state: RolesState): RouteState {
  return {
    scope: state.scope,
    filters: state.filters,
    q: state.q,
    hasExplicitRegion: state.explicitRegion,
  };
}

/** Canonical public URL (path + canonical query) of a controller state. */
export function canonicalUrl(state: RolesState): string {
  const canonical = serialiseRoute(toRoute(state), state.taxonomy).canonical;
  return `${canonical.pathname}${canonical.search}`;
}

export type HistoryIntent = 'push' | 'replace' | 'none';

/**
 * How the browser history should move from `prev` to `next`:
 * - identical canonical URL: `none`;
 * - a state that came from a parsed route (Back/Forward): never pushes;
 * - a scope or filter change: one `push`;
 * - a text change: `replace` while typing, `push` once committed.
 */
export function historyIntent(
  prev: RolesState,
  next: RolesState,
): HistoryIntent {
  if (canonicalUrl(prev) === canonicalUrl(next)) return 'none';
  if (next.source === 'route') return 'none';
  const scopeChanged = !sameScope(prev.scope, next.scope);
  const filtersChanged = !sameFilters(
    { ...prev.filters, roles: [] },
    { ...next.filters, roles: [] },
  );
  if (scopeChanged || filtersChanged) return 'push';
  if (prev.q !== next.q) return next.qCommitted ? 'push' : 'replace';
  return 'push';
}
