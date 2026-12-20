/**
 * URL state (rows W2a and F0, AC-R2/AC-R4, field-scope §§1–3, 9 and 12): pure
 * serialisation of scope, filter state, query and route to canonical URLs and
 * back.
 *
 * No React, no Next imports and no DOM. Imports the filter model directly from
 * `model.ts` (never the barrel) so there is no circular import. Output is
 * canonical: values deduplicated, known roles and fields in taxonomy config
 * order, keys in a fixed published order. A region is written only when it is
 * explicit in the URL (including `all` and a value equal to the visitor's
 * location default).
 */
import {
  MULTI_FILTER_KEYS,
  POSTED_RANGES,
  REGIONS,
  defaultFilters,
  resolveRegionFromLocation,
  type FilterState,
  type PostedRange,
  type Region,
} from './model';
import {
  TAXONOMY,
  fieldOrder,
  roleOrder,
  type Field,
  type Taxonomy,
} from '../taxonomy';
import {
  normaliseScope,
  type NormalisedScope,
  type Scope,
  type ScopeNotice,
} from '../scope';

/** Next's `searchParams` object shape is accepted as well as `URLSearchParams`. */
export type SearchParamsInput =
  | URLSearchParams
  | Record<string, string | string[] | undefined>;

export interface UrlOptions {
  /**
   * True when the public URL must name its region (`region=…`), including
   * `all` and a value equal to the visitor's location default. Omission means
   * "region from location" (GC-2).
   */
  regionExplicit: boolean;
}

export interface RegionOptions {
  /** Region derived from the request's country, or `null` when unknown. */
  regionFromLocation: Region | string | null | undefined;
}

export interface ParsedUrlState {
  filters: FilterState;
  q: string;
  hasExplicitRegion: boolean;
}

export interface CanonicalUrl {
  pathname: string;
  /** Empty string or a query string starting with `?`. */
  search: string;
}

export interface ResolveRouteInput {
  pathname: string;
  params: SearchParamsInput;
  regionFromLocation?: Region | string | null | undefined;
}

export type RouteStatus = 'ok' | 'not-covered' | 'not-found';

export interface ResolvedRoute {
  status: RouteStatus;
  scope: Scope;
  filters: FilterState;
  q: string;
  region: Region;
  hasExplicitRegion: boolean;
  notices: ScopeNotice[];
  /** Present when status is `not-covered` for a single field. */
  field?: string;
  canonical: CanonicalUrl;
}

export interface RouteState {
  scope: Scope;
  filters: FilterState;
  q: string;
  hasExplicitRegion: boolean;
}

export interface SerialisedRoute {
  status: 'ok' | 'not-covered';
  canonical: CanonicalUrl;
  notices: ScopeNotice[];
  field?: string;
  unavailable: string[];
  scope: Scope;
}

const MAX_LIST_VALUES = 50;
const MAX_VALUE_LENGTH = 80;
const MAX_QUERY_LENGTH = 200;

const CONTROL_CHARS = /[\u0000-\u001F\u007F-\u009F]/g;
const LONE_SURROGATES =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const UNSAFE_VALUES = new Set(['__proto__', 'constructor', 'prototype']);

function stripControlChars(value: string): string {
  return value.replace(CONTROL_CHARS, '').replace(LONE_SURROGATES, '');
}

/** Truncate by Unicode code points so surrogate pairs are never split. */
function truncateCodePoints(value: string, max: number): string {
  if (value.length <= max) return value;
  const points = Array.from(value);
  return points.length <= max ? value : points.slice(0, max).join('');
}

function isUrlSearchParams(input: SearchParamsInput): input is URLSearchParams {
  return (
    typeof input === 'object' &&
    input !== null &&
    typeof (input as URLSearchParams).getAll === 'function'
  );
}

function rawValues(input: SearchParamsInput, key: string): string[] {
  if (!input) return [];
  if (isUrlSearchParams(input)) {
    return input.getAll(key);
  }
  if (!Object.prototype.hasOwnProperty.call(input, key)) return [];
  const value = input[key];
  if (typeof value === 'string') return [value];
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  return [];
}

function hasParam(input: SearchParamsInput, key: string): boolean {
  if (!input) return false;
  if (isUrlSearchParams(input)) return input.has(key);
  if (!Object.prototype.hasOwnProperty.call(input, key)) return false;
  // An object key whose value is undefined counts as absent (F0-2).
  return input[key] !== undefined;
}

function firstRawValue(input: SearchParamsInput, key: string): string | undefined {
  for (const value of rawValues(input, key)) {
    if (value !== '') return value;
  }
  return undefined;
}

