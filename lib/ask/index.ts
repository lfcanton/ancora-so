/**
 * Pure Ask parser for the Ask field (row 9, AC-K22 rule 3).
 *
 * No React, no DOM, no Date and no mutable module state. All dictionary data
 * comes from the caller's AskContext, the filter model and the fixed terms
 * below. Ported from prototypes/a.html (DICT, STOP, norm, tokenize,
 * searchPhrase) to a pure, typed API.
 */

import {
  MULTI_FILTER_KEYS,
  REGIONS,
  addCountry,
  getLevelSection,
  setPosted,
  setRegion,
  setSalaryOnly,
  setValues,
  type FilterState,
  type NamedRegion,
  type PostedRange,
  type Region,
} from '../filters';

export const DICTIONARY_VERSION = '1';

/** A country from the current snapshot, with the region it belongs to. */
export interface AskCountry {
  readonly code: string;
  readonly name: string;
  readonly region: NamedRegion;
}

/**
 * Dictionary inputs from data. Cities must be the cities present in the
 * current snapshot only; companies, countries, industries and role labels come
 * from the same snapshot. Regions default to the fixed lib/filters list.
 */
export interface AskContext {
  readonly companies: readonly string[];
  readonly cities: readonly string[];
  readonly countries: readonly AskCountry[];
  readonly industries: readonly string[];
  readonly roles: Readonly<Record<string, string>>;
  readonly regions?: readonly NamedRegion[];
}

export type AddedProperty =
  | 'roles'
  | 'levels'
  | 'modes'
  | 'remoteFrom'
  | 'countries'
  | 'cities'
  | 'industries'
  | 'types'
  | 'region'
  | 'posted'
  | 'salaryOnly';

/** One recognised term. `label` is the announcement text ("Level Senior"). */
export interface AddedTerm {
  readonly property: AddedProperty;
  readonly value: string;
  readonly label: string;
}

export interface ParseOptions {
  readonly final: boolean;
  readonly context: AskContext;
  /** Current filters, including terms resolved on earlier keystrokes. */
  readonly state: FilterState;
}

/**
 * Result of a parse.
 *
 * There are two glue sources, and both match the text the visitor sees, not a
 * bug. Removing a chip glues its neighbours together in the visible field text
 * ("product germany design" gives Role Product design). On the live path,
 * dropping stop words after a recognised term is a second glue source: the
 * words around a dropped stop word become neighbours ("product in design uk"
 * gives Role Product design).
 */
export interface ParseResult {
  readonly state: FilterState;
  /** Terms that changed the state, in input order, without repeats. */
  readonly added: AddedTerm[];
  /**
   * Free-text query only, never including `pending`, in the casing and accents
   * as typed. Safe to render and filter titles with now (matching stays case-
   * and accent-insensitive). This is not the value to write back to the Ask
   * input: callers must set the input to `draft`. A non-final parse keeps one
   * trailing typed space on purpose (otherwise the visitor can never type the
   * next word).
   */
  readonly rest: string;
  /**
   * Text of the remaining unresolved tokens from the pending start on: a term
   * that could grow into a longer dictionary term, or a trailing word that
   * could still become one (rule 5). Built from the tokens still left after
   * resolved terms were removed (their raw text joined with single spaces,
   * plus one trailing space when the input ends in a space). Empty string when
   * nothing waits. Kept in the casing and accents as typed, and never included
   * in `rest`.
   */
  readonly pending: string;
  /**
   * Exact text the Ask input should show after this parse: `rest` plus a
   * single space plus `pending` when both exist, in the original casing and
   * accents. A non-final parse keeps one trailing typed space on purpose
   * ("ux "), because otherwise the visitor can never type the next word.
   * Callers must set the Ask input to `draft` after each parse and never
   * rewrite it from the normalised text.
   */
  readonly draft: string;
}

