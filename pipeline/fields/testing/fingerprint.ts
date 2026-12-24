/**
 * The BEHAVIOUR FINGERPRINT of the field rules (row D10b): the serialised output of `classifyFields` over ONE pinned corpus. The version guard hashes it together with the rule
 * tables, the source hash and the place file, so a change that moves a result without touching a table (a normalisation step, a precedence, the location parser) still changes the
 * digest and needs a new `FIELD_RULES_VERSION`.
 *
 * The corpus is data: the case tables of `cases.ts` and `locationCases.ts`, the real sample records of `realSamples.ts` (inlined, so nothing here reads `docs/`), and a GENERATED set
 * from the policy words of every table (each seniority phrase, work-mode phrase, employment word, country name, state code, region phrase, currency ...), so a word added to or
 * removed from a table moves a result even when no pinned case names it.
 */
import { classifyFields } from '../classify.ts';
import { CURRENCY_CODES } from '../currencies.ts';
import { EMPLOYMENT_ROWS } from '../employmentData.ts';
import { INTERNSHIP_INERT, INTERNSHIP_ROWS } from '../internshipData.ts';
import { COUNTRY_ROWS } from '../location/countries.ts';
import { REGION_PHRASES, MULTI_COUNTRY_PHRASES } from '../location/regions.ts';
import { CANADA_PROVINCE_ROWS, US_STATE_ROWS } from '../location/subdivisions.ts';
import type { PlaceIndex } from '../places/index.ts';
import { DISCIPLINE_PHRASES } from '../disciplines.ts';
import { AMBIGUOUS_COUNTRY_NAMES } from '../location/countries.ts';
import { CITY_STATE_NAMES, DE_STATE_ROWS } from '../location/subdivisions.ts';
import { INERT_ROWS, LEVEL_ROWS, MANAGER_WORDS, NON_PEOPLE_MANAGER_HEADS, PEOPLE_MANAGER_PHRASES, RANK_ROWS, ROLE_NOUNS, ROMAN_ROWS } from '../seniorityData.ts';
import type { FieldInput } from '../types.ts';
import { FILLER_WORDS, HEADQUARTERS_PHRASES, MODE_PHRASES, NON_PLACE_PHRASES, STRUCTURED_ROWS } from '../workModeData.ts';
import {
  EMPLOYMENT_CASES,
  EMPLOYMENT_LANGUAGE_CASES,
  LANGUAGES,
  LOCATION_LANGUAGE_CASES,
  NORMALISATION_CASES,
  SALARY_CASES,
  SENIORITY_LANGUAGE_CASES,
  SENIORITY_PRECEDENCE_CASES,
  SENIORITY_TRAPS,
  WORK_MODE_CASES,
  WORK_MODE_LANGUAGE_CASES,
} from './cases.ts';
import { FIX_INTERNSHIP_CASES, FIX_LOCATION_CASES, FIX_MANAGER_CASES, FIX_NUMERAL_CASES, FIX_RANK_CASES, FIX_WORK_MODE_CASES } from './fixCases.ts';
import { LOCATION_CASES, REGION_REFUSED, REGION_SPOT_CASES, REMOTE_CASES } from './locationCases.ts';
import { REAL_SAMPLES } from './realSamples.ts';

const EMPTY: FieldInput = { titleRaw: '', locationRaw: null, locationsRaw: [], workplaceRaw: null, employmentTypeRaw: null, salary: null };
const input = (patch: Partial<FieldInput>): FieldInput => ({ ...EMPTY, ...patch });
const SALARY_OK = { min: 1, max: 2, currency: 'EUR', period: 'year' } as const;

