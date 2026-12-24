/**
 * The serialised rule tables of the field rules (row D10b): everything that decides a result, nothing that only tests it. `rules.versioning.test.ts` hashes this string
 * together with `behaviourFingerprint()` (what `classifyFields` returns over one pinned corpus), the SOURCE HASH of every production file (`pipeline/classifier-guard/sourceHash.ts`)
 * and the SHA-256 of `places/cities.tsv`, and compares the digest with `rules.history.json`.
 *
 * The same idea as D10a's `serialise.ts`: it serialises EVERY exported constant (array, set, map, plain object, regular expression, string, number) of every module in `DIGEST_MODULES`
 * by name, so a new table is in the digest the moment it is exported. `serialise.test.ts` enumerates the exports of every production file and fails when a constant is neither
 * serialised nor in the allow-list `NON_DIGEST_EXPORTS` with a reason.
 */
import * as confidence from './confidence.ts';
import * as currencies from './currencies.ts';
import * as disciplines from './disciplines.ts';
import * as employmentData from './employmentData.ts';
import * as internshipData from './internshipData.ts';
import * as countries from './location/countries.ts';
import * as parse from './location/parse.ts';
import * as placeData from './location/placeData.ts';
import * as regions from './location/regions.ts';
import * as subdivisions from './location/subdivisions.ts';
import * as normalise from './normalise.ts';
import * as salary from './salary.ts';
import * as seniorityData from './seniorityData.ts';
import * as types from './types.ts';
import * as workModeData from './workModeData.ts';

/** Every module whose exported constants decide a result, keyed by its path in `pipeline/fields/`: ALL of its exported constants are serialised, by module and export name. */
export const DIGEST_MODULES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'confidence.ts': confidence,
  'currencies.ts': currencies,
  'disciplines.ts': disciplines,
  'employmentData.ts': employmentData,
  'internshipData.ts': internshipData,
  'location/countries.ts': countries,
  'location/parse.ts': parse,
  'location/placeData.ts': placeData,
  'location/regions.ts': regions,
  'location/subdivisions.ts': subdivisions,
  'normalise.ts': normalise,
  'salary.ts': salary,
  'seniorityData.ts': seniorityData,
  'types.ts': types,
  'workModeData.ts': workModeData,
};

/**
 * The exported constants of the other production files that are NOT serialised by name, each with its reason (`<path>#<export>`). `serialise.test.ts` enumerates the exports of every
 * production file (the place package included) and fails when a constant is in neither `DIGEST_MODULES` nor here, and when an entry here no longer exists. Functions are not constants:
 * their behaviour is the behaviour fingerprint and their code is the source hash.
 */
export const NON_DIGEST_EXPORTS: Readonly<Record<string, string>> = {
  'version.ts#FIELD_RULES_VERSION': 'the label the digest is compared with: serialising it would make the digest depend on its own label',
  'serialise.ts#DIGEST_MODULES': 'the digest configuration itself: the constants of its modules are serialised',
  'serialise.ts#NON_DIGEST_EXPORTS': 'the allow-list itself',
  'index.ts#CONFIDENCE_LOCATION': 're-export of a constant serialised from `confidence.ts`',
  'index.ts#CONFIDENCE_STRUCTURED': 're-export of a constant serialised from `confidence.ts`',
  'index.ts#CONFIDENCE_TITLE': 're-export of a constant serialised from `confidence.ts`',
  'index.ts#EMISSION_FLOOR': 're-export of a constant serialised from `confidence.ts`',
  'index.ts#EMPLOYMENT_TYPES': 're-export of a constant serialised from `types.ts`',
  'index.ts#FACT_SOURCES': 're-export of a constant serialised from `types.ts`',
  'index.ts#REMOTE_REGIONS': 're-export of a constant serialised from `types.ts`',
  'index.ts#SALARY_PERIODS': 're-export of a constant serialised from `types.ts`',
  'index.ts#SENIORITIES': 're-export of a constant serialised from `types.ts`',
  'index.ts#TRACKS': 're-export of a constant serialised from `types.ts`',
  'index.ts#WORK_MODES': 're-export of a constant serialised from `types.ts`',
  'index.ts#REGION_COVERS': 're-export of a constant serialised from `location/regions.ts`',
  'index.ts#FIELD_RULES_VERSION': 're-export of the label',
  'places/parse.ts#CITIES_HEADER': 'the header line of the place file; the file itself is hashed (SHA-256 of its bytes) in the digest and the parser is covered by the source hash',
};

/** A value the digest can hold: everything but a function. */
export const isConstant = (value: unknown): boolean => typeof value !== 'function';

/** The plain, ordered, JSON-safe form of a constant: sets, maps and regular expressions are tagged, objects keep their key order. */
export function plain(value: unknown): unknown {
  if (value instanceof Set) return { set: [...value].map(plain) };
  if (value instanceof Map) return { map: [...value].map(([key, item]) => [plain(key), plain(item)]) };
  if (value instanceof RegExp) return { regexp: [value.source, value.flags] };
  if (Array.isArray(value)) return value.map(plain);
  if (value !== null && typeof value === 'object') return Object.entries(value).map(([key, item]) => [key, plain(item)]);
  return value === undefined ? null : value;
}

/** Every exported constant of every module of `DIGEST_MODULES`, as `[module, [[export, plain value]]]`, in a fixed order. */
export function serialiseModules(modules: Readonly<Record<string, Readonly<Record<string, unknown>>>> = DIGEST_MODULES): [string, [string, unknown][]][] {
  return Object.keys(modules)
    .sort()
    .map((name): [string, [string, unknown][]] => [
      name,
      Object.keys(modules[name])
        .sort()
        .filter((key) => isConstant(modules[name][key]))
        .map((key): [string, unknown] => [key, plain(modules[name][key])]),
    ]);
}

export function serialiseFieldTables(): string {
  return JSON.stringify({ exports: serialiseModules() });
}
