/**
 * The location parser (row D10b): turns the stored location entries into `ParsedLocation`s (city, city id, country, admin, remote marker, remote region and countries).
 * Pure and total; it reads the place index it is given and nothing else. NEVER a country from a language, a currency, a time zone or the company.
 *
 * ONE ENTRY becomes one `ParsedLocation` PER SUB-LOCATION, in feed order: an entry is cut at `•`, `|`, `;` and line breaks (`San Francisco, CA • New York, NY • United States`).
 * Each sub-location is read in these steps:
 *   a. MARKERS (`markers.ts` `scanSub`): headquarters tails (`(HQ)`, `(Primary)`), work-mode words (`Remote`, `(Hybrid)`, `(On-site)`), regions (`EMEA`, `Europe`, `Anywhere`) and
 *      groups of countries (`DACH`) are removed for matching and recorded; the stored text never changes. What is left are the PLACE parts, in order.
 *   b. COMMA PARTS, read right to left. A trailing part that is a COUNTRY (the closed table in `countries.ts`: ISO codes in capitals, English names, aliases and the local names) is the
 *      country, and it is resolved BEFORE the city index: a trailing country is never looked up as a city (`Nederland` is a country, not a small town). `England`, `Scotland`, `Wales` and
 *      `Northern Ireland` are `GB` with the nation as `admin`. A US state or Canadian province (names and codes) is the `admin` and gives its country. Any other middle part
 *      (`Noord-Brabant`, a Bundesland, a French region) is an admin text and is skipped. The FIRST part is the city text.
 *   c. COLLISIONS: a trailing text that is BOTH a country and a state or province (`CA` California or Canada, `DE` Delaware or Germany, `IN`, `IL`, `PA`, `MD`, `Georgia` ...; the set is
 *      `COLLISION_CODES` plus the names in `COLLISION_NAMES`) is resolved only through the place index: the reading for which the CITY has a candidate wins (`San Francisco, CA` is `US`, `Toronto,
 *      ON` is `CA`, `Wilmington, DE` is `US`, `Berlin, DE` is `DE`, `Mumbai, IN` is `IN`, `Indianapolis, IN` is `US`); with candidates for both, the more populous wins; with none, or
 *      a tie, the country stays null and the city text is kept. A text that stands ALONE is read as the country.
 *   d. A BARE CITY (no country): the country comes from the index only when one country is unambiguous by `AMBIGUITY_RATIO` (see `placeData.ts`). With a country (or a state) already parsed, the city
 *      is looked up INSIDE it: the most populous candidate of that country (of that state, when there is one) and `cityId` is set only then.
 * A location that is only a remote marker has no city (`Remote - Spain` is `ES` with `remote`); a region word alone gives no country.
 */
import { MAX_TEXT_CHARS, phraseKey } from '../normalise.ts';
import { lookupPlace, type PlaceIndex } from '../places/index.ts';
import type { PlaceCandidate } from '../places/types.ts';
import type { ParsedLocation, RemoteRegion } from '../types.ts';
import { ambiguousCountriesOf, countryOfCode, countryOfName, isCountryCode } from './countryTable.ts';
import { scanSub, splitSubLocations } from './markers.ts';
import { AMBIGUITY_RATIO, CITY_PREFIXES, CITY_SUFFIXES } from './placeData.ts';
import { CANADA_PROVINCE_ROWS, CITY_STATE_NAMES, DE_STATE_ROWS, GB_NATIONS, US_STATE_ROWS } from './subdivisions.ts';

/** The most entries and the most sub-locations one posting is read for (the core refuses more than 100 entries). */
export const MAX_ENTRIES = 200;
export const MAX_SUBLOCATIONS = 400;

interface Subdivision {
  readonly country: 'US' | 'CA' | 'DE';
  readonly code: string;
  /** The GeoNames `admin1Code` of the place file for this subdivision, or null when the file has none. */
  readonly admin1: string | null;
}