const STOP = new Set([
  'with',
  'in',
  'from',
  'and',
  'or',
  'for',
  'a',
  'an',
  'the',
  'roles',
  'role',
  'jobs',
  'job',
  'design',
  'designer',
  'designers',
  'position',
  'positions',
  'based',
  'at',
  'of',
  'posted',
  ',',
]);

/** Place cues kept in `rest` while a short last word may still form "us". */
const PLACE_CUES = new Set(['in', 'from', 'based', 'at']);

/** Country aliases from typed text to snapshot country codes. */
const COUNTRY_ALIASES: Readonly<Record<string, string>> = {
  uk: 'GB',
  usa: 'US',
  us: 'US',
};

/**
 * Known cities that are also ordinary English words (rule 7): they become a
 * city only with a place cue such as "in Reading".
 */
const ORDINARY_CITY_WORDS = new Set([
  'reading',
  'nice',
  'mobile',
  'bath',
  'orange',
  'normal',
  'split',
  'surprise',
  'hope',
  'union',
  'liberty',
  'independence',
  'harmony',
  'victory',
  'eagle',
  'university',
  'industry',
  'mission',
]);

const ROLE_LABELS: Readonly<Record<string, string>> = {
  product: 'Product design',
  uxui: 'UX/UI',
  interaction: 'Interaction',
  research: 'UX research',
  content: 'Content design / UX writing',
  systems: 'Design systems',
  service: 'Service design',
  ops: 'Design ops',
};

const ROLE_TERMS: ReadonlyArray<{
  readonly key: string;
  readonly terms: readonly string[];
}> = [
  {
    key: 'product',
    terms: ['product design', 'product designer', 'product designers'],
  },
  {
    key: 'uxui',
    terms: [
      'ux/ui',
      'ui/ux',
      'ux ui',
      'ui designer',
      'ui designers',
      'ux designer',
      'ux designers',
      'ui design',
    ],
  },
  {
    key: 'interaction',
    terms: ['interaction design', 'interaction designer', 'interaction designers'],
  },
  {
    key: 'research',
    terms: ['ux research', 'ux researcher', 'user research', 'researcher', 'research'],
  },
  {
    key: 'content',
    terms: [
      'content design',
      'content designer',
      'ux writing',
      'ux writer',
      'copywriter',
    ],
  },
  { key: 'systems', terms: ['design systems', 'design system'] },
  { key: 'service', terms: ['service design', 'service designer'] },
  { key: 'ops', terms: ['design ops', 'designops'] },
];

const MODE_LABELS: Readonly<Record<string, string>> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

const POSTED_LABELS: Readonly<Record<PostedRange, string>> = {
  '24h': '24 h',
  '3d': '3 d',
  '7d': '7 d',
  '30d': '30 d',
  any: 'Any',
};

function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

/** One typed token with its place in the raw input. */
interface Token {
  readonly norm: string;
  /** Raw text of the token, before normalisation. */
  readonly raw: string;
  readonly start: number;
  readonly end: number;
  /** Normalised token immediately before it in the original input. */
  readonly prevNorm: string | null;
  /** True for the last token of the original input. */
  isLast: boolean;
}

/**
 * Tokens of typed text: accent-insensitive, lower case, punctuation as commas,
 * each keeping its raw span so `pending` can be returned as typed.
 */
function inputTokens(input: string): Token[] {
  const tokens: Token[] = [];
  const pattern = /[,;.!?:()]+|[^\s,;.!?:()]+/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(input)) !== null) {
    const raw = match[0];
    const punctuation = /^[,;.!?:()]+$/.test(raw);
    const norm = punctuation ? ',' : normalizeText(raw);
    if (!norm) continue;
    tokens.push({
      norm,
      raw,
      start: match.index,
      end: match.index + raw.length,
      prevNorm: tokens.length > 0 ? tokens[tokens.length - 1].norm : null,
      isLast: false,
    });
  }
  const last = tokens[tokens.length - 1];
  if (last) last.isLast = true;
  return tokens;
}

