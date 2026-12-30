/**
 * Pure filtering and disjunctive facet counting over result members.
 *
 * Compatible with lib/filters (`FilterState`, `FilterFacets`): expiry and
 * every predicate apply to members (a card is one or more members identified
 * by `card_id`); the list and every facet count project the distinct card ids
 * of the members that pass (AC-R3, GC-3). Role/field options come from the
 * configured live taxonomy, never from surviving members; field counts apply
 * the field whole, role counts apply that role alone (sibling role picks
 * ignored), each with every non-Role filter and text. All other facets are
 * disjunctive as before (skip their own group) and distinct by card. Region
 * and remote-from combine as in spec section 4.1; text search is case- and
 * accent-insensitive over title and company (AC-R8).
 */
import {
  regionLabel,
  type FilterFacets,
  type FilterState,
  type PostedRange,
  type Region,
} from '../filters';
import { REGIONS } from '../filters';
import { regionFromCountry } from '../region';
import { normaliseScope, type Scope } from '../scope';
import {
  TAXONOMY,
  fieldOfKey,
  fieldOfRole,
  liveFields,
  type Taxonomy,
} from '../taxonomy';
import { clampedAgeMs, isVerifiedAhead } from '../freshness';
import type { ResultRow } from './schema';

const NOT_STATED = 'Not stated';
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

export interface OptionDef {
  value: string;
  label: string;
}

export interface CountryOptionDef extends OptionDef {
  region: Region;
}

export interface FacetCatalog {
  /** Configured live fields (taxonomy order). */
  fields: OptionDef[];
  /** Configured live-field roles (taxonomy order). */
  roles: OptionDef[];
  levels: OptionDef[];
  remoteFrom: OptionDef[];
  countries: CountryOptionDef[];
  cities: OptionDef[];
  industries: OptionDef[];
  types: OptionDef[];
  sources: OptionDef[];
}

const MODE_OPTIONS: OptionDef[] = [
  { value: 'remote', label: 'Remote' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'onsite', label: 'On-site' },
  { value: 'none', label: NOT_STATED },
];

const POSTED_OPTIONS: Array<{ value: PostedRange; label: string }> = [
  { value: '24h', label: 'Last 24 h' },
  { value: '3d', label: 'Last 3 d' },
  { value: '7d', label: 'Last 7 d' },
  { value: '30d', label: 'Last 30 d' },
  { value: 'any', label: 'Any time' },
];

const REGION_OPTIONS: OptionDef[] = [
  ...REGIONS.map((region) => ({ value: region, label: region })),
  { value: 'all', label: regionLabel('all') },
];

const POSTED_HOURS: Record<PostedRange, number | null> = {
  '24h': 24,
  '3d': 72,
  '7d': 168,
  '30d': 720,
  any: null,
};

/**
 * The Role/field option catalog comes from the configured live taxonomy
 * (GC-3): an option whose last member expired stays listed with count 0, and
 * roles of a `later` or `withdrawn` field are never in the live catalog.
 */
export function configuredRoleCatalog(taxonomy: Taxonomy = TAXONOMY): {
  fields: OptionDef[];
  roles: OptionDef[];
} {
  const live = liveFields(taxonomy);
  const liveKeys = new Set(live.map((field) => field.key));
  return {
    fields: live.map((field) => ({ value: field.key, label: field.label })),
    roles: taxonomy.roles
      .filter((role) => liveKeys.has(role.field))
      .map((role) => ({ value: role.key, label: role.label })),
  };
}

export function catalogFromFacets(facets: FilterFacets): FacetCatalog {
  return {
    fields: facets.fields.map(({ value, label }) => ({ value, label })),
    roles: facets.roles.map(({ value, label }) => ({ value, label })),
    levels: facets.levels.map(({ value, label }) => ({ value, label })),
    remoteFrom: facets.remoteFrom.map(({ value, label }) => ({ value, label })),
    countries: facets.countries.map(({ value, label, region }) => ({
      value,
      label,
      region,
    })),
    cities: facets.cities.map(({ value, label }) => ({ value, label })),
    industries: facets.industries.map(({ value, label }) => ({ value, label })),
    types: facets.types.map(({ value, label }) => ({ value, label })),
    sources: facets.sources.map(({ value, label }) => ({ value, label })),
  };
}

