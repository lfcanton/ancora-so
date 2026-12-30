/**
 * Client-safe roles view model types and pure helpers (row W3b fix round).
 *
 * Nothing in this module imports `lib/data`, the snapshot source or the
 * `loadResults` loader: the client bundle only consumes the server-computed
 * view (including `dropSuggestion`). `lib/roles-page/load.ts` re-exports these
 * for the server and tests.
 */
import {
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
import { clampedAgeMs } from '../freshness';
import type { Scope } from '../scope';
import type { Taxonomy } from '../taxonomy';
import type { DropSuggestionView } from './drop';

export type TimeInput = string | number | Date;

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
  remoteCountries: string[];
  placeCountries: string[];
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
  /**
   * Server-computed empty-state suggestion for this exact view, or null when
   * the view is not a fresh empty state (or no single drop yields a card).
   */
  dropSuggestion: DropSuggestionView | null;
}

export interface LoadState {
  scope: Scope;
  filters: FilterState;
  q: string;
  explicitRegion: boolean;
  resolvedRegion: Region;
  taxonomy?: Taxonomy;
}

/** Client-safe loader options; the server `LoadOptions` extends this with `source`. */
export interface RolesLoadOptions {
  now: TimeInput;
  regionBucket?: Region | string | null;
  taxonomy?: Taxonomy;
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

export function toMillis(now: TimeInput): number {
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

/** Minutes since a row's `verifiedAt` at `now`, or null for an invalid time. */
export function ageMinutesAt(
  verifiedAt: string,
  now: TimeInput,
): number | null {
  const nowMs = toMillis(now);
  if (!Number.isFinite(nowMs)) return null;
  const age = clampedAgeMs(verifiedAt, nowMs);
  return age === null ? null : age / 60000;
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

function formatShortDateTime(ms: number, timeZone?: string): string {
  const options: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    ...(timeZone !== undefined ? { timeZone } : {}),
  };
  return new Intl.DateTimeFormat('en-US', options).format(new Date(ms));
}

/**
 * Neutral absolute UTC label for a snapshot cut time, used in the server HTML
 * and before hydration ("Dec 20, 11:24 UTC"). Never a relative age.
 */
export function cutAtFallbackLabel(cutAt: string | null): string {
  if (cutAt === null) return '';
  const ms = Date.parse(cutAt);
  if (!Number.isFinite(ms)) return '';
  return `${formatShortDateTime(ms, 'UTC')} UTC`;
}

/** The same absolute cut time formatted in the viewer's own time zone. */
export function cutAtViewerLabel(cutAt: string | null): string {
  if (cutAt === null) return '';
  const ms = Date.parse(cutAt);
  if (!Number.isFinite(ms)) return '';
  return formatShortDateTime(ms);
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