const SUBDIVISION_BY_CODE = new Map<string, Subdivision[]>();
const SUBDIVISION_BY_NAME = new Map<string, Subdivision[]>();
const addSubdivision = (map: Map<string, Subdivision[]>, key: string, value: Subdivision): void => {
  const list = map.get(key) ?? [];
  if (!list.some((entry) => entry.country === value.country && entry.code === value.code)) list.push(value);
  map.set(key, list);
};
for (const row of US_STATE_ROWS) {
  const [code, ...names] = row.split('|');
  const value: Subdivision = { country: 'US', code, admin1: code };
  addSubdivision(SUBDIVISION_BY_CODE, code, value);
  for (const name of names) addSubdivision(SUBDIVISION_BY_NAME, phraseKey(name), value);
}
for (const row of CANADA_PROVINCE_ROWS) {
  const [code, name, admin1] = row.split('|');
  const value: Subdivision = { country: 'CA', code, admin1: admin1 === '' ? null : admin1 };
  addSubdivision(SUBDIVISION_BY_CODE, code, value);
  addSubdivision(SUBDIVISION_BY_NAME, phraseKey(name), value);
}
for (const row of DE_STATE_ROWS) {
  const [code, ...names] = row.split('|');
  const value: Subdivision = { country: 'DE', code, admin1: null };
  for (const name of names) addSubdivision(SUBDIVISION_BY_NAME, phraseKey(name), value);
}
const CITY_STATE_KEYS = new Set(CITY_STATE_NAMES.map(phraseKey));
const NATION_BY_KEY = new Map<string, string>(GB_NATIONS.map((nation) => [phraseKey(nation), nation]));

/** The two-letter codes that are BOTH a US state or Canadian province code and the ISO code of a country: resolved only through the place index. Computed from the two tables. */
export const COLLISION_CODES: readonly string[] = [...SUBDIVISION_BY_CODE.keys()].filter((code) => isCountryCode(code)).sort();
/** The folded names that are BOTH a US state or Canadian province and a country name. */
export const COLLISION_NAMES: readonly string[] = [...SUBDIVISION_BY_NAME.keys()].filter((key) => countryOfName(key) !== null).sort();

/** What a trailing text can mean. */
interface Reading {
  readonly country: string | null;
  readonly subdivisions: readonly Subdivision[];
  readonly nation: string | null;
  /** The countries an AMBIGUOUS name (`Congo`) may mean; empty otherwise. */
  readonly ambiguous: readonly string[];
  /** The text is a subdivision name that is also the commonest city of that name (`New York`): alone it is the city. */
  readonly cityLike: boolean;
}

function readTrailing(text: string): Reading {
  const trimmed = text.trim();
  const key = phraseKey(trimmed);
  const upper = /^[A-Z]{2,3}$/u.test(trimmed);
  const nation = NATION_BY_KEY.get(key) ?? null;
  const country = nation !== null ? 'GB' : ((upper ? countryOfCode(trimmed) : null) ?? countryOfName(key));
  const subdivisions = (/^[A-Z]{2}$/u.test(trimmed) ? SUBDIVISION_BY_CODE.get(trimmed) : undefined) ?? SUBDIVISION_BY_NAME.get(key) ?? [];
  return { country, subdivisions: nation !== null ? [] : subdivisions, nation, ambiguous: country === null && nation === null ? ambiguousCountriesOf(key) : [], cityLike: CITY_STATE_KEYS.has(key) };
}

const candidatesOf = (index: PlaceIndex | undefined, text: string): readonly PlaceCandidate[] => {
  if (index === undefined || index === null || !(index.entries instanceof Map)) return [];
  const found = lookupPlace(index, text);
  if (found.length > 0) return found;
  // The text as written found nothing: try it without a leading affix (`Greater London`), a trailing one (`London Area`) and both (`Greater Boston Area`).
  const key = phraseKey(text);
  const withoutPrefix = [key, ...CITY_PREFIXES.filter((prefix) => key.startsWith(`${prefix} `)).map((prefix) => key.slice(prefix.length + 1))];
  const variants: string[] = [];
  for (const base of withoutPrefix) {
    variants.push(base);
    for (const suffix of CITY_SUFFIXES) if (base.endsWith(` ${suffix}`)) variants.push(base.slice(0, base.length - suffix.length - 1));
  }
  for (const variant of variants) {
    if (variant === key || variant === '') continue;
    const again = lookupPlace(index, variant);
    if (again.length > 0) return again;
  }
  return found;
};

const inSubdivision = (candidate: PlaceCandidate, subdivision: Subdivision): boolean =>
  candidate.countryCode === subdivision.country && subdivision.admin1 !== null && candidate.admin1Code === subdivision.admin1;

