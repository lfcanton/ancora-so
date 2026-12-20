/**
 * Pure filter model for the filter rail (row 7, AC-K6).
 *
 * No React and no DOM: state is plain data ready to be serialised into the URL
 * by Phase 4 and shared between FilterRail and FilterSheet.
 */

export const REGIONS = [
  'Europe',
  'North America',
  'Latin America',
  'Asia-Pacific',
  'Middle East & Africa',
] as const;

export type NamedRegion = (typeof REGIONS)[number];
/** `all` is Worldwide (also used when the visitor's location is unknown). */
export type Region = NamedRegion | 'all';

export const MULTI_FILTER_KEYS = [
  'roles',
  'levels',
  'modes',
  'remoteFrom',
  'countries',
  'cities',
  'industries',
  'types',
  'sources',
] as const;
export type MultiFilterKey = (typeof MULTI_FILTER_KEYS)[number];

export const POSTED_RANGES = ['24h', '3d', '7d', '30d', 'any'] as const;
export type PostedRange = (typeof POSTED_RANGES)[number];

export interface FilterState {
  roles: string[];
  levels: string[];
  modes: string[];
  remoteFrom: string[];
  countries: string[];
  cities: string[];
  industries: string[];
  types: string[];
  sources: string[];
  region: Region;
  posted: PostedRange;
  salaryOnly: boolean;
}

export interface FacetOption {
  value: string;
  label: string;
  count: number;
}

export interface CountryFacetOption extends FacetOption {
  region: Region;
}

export interface PostedFacetOption {
  value: PostedRange;
  label: string;
  count: number;
}

/** Disjunctive facet counts from the data layer, one option list per filter group. */
export interface FilterFacets {
  total: number;
  /** Configured live fields, in taxonomy order (GC-3 catalog). */
  fields: FacetOption[];
  roles: FacetOption[];
  levels: FacetOption[];
  modes: FacetOption[];
  remoteFrom: FacetOption[];
  countries: CountryFacetOption[];
  cities: FacetOption[];
  industries: FacetOption[];
  types: FacetOption[];
  sources: FacetOption[];
  regions: FacetOption[];
  posted: PostedFacetOption[];
  salary: number;
}

export type FilterStatus = 'ready' | 'loading' | 'failed';
export type FilterMenuMode = 'anchored' | 'inline';

export const LEVEL_NOT_STATED = 'Not stated';

export const LEVEL_SECTIONS = [
  {
    id: 'individual-contributor',
    label: 'Individual contributor',
    levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'],
  },
  {
    id: 'management',
    label: 'Management',
    levels: ['Manager', 'Head', 'Director+'],
  },
] as const;

export type LevelSection = (typeof LEVEL_SECTIONS)[number];
export type LevelSectionId = LevelSection['id'];
export type LevelSectionState = 'none' | 'mixed' | 'all';

/** A region name from location (case-insensitive) or `all`; unknown means Worldwide. */
export function resolveRegionFromLocation(
  input: Region | string | null | undefined,
): Region {
  if (!input) return 'all';
  if (input === 'all') return 'all';
  const lowered = input.toLowerCase();
  if (lowered === 'worldwide') return 'all';
  return REGIONS.find((region) => region.toLowerCase() === lowered) ?? 'all';
}

export function regionLabel(region: Region): string {
  return region === 'all' ? 'Worldwide' : region;
}

/** Label of a Region option inside the Country menu and of the country trigger. */
export function regionOptionLabel(region: Region): string {
  return region === 'all' ? 'Anywhere' : `All of ${region}`;
}

/** Default view: every role in the region from location; unknown location is Worldwide. */
export function defaultFilters(
  regionFromLocation: Region | string | null | undefined,
): FilterState {
  return {
    roles: [],
    levels: [],
    modes: [],
    remoteFrom: [],
    countries: [],
    cities: [],
    industries: [],
    types: [],
    sources: [],
    region: resolveRegionFromLocation(regionFromLocation),
    posted: 'any',
    salaryOnly: false,
  };
}