/** Tokens of a dictionary term: underscores, slashes, hyphens and & are kept. */
function termTokens(term: string): string[] {
  const normalized = normalizeText(term).replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  return normalized.split(' ').filter(Boolean);
}

interface DictEntry {
  readonly tokens: readonly string[];
  readonly order: number;
  readonly apply: (state: FilterState) => FilterState;
  readonly term: AddedTerm;
  /** Optional context check on the matched input token (for the "us" alias). */
  readonly accept?: (token: Token) => boolean;
}

function addValue(
  state: FilterState,
  key: 'roles' | 'levels' | 'modes' | 'industries' | 'types',
  value: string,
): FilterState {
  return setValues(state, key, [...state[key], value]);
}

function addValues(
  state: FilterState,
  key: 'roles' | 'levels' | 'modes' | 'industries' | 'types',
  values: readonly string[],
): FilterState {
  return setValues(state, key, [...state[key], ...values]);
}

function addRemoteFrom(state: FilterState, value: string): FilterState {
  const withMode = setValues(state, 'modes', [...state.modes, 'remote']);
  return setValues(withMode, 'remoteFrom', [...withMode.remoteFrom, value]);
}

function buildDictionary(context: AskContext): DictEntry[] {
  const entries: DictEntry[] = [];
  let order = 0;

  const add = (
    phrases: readonly string[],
    term: AddedTerm,
    apply: (state: FilterState) => FilterState,
    accept?: (token: Token) => boolean,
  ): void => {
    for (const phrase of phrases) {
      const tokens = termTokens(phrase);
      if (tokens.length === 0) continue;
      entries.push({ tokens, order: order++, apply, term, accept });
    }
  };

  const icSection = getLevelSection('individual-contributor');
  const managementSection = getLevelSection('management');
  const levelTerms: ReadonlyArray<{
    readonly terms: readonly string[];
    readonly level: string;
    readonly label: string;
  }> = [
    { terms: ['junior', 'entry level', 'graduate'], level: 'Junior', label: 'Level Junior' },
    { terms: ['mid level', 'mid-level', 'mid'], level: 'Mid', label: 'Level Mid' },
    { terms: ['senior', 'sr'], level: 'Senior', label: 'Level Senior' },
    { terms: ['staff'], level: 'Staff', label: 'Level Staff' },
    { terms: ['principal'], level: 'Principal', label: 'Level Principal' },
    {
      terms: ['manager', 'design manager', 'design managers'],
      level: 'Manager',
      label: 'Level Manager',
    },
    { terms: ['head of design', 'head'], level: 'Head', label: 'Level Head' },
    {
      terms: ['director', 'vp'],
      level: 'Director+',
      label: 'Level Director+',
    },
  ];
  for (const entry of levelTerms) {
    add(
      entry.terms,
      { property: 'levels', value: entry.level, label: entry.label },
      (state) => addValue(state, 'levels', entry.level),
    );
  }
  add(
    ['individual contributor', 'ic'],
    {
      property: 'levels',
      value: icSection.label,
      label: `Level ${icSection.label}`,
    },
    (state) => addValues(state, 'levels', icSection.levels),
  );
  add(
    ['management', 'leadership'],
    {
      property: 'levels',
      value: managementSection.label,
      label: `Level ${managementSection.label}`,
    },
    (state) => addValues(state, 'levels', managementSection.levels),
  );

  for (const role of ROLE_TERMS) {
    const label = context.roles[role.key];
    if (!label) continue;
    add(
      role.terms,
      { property: 'roles', value: role.key, label: `Role ${label}` },
      (state) => addValue(state, 'roles', role.key),
    );
  }

  add(
    ['remote from anywhere', 'remote anywhere', 'fully remote anywhere'],
    {
      property: 'remoteFrom',
      value: 'Anywhere',
      label: 'Remote from Anywhere',
    },
    (state) => addRemoteFrom(state, 'Anywhere'),
  );

  const regions = context.regions ?? REGIONS;
  for (const region of regions) {
    add(
      [`remote from ${region}`, `remote in ${region}`],
      {
        property: 'remoteFrom',
        value: region,
        label: `Remote from ${region}`,
      },
      (state) => addRemoteFrom(state, region),
    );
  }

  const countryRegions: Record<string, Region> = {};
  for (const country of context.countries) {
    countryRegions[country.code] = country.region;
    add(
      [`remote from ${country.name}`],
      {
        property: 'remoteFrom',
        value: country.name,
        label: `Remote from ${country.name}`,
      },
      (state) => addRemoteFrom(state, country.name),
    );
    add(
      [country.name],
      {
        property: 'countries',
        value: country.code,
        label: `Country ${country.name}`,
      },
      (state) => addCountry(state, country.code, countryRegions, country.region),
    );
  }
  for (const [alias, code] of Object.entries(COUNTRY_ALIASES)) {
    const country = context.countries.find((item) => item.code === code);
    if (!country) continue;
    // "us" is also an English pronoun: accept it only typed as "US" or after
    // a place cue ("in us", "from us", "based in us"). "uk" and "usa" are safe.
    const accept =
      alias === 'us'
        ? (token: Token): boolean =>
            token.raw === 'US' ||
            token.prevNorm === 'in' ||
            token.prevNorm === 'from'
        : undefined;
    add(
      [alias],
      {
        property: 'countries',
        value: country.code,
        label: `Country ${country.name}`,
      },
      (state) => addCountry(state, country.code, countryRegions, country.region),
      accept,
    );
    add(
      [`remote from ${alias}`],
      {
        property: 'remoteFrom',
        value: country.name,
        label: `Remote from ${country.name}`,
      },
      (state) => addRemoteFrom(state, country.name),
    );
  }

  for (const city of context.cities) {
    const tokens = termTokens(city);
    if (tokens.length === 0) continue;
    const term: AddedTerm = {
      property: 'cities',
      value: city,
      label: `City ${city}`,
    };
    const apply = (state: FilterState): FilterState =>
      setValues(state, 'cities', [...state.cities, city]);
    if (ORDINARY_CITY_WORDS.has(tokens.join(' '))) {
      add([`in ${city}`], term, apply);
    } else {
      add([city], term, apply);
    }
  }

  for (const region of regions) {
    add(
      [region],
      { property: 'region', value: region, label: `Region ${region}` },
      (state) => setRegion(state, region, countryRegions),
    );
  }

  add(
    ['remote'],
    { property: 'modes', value: 'remote', label: 'Work mode Remote' },
    (state) => addValue(state, 'modes', 'remote'),
  );
  add(
    ['hybrid'],
    { property: 'modes', value: 'hybrid', label: 'Work mode Hybrid' },
    (state) => addValue(state, 'modes', 'hybrid'),
  );
  add(
    ['on-site', 'onsite', 'in office', 'office'],
    { property: 'modes', value: 'onsite', label: 'Work mode On-site' },
    (state) => addValue(state, 'modes', 'onsite'),
  );

  add(
    ['full-time', 'full time'],
    { property: 'types', value: 'Full-time', label: 'Type Full-time' },
    (state) => addValue(state, 'types', 'Full-time'),
  );
  add(
    ['part-time', 'part time'],
    { property: 'types', value: 'Part-time', label: 'Type Part-time' },
    (state) => addValue(state, 'types', 'Part-time'),
  );
  add(
    ['contract', 'freelance', 'contractor'],
    { property: 'types', value: 'Contract', label: 'Type Contract' },
    (state) => addValue(state, 'types', 'Contract'),
  );
  add(
    ['internship', 'intern'],
    { property: 'types', value: 'Internship', label: 'Type Internship' },
    (state) => addValue(state, 'types', 'Internship'),
  );

  add(
    ['with salary', 'salary published', 'with a salary', 'salary'],
    { property: 'salaryOnly', value: 'published', label: 'Salary published' },
    (state) => setSalaryOnly(state, true),
  );

  add(
    ['today', 'last 24 hours', '24h'],
    { property: 'posted', value: '24h', label: 'Posted last 24 h' },
    (state) => setPosted(state, '24h'),
  );
  add(
    ['last 3 days', '3d'],
    { property: 'posted', value: '3d', label: 'Posted last 3 d' },
    (state) => setPosted(state, '3d'),
  );
  add(
    ['this week', 'last 7 days', 'last week'],
    { property: 'posted', value: '7d', label: 'Posted last 7 d' },
    (state) => setPosted(state, '7d'),
  );
  add(
    ['this month', 'last 30 days'],
    { property: 'posted', value: '30d', label: 'Posted last 30 d' },
    (state) => setPosted(state, '30d'),
  );

  for (const industry of context.industries) {
    const parts = industry
      .split(/\s*&\s*/)
      .map((part) => part.trim())
      .filter(Boolean);
    const phrases = [industry, ...parts];
    add(
      phrases,
      {
        property: 'industries',
        value: industry,
        label: `Industry ${industry}`,
      },
      (state) => addValue(state, 'industries', industry),
    );
  }

  return entries.sort(
    (a, b) =>
      b.tokens.join(' ').length - a.tokens.join(' ').length || a.order - b.order,
  );
}