function decodeToken(token: string): string {
  try {
    return decodeURIComponent(token);
  } catch {
    return token;
  }
}

/** Escapes the two characters that are structural or an escape marker inside a list. */
function encodeListValue(value: string): string {
  return value.replace(/%/g, '%25').replace(/,/g, '%2C');
}

function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function cleanValue(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let clean = stripControlChars(value).trim();
  if (!clean) return null;
  clean = truncateCodePoints(clean, MAX_VALUE_LENGTH).trim();
  if (!clean) return null;
  if (UNSAFE_VALUES.has(clean) || UNSAFE_VALUES.has(clean.toLowerCase())) {
    return null;
  }
  return clean;
}

function normaliseValues(values: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    const clean = cleanValue(value);
    if (clean !== null) unique.add(clean);
  }
  return [...unique].sort(compareStrings).slice(0, MAX_LIST_VALUES);
}

/** Clean decoded comma-separated tokens, deduplicated in input order. */
function readTokens(input: SearchParamsInput, key: string): string[] {
  const tokens: string[] = [];
  for (const entry of rawValues(input, key)) {
    for (const piece of entry.split(',')) {
      tokens.push(decodeToken(piece));
    }
  }
  const unique = new Set<string>();
  for (const token of tokens) {
    const clean = cleanValue(token);
    if (clean !== null) unique.add(clean);
  }
  return [...unique];
}

function readList(input: SearchParamsInput, key: string): string[] {
  return normaliseValues(readTokens(input, key)).slice(0, MAX_LIST_VALUES);
}

/**
 * Legacy shorthand query names kept only for the spec's shared-link example
 * (J-B: `?role=research&mode=remote&remote_from=eu`). Canonical keys always
 * win; aliases are read into the same normalised state and never written.
 */
function readListWithLegacyAlias(
  input: SearchParamsInput,
  key: string,
  alias: string,
  transform: (value: string) => string = (value) => value,
): string[] {
  const primary = readList(input, key);
  if (primary.length > 0) return primary;
  if (!hasParam(input, alias)) return primary;
  const mapped = readTokens(input, alias)
    .map(transform)
    .filter((value) => value !== '');
  return normaliseValues(mapped).slice(0, MAX_LIST_VALUES);
}

function legacyModeValue(value: string): string {
  const clean = value.trim().toLowerCase();
  if (clean === 'on-site' || clean === 'on site') return 'onsite';
  return clean;
}

function legacyRemoteFromValue(value: string): string {
  const clean = value.trim();
  return clean.toLowerCase() === 'eu' ? 'Europe' : clean;
}

function normaliseRoles(
  values: readonly string[],
  taxonomy: Taxonomy,
): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    const clean = cleanValue(value);
    if (clean !== null) unique.add(clean);
  }
  return [...unique]
    .filter((key) => roleOrder(key, taxonomy) >= 0)
    .sort((a, b) => roleOrder(a, taxonomy) - roleOrder(b, taxonomy))
    .slice(0, MAX_LIST_VALUES);
}

function normaliseFields(
  values: readonly string[],
  taxonomy: Taxonomy,
): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    const clean = cleanValue(value);
    if (clean !== null) unique.add(clean);
  }
  return [...unique]
    .filter((key) => fieldOrder(key, taxonomy) >= 0)
    .sort((a, b) => fieldOrder(a, taxonomy) - fieldOrder(b, taxonomy));
}

function normaliseQuery(q: unknown): string {
  if (typeof q !== 'string') return '';
  const trimmed = stripControlChars(q).trim();
  if (!trimmed) return '';
  return truncateCodePoints(trimmed, MAX_QUERY_LENGTH).trim();
}

function normalisePosted(value: unknown): PostedRange {
  if (typeof value !== 'string') return 'any';
  const clean = stripControlChars(value).trim().toLowerCase();
  return (POSTED_RANGES as readonly string[]).includes(clean)
    ? (clean as PostedRange)
    : 'any';
}

function parseRegionValue(raw: string): Region | null {
  const clean = stripControlChars(raw).trim().toLowerCase();
  if (!clean) return null;
  if (clean === 'all') return 'all';
  return REGIONS.find((region) => region.toLowerCase() === clean) ?? null;
}

function readQuery(input: SearchParamsInput): string {
  const raw = firstRawValue(input, 'q');
  return normaliseQuery(raw ?? '');
}

function readPosted(input: SearchParamsInput): PostedRange {
  const raw = firstRawValue(input, 'posted');
  return raw === undefined ? 'any' : normalisePosted(raw);
}

function readSalaryOnly(input: SearchParamsInput): boolean {
  return firstRawValue(input, 'salary') === '1';
}