/** Every input of the PINNED case tables, in a fixed order. */
export function caseInputs(): FieldInput[] {
  const all: FieldInput[] = [];
  for (const language of LANGUAGES) {
    for (const [title] of SENIORITY_LANGUAGE_CASES[language].yes) all.push(input({ titleRaw: title }));
    for (const [title] of SENIORITY_LANGUAGE_CASES[language].no) all.push(input({ titleRaw: title }));
    for (const [title] of WORK_MODE_LANGUAGE_CASES[language].yes) all.push(input({ titleRaw: title }));
    for (const title of WORK_MODE_LANGUAGE_CASES[language].no) all.push(input({ titleRaw: title }));
    for (const [raw, title] of [...EMPLOYMENT_LANGUAGE_CASES[language].yes, ...EMPLOYMENT_LANGUAGE_CASES[language].no]) all.push(input({ titleRaw: title, employmentTypeRaw: raw }));
    for (const [entry] of LOCATION_LANGUAGE_CASES[language].yes) all.push(input({ titleRaw: 'Designer', locationRaw: entry }));
    for (const entry of LOCATION_LANGUAGE_CASES[language].no) all.push(input({ titleRaw: 'Designer', locationRaw: entry }));
  }
  for (const [title] of SENIORITY_TRAPS) all.push(input({ titleRaw: title }));
  for (const [title] of SENIORITY_PRECEDENCE_CASES) all.push(input({ titleRaw: title }));
  for (const [title] of NORMALISATION_CASES) all.push(input({ titleRaw: title }));
  for (const [raw, title] of EMPLOYMENT_CASES) all.push(input({ titleRaw: title, employmentTypeRaw: raw }));
  for (const [item] of WORK_MODE_CASES) {
    all.push(input({ titleRaw: item.title, locationRaw: item.location ?? null, locationsRaw: item.locations ?? [], workplaceRaw: item.workplace ?? null }));
  }
  for (const item of SALARY_CASES) all.push(input({ titleRaw: 'Designer', salary: item.input as FieldInput['salary'] }));
  for (const [entry] of [...LOCATION_CASES, ...REMOTE_CASES]) all.push(input({ titleRaw: 'Designer', locationRaw: entry }), input({ titleRaw: 'Designer', locationsRaw: [entry, 'Berlin'] }));
  for (const [phrase] of REGION_SPOT_CASES) all.push(input({ titleRaw: 'Designer', locationRaw: phrase }));
  for (const phrase of REGION_REFUSED) all.push(input({ titleRaw: 'Designer', locationRaw: phrase }));
  for (const row of FIX_LOCATION_CASES) all.push(input({ titleRaw: 'Designer', locationRaw: row.entry }));
  for (const row of FIX_WORK_MODE_CASES) all.push(input({ titleRaw: row.title, locationRaw: row.location ?? null, locationsRaw: row.locations ?? [], workplaceRaw: row.workplace ?? null }));
  for (const [title] of [...FIX_MANAGER_CASES, ...FIX_RANK_CASES, ...FIX_NUMERAL_CASES]) all.push(input({ titleRaw: title }));
  for (const row of FIX_INTERNSHIP_CASES) all.push(input({ titleRaw: row.title, employmentTypeRaw: row.raw ?? null }));
  return all;
}

