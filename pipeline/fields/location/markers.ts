/**
 * Work-mode, region and country MARKERS in a text (row D10b), read WITHOUT the place index: a title segment and a location part are analysed by the same
 * `scanPart`, so `Product Designer (Remote - UK)` and the location `Remote - UK` mean the same thing.
 *
 * A PART is a segment of `splitSegments` (a bracket group, or text between separators). `scanPart` reads it greedily: the work-mode phrases of
 * `workModeData.ts` first (anywhere in the part), then what is left, with the filler words at its edges removed, must be EXACTLY one region phrase, one
 * group of countries (`DACH`) or one country. When anything else is left over (`Remote Sensing`, `Remote Berlin`) the part is a PLACE and carries NO mode:
 * a mode word beside an unknown word is not a marker. `pure` says the whole part was consumed.
 *
 * Total and linear: it reads at most `MAX_TEXT_CHARS` characters and only `Map` and `Set` tables (an input such as `__proto__` is an ordinary miss).
 */
import { MAX_TEXT_CHARS, phraseKey, splitSegments, wordsOf } from '../normalise.ts';
import { FILLER_WORDS, HEADQUARTERS_PHRASES, HEADQUARTERS_TRAILING_WORDS, MODE_PHRASES, NON_PLACE_PHRASES, QUALIFIER_WORDS, REMOTE_IMPLIES_WORLDWIDE, TIME_ZONE_REST_WORDS, TIME_ZONE_WORDS, WORLDWIDE_QUALIFIERS, WORLDWIDE_WORDS } from '../workModeData.ts';
import type { RemoteRegion, WorkMode } from '../types.ts';
import { countryOfCode, countryOfName } from './countryTable.ts';
import { MULTI_COUNTRY_PHRASES, REGION_PHRASES } from './regions.ts';

interface ModePhrase {
  readonly tokens: readonly string[];
  readonly mode: WorkMode;
  readonly key: string;
}

const MODE_INDEX = new Map<string, ModePhrase[]>();
for (const mode of ['remote', 'hybrid', 'onsite'] as const) {
  for (const phrase of MODE_PHRASES[mode]) {
    const tokens = wordsOf(phrase);
    if (tokens.length === 0) continue;
    const list = MODE_INDEX.get(tokens[0]) ?? [];
    list.push({ tokens, mode, key: tokens.join(' ') });
    MODE_INDEX.set(tokens[0], list);
  }
}
for (const list of MODE_INDEX.values()) list.sort((a, b) => b.tokens.length - a.tokens.length);

const WORLDWIDE_KEYS = new Set(REMOTE_IMPLIES_WORLDWIDE.map(phraseKey));
const FILLERS = new Set(FILLER_WORDS.map(phraseKey));
const HEADQUARTERS = new Set(HEADQUARTERS_PHRASES.map(phraseKey));
const NON_PLACE = new Set(NON_PLACE_PHRASES.map(phraseKey));
const TIME_ZONES = TIME_ZONE_WORDS.map(phraseKey);
const TIME_ZONE_REST = new Set(TIME_ZONE_REST_WORDS.map(phraseKey));
const QUALIFIERS = new Set(QUALIFIER_WORDS.map(phraseKey));
const WORLDWIDE_QUALIFIER_SET = new Set(WORLDWIDE_QUALIFIERS.map(phraseKey));
const WORLDWIDE_WORD_SET = new Set(WORLDWIDE_WORDS.map(phraseKey));
const HEADQUARTERS_TRAILING = new Set(HEADQUARTERS_TRAILING_WORDS.map(phraseKey));

const REGION_BY_KEY = new Map<string, RemoteRegion>();
for (const region of Object.keys(REGION_PHRASES) as RemoteRegion[]) {
  for (const phrase of REGION_PHRASES[region]) {
    const key = phraseKey(phrase);
    if (key !== '' && !REGION_BY_KEY.has(key)) REGION_BY_KEY.set(key, region);
  }
}
const MULTI_BY_KEY = new Map<string, readonly string[]>();
for (const phrase of Object.keys(MULTI_COUNTRY_PHRASES)) MULTI_BY_KEY.set(phraseKey(phrase), MULTI_COUNTRY_PHRASES[phrase]);