function appendFilterParams(
  params: URLSearchParams,
  filters: FilterState,
  q: string,
  hasExplicitRegion: boolean,
): void {
  for (const key of MULTI_FILTER_KEYS) {
    if (key === 'roles') continue;
    const values = normaliseValues(filters[key]);
    if (values.length > 0) {
      params.set(key, values.map(encodeListValue).join(','));
    }
  }

  if (hasExplicitRegion) {
    params.set('region', resolveRegionFromLocation(filters.region));
  }

  const posted = normalisePosted(filters.posted);
  if (posted !== 'any') {
    params.set('posted', posted);
  }

  if (filters.salaryOnly === true) {
    params.set('salary', '1');
  }

  const query = normaliseQuery(q);
  if (query) {
    params.set('q', query);
  }
}

function roleParamValues(
  roles: readonly string[],
  taxonomy: Taxonomy,
): string[] {
  return normaliseRoles(roles, taxonomy);
}

function buildParams(
  scope: Scope,
  filters: FilterState,
  q: string,
  hasExplicitRegion: boolean,
  taxonomy: Taxonomy,
  fieldsParam: readonly string[] | undefined,
): URLSearchParams {
  const params = new URLSearchParams();
  if (fieldsParam && fieldsParam.length > 0) {
    const ordered = normaliseFields(fieldsParam, taxonomy);
    if (ordered.length > 0) {
      params.set('fields', ordered.map(encodeListValue).join(','));
    }
  }
  const roles = roleParamValues(scope.roles, taxonomy);
  if (roles.length > 0) {
    params.set('roles', roles.map(encodeListValue).join(','));
  }
  appendFilterParams(params, filters, q, hasExplicitRegion);
  return params;
}

function canonicalSearch(params: URLSearchParams): string {
  const query = params.toString();
  return query ? `?${query}` : '';
}

/**
 * Serialise a filter state and query to canonical query parameters.
 *
 * Order: each multi-value key in `MULTI_FILTER_KEYS` order, then `region`,
 * `posted`, `salary` and `q`. Role keys are kept only when configured and are
 * written in taxonomy config order; other multi-value lists are sorted.
 * `region` is written whenever `opts.regionExplicit` is true, including
 * `region=all` and a value equal to the visitor's default, and omitted when
 * implicit. Empty lists, `posted=any`, `salary=false` and an empty trimmed `q`
 * are omitted.
 */
export function filtersToSearchParams(
  state: FilterState,
  q: string,
  opts: UrlOptions,
  taxonomy: Taxonomy = TAXONOMY,
): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of MULTI_FILTER_KEYS) {
    const values =
      key === 'roles'
        ? normaliseRoles(state.roles, taxonomy)
        : normaliseValues(state[key]);
    if (values.length > 0) {
      params.set(key, values.map(encodeListValue).join(','));
    }
  }

  if (opts?.regionExplicit === true) {
    params.set('region', resolveRegionFromLocation(state.region));
  }

  const posted = normalisePosted(state.posted);
  if (posted !== 'any') {
    params.set('posted', posted);
  }

  if (state.salaryOnly === true) {
    params.set('salary', '1');
  }

  const query = normaliseQuery(q);
  if (query) {
    params.set('q', query);
  }

  return params;
}

/**
 * Parse a query string or Next `searchParams` object into a filter state and
 * query. Invalid, unknown or hostile input is dropped, never thrown. Role keys
 * are validated against the taxonomy and ordered by config order.
 */
export function searchParamsToFilters(
  params: SearchParamsInput,
  opts: RegionOptions,
  taxonomy: Taxonomy = TAXONOMY,
): ParsedUrlState {
  const baseline = defaultFilters(opts?.regionFromLocation);

  let explicitRegion: Region | null = null;
  for (const raw of rawValues(params, 'region')) {
    const parsed = parseRegionValue(raw);
    if (parsed !== null) {
      explicitRegion = parsed;
      break;
    }
  }

  const filters: FilterState = {
    roles: normaliseRoles(
      readListWithLegacyAlias(params, 'roles', 'role'),
      taxonomy,
    ),
    levels: readList(params, 'levels'),
    modes: readListWithLegacyAlias(
      params,
      'modes',
      'mode',
      legacyModeValue,
    ),
    remoteFrom: readListWithLegacyAlias(
      params,
      'remoteFrom',
      'remote_from',
      legacyRemoteFromValue,
    ),
    countries: readList(params, 'countries'),
    cities: readList(params, 'cities'),
    industries: readList(params, 'industries'),
    types: readList(params, 'types'),
    sources: readList(params, 'sources'),
    region: explicitRegion ?? baseline.region,
    posted: readPosted(params),
    salaryOnly: readSalaryOnly(params),
  };

  return {
    filters,
    q: readQuery(params),
    hasExplicitRegion: explicitRegion !== null,
  };
}