/** The GENERATED inputs: every phrase of every policy table, in a fixed order. */
export function generatedInputs(): FieldInput[] {
  const all: FieldInput[] = [];
  for (const row of LEVEL_ROWS) for (const phrase of row.phrases) all.push(input({ titleRaw: `${phrase} Product Designer` }), input({ titleRaw: `x${phrase}x Product Designer` }), input({ titleRaw: `Product Designer, ${phrase}` }));
  for (const row of INERT_ROWS) for (const phrase of row.phrases) all.push(input({ titleRaw: phrase }), input({ titleRaw: `Senior ${phrase}` }));
  for (const row of ROMAN_ROWS) all.push(input({ titleRaw: `Product Designer ${row.numeral.toUpperCase()}` }));
  for (const row of RANK_ROWS) for (const word of row.words) for (const noun of ['Product Designer', 'Cook', 'of Studio', 'Experience Officer']) all.push(input({ titleRaw: `${word} ${noun}` }), input({ titleRaw: `Assistant to the ${word} ${noun}` }));
  for (const noun of ROLE_NOUNS) all.push(input({ titleRaw: `Staff ${noun}` }), input({ titleRaw: `Principal ${noun}` }), input({ titleRaw: `Head ${noun}` }), input({ titleRaw: `${noun} II` }));
  for (const phrase of [...DISCIPLINE_PHRASES, ...PEOPLE_MANAGER_PHRASES]) all.push(input({ titleRaw: `${phrase} Manager` }), input({ titleRaw: `Manager of ${phrase}` }), input({ titleRaw: `Manager, ${phrase}` }), input({ titleRaw: `Manager - ${phrase}` }), input({ titleRaw: `Manager (${phrase})` }), input({ titleRaw: `Senior Manager, ${phrase}` }));
  for (const name of Object.keys(AMBIGUOUS_COUNTRY_NAMES)) all.push(input({ titleRaw: 'Designer', locationRaw: name }), input({ titleRaw: 'Designer', locationRaw: `Berlin, ${name}` }), input({ titleRaw: 'Designer', locationRaw: `Kinshasa, ${name}` }), input({ titleRaw: 'Designer', locationRaw: `Seoul, ${name}` }));
  for (const row of DE_STATE_ROWS) for (const name of row.split('|').slice(1)) all.push(input({ titleRaw: 'Designer', locationRaw: name }), input({ titleRaw: 'Designer', locationRaw: `Remote (${name})` }), input({ titleRaw: 'Designer', locationRaw: `Munich, ${name}, Germany` }));
  for (const name of CITY_STATE_NAMES) all.push(input({ titleRaw: 'Designer', locationRaw: name }), input({ titleRaw: 'Designer', locationRaw: `Buffalo, ${name}` }));
  for (const word of MANAGER_WORDS) all.push(input({ titleRaw: `Research ${word}` }), input({ titleRaw: `${word} of Research` }), input({ titleRaw: `${word}, Research` }));
  for (const head of NON_PEOPLE_MANAGER_HEADS) all.push(input({ titleRaw: `${head} manager` }), input({ titleRaw: `Manager, ${head}` }));
  for (const [key, mode] of STRUCTURED_ROWS) all.push(input({ titleRaw: 'Designer', workplaceRaw: key }), input({ titleRaw: 'Designer', workplaceRaw: mode }));
  for (const mode of ['remote', 'hybrid', 'onsite'] as const) {
    for (const phrase of MODE_PHRASES[mode]) {
      all.push(input({ titleRaw: `Designer (${phrase})` }), input({ titleRaw: `Designer - ${phrase}` }), input({ titleRaw: `${phrase} Specialist` }), input({ titleRaw: 'Designer', locationRaw: phrase }), input({ titleRaw: 'Designer', locationRaw: `Berlin (${phrase})` }));
    }
  }
  for (const word of FILLER_WORDS) all.push(input({ titleRaw: 'Designer', locationRaw: `Remote ${word} Canada` }));
  for (const phrase of HEADQUARTERS_PHRASES) all.push(input({ titleRaw: 'Designer', locationRaw: `Berlin (${phrase})` }), input({ titleRaw: 'Designer', locationRaw: phrase }));
  for (const phrase of NON_PLACE_PHRASES) all.push(input({ titleRaw: 'Designer', locationRaw: phrase }));
  for (const [key] of EMPLOYMENT_ROWS) all.push(input({ titleRaw: 'Designer', employmentTypeRaw: key }), input({ titleRaw: 'Designer', employmentTypeRaw: `permanent | ${key}` }));
  for (const row of INTERNSHIP_ROWS) for (const phrase of row.phrases) all.push(input({ titleRaw: `${phrase} Designer` }), input({ titleRaw: `Designer - ${phrase}` }), input({ titleRaw: `Designer (${phrase})` }), input({ titleRaw: `Analyst of ${phrase} of Things` }));
  for (const phrase of INTERNSHIP_INERT) all.push(input({ titleRaw: phrase }));
  for (const row of COUNTRY_ROWS) {
    const [alpha2, alpha3, name, aliases] = row.split('|');
    all.push(input({ titleRaw: 'Designer', locationRaw: `Berlin, ${alpha2}` }), input({ titleRaw: 'Designer', locationRaw: alpha3 }), input({ titleRaw: 'Designer', locationRaw: `Remote - ${name}` }));
    for (const alias of aliases === undefined ? [] : aliases.split(';')) all.push(input({ titleRaw: 'Designer', locationRaw: alias }), input({ titleRaw: 'Designer', locationRaw: `Berlin, ${alias}` }));
  }
  for (const row of [...US_STATE_ROWS, ...CANADA_PROVINCE_ROWS]) {
    const [code, name] = row.split('|');
    all.push(input({ titleRaw: 'Designer', locationRaw: `Springfield, ${code}` }), input({ titleRaw: 'Designer', locationRaw: `Portland, ${name}` }), input({ titleRaw: 'Designer', locationRaw: `Paris, ${code}` }));
  }
  for (const region of Object.keys(REGION_PHRASES) as (keyof typeof REGION_PHRASES)[]) for (const phrase of REGION_PHRASES[region]) all.push(input({ titleRaw: `Designer (Remote - ${phrase})`, locationRaw: `Remote - ${phrase}` }));
  for (const phrase of Object.keys(MULTI_COUNTRY_PHRASES)) all.push(input({ titleRaw: 'Designer', locationRaw: `Remote - ${phrase}` }));
  for (const code of CURRENCY_CODES) all.push(input({ titleRaw: 'Designer', salary: { ...SALARY_OK, currency: code } }));
  return all;
}