/** What `scanPart` found in one part. */
export interface PartScan {
  /** `true` when the whole part was consumed by modes, fillers, a region, a group of countries or one country. */
  readonly pure: boolean;
  /** The distinct modes, in order of appearance. More than one is a conflict. */
  readonly modes: readonly WorkMode[];
  /** The regions named (`Remote - EMEA`), plus `worldwide` for `Anywhere`. */
  readonly regions: readonly RemoteRegion[];
  /** The countries named: the members of a group (`DACH`) or the one country. */
  readonly countries: readonly string[];
  /** The ISO code when the rest of the part was exactly one country (not a group), else null. */
  readonly country: string | null;
}

const IMPURE: PartScan = Object.freeze({ pure: false, modes: Object.freeze([]), regions: Object.freeze([]), countries: Object.freeze([]), country: null });

/** Reads one part. See the header: a mode beside an unknown word makes the part impure and mode-less. */
export function scanPart(part: string): PartScan {
  if (typeof part !== 'string' || part.length > MAX_TEXT_CHARS) return IMPURE;
  const words = part.trim().split(/\s+/u).filter((word) => word !== '');
  const tokens: { tok: string; word: number }[] = [];
  words.forEach((word, index) => {
    for (const tok of wordsOf(word)) tokens.push({ tok, word: index });
  });
  if (tokens.length === 0) return IMPURE;

  const consumed: boolean[] = tokens.map(() => false);
  const modes: WorkMode[] = [];
  const regions: RemoteRegion[] = [];
  let at = 0;
  while (at < tokens.length) {
    const candidates = MODE_INDEX.get(tokens[at].tok);
    let matched: ModePhrase | null = null;
    if (candidates !== undefined) {
      for (const candidate of candidates) {
        if (at + candidate.tokens.length > tokens.length) continue;
        let same = true;
        for (let offset = 0; offset < candidate.tokens.length; offset += 1) {
          if (tokens[at + offset].tok !== candidate.tokens[offset]) {
            same = false;
            break;
          }
        }
        if (same) {
          matched = candidate;
          break;
        }
      }
    }
    if (matched === null) {
      at += 1;
      continue;
    }
    for (let offset = 0; offset < matched.tokens.length; offset += 1) consumed[at + offset] = true;
    if (!modes.includes(matched.mode)) modes.push(matched.mode);
    const following = tokens[at + matched.tokens.length]?.tok;
    if (WORLDWIDE_KEYS.has(matched.key) && !regions.includes('worldwide') && !(following !== undefined && WORLDWIDE_QUALIFIER_SET.has(following))) regions.push('worldwide');
    at += matched.tokens.length;
  }

  let rest = tokens.filter((_, index) => !consumed[index]);
  // `Worldwide in Europe`: a whole-world word followed by a qualifier and a place says the place only.
  let narrowed = false;
  rest = rest.filter((entry, position) => {
    const next = rest[position + 1];
    if (WORLDWIDE_WORD_SET.has(entry.tok) && next !== undefined && WORLDWIDE_QUALIFIER_SET.has(next.tok) && position + 2 < rest.length) {
      narrowed = true;
      return false;
    }
    return true;
  });
  if (modes.length > 0 || narrowed) {
    let start = 0;
    let end = rest.length;
    while (start < end && FILLERS.has(rest[start].tok)) start += 1;
    while (end > start && FILLERS.has(rest[end - 1].tok)) end -= 1;
    rest = rest.slice(start, end);
  }
  // `US only`: a closing qualifier is not part of the region or the country.
  if (rest.length >= 2 && QUALIFIERS.has(rest[rest.length - 1].tok)) rest = rest.slice(0, -1);
  if (rest.length === 0) {
    return modes.length > 0 ? { pure: true, modes, regions, countries: [], country: null } : IMPURE;
  }

  const key = rest.map((entry) => entry.tok).join(' ');
  const region = REGION_BY_KEY.get(key);
  if (region !== undefined) return { pure: true, modes, regions: regions.includes(region) ? regions : [...regions, region], countries: [], country: null };
  const group = MULTI_BY_KEY.get(key);
  if (group !== undefined) return { pure: true, modes, regions, countries: [...group], country: null };
  const wordIndexes = [...new Set(rest.map((entry) => entry.word))];
  const written = wordIndexes.length === 1 ? words[wordIndexes[0]] : '';
  const country = (/^[A-Z]{2,3}$/u.test(written) ? countryOfCode(written) : null) ?? countryOfName(key);
  if (country !== null) return { pure: true, modes, regions, countries: [country], country };
  // A list of countries (`US or Canada`, `US/Canada`, `UK & Ireland`): every item must be a country, so `Santiago or Chile` is not one.
  const items = wordIndexes
    .map((index) => words[index])
    .join(' ')
    .split(LIST_SEPARATOR)
    .map((item) => item.trim())
    .filter((item) => item !== '');
  if (items.length >= 2) {
    const found: string[] = [];
    for (const item of items) {
      const code = (/^[A-Z]{2,3}$/u.test(item) ? countryOfCode(item) : null) ?? countryOfName(phraseKey(item));
      if (code === null) return IMPURE;
      if (!found.includes(code)) found.push(code);
    }
    return { pure: true, modes, regions, countries: found, country: null };
  }
  return IMPURE;
}