/** The "All roles" view: no filters and Worldwide. */
export function allRolesFilters(): FilterState {
  return defaultFilters('all');
}

/**
 * A baseline is either a region-from-location value (whose default view is
 * derived) or a full state, for example the filters of a shared URL, which are
 * that URL's own default.
 */
export type FilterBaseline = Region | string | null | undefined | FilterState;

function isFilterState(value: FilterBaseline): value is FilterState {
  return typeof value === 'object' && value !== null && 'region' in value;
}

function cloneState(state: FilterState): FilterState {
  return {
    roles: [...state.roles],
    levels: [...state.levels],
    modes: [...state.modes],
    remoteFrom: [...state.remoteFrom],
    countries: [...state.countries],
    cities: [...state.cities],
    industries: [...state.industries],
    types: [...state.types],
    sources: [...state.sources],
    region: state.region,
    posted: state.posted,
    salaryOnly: state.salaryOnly,
  };
}

export function resolveBaseline(baseline: FilterBaseline): FilterState {
  return isFilterState(baseline) ? cloneState(baseline) : defaultFilters(baseline);
}

function sameValues(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return b.every((value) => set.has(value));
}

export function isDefault(state: FilterState, baseline: FilterBaseline): boolean {
  const target = resolveBaseline(baseline);
  return (
    state.region === target.region &&
    state.posted === target.posted &&
    state.salaryOnly === target.salaryOnly &&
    MULTI_FILTER_KEYS.every((key) => sameValues(state[key], target[key]))
  );
}

export function differsFromDefault(
  state: FilterState,
  baseline: FilterBaseline,
): boolean {
  return !isDefault(state, baseline);
}

export function reset(baseline: FilterBaseline): FilterState {
  return cloneState(resolveBaseline(baseline));
}

