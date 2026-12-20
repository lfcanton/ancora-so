/**
 * Pure empty-state drop types and the action that applies a suggested drop.
 * Client-safe: nothing here reads data, the clock, the DOM or the browser.
 */
import type { RolesAction, RolesState } from './controller';

export type DropKey =
  | 'salaryOnly'
  | 'modes'
  | 'roles'
  | 'levels'
  | 'remoteFrom'
  | 'region'
  | 'countries'
  | 'cities'
  | 'industries'
  | 'types'
  | 'posted'
  | 'sources'
  | 'q';

export interface DropCandidate {
  key: DropKey;
  label: string;
}

export const EMPTY_NO_DROP_LINE = 'No roles are open in this scope right now.';

export interface DropSuggestion {
  key: DropKey;
  label: string;
  /** Distinct cards the view would have without this filter (always > 0). */
  count: number;
}

/** The suggested drop carried by a settled empty view (SSR / `/api/roles`). */
export interface DropSuggestionView extends DropSuggestion {
  /** The visible empty line, also the polite announcement. */
  line: string;
}

/** The controller action that applies a suggested drop (one history push). */
export function dropActionFor(
  state: RolesState,
  key: DropKey,
): RolesAction {
  if (key === 'q') {
    return { type: 'setText', text: '', commit: true };
  }
  if (key === 'region') {
    return {
      type: 'setFilters',
      filters: { ...state.filters, region: 'all' },
    };
  }
  if (key === 'posted') {
    return {
      type: 'setFilters',
      filters: { ...state.filters, posted: 'any' },
    };
  }
  if (key === 'salaryOnly') {
    return {
      type: 'setFilters',
      filters: { ...state.filters, salaryOnly: false },
    };
  }
  if (key === 'roles') {
    return {
      type: 'setFilters',
      filters: { ...state.filters, roles: [] },
    };
  }
  if (
    key === 'modes' ||
    key === 'levels' ||
    key === 'remoteFrom' ||
    key === 'countries' ||
    key === 'cities' ||
    key === 'industries' ||
    key === 'types' ||
    key === 'sources'
  ) {
    return {
      type: 'setFilters',
      filters: { ...state.filters, [key]: [] },
    };
  }
  return { type: 'reset' };
}