interface ProtectedTokens {
  readonly tokens: Token[];
  readonly placeholders: ReadonlyMap<string, string>;
}

function protectCompanies(
  tokens: Token[],
  companies: readonly string[],
): ProtectedTokens {
  const normalized = companies
    .map((name, index) => ({
      name,
      tokens: inputTokens(name).map((token) => token.norm),
      index,
    }))
    .filter((company) => company.tokens.length > 0)
    .sort(
      (a, b) =>
        b.tokens.join(' ').length - a.tokens.join(' ').length ||
        b.tokens.length - a.tokens.length ||
        a.index - b.index,
    );

  const placeholders = new Map<string, string>();
  let current = tokens;
  let placeholderCount = 0;

  for (const company of normalized) {
    let replaced = false;
    const placeholder = `__co${placeholderCount}__`;
    const next: Token[] = [];
    let index = 0;
    while (index < current.length) {
      if (matchesAt(current, index, company.tokens)) {
        const first = current[index];
        const last = current[index + company.tokens.length - 1];
        next.push({
          norm: placeholder,
          raw: placeholder,
          start: first.start,
          end: last.end,
          prevNorm: first.prevNorm,
          isLast: last.isLast,
        });
        index += company.tokens.length;
        replaced = true;
      } else {
        next.push(current[index]);
        index++;
      }
    }
    if (replaced) {
      placeholders.set(placeholder, company.name);
      placeholderCount++;
      current = next;
    }
  }

  return { tokens: current, placeholders };
}

