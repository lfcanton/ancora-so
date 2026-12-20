/**
 * Empty-state suggestion (row W3b, AC-R9 / spec §4.1 Empty).
 *
 * Server-only: for every active filter (and the text query as a filter) it asks
 * the loader what the distinct-card total would be without that filter and
 * picks the widest drop. Ties follow the visible order of the FilterRail; a
 * drop that yields 0 is never suggested. The settled view model carries the
 * result as `dropSuggestion`; the client only renders it. `dropActionFor` and
 * the drop types live in the pure, client-safe `./drop` module.
 */
import type { FilterState } from '../filters';
import type { RolesState } from './controller';
import {
  EMPTY_NO_DROP_LINE,
  type DropCandidate,
  type DropKey,
  type DropSuggestion,
} from './drop';
import { loadResults, type LoadOptions } from './load';
import type { TimeInput, RolesViewModel } from './view';

export { dropActionFor, EMPTY_NO_DROP_LINE } from './drop';
export type {
  DropCandidate,
  DropKey,
  DropSuggestion,
  DropSuggestionView,
} from './drop';

/**
 * Order of the controls in FilterRail (top to bottom): the open groups first
 * (Salary published, Work mode, Role, Level), then the More filters menus in
 * their visual order (Remote open to, Country with its Region radio, City,
 * Industry, Type, Date posted, Source). The text query has no rail control;
 * it is appended last. Ties keep the earlier candidate.
 */
export const DROP_FILTER_ORDER: readonly DropCandidate[] = [
  { key: 'salaryOnly', label: 'Salary published' },
  { key: 'modes', label: 'Work mode' },
  { key: 'roles', label: 'Role' },
  { key: 'levels', label: 'Level' },
  { key: 'remoteFrom', label: 'Remote open to' },
  { key: 'region', label: 'Region' },
  { key: 'countries', label: 'Country' },
  { key: 'cities', label: 'City' },
  { key: 'industries', label: 'Industry' },
  { key: 'types', label: 'Type' },
  { key: 'posted', label: 'Date posted' },
  { key: 'sources', label: 'Source' },
  { key: 'q', label: 'Search' },
];

export interface SuggestDropResult {
  suggestion: DropSuggestion | null;
  /** The visible empty line (also the polite announcement). */
  line: string;
}

export type SuggestDropOptions = Omit<LoadOptions, 'now'> & {
  now: TimeInput;
};

function isActive(state: RolesState, key: DropKey): boolean {
  if (key === 'q') return state.q !== '';
  if (key === 'region') return state.filters.region !== 'all';
  if (key === 'posted') return state.filters.posted !== 'any';
  if (key === 'salaryOnly') return state.filters.salaryOnly;
  return state.filters[key].length > 0;
}

function stateWithout(state: RolesState, key: DropKey): RolesState {
  const filters: FilterState = {
    ...state.filters,
    roles: [...state.filters.roles],
    levels: [...state.filters.levels],
    modes: [...state.filters.modes],
    remoteFrom: [...state.filters.remoteFrom],
    countries: [...state.filters.countries],
    cities: [...state.filters.cities],
    industries: [...state.filters.industries],
    types: [...state.filters.types],
    sources: [...state.filters.sources],
  };
  const scope = {
    fields: [...state.scope.fields],
    roles: [...state.scope.roles],
  };
  let q = state.q;
  let explicitRegion = state.explicitRegion;
  let resolvedRegion = state.resolvedRegion;

  if (key === 'q') {
    q = '';
  } else if (key === 'region') {
    filters.region = 'all';
    resolvedRegion = 'all';
    // The effective region only becomes Worldwide when the drop is explicit:
    // otherwise effectiveRegionFor would keep the location bucket default.
    explicitRegion = true;
  } else if (key === 'posted') {
    filters.posted = 'any';
  } else if (key === 'salaryOnly') {
    filters.salaryOnly = false;
  } else if (key === 'roles') {
    filters.roles = [];
    scope.roles = [];
  } else if (
    key === 'modes' ||
    key === 'levels' ||
    key === 'remoteFrom' ||
    key === 'countries' ||
    key === 'cities' ||
    key === 'industries' ||
    key === 'types' ||
    key === 'sources'
  ) {
    filters[key] = [];
  }

  return {
    ...state,
    scope,
    filters,
    q,
    explicitRegion,
    resolvedRegion,
  };
}

/**
 * The widest single filter to drop for an empty fresh result, plus the line to
 * show. When no single drop yields a card the line says so and names no
 * filter.
 */
export function suggestDrop(
  state: RolesState,
  options: SuggestDropOptions,
): SuggestDropResult {
  let best: DropSuggestion | null = null;
  for (const candidate of DROP_FILTER_ORDER) {
    if (!isActive(state, candidate.key)) continue;
    const view = loadResults(stateWithout(state, candidate.key), {
      now: options.now,
      regionBucket: options.regionBucket,
      taxonomy: options.taxonomy ?? state.taxonomy,
      ...(options.source !== undefined ? { source: options.source } : {}),
    });
    const count =
      view.status === 'ready' || view.status === 'empty' ? view.total : 0;
    if (count <= 0) continue;
    if (best === null || count > best.count) {
      best = {
        key: candidate.key,
        label: candidate.label,
        count,
      };
    }
  }
  if (best === null) {
    return { suggestion: null, line: EMPTY_NO_DROP_LINE };
  }
  return {
    suggestion: best,
    line: `No roles match. Widest filter to drop: ${best.label} (${best.count} roles).`,
  };
}

/**
 * Server-side view loader used by SSR (`RolesPage`) and `/api/roles`: base
 * view plus the drop suggestion bound to this exact settled state when the
 * fresh result is empty. The client never runs this or `suggestDrop`.
 */
export function loadRolesView(
  state: RolesState,
  options: LoadOptions,
): RolesViewModel {
  const view = loadResults(state, options);
  if (view.status !== 'empty' || view.delayed) {
    return { ...view, dropSuggestion: null };
  }
  const result = suggestDrop(state, options);
  return {
    ...view,
    dropSuggestion:
      result.suggestion === null
        ? null
        : { ...result.suggestion, line: result.line },
  };
}