/**
 * Restrict the non-Role facet catalogs to the options active members actually
 * use at the requested cut/now, so an expired or non-visible member never
 * leaves a zero-count option behind (W1-9). `fields` and `roles` are not
 * derived from members: their catalog comes from the configured live taxonomy
 * (GC-3) and is passed through unchanged.
 */
export function catalogForRows(
  catalog: FacetCatalog,
  rows: readonly ResultRow[],
): FacetCatalog {
  return {
    fields: catalog.fields,
    roles: catalog.roles,
    levels: catalog.levels.filter((option) =>
      rows.some((row) => levelValue(row) === option.value),
    ),
    remoteFrom: catalog.remoteFrom.filter((option) =>
      rows.some((row) => remoteFromValue(row) === option.value),
    ),
    countries: catalog.countries.filter((option) =>
      rows.some((row) =>
        row.locations.some((location) => location.country === option.value) ||
        row.remote_countries.includes(option.value) ||
        row.place_countries.includes(option.value),
      ),
    ),
    cities: catalog.cities.filter((option) =>
      rows.some((row) =>
        row.locations.some(
          (location) =>
            location.city.toLowerCase() === option.value.toLowerCase(),
        ),
      ),
    ),
    industries: catalog.industries.filter((option) =>
      rows.some((row) => industryValue(row) === option.value),
    ),
    types: catalog.types.filter((option) =>
      rows.some((row) => typeValue(row) === option.value),
    ),
    sources: catalog.sources.filter((option) =>
      rows.some((row) => row.source === option.value),
    ),
  };
}

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

function effectiveDateMs(row: ResultRow): number {
  return Date.parse(row.posted_at ?? row.first_seen_at);
}

function modeValue(row: ResultRow): string {
  return row.work_mode ?? 'none';
}

function levelValue(row: ResultRow): string {
  return row.level ?? NOT_STATED;
}

function industryValue(row: ResultRow): string {
  return row.industry ?? NOT_STATED;
}

function typeValue(row: ResultRow): string {
  return row.employment ?? NOT_STATED;
}

function remoteFromValue(row: ResultRow): string | null {
  if (row.work_mode !== 'remote') return null;
  return row.remote_from ?? NOT_STATED;
}

interface MatchContext {
  countryRegions: Map<string, Region>;
  countryNames: Map<string, Region>;
}

function buildMatchContext(catalog: FacetCatalog): MatchContext {
  const countryRegions = new Map<string, Region>();
  const countryNames = new Map<string, Region>();
  for (const country of catalog.countries) {
    countryRegions.set(country.value, country.region);
    countryNames.set(country.label.toLowerCase(), country.region);
    countryNames.set(country.value.toLowerCase(), country.region);
  }
  return { countryRegions, countryNames };
}

function matchesRegion(
  row: ResultRow,
  region: Region,
  context: MatchContext,
): boolean {
  if (region === 'all') return true;
  if (row.locations.some((location) => location.region === region)) return true;
  // Country-only postings match through the region of each of their countries
  // (LOC2, J207 O2); a country with no bucket maps to `all` and matches no
  // specific region.
  if (
    row.place_countries.some((code) => regionFromCountry(code) === region)
  ) {
    return true;
  }
  if (row.work_mode !== 'remote') return false;
  if (
    row.remote_countries.some(
      (code) => regionFromCountry(code) === region,
    )
  ) {
    return true;
  }
  if (!row.remote_from) return false;
  const remote = row.remote_from.trim().toLowerCase();
  if (remote === 'anywhere') return true;
  if (REGIONS.some((name) => name.toLowerCase() === remote && name === region)) {
    return true;
  }
  return context.countryNames.get(remote) === region;
}

function matchesPosted(
  row: ResultRow,
  posted: PostedRange,
  nowMs: number,
): boolean {
  const limitHours = POSTED_HOURS[posted];
  if (limitHours === null) return true;
  return nowMs - effectiveDateMs(row) <= limitHours * HOUR_MS;
}

function matchesTextWithNeedle(row: ResultRow, needle: string): boolean {
  if (!needle) return true;
  return (
    normalizeText(row.title).includes(needle) ||
    normalizeText(row.company).includes(needle)
  );
}

type NonRoleGroup =
  | 'levels'
  | 'modes'
  | 'remoteFrom'
  | 'countries'
  | 'cities'
  | 'industries'
  | 'types'
  | 'sources'
  | 'region'
  | 'posted'
  | 'salaryOnly';