function matchesAt(
  tokens: readonly { readonly norm: string }[],
  index: number,
  term: readonly string[],
): boolean {
  if (index + term.length > tokens.length) return false;
  for (let i = 0; i < term.length; i++) {
    if (tokens[index + i].norm !== term[i]) return false;
  }
  return true;
}

/**
 * Rule 5: a matched term waits while the tail so far could still grow into a
 * longer dictionary term, either by continuing its last word (no separator
 * typed yet) or by more words. A trailing space does not resolve a term that
 * can still grow; only an explicit separator (comma, etc.), `final: true`
 * (pause, Enter, blur) or a word that cannot grow resolves it.
 */
function canStillGrow(
  tokens: readonly Token[],
  index: number,
  entry: DictEntry,
  entries: readonly DictEntry[],
  endsOpen: boolean,
): boolean {
  const entryTokens = entry.tokens;
  const entryLength = entryTokens.length;
  const tail = tokens
    .slice(index + entryLength)
    .map((token) => token.norm);

  for (const candidate of entries) {
    const candidateTokens = candidate.tokens;
    if (candidateTokens.length < entryLength) continue;

    if (candidateTokens.length === entryLength) {
      // Same number of words: only a continuing last word (no separator yet).
      if (!endsOpen || tail.length > 0) continue;
      let prefixMatches = true;
      for (let i = 0; i < entryLength - 1; i++) {
        if (candidateTokens[i] !== entryTokens[i]) {
          prefixMatches = false;
          break;
        }
      }
      if (!prefixMatches) continue;
      const lastEntry = entryTokens[entryLength - 1];
      const lastCandidate = candidateTokens[entryLength - 1];
      if (
        lastCandidate.length > lastEntry.length &&
        lastCandidate.startsWith(lastEntry)
      ) {
        return true;
      }
      continue;
    }

    // More words: the candidate must start with the matched term exactly.
    let prefixMatches = true;
    for (let i = 0; i < entryLength; i++) {
      if (candidateTokens[i] !== entryTokens[i]) {
        prefixMatches = false;
        break;
      }
    }
    if (!prefixMatches) continue;

    const extra = candidateTokens.slice(entryLength);
    if (tail.length === 0) return true;
    if (tail.length > extra.length) continue;

    let tailMatches = true;
    for (let j = 0; j < tail.length; j++) {
      if (j < tail.length - 1) {
        if (tail[j] !== extra[j]) {
          tailMatches = false;
          break;
        }
      } else if (!extra[j].startsWith(tail[j])) {
        tailMatches = false;
        break;
      }
    }
    if (!tailMatches) continue;

    const exact =
      tail.length === extra.length &&
      tail.every((token, j) => token === extra[j]);
    if (exact) continue;
    return true;
  }
  return false;
}