/** What joins the countries of a list: a slash, an ampersand or a conjunction of the nine languages. */
const LIST_SEPARATOR = /\s*[/&]\s*|\s+(?:and|or|und|oder|et|ou|y|o|e|en|i|och|eller|oraz|lub)\s+/iu;

/**
 * A leading mode phrase followed by a connector (`Hybrid in Bangalore`): the mode phrase is the work mode and the text after the
 * connector is still a place. A mode beside an unknown word with no connector (`Remote Sensing`, `Remote Berlin`) stays a place.
 */
function leadingModePrefix(text: string): { readonly mode: WorkMode; readonly rest: string } | null {
  const matches = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
  if (matches.length < 3) return null;
  const tokens: { readonly tok: string; readonly start: number }[] = [];
  for (const match of matches) {
    const start = match.index ?? 0;
    for (const tok of wordsOf(match[0])) tokens.push({ tok, start });
  }
  if (tokens.length < 3 || text.slice(0, tokens[0]?.start ?? 0).trim() !== '') return null;
  const candidates = MODE_INDEX.get(tokens[0]?.tok ?? '');
  if (candidates === undefined) return null;
  for (const candidate of candidates) {
    if (tokens.length <= candidate.tokens.length + 1) continue;
    let same = true;
    for (let offset = 0; offset < candidate.tokens.length; offset += 1) {
      if (tokens[offset]?.tok !== candidate.tokens[offset]) {
        same = false;
        break;
      }
    }
    if (!same) continue;
    let at = candidate.tokens.length;
    if (!FILLERS.has(tokens[at]?.tok ?? '')) continue;
    while (at < tokens.length && FILLERS.has(tokens[at]?.tok ?? '')) at += 1;
    if (at >= tokens.length) continue;
    const rest = text.slice(tokens[at]?.start ?? 0).trim();
    if (rest !== '') return { mode: candidate.mode, rest };
  }
  return null;
}

/** A place text without a closing qualifier (`US only` is `US`): only when it has more than one word. */
export function stripQualifier(text: string): string {
  const words = text.trim().split(/\s+/u);
  if (words.length >= 2 && QUALIFIERS.has(phraseKey(words[words.length - 1]))) return words.slice(0, -1).join(' ');
  return text;
}

/** `true` when the folded part is a headquarters marker (`HQ`, `Primary`). */
export function isHeadquartersPart(part: string): boolean {
  return HEADQUARTERS.has(phraseKey(part));
}

/** `true` when the folded part names no place (`Multiple Locations`, `N/A`). */
export function isNonPlacePart(part: string): boolean {
  const key = phraseKey(part);
  if (NON_PLACE.has(key) || NON_PLACE.has(part.trim().toLowerCase())) return true;
  return TIME_ZONES.some((zone) => {
    if (key === zone) return true;
    if (!key.startsWith(`${zone} `)) return false;
    // A zone word followed by digits and zone words only (`CET +/- 2`); `West Palm Beach` is a place.
    return key.slice(zone.length + 1).split(' ').every((token) => /^[0-9]+$/u.test(token) || TIME_ZONE_REST.has(token) || TIME_ZONES.includes(token));
  });
}

/** The sub-locations of one stored location entry: cut at `•`, `|`, `;` and line breaks (Greenhouse puts several places in one string), trimmed, blanks dropped. */
export function splitSubLocations(entry: string): string[] {
  if (typeof entry !== 'string' || entry.length > MAX_TEXT_CHARS) return [];
  return entry
    .split(/[•|;\n\r]/u)
    .map((piece) => piece.trim())
    .filter((piece) => piece !== '');
}