interface MemberState {
  row: ResultRow;
  textPass: boolean;
  failed: Set<NonRoleGroup>;
  scopeMatch: boolean;
}

interface PreparedMatcher {
  context: MatchContext;
  failuresFor: (row: ResultRow) => {
    textPass: boolean;
    failed: Set<NonRoleGroup>;
  };
}

/**
 * Precompute everything the per-member predicate pass needs once: the text
 * needle, the lower-cased selected cities, the country region context.
 */
function prepareMatcher(
  filters: FilterState,
  q: string,
  nowMs: number,
  catalog: FacetCatalog,
): PreparedMatcher {
  const context = buildMatchContext(catalog);
  const needle = normalizeText(q.trim());
  const selectedCities = filters.cities.map((city) => city.toLowerCase());

  const failuresFor = (
    row: ResultRow,
  ): { textPass: boolean; failed: Set<NonRoleGroup> } => {
    const failed = new Set<NonRoleGroup>();
    if (!matchesTextWithNeedle(row, needle)) {
      return { textPass: false, failed };
    }
    if (
      filters.levels.length > 0 &&
      !filters.levels.includes(levelValue(row))
    ) {
      failed.add('levels');
    }
    if (
      filters.modes.length > 0 &&
      !filters.modes.includes(modeValue(row))
    ) {
      failed.add('modes');
    }
    if (filters.remoteFrom.length > 0) {
      const value = remoteFromValue(row);
      if (value === null || !filters.remoteFrom.includes(value)) {
        failed.add('remoteFrom');
      }
    }
    if (
      filters.countries.length > 0 &&
      !row.locations.some((location) =>
        filters.countries.includes(location.country),
      ) &&
      !row.remote_countries.some((country) =>
        filters.countries.includes(country),
      ) &&
      !row.place_countries.some((country) =>
        filters.countries.includes(country),
      )
    ) {
      failed.add('countries');
    }
    if (filters.cities.length > 0) {
      if (
        !row.locations.some((location) =>
          selectedCities.includes(location.city.toLowerCase()),
        )
      ) {
        failed.add('cities');
      }
    }
    if (
      filters.industries.length > 0 &&
      !filters.industries.includes(industryValue(row))
    ) {
      failed.add('industries');
    }
    if (
      filters.types.length > 0 &&
      !filters.types.includes(typeValue(row))
    ) {
      failed.add('types');
    }
    if (
      filters.sources.length > 0 &&
      !filters.sources.includes(row.source)
    ) {
      failed.add('sources');
    }
    if (!matchesRegion(row, filters.region, context)) {
      failed.add('region');
    }
    if (!matchesPosted(row, filters.posted, nowMs)) {
      failed.add('posted');
    }
    if (filters.salaryOnly && row.salary === null) {
      failed.add('salaryOnly');
    }
    return { textPass: true, failed };
  };

  return { context, failuresFor };
}

/**
 * Effective scope for a query. One reconciliation rule (brief W1b item 2):
 * - `scope === undefined`: `filters.roles` is the R1 flat role list; a role
 *   narrows its owner field, and no roles means all live fields whole.
 * - `scope !== undefined`: it wins. `filters.roles` must be empty or equal to
 *   `scope.roles` (same set of keys); otherwise the query is an error.
 *
 * `fields: []` in a normalised scope means every live field. A field listed
 * without any of its roles in `scope.roles` is whole; a field with roles is
 * narrowed to those roles.
 */
export interface EffectiveScope {
  readonly scope: Scope;
  /** Live field key -> allowed roles, or null for the whole field. */
  readonly fields: ReadonlyMap<string, ReadonlySet<string> | null>;
}

