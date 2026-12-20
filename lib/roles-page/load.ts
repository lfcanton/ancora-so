/**
 * Results loader and view model for the roles page (row W3a1, AC-R3/R7/F7).
 *
 * Reads only through the public `lib/data` entry point (`getResults`, principle
 * 6). Time and the effective region bucket arrive as arguments; nothing here
 * reads the clock or the browser.
 */
import {
  allRolesFilters,
  REGIONS,
  resolveRegionFromLocation,
  type CountryFacetOption,
  type FacetOption,
  type FilterFacets,
  type FilterState,
  type PostedFacetOption,
  type Region,
} from '../filters';
import { regionFromBucketSlug } from '../region';
import {
  getResults,
  type ResultRowWithReceipt,
  type TimeInput,
} from '../data';
import { normaliseScope, type Scope } from '../scope';
import { TAXONOMY, type Taxonomy } from '../taxonomy';

export const DELAYED_AFTER_MS = 6 * 60 * 60 * 1000;

export type WorkMode = 'onsite' | 'hybrid' | 'remote';

/**
 * Structural mirror of the UI row shape (JobRow's RoleRow) plus `verifiedAt`
 * for client-side age recomputation. Kept local so this folder names no
 * taxonomy literal and stays free of component imports; a type-level test in
 * the RolesPage hook tests ties it to JobRow's RoleRow.
 */
export interface RoleRow {
  id: string;
  title: string;
  company: string;
  logo: string | null;
  locations: string[];
  workMode: WorkMode | null;
  remoteFrom: string | null;
  level: string | null;
  salary: string | null;
  postedAt: string | null;
  firstSeenAt: string;
  checkedAgeMinutes: number | null;
  verifiedAt: string;
  href: string;
}

export type RolesViewStatus = 'ready' | 'empty' | 'error' | 'unavailable';

export interface ViewRevisions {
  snapshotRevision: string;
  taxonomyRevision: string;
}

export interface RolesViewModel {
  status: RolesViewStatus;
  rows: RoleRow[];
  facets: FilterFacets;
  /** Filtered distinct-card total (phone CTA and polite announcement). */
  total: number;
  /** Same scope with no filters, no narrowing and no text (Worldwide). */
  allRolesTotal: number;
  /** True when the snapshot is older than 6 h at `now` (AC-F7). */
  delayed: boolean;
  /** Snapshot cut time (ISO), for example the delayed banner's absolute time. */
  cutAt: string | null;
  /** Request time this view was computed with (ISO); the client derives its clock from it. */
  serverNow: string;
  /** Minutes since the last healthy check per row id, or null when unknown. */
  checkedAgeMinutes: Record<string, number | null>;
  earliestExpiresAt: string | null;
  revisions: ViewRevisions;
  /** True when `now >= earliestExpiresAt`: the consumer must refresh. */
  needsRefresh: boolean;
}

export interface LoadState {
  scope: Scope;
  filters: FilterState;
  q: string;
  explicitRegion: boolean;
  resolvedRegion: Region;
  taxonomy?: Taxonomy;
}

export interface LoadOptions {
  now: TimeInput;
  regionBucket?: Region | string | null;
  taxonomy?: Taxonomy;
  /** Optional source seam for tests; the app uses the default source. */
  source?: Parameters<typeof getResults>[1]['source'];
}

export type BlankOption<T extends { count: number }> = Omit<T, 'count'> & {
  count: number | null;
};

export interface BlankFilterFacets {
  total: number | null;
  fields: BlankOption<FacetOption>[];
  roles: BlankOption<FacetOption>[];
  levels: BlankOption<FacetOption>[];
  modes: BlankOption<FacetOption>[];
  remoteFrom: BlankOption<FacetOption>[];
  countries: BlankOption<CountryFacetOption>[];
  cities: BlankOption<FacetOption>[];
  industries: BlankOption<FacetOption>[];
  types: BlankOption<FacetOption>[];
  sources: BlankOption<FacetOption>[];
  regions: BlankOption<FacetOption>[];
  posted: BlankOption<PostedFacetOption>[];
  salary: number | null;
}

export interface BlankRolesViewModel
  extends Omit<RolesViewModel, 'facets' | 'total' | 'allRolesTotal'> {
  facets: BlankFilterFacets;
  total: number | null;
  allRolesTotal: number | null;
}

export function emptyFilterFacets(): FilterFacets {
  return {
    total: 0,
    fields: [],
    roles: [],
    levels: [],
    modes: [],
    remoteFrom: [],
    countries: [],
    cities: [],
    industries: [],
    types: [],
    sources: [],
    regions: [],
    posted: [],
    salary: 0,
  };
}