interface Resolved {
  readonly country: string | null;
  readonly admin: string | null;
  readonly subdivision: Subdivision | null;
  /** The country (or state) came from the text, not from the index. */
  readonly explicit: boolean;
  /** The country was STATED as a country (a name or a code), not derived from a state or a nation: only that is eligibility for a remote role (`Remote (California)` allows no country). */
  readonly stated: boolean;
}
const UNRESOLVED: Resolved = { country: null, admin: null, subdivision: null, explicit: false, stated: false };

/** Resolves a trailing text that is a country, a subdivision, a nation, or a collision of them; `cityText` is the text the collision is decided by (or null when the text stands alone). */
function resolveTrailing(reading: Reading, cityText: string | null, index: PlaceIndex | undefined): Resolved {
  if (reading.nation !== null) return { country: 'GB', admin: reading.nation, subdivision: null, explicit: true, stated: false };
  const { country, subdivisions } = reading;
  if (country !== null && subdivisions.length === 0) return { country, admin: null, subdivision: null, explicit: true, stated: true };
  if (country === null && subdivisions.length === 0 && reading.ambiguous.length > 0) {
    // `Kinshasa, Congo`: an ambiguous name is decided by the index only: the countries it may mean that hold the city; exactly one gives that country, else nothing.
    if (cityText === null) return UNRESOLVED;
    const holding = [...new Set(candidatesOf(index, cityText).map((candidate) => candidate.countryCode).filter((code) => reading.ambiguous.includes(code)))];
    return holding.length === 1 ? { country: holding[0], admin: null, subdivision: null, explicit: true, stated: true } : UNRESOLVED;
  }
  if (country === null && subdivisions.length === 0) return UNRESOLVED;
  if (country === null) {
    const [only] = subdivisions;
    return { country: only.country, admin: only.code, subdivision: only, explicit: true, stated: false };
  }
  // A collision: a country and at least one subdivision. Alone, the country wins.
  if (cityText === null) return { country, admin: null, subdivision: null, explicit: true, stated: true };
  const candidates = candidatesOf(index, cityText);
  const asCountry = candidates.filter((candidate) => candidate.countryCode === country);
  let best: { subdivision: Subdivision; candidate: PlaceCandidate } | null = null;
  for (const subdivision of subdivisions) {
    const found = candidates.find((candidate) => inSubdivision(candidate, subdivision));
    if (found !== undefined && (best === null || found.population > best.candidate.population)) best = { subdivision, candidate: found };
  }
  if (asCountry.length > 0 && best === null) return { country, admin: null, subdivision: null, explicit: true, stated: true };
  if (best !== null && asCountry.length === 0) return { country: best.subdivision.country, admin: best.subdivision.code, subdivision: best.subdivision, explicit: true, stated: false };
  if (best !== null && asCountry.length > 0) {
    if (asCountry[0].population > best.candidate.population) return { country, admin: null, subdivision: null, explicit: true, stated: true };
    if (best.candidate.population > asCountry[0].population) return { country: best.subdivision.country, admin: best.subdivision.code, subdivision: best.subdivision, explicit: true, stated: false };
  }
  return UNRESOLVED;
}

/** The country of a bare city by the written rule: one candidate country, or a most-populous candidate with at least `AMBIGUITY_RATIO` times the next country's. */
function unambiguousCountry(candidates: readonly PlaceCandidate[]): string | null {
  if (candidates.length === 0) return null;
  const top = candidates[0];
  const other = candidates.find((candidate) => candidate.countryCode !== top.countryCode);
  if (other === undefined) return top.countryCode;
  return top.population > 0 && top.population >= AMBIGUITY_RATIO * other.population ? top.countryCode : null;
}

interface CityResult {
  readonly cityId: number | null;
  readonly country: string | null;
}

/** Looks the city text up: inside the known country (and state), else by the bare-city rule. */
function placeCity(cityText: string, country: string | null, subdivision: Subdivision | null, index: PlaceIndex | undefined): CityResult {
  const candidates = candidatesOf(index, cityText);
  if (country === null) {
    const unique = unambiguousCountry(candidates);
    if (unique === null) return { cityId: null, country: null };
    const top = candidates.find((candidate) => candidate.countryCode === unique);
    return { cityId: top?.geonameId ?? null, country: unique };
  }
  const inCountry = candidates.filter((candidate) => candidate.countryCode === country);
  const chosen = subdivision !== null && subdivision.admin1 !== null ? inCountry.find((candidate) => inSubdivision(candidate, subdivision)) : inCountry[0];
  return { cityId: chosen?.geonameId ?? null, country };
}