function assertStringArray(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be an array`);
  }
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new Error(`${label} must contain only strings`);
    }
  }
  return value as string[];
}

function sameStringSet(a: readonly string[], b: readonly string[]): boolean {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

export function resolveEffectiveScope(
  filterRoles: readonly string[],
  scope: Scope | undefined,
  taxonomy: Taxonomy = TAXONOMY,
): EffectiveScope {
  const liveFieldKeys = new Set(liveFields(taxonomy).map((field) => field.key));
  let normalised: Scope;

  if (scope === undefined) {
    for (const roleKey of filterRoles) {
      const owner = fieldOfRole(roleKey, taxonomy);
      if (!owner || !liveFieldKeys.has(owner.key)) {
        throw new Error(`Unknown or unavailable role filter: ${roleKey}`);
      }
    }
    const result = normaliseScope(
      { fields: [], roles: [...filterRoles] },
      taxonomy,
    );
    if (result.status !== 'ok') {
      throw new Error('Role filter is not covered by the live taxonomy');
    }
    normalised = result.scope;
  } else {
    if (typeof scope !== 'object' || scope === null) {
      throw new Error('Invalid scope');
    }
    const fields = assertStringArray(scope.fields, 'scope.fields');
    const roles = assertStringArray(scope.roles, 'scope.roles');
    for (const fieldKey of fields) {
      const field = fieldOfKey(fieldKey, taxonomy);
      if (!field || field.status !== 'live') {
        throw new Error(`Unknown or unavailable scope field: ${fieldKey}`);
      }
    }
    for (const roleKey of roles) {
      const owner = fieldOfRole(roleKey, taxonomy);
      if (!owner || owner.status !== 'live') {
        throw new Error(`Unknown or unavailable scope role: ${roleKey}`);
      }
    }
    if (filterRoles.length > 0 && !sameStringSet(filterRoles, roles)) {
      throw new Error(
        'filters.roles must be empty or equal to scope.roles when scope is given',
      );
    }
    const result = normaliseScope({ fields, roles }, taxonomy);
    if (result.status !== 'ok') {
      throw new Error('Scope is not covered by the live taxonomy');
    }
    normalised = result.scope;
  }

  const selectedFieldKeys =
    normalised.fields.length > 0
      ? normalised.fields
      : liveFields(taxonomy).map((field) => field.key);
  const fields = new Map<string, ReadonlySet<string> | null>();
  for (const fieldKey of selectedFieldKeys) {
    const allowedRoles = normalised.roles.filter(
      (roleKey) => fieldOfRole(roleKey, taxonomy)?.key === fieldKey,
    );
    fields.set(fieldKey, allowedRoles.length > 0 ? new Set(allowedRoles) : null);
  }
  return { scope: normalised, fields };
}

export function matchesEffectiveScope(
  row: ResultRow,
  effective: EffectiveScope,
  taxonomy: Taxonomy = TAXONOMY,
): boolean {
  const role = taxonomy.roles.find((item) => item.key === row.role);
  if (!role) return false;
  const allowed = effective.fields.get(role.field);
  if (allowed === undefined) return false;
  if (allowed === null) return true;
  return allowed.has(row.role);
}

export function compareResultRows(a: ResultRow, b: ResultRow): number {
  const diff = effectiveDateMs(b) - effectiveDateMs(a);
  if (diff !== 0) return diff;
  if (a.id < b.id) return -1;
  if (a.id > b.id) return 1;
  return 0;
}

export interface SelectOptions {
  /** Optional scope; reconciled with `filters.roles` by resolveEffectiveScope. */
  scope?: Scope;
  /** Taxonomy for role/field validation and the configured live catalog. */
  taxonomy?: Taxonomy;
  /**
   * Freshness in milliseconds per member id (normally its receipt
   * `expires_at`). Used only to pick the representative member of a card:
   * the freshest passing member, ties by member id ascending.
   */
  freshnessById?: Readonly<Record<string, number>>;
}

export interface SelectionResult {
  rows: ResultRow[];
  facets: FilterFacets;
}

function addCard(
  map: Map<string, Set<string>>,
  value: string,
  cardId: string,
): void {
  let set = map.get(value);
  if (!set) {
    set = new Set();
    map.set(value, set);
  }
  set.add(cardId);
}

function indexCardsByValue(
  members: readonly MemberState[],
  valuesOf: (row: ResultRow) => readonly string[],
): Map<string, Set<string>> {
  const index = new Map<string, Set<string>>();
  for (const member of members) {
    for (const value of valuesOf(member.row)) {
      addCard(index, value, member.row.card_id);
    }
  }
  return index;
}

function indexedOptions<T extends OptionDef>(
  options: readonly T[],
  index: Map<string, Set<string>>,
  keyOf: (option: T) => string = (option) => option.value,
): Array<T & { count: number }> {
  return options.map((option) => ({
    ...option,
    count: index.get(keyOf(option))?.size ?? 0,
  }));
}

/**
 * Select distinct cards and disjunctive facets over the active members.
 *
 * Every predicate and expiry have already been applied to `activeRows`
 * (expiry is enforced by the caller before this pass). One shared pass
 * computes, for each member, which non-Role predicate groups it fails and
 * its text result. A member passes a facet that skips group g when it fails
 * nothing except possibly g; it passes the full query when it fails nothing
 * and matches the effective scope.
 *
 * List/representative rule (documented, deterministic): a card appears when
 * at least one member passes; its row is the representative member among the
 * passing members with the greatest `freshnessById[id]`, ties broken by the
 * smaller member id. Rows are then sorted by compareResultRows. Role/field
 * facet counts ignore the scope and all role picks (field whole / role alone
 * plus every non-Role filter and text); all other facets apply the scope,
 * skip only their own group and count distinct cards.
 */
export function selectRows(
  activeRows: readonly ResultRow[],
  filters: FilterState,
  q: string,
  nowMs: number,
  catalog: FacetCatalog,
  options: SelectOptions = {},
): SelectionResult {
  const taxonomy = options.taxonomy ?? TAXONOMY;
  const effective = resolveEffectiveScope(filters.roles, options.scope, taxonomy);
  const configured = configuredRoleCatalog(taxonomy);
  const matcher = prepareMatcher(filters, q, nowMs, catalog);

  const states: MemberState[] = activeRows.map((row) => {
    const { textPass, failed } = matcher.failuresFor(row);
    return {
      row,
      textPass,
      failed,
      scopeMatch: matchesEffectiveScope(row, effective, taxonomy),
    };
  });

  const matched = states.filter(
    (state) =>
      state.textPass && state.failed.size === 0 && state.scopeMatch,
  );
  const nonRoleMembers = states.filter(
    (state) => state.textPass && state.failed.size === 0,
  );
  const subset = (group: NonRoleGroup): MemberState[] =>
    states.filter(
      (state) =>
        state.textPass &&
        state.scopeMatch &&
        (state.failed.size === 0 ||
          (state.failed.size === 1 && state.failed.has(group))),
    );

  // Role and field facets: configured options, one shared distinct-card pass
  // over every non-Role filter and text, ignoring scope and sibling roles.
  const liveFieldKeys = new Set(configured.fields.map((option) => option.value));
  const liveRoleKeys = new Set(configured.roles.map((option) => option.value));
  const fieldCards = new Map<string, Set<string>>();
  const roleCards = new Map<string, Set<string>>();
  for (const member of nonRoleMembers) {
    const owner = fieldOfRole(member.row.role, taxonomy);
    if (!owner || !liveFieldKeys.has(owner.key)) continue;
    addCard(fieldCards, owner.key, member.row.card_id);
    if (liveRoleKeys.has(member.row.role)) {
      addCard(roleCards, member.row.role, member.row.card_id);
    }
  }

  const levelsSubset = subset('levels');
  const modesSubset = subset('modes');
  const remoteFromSubset = subset('remoteFrom');
  const countriesSubset = subset('countries');
  const citiesSubset = subset('cities');
  const industriesSubset = subset('industries');
  const typesSubset = subset('types');
  const sourcesSubset = subset('sources');
  const regionsSubset = subset('region');
  const postedSubset = subset('posted');

  const levelsIndex = indexCardsByValue(levelsSubset, (row) => [
    levelValue(row),
  ]);
  const modesIndex = indexCardsByValue(modesSubset, (row) => [modeValue(row)]);
  const remoteFromIndex = indexCardsByValue(remoteFromSubset, (row) => {
    const value = remoteFromValue(row);
    return value === null ? [] : [value];
  });
  const countriesIndex = indexCardsByValue(countriesSubset, (row) => [
    ...row.locations.map((location) => location.country),
    ...row.remote_countries,
    ...row.place_countries,
  ]);
  const citiesIndex = indexCardsByValue(citiesSubset, (row) =>
    row.locations.map((location) => location.city.toLowerCase()),
  );
  const industriesIndex = indexCardsByValue(industriesSubset, (row) => [
    industryValue(row),
  ]);
  const typesIndex = indexCardsByValue(typesSubset, (row) => [typeValue(row)]);
  const sourcesIndex = indexCardsByValue(sourcesSubset, (row) => [row.source]);

  // Representative member per distinct card among passing members.
  const freshness = options.freshnessById ?? {};
  const representativeByCard = new Map<
    string,
    { row: ResultRow; freshness: number }
  >();
  for (const member of matched) {
    const fresh = freshness[member.row.id] ?? 0;
    const current = representativeByCard.get(member.row.card_id);
    if (
      current === undefined ||
      fresh > current.freshness ||
      (fresh === current.freshness && member.row.id < current.row.id)
    ) {
      representativeByCard.set(member.row.card_id, {
        row: member.row,
        freshness: fresh,
      });
    }
  }
  const rows = [...representativeByCard.values()]
    .map((entry) => entry.row)
    .sort(compareResultRows);

  const salaryCards = new Set<string>();
  for (const member of matched) {
    if (member.row.salary !== null) salaryCards.add(member.row.card_id);
  }

  const regionCards = new Map<string, Set<string>>();
  for (const member of regionsSubset) {
    for (const option of REGION_OPTIONS) {
      if (
        option.value === 'all' ||
        matchesRegion(member.row, option.value as Region, matcher.context)
      ) {
        addCard(regionCards, option.value, member.row.card_id);
      }
    }
  }
  const postedCards = new Map<string, Set<string>>();
  for (const member of postedSubset) {
    for (const option of POSTED_OPTIONS) {
      if (matchesPosted(member.row, option.value, nowMs)) {
        addCard(postedCards, option.value, member.row.card_id);
      }
    }
  }

  const facets: FilterFacets = {
    total: rows.length,
    fields: configured.fields.map((option) => ({
      ...option,
      count: fieldCards.get(option.value)?.size ?? 0,
    })),
    roles: configured.roles.map((option) => ({
      ...option,
      count: roleCards.get(option.value)?.size ?? 0,
    })),
    levels: indexedOptions(catalog.levels, levelsIndex),
    modes: indexedOptions(MODE_OPTIONS, modesIndex),
    remoteFrom: indexedOptions(catalog.remoteFrom, remoteFromIndex),
    countries: indexedOptions(catalog.countries, countriesIndex),
    cities: indexedOptions(catalog.cities, citiesIndex, (option) =>
      option.value.toLowerCase(),
    ),
    industries: indexedOptions(catalog.industries, industriesIndex),
    types: indexedOptions(catalog.types, typesIndex),
    sources: indexedOptions(catalog.sources, sourcesIndex),
    regions: indexedOptions(REGION_OPTIONS, regionCards),
    posted: indexedOptions(POSTED_OPTIONS, postedCards),
    salary: salaryCards.size,
  };

  return { rows, facets };
}

export function facetsForRows(
  rows: readonly ResultRow[],
  catalog: FacetCatalog,
  nowMs: number,
  options: SelectOptions = {},
): FilterFacets {
  return selectRows(
    rows,
    {
      roles: [],
      levels: [],
      modes: [],
      remoteFrom: [],
      countries: [],
      cities: [],
      industries: [],
      types: [],
      sources: [],
      region: 'all',
      posted: 'any',
      salaryOnly: false,
    },
    '',
    nowMs,
    catalog,
    options,
  ).facets;
}

export function activeRowsAt(
  rows: readonly ResultRow[],
  receiptsIndex: Record<string, string>,
  receipts: {
    boards: Record<string, { verified_at: string; expires_at: string }>;
    members: Record<string, { verified_at: string; expires_at: string }>;
  },
  nowMs: number,
): ResultRow[] {
  return rows.filter((row) => {
    const memberReceipt = receipts.members[row.id];
    const boardId = receiptsIndex[row.id];
    const boardReceipt = boardId ? receipts.boards[boardId] : undefined;
    const receipt = memberReceipt ?? boardReceipt;
    if (!receipt) return false;
    if (isVerifiedAhead(receipt.verified_at, nowMs)) return false;
    return nowMs < Date.parse(receipt.expires_at);
  });
}

export function ageMinutes(isoTime: string, nowMs: number): number | null {
  const age = clampedAgeMs(isoTime, nowMs);
  return age === null ? null : age / MINUTE_MS;
}

export function ageHours(isoTime: string, nowMs: number): number {
  const age = clampedAgeMs(isoTime, nowMs);
  return age === null ? Number.NaN : age / HOUR_MS;
}

export { HOUR_MS, MINUTE_MS, NOT_STATED };
