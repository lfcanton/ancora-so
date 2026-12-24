/**
 * Lookups over `countries.ts` (row D10b). The tables are built once, with `Map`s (never an object keyed by input text: `__proto__` and
 * `constructor` are ordinary misses). No policy lives here: which reading wins when a text is also a state or a city is `parse.ts`.
 */
import { phraseKey } from '../normalise.ts';
import { AMBIGUOUS_COUNTRY_NAMES, COUNTRY_ROWS } from './countries.ts';

interface CountryEntry {
  readonly alpha2: string;
  readonly alpha3: string;
  readonly name: string;
}

const ENTRIES: CountryEntry[] = [];
const BY_ALPHA2 = new Map<string, CountryEntry>();
const BY_ALPHA3 = new Map<string, CountryEntry>();
const BY_NAME = new Map<string, string>();

for (const row of COUNTRY_ROWS) {
  const [alpha2, alpha3, name, aliases] = row.split('|');
  const entry: CountryEntry = { alpha2, alpha3, name };
  ENTRIES.push(entry);
  BY_ALPHA2.set(alpha2, entry);
  BY_ALPHA3.set(alpha3, entry);
  for (const text of [name, ...(aliases === undefined ? [] : aliases.split(';'))]) {
    const key = phraseKey(text);
    if (key !== '' && !BY_NAME.has(key)) BY_NAME.set(key, alpha2);
  }
}

/** Every alpha-2 code of the table, in table order. */
export function countryCodes(): string[] {
  return ENTRIES.map((entry) => entry.alpha2);
}

/** The English name of an alpha-2 code, or `null`. */
export function countryName(code: string): string | null {
  return BY_ALPHA2.get(code)?.name ?? null;
}

/** `true` for an alpha-2 code of the table (capitals only). */
export function isCountryCode(code: string): boolean {
  return BY_ALPHA2.has(code);
}

/** The alpha-2 code of a country written as an alpha-2 or alpha-3 code in CAPITALS (`DE`, `DEU`), or `null`. A lower-case code is a word, not a country. */
export function countryOfCode(text: string): string | null {
  return BY_ALPHA2.get(text)?.alpha2 ?? BY_ALPHA3.get(text)?.alpha2 ?? null;
}

/** The alpha-2 code of a country written as a name or an alias in any case (`Deutschland`, `uk`, `U.S.`), or `null`. `phrase` is a `phraseKey`. */
export function countryOfName(phrase: string): string | null {
  return BY_NAME.get(phrase) ?? null;
}

/** Every folded phrase key of the name table with its country (the audit of the tests reads it). */
export function countryNameKeys(): [string, string][] {
  return [...BY_NAME];
}

/** Every folded phrase key a row defines (including the ones another row already owns), the audit of duplicates. */
export function countryRowKeys(): [string, string][] {
  const out: [string, string][] = [];
  for (const row of COUNTRY_ROWS) {
    const [alpha2, , name, aliases] = row.split('|');
    for (const text of [name, ...(aliases === undefined ? [] : aliases.split(';'))]) {
      const key = phraseKey(text);
      if (key !== '') out.push([key, alpha2]);
    }
  }
  return out;
}

const AMBIGUOUS = new Map<string, readonly string[]>(Object.entries(AMBIGUOUS_COUNTRY_NAMES).map(([name, codes]) => [phraseKey(name), codes]));

/** The countries an AMBIGUOUS name (`Congo`, `Korea`, `Macedonia`, `Holland`) may mean, or an empty list. `phrase` is a `phraseKey`. */
export function ambiguousCountriesOf(phrase: string): readonly string[] {
  return AMBIGUOUS.get(phrase) ?? [];
}