/**
 * Rule 5: a trailing word of 3+ letters that is a prefix of a dictionary
 * term waits as `pending` instead of filtering titles. A multi-word suffix
 * that is a prefix of a longer term also waits, even when its last word is
 * only 1-2 letters typed so far ("with s" waits for "with salary", "in b"
 * waits for "in berlin"): dropping the earlier word would lose the phrase.
 */
function findPendingSuffix(
  tokens: readonly Token[],
  entries: readonly DictEntry[],
): number | null {
  for (let start = 0; start < tokens.length; start++) {
    const suffix = tokens.slice(start);
    const last = suffix[suffix.length - 1].norm;
    if (last === ',') continue;
    if (suffix.length === 1 && last.length < 3) continue;

    for (const entry of entries) {
      const tokensForTerm = entry.tokens;
      if (tokensForTerm.length < suffix.length) continue;

      let matches = true;
      for (let i = 0; i < suffix.length; i++) {
        const token = suffix[i].norm;
        if (i < suffix.length - 1) {
          if (tokensForTerm[i] !== token) {
            matches = false;
            break;
          }
        } else if (!tokensForTerm[i].startsWith(token)) {
          matches = false;
          break;
        }
      }
      if (!matches) continue;

      const exact =
        tokensForTerm.length === suffix.length &&
        suffix.every((item, i) => item.norm === tokensForTerm[i]);
      if (exact) continue;
      return start;
    }
  }
  return null;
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

const MULTI_KEYS = [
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

function sameArray(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function statesEqual(a: FilterState, b: FilterState): boolean {
  if (
    a.region !== b.region ||
    a.posted !== b.posted ||
    a.salaryOnly !== b.salaryOnly
  ) {
    return false;
  }
  for (const key of MULTI_KEYS) {
    if (!sameArray(a[key], b[key])) return false;
  }
  return true;
}

/**
 * A term is announced only when its effect is still present in the final
 * state relative to the initial state (announcements must be true).
 */
function termChangedNetState(
  term: AddedTerm,
  initial: FilterState,
  finalState: FilterState,
): boolean {
  switch (term.property) {
    case 'countries':
      return (
        finalState.countries.includes(term.value) &&
        !initial.countries.includes(term.value)
      );
    case 'region':
      return finalState.region === term.value && initial.region !== term.value;
    case 'posted':
      return finalState.posted === term.value && initial.posted !== term.value;
    case 'salaryOnly':
      return finalState.salaryOnly && !initial.salaryOnly;
    default:
      return true;
  }
}

/**
 * Parse typed text against the fixed dictionary (AC-K22 R3).
 *
 * Pure and deterministic: the same input, options and state give the same
 * result every time, and the input state is never mutated.
 *
 * There are two glue sources, and both match the text the visitor sees, not a
 * bug. Removing a chip glues its neighbours together in the visible field text
 * ("product germany design" gives Role Product design). On the live path,
 * dropping stop words after a recognised term is a second glue source: the
 * words around a dropped stop word become neighbours ("product in design uk"
 * gives Role Product design).
 */
export function parse(input: string, options: ParseOptions): ParseResult {
  const { final, context, state } = options;
  const entries = buildDictionary(context);
  const endsOpen = !final && !/[\s,;.!?:()]$/.test(input);
  const protectedTokens = protectCompanies(inputTokens(input), context.companies);
  const tokens = [...protectedTokens.tokens];
  const placeholders = protectedTokens.placeholders;

  let nextState = cloneState(state);
  const candidates: AddedTerm[] = [];
  let pendingStart: number | null = null;
  let recognised = false;

  let index = 0;
  while (index < tokens.length) {
    let matched: DictEntry | undefined;
    for (const entry of entries) {
      if (
        matchesAt(tokens, index, entry.tokens) &&
        (!entry.accept || entry.accept(tokens[index]))
      ) {
        matched = entry;
        break;
      }
    }
    if (!matched) {
      index++;
      continue;
    }
    if (
      !final &&
      canStillGrow(tokens, index, matched, entries, endsOpen)
    ) {
      pendingStart = index;
      break;
    }
    recognised = true;
    const before = nextState;
    nextState = matched.apply(nextState);
    if (!statesEqual(before, nextState)) {
      candidates.push(matched.term);
    }
    tokens.splice(index, matched.tokens.length);
  }

  if (!final && pendingStart === null) {
    const suffixStart = findPendingSuffix(tokens, entries);
    if (suffixStart !== null) {
      pendingStart = suffixStart;
    }
  }

  const seen = new Set<string>();
  const added: AddedTerm[] = [];
  for (const term of candidates) {
    const key = `${term.property}\u0000${term.value}`;
    if (seen.has(key)) continue;
    if (!termChangedNetState(term, state, nextState)) continue;
    seen.add(key);
    added.push(term);
  }

  const stateHasTerm =
    state.posted !== 'any' ||
    state.salaryOnly ||
    MULTI_KEYS.some((key) => state[key].length > 0);
  const hasRecognisedTerm = recognised || stateHasTerm;

  const restSource =
    pendingStart !== null ? tokens.slice(0, pendingStart) : tokens;
  let restTokens: Token[];
  if (hasRecognisedTerm) {
    restTokens = restSource.filter((token, index) => {
      if (token.norm === ',') return false;
      if (!STOP.has(token.norm)) return true;
      if (!final && token.isLast) return true;
      if (!final && PLACE_CUES.has(token.norm)) {
        const next = tokens[index + 1];
        if (
          next &&
          next.isLast &&
          next.norm !== ',' &&
          next.norm.length >= 1 &&
          next.norm.length <= 2
        ) {
          return true;
        }
      }
      return false;
    });
  } else {
    restTokens = restSource.filter((token) => token.norm !== ',');
  }

  const rest = restTokens
    .map((token) => placeholders.get(token.norm) ?? token.raw)
    .join(' ');
  const pendingTokens =
    pendingStart !== null ? tokens.slice(pendingStart) : [];
  const pendingText = pendingTokens
    .map((token) => placeholders.get(token.norm) ?? token.raw)
    .join(' ');
  let pending = '';
  if (pendingTokens.length > 0) {
    pending = pendingText;
    if (!final && /\s$/.test(input)) pending = `${pendingText} `;
  }
  const restWithTrailing =
    !final && rest && pending === '' && /[\s,;.!?:()]$/.test(input)
      ? `${rest} `
      : rest;
  const draft =
    restWithTrailing && pending
      ? /\s$/.test(restWithTrailing)
        ? `${restWithTrailing}${pending}`
        : `${restWithTrailing} ${pending}`
      : `${restWithTrailing}${pending}`;

  return {
    state: nextState,
    added,
    rest: restWithTrailing,
    pending,
    draft,
  };
}

function countryDisplayName(
  code: string,
  display: Intl.DisplayNames | null,
): string {
  if (!display) return code;
  try {
    return display.of(code) ?? code;
  } catch {
    return code;
  }
}

/**
 * The AlertCard's search in words (AC-K17): every active filter and the query,
 * in a readable phrase. Ported from prototypes/a.html searchPhrase.
 */
export function searchPhrase(state: FilterState, q: string): string {
  const levels = state.levels;
  const roles = state.roles.map((role) => ROLE_LABELS[role] ?? role);
  const modes = state.modes
    .filter((mode) => state.remoteFrom.length === 0 || mode !== 'remote')
    .map((mode) => MODE_LABELS[mode] ?? '')
    .filter((mode) => mode.length > 0);

  let display: Intl.DisplayNames | null = null;
  if (state.countries.length > 0) {
    try {
      display = new Intl.DisplayNames(['en'], { type: 'region' });
    } catch {
      display = null;
    }
  }
  const countries = state.countries.length
    ? state.countries
        .map((code) => countryDisplayName(code, display))
        .join(' or ')
    : '';

  const bits: string[] = [];
  if (levels.length > 0) {
    bits.push(levels.length > 2 ? `${levels.length} levels` : levels.join(' or '));
  }
  bits.push(
    roles.length > 0
      ? roles.length > 2
        ? `${roles.length} kinds of design`
        : roles
            .join(' or ')
            .toLowerCase()
            .replace(/\bux\b/g, 'UX')
            .replace(/\bui\b/g, 'UI')
      : 'design',
  );

  let phrase = `${bits.join(' ')} roles`;
  if (modes.length > 0) {
    phrase += `, ${modes.join(' or ').toLowerCase()}`;
  }
  if (state.remoteFrom.length > 0) {
    phrase += `, remote from ${state.remoteFrom.join(' or ')}`;
  }
  if (countries) {
    phrase += ` in ${countries}`;
  } else if (state.remoteFrom.length === 0 && state.region !== 'all') {
    phrase += ` in ${state.region}`;
  }
  if (state.cities.length > 0) {
    phrase += ` (${state.cities.join(', ')})`;
  }
  if (state.industries.length > 0) {
    phrase += `, ${state.industries.join(' or ')} companies`;
  }
  if (state.types.length > 0) {
    phrase += `, ${state.types.join(' or ').toLowerCase()}`;
  }
  if (state.salaryOnly) {
    phrase += ', with a published salary';
  }
  if (state.posted !== 'any') {
    phrase += `, posted in the last ${POSTED_LABELS[state.posted]}`;
  }
  if (state.sources.length > 0) {
    phrase += `, from ${state.sources.join(' or ')}`;
  }
  const query = q.trim();
  if (query) {
    phrase += `, matching “${query}”`;
  }
  return phrase.charAt(0).toUpperCase() + phrase.slice(1);
}

/**
 * Canonical key of a search for per-search alert state (AC-K17): stable under
 * ordering of filter values and case/accents/whitespace of the query.
 */
export function searchKey(state: FilterState, q: string): string {
  const values = MULTI_FILTER_KEYS.map((key) => [...state[key]].sort());
  return JSON.stringify([
    values,
    state.region,
    state.posted,
    state.salaryOnly,
    normalizeText(q.trim()),
  ]);
}