const BLANK: ParsedLocation = Object.freeze({
  raw: '',
  city: null,
  cityId: null,
  countryCode: null,
  admin: null,
  remote: false,
  workMode: null,
  remoteRegions: Object.freeze([]),
  remoteCountries: Object.freeze([]),
}) as ParsedLocation;

/** Optional known facts of the board a location is read on. The company name is never guessed from the location text. */
export interface LocationParseOptions {
  readonly companyName?: string | null;
}

export type LocationParseInput = LocationParseOptions | string | null | undefined;

function companyNameOf(options: LocationParseInput): string | null {
  if (typeof options === 'string') return options;
  if (options !== null && typeof options === 'object' && typeof options.companyName === 'string') return options.companyName;
  return null;
}

const REGEXP_SPECIAL = /[.*+?^${}()|[\]\\]/gu;

/** Strips a leading `<company name> HQ - ` when the board's own company name matches it; else returns null (`Betterment HQ - New York City`). */
function stripCompanyHeadquarters(text: string, companyName: string | null): string | null {
  if (companyName === null) return null;
  const company = companyName.trim();
  if (company === '') return null;
  const pattern = company
    .split(/\s+/u)
    .map((word) => word.replace(REGEXP_SPECIAL, '\\$&'))
    .join('\\s+');
  const match = new RegExp(`^\\s*${pattern}\\s+HQ\\s+-\\s+`, 'iu').exec(text);
  if (match === null) return null;
  const rest = text.slice(match[0].length).trim();
  return rest === '' ? null : rest;
}

const STATE_PREFIX_PART = /^([A-Z]{2})\s+-\s+(.+)$/u;

/**
 * A comma list whose every part is `<two-letter US state code> - <city>` (`CA - San Francisco, WA - Seattle, NY - New York City`):
 * one location per part, resolved inside that state. Any part that is not a US state or whose city is not in that state returns
 * null so the whole entry falls through to the previous parser path (no partial guess, no blank replacing a correct read).
 */
function parseStatePrefixedList(sub: string, index: PlaceIndex | undefined): ParsedLocation[] | null {
  const parts = sub.split(',').map((part) => part.trim());
  if (parts.length === 0 || parts.some((part) => part === '')) return null;
  const matches = parts.map((part) => STATE_PREFIX_PART.exec(part));
  if (matches.some((match) => match === null)) return null;
  const locations: ParsedLocation[] = [];
  for (let position = 0; position < parts.length; position += 1) {
    const match = matches[position] as RegExpExecArray;
    const code = match[1] as string;
    const city = (match[2] as string).trim();
    const subdivision = (SUBDIVISION_BY_CODE.get(code) ?? []).find((entry) => entry.country === 'US');
    if (subdivision === undefined) return null;
    const placed = placeCity(city, 'US', subdivision, index);
    if (placed.cityId === null) return null;
    locations.push({
      raw: parts[position] as string,
      city,
      cityId: placed.cityId,
      countryCode: 'US',
      admin: code,
      remote: false,
      workMode: null,
      remoteRegions: [],
      remoteCountries: [],
    });
  }
  return locations;
}

const COUNTRY_LIST_SEPARATORS = ['/', ' and '] as const;

function countryCodeOfPart(part: string): string | null {
  const trimmed = part.trim();
  if (trimmed === '') return null;
  return (/^[A-Z]{2,3}$/u.test(trimmed) ? countryOfCode(trimmed) : null) ?? countryOfName(phraseKey(trimmed));
}

