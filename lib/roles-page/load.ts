/**
 * Results loader and view model for the roles page (row W3a1, AC-R3/R7/F7).
 *
 * Reads only through the public `lib/data` entry point (`getResults`, principle
 * 6). Time and the effective region bucket arrive as arguments; nothing here
 * reads the clock or the browser. Server-only: the client receives the finished
 * view model (including `dropSuggestion`) from SSR or `/api/roles`.
 */
import { allRolesFilters, type FilterState } from '../filters';
import { getResults, type ResultRowWithReceipt } from '../data';
import { normaliseScope } from '../scope';
import { TAXONOMY, type Taxonomy } from '../taxonomy';
import {
  DELAYED_AFTER_MS,
  effectiveRegionFor,
  emptyFilterFacets,
  expiryNeedsRefresh,
  toMillis,
  type LoadState,
  type RoleRow,
  type RolesLoadOptions,
  type RolesViewStatus,
  type RolesViewModel,
} from './view';

export * from './view';

export interface LoadOptions extends RolesLoadOptions {
  /** Optional source seam for tests; the app uses the default source. */
  source?: Parameters<typeof getResults>[1]['source'];
}

function mapRow(row: ResultRowWithReceipt): {
  roleRow: RoleRow;
  age: number | null;
} {
  const age =
    typeof row.checked_age_minutes === 'number' &&
    Number.isFinite(row.checked_age_minutes)
      ? row.checked_age_minutes
      : null;
  const roleRow: RoleRow = {
    id: row.id,
    title: row.title,
    company: row.company,
    logo: row.logo,
    locations: row.locations.map((location) => location.city),
    workMode: row.work_mode,
    remoteFrom: row.remote_from,
    remoteCountries: [...row.remote_countries],
    placeCountries: [...row.place_countries],
    level: row.level,
    salary: row.salary_text,
    postedAt: row.posted_at,
    firstSeenAt: row.first_seen_at,
    checkedAgeMinutes: age,
    verifiedAt: row.verified_at,
    href: row.href,
  };
  return { roleRow, age };
}

function isoNow(now: Parameters<typeof toMillis>[0]): string {
  const ms = toMillis(now);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
}

/**
 * The unavailable/delayed state for a request whose snapshot core could not
 * load (AC-RD-9, J165). Whenever a pointer was read (fresh or old) the state
 * is the DELAYED state, labelled from the pointer's `cut_at`, with no rows and
 * blank totals (the UI hides the list and shows no zero count); only when no
 * pointer was ever read is it the generic unavailable state. Metadata marks
 * it noindex.
 */
export function loadUnavailableView(options: {
  now: Parameters<typeof toMillis>[0];
  cutAt?: string | null;
  taxonomy?: Taxonomy;
}): RolesViewModel {
  const taxonomy = options.taxonomy ?? TAXONOMY;
  const serverNow = isoNow(options.now);
  const cutAt =
    typeof options.cutAt === 'string' && Number.isFinite(Date.parse(options.cutAt))
      ? options.cutAt
      : null;
  return {
    ...baseView('unavailable', taxonomy, serverNow),
    // J165: a read pointer pins the delayed state regardless of the cut age.
    delayed: cutAt !== null,
    cutAt,
  };
}

function baseView(
  status: RolesViewStatus,
  taxonomy: Taxonomy,
  serverNow: string,
): RolesViewModel {
  return {
    status,
    rows: [],
    facets: emptyFilterFacets(),
    total: 0,
    allRolesTotal: 0,
    delayed: false,
    cutAt: null,
    serverNow,
    checkedAgeMinutes: {},
    earliestExpiresAt: null,
    revisions: { snapshotRevision: '', taxonomyRevision: taxonomy.revision },
    needsRefresh: false,
    dropSuggestion: null,
  };
}

/**
 * Load the view model for a controller state. The primary query carries the
 * scope (with its narrowing), every filter, the text and the effective region;
 * a second query with the same scope, no narrowing, no filters and no text
 * gives the "All roles" total. `dropSuggestion` is filled by the server-side
 * `loadRolesView` wrapper for fresh empty results.
 */
export function loadResults(
  state: LoadState,
  options: LoadOptions,
): RolesViewModel {
  const taxonomy = options.taxonomy ?? state.taxonomy ?? TAXONOMY;
  const scope = normaliseScope(state.scope, taxonomy).scope;
  const region = effectiveRegionFor(state, options.regionBucket);
  const filters: FilterState = {
    ...state.filters,
    roles: [...scope.roles],
    region,
  };
  const readOptions = {
    now: options.now,
    taxonomy,
    ...(options.source !== undefined ? { source: options.source } : {}),
  };
  const serverNow = isoNow(options.now);
  const primary = getResults({ scope, filters, q: state.q }, readOptions);
  if (primary.status === 'error') {
    return baseView('error', taxonomy, serverNow);
  }
  if (primary.status !== 'ok') {
    return baseView('unavailable', taxonomy, serverNow);
  }

  const payload = primary.data;
  const wholeScope = normaliseScope(
    { fields: scope.fields, roles: [] },
    taxonomy,
  ).scope;
  const all = getResults(
    { scope: wholeScope, filters: allRolesFilters(), q: '' },
    readOptions,
  );
  const allRolesTotal =
    all.status === 'ok' ? all.data.facets.total : 0;

  const checkedAgeMinutes: Record<string, number | null> = {};
  const rows: RoleRow[] = [];
  for (const row of payload.rows) {
    const mapped = mapRow(row);
    checkedAgeMinutes[row.id] = mapped.age;
    rows.push(mapped.roleRow);
  }

  const nowMs = toMillis(options.now);
  const cutMs = Date.parse(payload.cut_at);
  const delayed =
    Number.isFinite(nowMs) &&
    Number.isFinite(cutMs) &&
    nowMs - cutMs > DELAYED_AFTER_MS;
  const earliestExpiresAt = payload.earliest_expires_at;
  const needsRefresh = expiryNeedsRefresh(earliestExpiresAt, options.now);

  return {
    status: rows.length === 0 ? 'empty' : 'ready',
    rows,
    facets: payload.facets,
    total: payload.facets.total,
    allRolesTotal,
    delayed,
    cutAt: payload.cut_at,
    serverNow,
    checkedAgeMinutes,
    earliestExpiresAt,
    revisions: {
      snapshotRevision: String(payload.generation),
      taxonomyRevision: taxonomy.revision,
    },
    needsRefresh,
    dropSuggestion: null,
  };
}