function toMillis(now: TimeInput): number {
  if (typeof now === 'number') return Number.isFinite(now) ? now : NaN;
  if (now instanceof Date) {
    const ms = now.getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }
  if (typeof now === 'string') {
    const ms = Date.parse(now);
    return Number.isFinite(ms) ? ms : NaN;
  }
  return NaN;
}

export function regionFromBucket(
  bucket: Region | string | null | undefined,
): Region | null {
  if (typeof bucket !== 'string' || bucket.trim() === '') return null;
  const clean = bucket.trim();
  const slug = regionFromBucketSlug(clean);
  if (slug !== undefined) return slug;
  if (clean === 'all') return 'all';
  return (
    REGIONS.find(
      (region) => region.toLowerCase() === clean.toLowerCase(),
    ) ?? null
  );
}

/**
 * Effective region for a state and optional bucket: an explicit region always
 * wins; otherwise the bucket is the location-derived default (falling back to
 * the state's resolved region).
 */
export function effectiveRegionFor(
  state: Pick<LoadState, 'explicitRegion' | 'filters' | 'resolvedRegion'>,
  regionBucket?: Region | string | null,
): Region {
  if (state.explicitRegion) return resolveRegionFromLocation(state.filters.region);
  const fromBucket = regionFromBucket(regionBucket);
  if (fromBucket !== null) return fromBucket;
  return resolveRegionFromLocation(
    state.resolvedRegion ?? state.filters.region,
  );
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

/** Minutes since a row's `verifiedAt` at `now`, or null for an invalid time. */
export function ageMinutesAt(
  verifiedAt: string,
  now: TimeInput,
): number | null {
  const verifiedMs = Date.parse(verifiedAt);
  const nowMs = toMillis(now);
  if (!Number.isFinite(verifiedMs) || !Number.isFinite(nowMs)) return null;
  return Math.max(0, (nowMs - verifiedMs) / 60000);
}

/** Deterministic absolute fallback label for an SSR freshness cell ("Dec 20, 10:42 UTC"). */
export function checkedFallbackLabel(verifiedAt: string): string {
  const ms = Date.parse(verifiedAt);
  if (!Number.isFinite(ms)) return '';
  const formatted = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(new Date(ms));
  return `${formatted} UTC`;
}

/** True exactly when `now >= earliestExpiresAt` (inclusive boundary). */
export function expiryNeedsRefresh(
  earliestExpiresAt: string | null,
  now: TimeInput,
): boolean {
  if (earliestExpiresAt === null) return false;
  const nowMs = toMillis(now);
  const earliestMs = Date.parse(earliestExpiresAt);
  return (
    Number.isFinite(nowMs) &&
    Number.isFinite(earliestMs) &&
    nowMs >= earliestMs
  );
}

function isoNow(now: TimeInput): string {
  const ms = toMillis(now);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : '';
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
  };
}

/**
 * Load the view model for a controller state. The primary query carries the
 * scope (with its narrowing), every filter, the text and the effective region;
 * a second query with the same scope, no narrowing, no filters and no text
 * gives the "All roles" total.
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
  };
}

function blankOptions<T extends { count: number }>(
  options: readonly T[],
): BlankOption<T>[] {
  return options.map((option) => ({ ...option, count: null }));
}

function blankFacets(facets: FilterFacets): BlankFilterFacets {
  return {
    total: null,
    fields: blankOptions(facets.fields),
    roles: blankOptions(facets.roles),
    levels: blankOptions(facets.levels),
    modes: blankOptions(facets.modes),
    remoteFrom: blankOptions(facets.remoteFrom),
    countries: blankOptions(facets.countries),
    cities: blankOptions(facets.cities),
    industries: blankOptions(facets.industries),
    types: blankOptions(facets.types),
    sources: blankOptions(facets.sources),
    regions: blankOptions(facets.regions),
    posted: blankOptions(facets.posted),
    salary: null,
  };
}

export function pendingNumbers(
  viewModel: null,
  pending: boolean,
): null;
export function pendingNumbers(
  viewModel: RolesViewModel,
  pending: false,
): RolesViewModel;
export function pendingNumbers(
  viewModel: RolesViewModel,
  pending: true,
): BlankRolesViewModel;
export function pendingNumbers(
  viewModel: RolesViewModel,
  pending: boolean,
): RolesViewModel | BlankRolesViewModel;
export function pendingNumbers(
  viewModel: RolesViewModel | null,
  pending: boolean,
): RolesViewModel | BlankRolesViewModel | null;
export function pendingNumbers(
  viewModel: RolesViewModel | null,
  pending: boolean,
): RolesViewModel | BlankRolesViewModel | null {
  if (viewModel === null) return null;
  if (!pending) return viewModel;
  return {
    ...viewModel,
    facets: blankFacets(viewModel.facets),
    total: null,
    allRolesTotal: null,
  };
}