/** What the markers of one sub-location say, WITHOUT the place index. */
export interface SubScan {
  readonly raw: string;
  /** A headquarters marker was removed. */
  readonly headquarters: boolean;
  /** The mode flag of the entry: `remote` or `hybrid` when exactly one of them appears, else null (none, or the two together). */
  readonly mode: 'remote' | 'hybrid' | null;
  /** `remote` and `hybrid` both appear: a conflict. */
  readonly conflict: boolean;
  /** An on-site marker was removed (read as nothing). */
  readonly onsite: boolean;
  /** Regions named by the entry's own region parts and `Anywhere`. */
  readonly regions: readonly RemoteRegion[];
  /** Countries named by a group (`DACH`) or by a country written next to a mode word (`Remote Canada`). */
  readonly countries: readonly string[];
  /** The ONE country written next to a mode word in the same part (`Remote in Canada`), or null. */
  readonly country: string | null;
  /** The parts that are not markers, in order, as written (the place text, a country, an admin text). */
  readonly places: readonly string[];
  /** `true` when the sub-location is a non-place text (`Multiple Locations`). */
  readonly nonPlace: boolean;
}

/** Reads one sub-location part by part. */
export function scanSub(sub: string): SubScan {
  const raw = typeof sub === 'string' ? sub.trim() : '';
  if (raw === '' || raw.length > MAX_TEXT_CHARS) {
    return { raw, headquarters: false, mode: null, conflict: false, onsite: false, regions: [], countries: [], country: null, places: [], nonPlace: false };
  }
  let headquarters = false;
  let remote = false;
  let hybrid = false;
  let onsite = false;
  const regions: RemoteRegion[] = [];
  const countries: string[] = [];
  const places: string[] = [];
  let country: string | null = null;
  let nonPlace = false;
  // A bracket group may hold several parts itself (`Remote (Texas, USA)`, `Munich (Bavaria, Germany)`): they are read one by one.
  for (const segment of splitSegments(raw).flatMap((outer) => (outer.group ? splitSegments(outer.text) : [outer]))) {
    if (isHeadquartersPart(segment.text)) {
      headquarters = true;
      continue;
    }
    if (isNonPlacePart(segment.text)) {
      nonPlace = true;
      continue;
    }
    const scan = scanPart(segment.text);
    if (scan.pure && scan.modes.length > 0) {
      if (scan.modes.includes('remote')) remote = true;
      if (scan.modes.includes('hybrid')) hybrid = true;
      if (scan.modes.includes('onsite')) onsite = true;
      for (const region of scan.regions) if (!regions.includes(region)) regions.push(region);
      for (const code of scan.countries) if (!countries.includes(code)) countries.push(code);
      if (scan.country !== null) country = scan.country;
    } else if (scan.pure && scan.regions.length > 0 && scan.countries.length === 0) {
      for (const region of scan.regions) if (!regions.includes(region)) regions.push(region);
    } else if (scan.pure && scan.countries.length > 1) {
      for (const code of scan.countries) if (!countries.includes(code)) countries.push(code);
    } else {
      const prefix = leadingModePrefix(segment.text);
      if (prefix !== null) {
        if (prefix.mode === 'remote') remote = true;
        else if (prefix.mode === 'hybrid') hybrid = true;
        else onsite = true;
        places.push(stripQualifier(prefix.rest));
        continue;
      }
      const text = stripQualifier(segment.text);
      const words = text.split(/\s+/u);
      if (words.length >= 2 && HEADQUARTERS_TRAILING.has(phraseKey(words[words.length - 1]))) {
        headquarters = true;
        places.push(words.slice(0, -1).join(' '));
      } else places.push(text);
    }
  }
  // `Remote - US, Canada`: when the entry is remote and EVERY place part is a country, they are the countries the role allows, not a city and a country.
  if ((remote || hybrid) && places.length >= 2) {
    const codes = places.map((part) => scanPart(part)).map((scan) => (scan.pure && scan.modes.length === 0 && scan.regions.length === 0 ? scan.country : null));
    if (codes.every((code) => code !== null)) {
      for (const code of codes) if (code !== null && !countries.includes(code)) countries.push(code);
      places.length = 0;
    }
  }
  // Two DIFFERENT modes anywhere in the entry (`Remote/On-site`, `Hybrid/On-site`, `Remote` and `(Hybrid)`) are a conflict; a mode written twice (`Remote/Homeoffice`) is one mode.
  const conflict = [remote, hybrid, onsite].filter(Boolean).length > 1;
  return { raw, headquarters, mode: conflict ? null : remote ? 'remote' : hybrid ? 'hybrid' : null, conflict, onsite, regions, countries, country, places, nonPlace };
}
