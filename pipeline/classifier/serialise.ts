/**
 * The serialised rule tables (row D10a): everything that decides a result, nothing that only tests it
 * (the `yes`/`no` cases are NOT here). `rules.versioning.test.ts` hashes this string TOGETHER with `behaviourFingerprint()` (the engine's
 * outputs over a pinned corpus, D10a-7) and compares the digest with `rules.history.json`: a rule or behaviour change without a new
 * `ROLE_RULES_VERSION` fails a test.
 *
 * K5, the guard covers EVERY table the engine reads: the digest no longer lists constants one by one (a table that was left out, `TAIL_DOMAIN_QUALIFIERS`, could be
 * edited without the digest moving). It serialises EVERY exported constant (array, set, map, plain object, regular expression, string, number) of every module in
 * `DIGEST_MODULES` by name, so a new table is in the digest the moment it is exported. `serialise.test.ts` enumerates the exports of those modules and of every
 * non-test file of the package, and fails when a constant is neither serialised nor in the explicit allow-list `NON_DIGEST_EXPORTS` with a reason. The rule rows are serialised field by field
 * (`rules`: id, role, language, pattern, loose, group, kind, phrase; the `yes`/`no` test cases and the notes are NOT part of the digest).
 */
import * as confidence from './confidence.ts';
import * as normalisationData from './normalisationData.ts';
import * as normalise from './normalise.ts';
import * as precedence from './precedence.ts';
import * as aliases from './rules/aliases.ts';
import * as evidence from './rules/evidence.ts';
import { RULES } from './rules/index.ts';
import * as types from './types.ts';
import type { RuleRow } from './types.ts';

/** Every module whose exported constants decide a result, keyed by its path in `pipeline/classifier/`: ALL of its exported constants are serialised, by module and export name. */
export const DIGEST_MODULES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'confidence.ts': confidence,
  'normalisationData.ts': normalisationData,
  'normalise.ts': normalise,
  'precedence.ts': precedence,
  'rules/aliases.ts': aliases,
  'rules/evidence.ts': evidence,
  'types.ts': types,
};

/**
 * The exported constants of the other non-test modules of `pipeline/classifier/` and `pipeline/classifier/rules/` that are NOT serialised by name, each with its reason (`<path>#<export>`).
 * `serialise.test.ts` enumerates the exports of every such file and fails when a constant is in neither `DIGEST_MODULES` nor here, and when an entry here no longer exists. The functions
 * (the engine, the builders, the helpers) are not constants: their behaviour is the behaviour fingerprint. `testing/` holds the test data and is not part of the engine.
 */
export const NON_DIGEST_EXPORTS: Readonly<Record<string, string>> = {
  'version.ts#ROLE_RULES_VERSION': 'the label the digest is compared with: serialising it would make the digest depend on its own label',
  'serialise.ts#DIGEST_MODULES': 'the digest configuration itself: the constants of its modules are serialised',
  'serialise.ts#NON_DIGEST_EXPORTS': 'the allow-list itself',
  'rules/index.ts#RULES': 'serialised row by row in `rules` (id, role, language, pattern, loose, group, kind, phrase); the `yes`/`no` test cases and the notes are not part of the digest',
  'rules/index.ts#LANGUAGE_RULES': 'rule rows, serialised through RULES',
  'rules/build.ts#WORD': 'a regex fragment already expanded in the `pattern` of every row that uses it',
  'rules/build.ts#UXUI': 'a regex fragment already expanded in the `pattern` of every row that uses it',
  'rules/build.ts#NOT_UI_AFTER': 'a regex fragment already expanded in the `pattern` of every row that uses it',
  'rules/en.ts#EN_RULES': 'rule rows, serialised through RULES',
  'rules/es.ts#ES_RULES': 'rule rows, serialised through RULES',
  'rules/de.ts#DE_RULES': 'rule rows, serialised through RULES',
  'rules/fr.ts#FR_RULES': 'rule rows, serialised through RULES',
  'rules/nl.ts#NL_RULES': 'rule rows, serialised through RULES',
  'rules/pt.ts#PT_RULES': 'rule rows, serialised through RULES',
  'rules/it.ts#IT_RULES': 'rule rows, serialised through RULES',
  'rules/pl.ts#PL_RULES': 'rule rows, serialised through RULES',
  'rules/sv.ts#SV_RULES': 'rule rows, serialised through RULES',
  'rules/xx.ts#XX_RULES': 'rule rows, serialised through RULES',
  'index.ts#MIN_ROLE_CONFIDENCE': 're-export of a constant serialised from `confidence.ts`',
  'index.ts#MAX_MATCH_CHARS': 're-export of a constant serialised from `normalise.ts`',
  'index.ts#GENERIC_ROLES': 're-export of a constant serialised from `precedence.ts`',
  'index.ts#PRECEDENCE': 're-export of a constant serialised from `precedence.ts`',
  'index.ts#ROLE_PRIORITY': 're-export of a constant serialised from `precedence.ts`',
  'index.ts#RULES': 're-export of RULES',
  'index.ts#DECISIONS': 're-export of a constant serialised from `types.ts`',
  'index.ts#LANGUAGES': 're-export of a constant serialised from `types.ts`',
  'index.ts#ROLE_RULES_VERSION': 're-export of the label',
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

export function serialiseRuleTables(rules: readonly RuleRow[] = RULES): string {
  return JSON.stringify({
    rules: rules.map((row) => [row.id, row.role, row.language, row.pattern, row.loose === true, row.group ?? null, row.kind ?? null, row.phrase ?? null]),
    exports: serialiseModules(),
  });
}