function serialiseNormalised(
  normalised: NormalisedScope,
  filters: FilterState,
  q: string,
  hasExplicitRegion: boolean,
  taxonomy: Taxonomy,
): SerialisedRoute {
  const routeFilters: FilterState = { ...filters, roles: [] };

  if (normalised.status === 'not-covered') {
    const unavailable = normalised.unavailable;
    if (unavailable.length === 1) {
      const only = taxonomy.fields.find((field) => field.key === unavailable[0]);
      // A later or withdrawn field's path stays in place: its canonical is
      // the path itself (plus any canonical query) with the notice, never
      // widened to All (F0-1, field-scope §12.1).
      if (only && (only.status === 'later' || only.status === 'withdrawn')) {
        const params = buildParams(
          { fields: [], roles: [] },
          routeFilters,
          q,
          hasExplicitRegion,
          taxonomy,
          undefined,
        );
        return {
          status: 'not-covered',
          canonical: {
            pathname: `/${only.key}-jobs`,
            search: canonicalSearch(params),
          },
          notices: normalised.notices,
          ...(normalised.field ? { field: normalised.field } : {}),
          unavailable,
          scope: normalised.scope,
        };
      }
    }
    const params = buildParams(
      { fields: [], roles: [] },
      routeFilters,
      q,
      hasExplicitRegion,
      taxonomy,
      unavailable,
    );
    return {
      status: 'not-covered',
      canonical: { pathname: '/', search: canonicalSearch(params) },
      notices: normalised.notices,
      ...(normalised.field ? { field: normalised.field } : {}),
      unavailable,
      scope: normalised.scope,
    };
  }

  const liveCount = taxonomy.fields.filter(
    (field) => field.status === 'live',
  ).length;
  const fields = normalised.scope.fields;
  let pathname = '/';
  let fieldsParam: string[] | undefined;

  if (liveCount <= 1) {
    // One-field degradation (field-scope §3): R1 emits no field path or
    // `fields` parameter; a whole single-field scope serialises to `/`.
    pathname = '/';
  } else if (fields.length === 1) {
    pathname = `/${fields[0]}-jobs`;
  } else if (fields.length > 1) {
    fieldsParam = fields;
  }

  const params = buildParams(
    normalised.scope,
    routeFilters,
    q,
    hasExplicitRegion,
    taxonomy,
    fieldsParam,
  );
  return {
    status: 'ok',
    canonical: { pathname, search: canonicalSearch(params) },
    notices: normalised.notices,
    ...(normalised.field ? { field: normalised.field } : {}),
    unavailable: normalised.unavailable,
    scope: normalised.scope,
  };
}

/**
 * Serialise a resolved scope + filter state under a taxonomy. Applying this
 * after a taxonomy status change (a field turning later or withdrawn) yields
 * the new canonical URL and notices.
 */
export function serialiseRoute(
  state: RouteState,
  taxonomy: Taxonomy = TAXONOMY,
): SerialisedRoute {
  const normalised = normaliseScope(state.scope, taxonomy);
  return serialiseNormalised(
    normalised,
    state.filters,
    state.q,
    state.hasExplicitRegion,
    taxonomy,
  );
}

interface PathInfo {
  kind: 'root' | 'field' | 'unknown';
  field?: Field;
  rawField?: string;
  pathname: string;
}