/** The REAL sample records as inputs. */
export function realInputs(): FieldInput[] {
  return REAL_SAMPLES.map(([, titleRaw, locationRaw, locationsRaw, workplaceRaw, employmentTypeRaw, salary]) => ({ titleRaw, locationRaw, locationsRaw, workplaceRaw, employmentTypeRaw, salary }));
}

/**
 * A pure 128-bit hash of a text (four 32-bit lanes, hex): the package is pure (no `node:*`), and the digest that holds this value is hashed with SHA-256 by the versioning test, so
 * this only has to make a large set of results small to carry.
 */
export function hashText(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  let h3 = 0x9e3779b9;
  let h4 = 0x7f4a7c15;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
    h3 = Math.imul(h3 ^ code, 2246822507);
    h4 = Math.imul(h4 ^ code, 3266489909);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  h3 = Math.imul(h3 ^ (h3 >>> 16), 2246822507) ^ Math.imul(h4 ^ (h4 >>> 13), 3266489909);
  h4 = Math.imul(h4 ^ (h4 >>> 16), 2246822507) ^ Math.imul(h3 ^ (h3 >>> 13), 3266489909);
  return [h1, h2, h3, h4].map((lane) => (lane >>> 0).toString(16).padStart(8, '0')).join('');
}

/** `[count, hash]` of the results of a set of inputs. */
export function resultsFingerprint(inputs: readonly FieldInput[], places: PlaceIndex): [number, string] {
  const lines = inputs.map((item) => JSON.stringify(classifyFields(item, places)));
  return [inputs.length, hashText(lines.join('\n'))];
}

/** The serialised behaviour: the full result of every pinned case, and a count and a hash of the generated and the real sets. A string, so a test can hash it. */
export function behaviourFingerprint(places: PlaceIndex): string {
  return JSON.stringify([
    ...caseInputs().map((item) => [item, classifyFields(item, places)]),
    ['generated', ...resultsFingerprint(generatedInputs(), places)],
    ['real', ...resultsFingerprint(realInputs(), places)],
  ]);
}