export function isAllRoles(state: FilterState): boolean {
  return isDefault(state, 'all');
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

export function setValues(
  state: FilterState,
  key: MultiFilterKey,
  values: readonly string[],
): FilterState {
  return { ...state, [key]: unique(values) };
}

export function toggleValue(
  state: FilterState,
  key: MultiFilterKey,
  value: string,
): FilterState {
  const current = state[key];
  return setValues(
    state,
    key,
    current.includes(value)
      ? current.filter((item) => item !== value)
      : [...current, value],
  );
}

export function setSalaryOnly(state: FilterState, salaryOnly: boolean): FilterState {
  return { ...state, salaryOnly };
}

export function toggleSalaryOnly(state: FilterState): FilterState {
  return setSalaryOnly(state, !state.salaryOnly);
}

export function setPosted(state: FilterState, posted: PostedRange): FilterState {
  return { ...state, posted };
}

/**
 * Changing the region drops every selected country outside it (R13).
 * `countryRegions` maps ISO codes to their region; without it a non-Worldwide
 * region keeps only countries it can prove are inside it.
 */
export function setRegion(
  state: FilterState,
  region: Region | string,
  countryRegions: Readonly<Record<string, Region>> = {},
): FilterState {
  const nextRegion = resolveRegionFromLocation(region);
  const countries =
    nextRegion === 'all'
      ? [...state.countries]
      : state.countries.filter(
          (country) => countryRegions[country] === nextRegion,
        );
  return { ...state, region: nextRegion, countries };
}

/**
 * Replace the selected countries. Adding a country outside the current region
 * sets the region to Worldwide and keeps every selected country (AC-K22 rule 4),
 * so the Country menu's cross-region search never hides or drops a picked country.
 */
export function setCountries(
  state: FilterState,
  countries: readonly string[],
  countryRegions: Readonly<Record<string, Region>> = {},
): FilterState {
  const next = unique(countries);
  const added = next.find((country) => !state.countries.includes(country));
  if (added && state.region !== 'all') {
    const addedRegion = countryRegions[added];
    if (addedRegion && addedRegion !== state.region) {
      return { ...state, region: 'all', countries: next };
    }
  }
  return { ...state, countries: next };
}

/**
 * Add a country with the prototype/AC-K22 rule 4 semantics shared by the rail
 * and the Ask parser:
 * - with no country selected yet, the region becomes the country's own region
 *   (default Europe + Canada -> North America);
 * - with countries already selected, adding one outside the current region sets
 *   the region to Worldwide (`all`) and keeps every selected country;
 * - otherwise the country is just added.
 *
 * The country's region is `regionOverride` when given, else
 * `countryRegions[countryCode]`. An unknown country with no override is added
 * without changing the region.
 */
export function addCountry(
  state: FilterState,
  countryCode: string,
  countryRegions: Readonly<Record<string, Region>> = {},
  regionOverride?: Region,
): FilterState {
  const countryRegion = regionOverride ?? countryRegions[countryCode];
  if (
    state.countries.length === 0 &&
    countryRegion &&
    countryRegion !== state.region
  ) {
    const withRegion = setRegion(state, countryRegion, countryRegions);
    return setCountries(
      withRegion,
      [...withRegion.countries, countryCode],
      countryRegions,
    );
  }
  return setCountries(state, [...state.countries, countryCode], countryRegions);
}

export function toggleCountry(
  state: FilterState,
  country: string,
  countryRegions: Readonly<Record<string, Region>> = {},
): FilterState {
  if (state.countries.includes(country)) {
    // Removal keeps the current region. Removing the country that caused
    // Worldwide does not restore the earlier region (backlog 57(b), the Lead
    // decided: not restored; the region chip stays editable).
    return setCountries(
      state,
      state.countries.filter((item) => item !== country),
      countryRegions,
    );
  }
  return addCountry(state, country, countryRegions);
}

export function getLevelSection(sectionId: LevelSectionId): LevelSection {
  const section = LEVEL_SECTIONS.find((item) => item.id === sectionId);
  if (!section) throw new Error(`Unknown level section: ${sectionId}`);
  return section;
}

export function levelSectionState(
  state: FilterState,
  sectionId: LevelSectionId,
): LevelSectionState {
  const section = getLevelSection(sectionId);
  const selected = new Set(state.levels);
  const count = section.levels.filter((level) => selected.has(level)).length;
  if (count === 0) return 'none';
  if (count === section.levels.length) return 'all';
  return 'mixed';
}

/** Section checkbox: all on -> none; none or mixed -> all. */
export function toggleLevelSection(
  state: FilterState,
  sectionId: LevelSectionId,
): FilterState {
  const section = getLevelSection(sectionId);
  const selected = new Set(state.levels);
  const wasAll = section.levels.every((level) => selected.has(level));
  for (const level of section.levels) {
    if (wasAll) selected.delete(level);
    else selected.add(level);
  }
  return { ...state, levels: [...selected] };
}

/**
 * Number of active filters for the phone sheet. The default region from
 * location is excluded; a region that differs from it counts as one.
 */
export function activeFilterCount(
  state: FilterState,
  regionFromLocation: Region | string | null | undefined,
): number {
  const defaultRegion = resolveRegionFromLocation(regionFromLocation);
  const selected = MULTI_FILTER_KEYS.reduce(
    (total, key) => total + state[key].length,
    0,
  );
  return (
    selected +
    (state.region !== defaultRegion ? 1 : 0) +
    (state.posted !== 'any' ? 1 : 0) +
    (state.salaryOnly ? 1 : 0)
  );
}

export function countryRegionsFromFacets(
  facets: Pick<FilterFacets, 'countries'>,
): Record<string, Region> {
  const map: Record<string, Region> = {};
  for (const option of facets.countries) {
    map[option.value] = option.region;
  }
  return map;
}