function parsePath(pathname: string, taxonomy: Taxonomy): PathInfo {
  if (pathname === '/') return { kind: 'root', pathname };
  const match = /^\/([^/]+)-jobs$/.exec(pathname);
  if (!match) {
    return {
      kind: 'unknown',
      rawField: pathname.replace(/^\//, ''),
      pathname,
    };
  }
  const slug = match[1];
  const field = taxonomy.fields.find((item) => item.key === slug);
  if (!field) {
    return { kind: 'unknown', rawField: slug, pathname };
  }
  return { kind: 'field', field, pathname };
}

function resolveRoot(
  params: SearchParamsInput,
  parsed: ParsedUrlState,
  taxonomy: Taxonomy,
): { normalised: NormalisedScope } {
  const parsedRoles = parsed.filters.roles;
  const fieldsPresent = hasParam(params, 'fields');
  if (fieldsPresent) {
    const rawFields = readTokens(params, 'fields');
    const requestedSet = new Set(rawFields);
    const rolesForRequested = parsedRoles.filter((roleKey) => {
      const role = taxonomy.roles.find((item) => item.key === roleKey);
      return role !== undefined && requestedSet.has(role.field);
    });
    return {
      normalised: normaliseScope(
        { fields: rawFields, roles: rolesForRequested },
        taxonomy,
      ),
    };
  }

  // Role-to-field inference is only allowed on `/` when `fields` is absent.
  return {
    normalised: normaliseScope({ fields: [], roles: parsedRoles }, taxonomy),
  };
}

/**
 * The one pure route decision (GC-1 / field-scope §12.8). Path status is
 * resolved first:
 * - `/{live}-jobs` owns its field: `fields` is ignored, foreign roles dropped.
 * - `/{later}-jobs` (and withdrawn) is `not-covered`, never rewritten.
 * - unknown `/{x}-jobs` is `not-found`.
 * - at `/`, presence of any `fields` key counts as explicit even when empty;
 *   role-owner inference runs only when `fields` is absent.
 *
 * All returned fields/roles are normalised; role narrowing lives in `scope`,
 * while `filters.roles` is empty. Canonical form is stable: resolving the
 * canonical URL again changes nothing.
 */
export function resolveRoute(
  input: ResolveRouteInput,
  taxonomy: Taxonomy = TAXONOMY,
): ResolvedRoute {
  const { pathname, params } = input;
  const parsed = searchParamsToFilters(
    params,
    { regionFromLocation: input.regionFromLocation },
    taxonomy,
  );
  const filters: FilterState = { ...parsed.filters, roles: [] };
  const path = parsePath(pathname, taxonomy);

  if (path.kind === 'unknown') {
    return {
      status: 'not-found',
      scope: { fields: [], roles: [] },
      filters,
      q: parsed.q,
      region: filters.region,
      hasExplicitRegion: parsed.hasExplicitRegion,
      notices: [
        {
          code: 'unknown',
          field: path.rawField ?? pathname.replace(/^\//, ''),
        },
      ],
      canonical: { pathname, search: '' },
    };
  }

  if (path.kind === 'field' && path.field) {
    const field = path.field;
    if (field.status !== 'live') {
      const notice: ScopeNotice = {
        code: field.status === 'withdrawn' ? 'withdrawn' : 'later',
        field: field.key,
      };
      const normalised: NormalisedScope = {
        status: 'not-covered',
        scope: { fields: [], roles: [] },
        notices: [notice],
        field: field.key,
        unavailable: [field.key],
      };
      const serialised = serialiseNormalised(
        normalised,
        filters,
        parsed.q,
        parsed.hasExplicitRegion,
        taxonomy,
      );
      return {
        status: 'not-covered',
        scope: normalised.scope,
        filters,
        q: parsed.q,
        region: filters.region,
        hasExplicitRegion: parsed.hasExplicitRegion,
        notices: normalised.notices,
        field: field.key,
        canonical: serialised.canonical,
      };
    }

    const ownRoles = parsed.filters.roles.filter((roleKey) => {
      const role = taxonomy.roles.find((item) => item.key === roleKey);
      return role?.field === field.key;
    });
    const normalised = normaliseScope(
      { fields: [field.key], roles: ownRoles },
      taxonomy,
    );
    const serialised = serialiseNormalised(
      normalised,
      filters,
      parsed.q,
      parsed.hasExplicitRegion,
      taxonomy,
    );
    return {
      status: 'ok',
      scope: normalised.scope,
      filters,
      q: parsed.q,
      region: filters.region,
      hasExplicitRegion: parsed.hasExplicitRegion,
      notices: normalised.notices,
      canonical: serialised.canonical,
    };
  }

  const { normalised } = resolveRoot(params, parsed, taxonomy);
  const serialised = serialiseNormalised(
    normalised,
    filters,
    parsed.q,
    parsed.hasExplicitRegion,
    taxonomy,
  );
  return {
    status: normalised.status,
    scope: normalised.scope,
    filters,
    q: parsed.q,
    region: filters.region,
    hasExplicitRegion: parsed.hasExplicitRegion,
    notices: normalised.notices,
    ...(normalised.field ? { field: normalised.field } : {}),
    canonical: serialised.canonical,
  };
}

/**
 * Canonical cache-key string for a flat filter state and query. Role keys are
 * validated and ordered by taxonomy; region is written only when explicit.
 * A complete cache key must also include the effective region bucket.
 */
export function canonicalQueryString(
  state: FilterState,
  q: string,
  opts: UrlOptions,
  taxonomy: Taxonomy = TAXONOMY,
): string {
  return filtersToSearchParams(state, q, opts, taxonomy).toString();
}