/** A `/` or ` and ` separated list whose every part is a country name or code (`US / Canada`): country-only locations, never a city. */
function parseCountryList(sub: string): ParsedLocation[] | null {
  if (!COUNTRY_LIST_SEPARATORS.some((separator) => sub.includes(separator))) return null;
  let parts: string[] = [sub];
  for (const separator of COUNTRY_LIST_SEPARATORS) {
    parts = parts.flatMap((part) => (part.includes(separator) ? part.split(separator) : [part]));
  }
  parts = parts.map((part) => part.trim());
  if (parts.length < 2 || parts.some((part) => part === '')) return null;
  const codes = parts.map(countryCodeOfPart);
  if (codes.some((code) => code === null)) return null;
  const locations: ParsedLocation[] = [];
  const seen = new Set<string>();
  for (let position = 0; position < parts.length; position += 1) {
    const code = codes[position] as string;
    if (seen.has(code)) continue;
    seen.add(code);
    locations.push({
      raw: parts[position] as string,
      city: null,
      cityId: null,
      countryCode: code,
      admin: null,
      remote: false,
      workMode: null,
      remoteRegions: [],
      remoteCountries: [],
    });
  }
  return locations;
}

/** `Austin TX`, `Washington DC` (no comma): a final capitals code that is a subdivision splits off. Only used when the whole text finds no city. */
function splitTrailingCode(text: string, index: PlaceIndex | undefined): string[] | null {
  // Whitespace runs are collapsed first: a lazy `(.+?)\s+` over a long run of spaces would retry quadratically (fix round D10b-11).
  const match = /^(.+?)\s+([A-Z]{2})$/u.exec(text.trim().replace(/\s+/gu, ' '));
  if (match === null || !SUBDIVISION_BY_CODE.has(match[2])) return null;
  if (candidatesOf(index, text).length > 0) return null;
  return [match[1], match[2]];
}

/** `true` when a place part is an ADMIN or a country word, never a city: a subdivision name that is not also a city (`Ontario`, `California`, `Bayern`), a nation (`England`), an ambiguous country name. */
function isAdminWord(reading: Reading): boolean {
  return (reading.subdivisions.length > 0 && !reading.cityLike && reading.country === null) || reading.nation !== null || reading.ambiguous.length > 0;
}

/** Parses ONE sub-location. */
export function parseSubLocation(sub: string, index: PlaceIndex | undefined, options?: LocationParseInput): ParsedLocation {
  const raw = typeof sub === 'string' ? sub.trim() : '';
  const stripped = raw === '' ? null : stripCompanyHeadquarters(raw, companyNameOf(options));
  const scan = scanSub(stripped ?? sub);
  const remote = scan.mode === 'remote';
  const workMode = scan.mode;
  let places = [...scan.places];
  if (places.length === 1) {
    const split = splitTrailingCode(places[0], index);
    if (split !== null) places = split;
  }
  let city: string | null = null;
  let cityId: number | null = null;
  let countryCode: string | null = null;
  let admin: string | null = null;
  /** The country for remote ELIGIBILITY: only a country that was STATED as a country, never one a state or the index gave. */
  let statedCountry: string | null = null;

  if (places.length === 1) {
    const text = places[0];
    const reading = readTrailing(text);
    const alone = resolveTrailing(reading, null, index);
    if (reading.country !== null) {
      countryCode = alone.country;
      statedCountry = alone.stated ? alone.country : null;
      admin = alone.admin;
    } else if (reading.ambiguous.length > 0) {
      // `Congo` alone: no country and no city.
    } else if (isAdminWord(reading) || (reading.subdivisions.length > 0 && candidatesOf(index, text).length === 0)) {
      // `Ontario`, `California`, `Bayern`, `England`: an admin unit, never looked up as a city.
      countryCode = alone.country;
      admin = alone.admin;
    } else if (candidatesOf(index, text).length > 0) {
      city = text;
      const placed = placeCity(city, null, null, index);
      cityId = placed.cityId;
      countryCode = placed.country;
    } else city = text;
  } else if (places.length >= 2) {
    const last = places[places.length - 1];
    const lastReading = readTrailing(last);
    // The city is the FIRST part that is not an admin or country word (`Ontario, Canada` has no city).
    const lastIsTrail = lastReading.country !== null || lastReading.subdivisions.length > 0 || lastReading.nation !== null || lastReading.ambiguous.length > 0;
    const cityParts = places.slice(0, lastIsTrail ? places.length - 1 : places.length);
    const cityPart = cityParts.find((part) => !isAdminWord(readTrailing(part))) ?? null;
    const adminPart = cityParts.find((part) => isAdminWord(readTrailing(part))) ?? null;
    const trail = resolveTrailing(lastReading, cityPart, index);
    const collisionUnresolved = lastReading.country !== null && lastReading.subdivisions.length > 0 && trail.country === null;
    if (trail.country !== null) {
      countryCode = trail.country;
      statedCountry = trail.stated ? trail.country : null;
      admin = trail.admin;
      let subdivision = trail.subdivision;
      if (subdivision === null) {
        const middles = places.slice(0, -1).map(readTrailing);
        for (const middle of middles) {
          if (middle.nation !== null && trail.country === 'GB') admin = middle.nation;
          else if (subdivision === null) {
            const found = middle.subdivisions.find((entry) => entry.country === trail.country);
            if (found !== undefined && !(middle.cityLike && cityPart !== null && places.indexOf(cityPart) === middles.indexOf(middle))) subdivision = found;
          }
        }
        if (subdivision !== null) admin = subdivision.code;
      }
      if (cityPart !== null) {
        city = cityPart;
        const placed = placeCity(city, countryCode, subdivision, index);
        cityId = placed.cityId;
        // The part is the country itself (`Nederland, Gelderland, Nederland`): no city, unless the index has a city of that very name in that country (`Singapore, Singapore`).
        if (cityId === null && readTrailing(cityPart).country === trail.country) city = null;
      } else if (adminPart !== null && admin === null) {
        const found = readTrailing(adminPart).subdivisions.find((entry) => entry.country === trail.country);
        if (found !== undefined) admin = found.code;
      }
    } else if (cityPart !== null) {
      city = cityPart;
      if (!collisionUnresolved) {
        const placed = placeCity(city, null, null, index);
        cityId = placed.cityId;
        countryCode = placed.country;
      }
    } else if (adminPart !== null) {
      // No city, no trailing country: the first admin word still says where (`Ontario, Toronto-less`): its subdivision gives the country and the code.
      const found = readTrailing(adminPart).subdivisions[0];
      if (found !== undefined) {
        countryCode = found.country;
        admin = found.code;
      }
    }
  }

  // A country written next to the mode word in the same part (`Remote in Canada`) is the country of the entry when no place part gave one.
  if (countryCode === null && scan.country !== null && city === null) {
    countryCode = scan.country;
    statedCountry = scan.country;
  }
  const regions: RemoteRegion[] = remote ? [...scan.regions] : [];
  const countries: string[] = [];
  if (remote) {
    for (const country of scan.countries) if (!countries.includes(country)) countries.push(country);
    if (statedCountry !== null && !countries.includes(statedCountry)) countries.push(statedCountry);
  }
  return {
    raw,
    city,
    cityId,
    countryCode,
    admin,
    remote,
    workMode,
    remoteRegions: regions,
    remoteCountries: countries,
  };
}

export interface ParsedLocations {
  readonly locations: ParsedLocation[];
  readonly rules: string[];
}

/** Parses the entries of a posting (see `locationEntries` in `workMode.ts`): every sub-location of every string entry, in feed order. Non-string entries are skipped. */
export function parseLocations(entries: readonly unknown[], index: PlaceIndex | undefined, options?: LocationParseInput): ParsedLocations {
  const locations: ParsedLocation[] = [];
  const rules: string[] = [];
  let seen = 0;
  for (const entry of entries.slice(0, MAX_ENTRIES)) {
    if (typeof entry !== 'string' || entry.trim() === '') continue;
    if (entry.length > MAX_TEXT_CHARS) {
      locations.push({ ...BLANK, raw: entry });
      rules.push('limit.location.length');
      continue;
    }
    for (const sub of splitSubLocations(entry)) {
      if (seen >= MAX_SUBLOCATIONS) {
        rules.push('limit.locations');
        return { locations, rules };
      }
      const listed = parseStatePrefixedList(sub, index) ?? parseCountryList(sub);
      if (listed !== null) {
        for (const location of listed) {
          if (seen >= MAX_SUBLOCATIONS) {
            rules.push('limit.locations');
            return { locations, rules };
          }
          seen += 1;
          locations.push(location);
        }
        continue;
      }
      seen += 1;
      locations.push(parseSubLocation(sub, index, options));
    }
  }
  if (entries.length > MAX_ENTRIES) rules.push('limit.locations');
  return { locations, rules };
}
