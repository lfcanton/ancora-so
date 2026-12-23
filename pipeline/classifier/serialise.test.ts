/**
 * K5 (row D10a, sixth fix round): the version guard covers EVERY table the engine reads. The Checker removed the `digital` qualifier from `TAIL_DOMAIN_QUALIFIERS` and the digest still
 * matched, because the table was left out of the serialisation. Since K5 the digest serialises every exported constant of every module of `DIGEST_MODULES`; this file ENUMERATES the
 * exports of the package (the module namespaces, and the files of the two directories) and fails when a constant is neither serialised nor in the allow-list `NON_DIGEST_EXPORTS`.
 * The mutation checks (a word removed from a table changes the serialisation) are in `rules.versioning.test.ts`.
 */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { DIGEST_MODULES, isConstant, NON_DIGEST_EXPORTS, plain, serialiseModules, serialiseRuleTables } from './serialise.ts';

const ROOT = dirname(fileURLToPath(import.meta.url));
const isTest = (file: string): boolean => file.endsWith('.test.ts');

/** Every non-test source file of the engine: `pipeline/classifier/*.ts` and `pipeline/classifier/rules/*.ts` (`testing/` holds test data). */
const FILES: readonly string[] = [
  ...readdirSync(ROOT).filter((file) => file.endsWith('.ts') && !isTest(file)),
  ...readdirSync(join(ROOT, 'rules')).filter((file) => file.endsWith('.ts') && !isTest(file)).map((file) => `rules/${file}`),
].sort();

const load = async (file: string): Promise<Record<string, unknown>> => (await import(/* @vite-ignore */ `./${file}`)) as Record<string, unknown>;
const constantsOf = (namespace: Record<string, unknown>): string[] => Object.keys(namespace).filter((key) => isConstant(namespace[key])).sort();

describe('K5: the digest holds every exported constant of the engine', () => {
  test('the package has the files the digest configuration knows: every digest module exists, and every file is a digest module or has only allow-listed constants', async () => {
    expect(FILES.length).toBeGreaterThan(15);
    for (const file of Object.keys(DIGEST_MODULES)) expect(FILES, `${file} is in DIGEST_MODULES but is no file of the package`).toContain(file);
    for (const file of FILES) {
      if (file in DIGEST_MODULES) continue;
      const namespace = await load(file);
      for (const key of constantsOf(namespace)) {
        expect(NON_DIGEST_EXPORTS[`${file}#${key}`], `${file} exports the constant "${key}": add its module to DIGEST_MODULES (serialise.ts) or allow-list "${file}#${key}" in NON_DIGEST_EXPORTS with a reason`).toBeTypeOf('string');
      }
    }
  });

  test('every allow-list entry names a constant that exists, with a real reason (no stale entry, nothing the digest already holds)', async () => {
    for (const [entry, reason] of Object.entries(NON_DIGEST_EXPORTS)) {
      const [file, key] = entry.split('#');
      expect(reason.length, entry).toBeGreaterThan(10);
      expect(FILES, entry).toContain(file);
      expect(file in DIGEST_MODULES, `${entry}: the module is serialised, so the entry is useless`).toBe(false);
      const namespace = await load(file);
      expect(constantsOf(namespace), `${entry}: no such constant`).toContain(key);
    }
  });

  test('the module namespaces of the digest are the real modules: same exports, every constant serialised by name with its exact value', async () => {
    const serialised = new Map(serialiseModules().map(([name, entries]) => [name, new Map(entries.map(([key, value]) => [key, JSON.stringify(value)]))]));
    expect([...serialised.keys()].sort()).toEqual(Object.keys(DIGEST_MODULES).sort());
    let constants = 0;
    for (const file of Object.keys(DIGEST_MODULES)) {
      const namespace = await load(file);
      expect(Object.keys(DIGEST_MODULES[file]).sort(), `${file}: DIGEST_MODULES holds a stale namespace`).toEqual(Object.keys(namespace).sort());
      const entries = serialised.get(file);
      expect([...(entries?.keys() ?? [])].sort(), file).toEqual(constantsOf(namespace));
      for (const key of constantsOf(namespace)) {
        constants += 1;
        expect(entries?.get(key), `${file}#${key}`).toBe(JSON.stringify(plain(namespace[key])));
      }
    }
    expect(constants).toBeGreaterThan(50);
  });

  test('the tables the Checker named are serialised by name (M3: the ones `classify.ts` kept to itself, the derived sets and the regular expressions of `normalise.ts` included): TAIL_DOMAIN_QUALIFIERS, JOB_NOUN_WORDS, TAIL_ADJACENT_WORDS, AGENT_NOUN_WORDS, the head and post tables, the exclude-group kinds and the evidence tables', () => {
    const text = serialiseRuleTables();
    for (const name of ['TAIL_DOMAIN_QUALIFIERS', 'JOB_NOUN_WORDS', 'TAIL_ADJACENT_WORDS', 'TAIL_JOB_WORDS', 'AGENT_NOUN_WORDS', 'HEAD_RANK_ONLY_WORDS', 'HEAD_POST_ONLY_WORDS', 'HEAD_MODIFIER_WORDS', 'HEAD_CONNECTOR_WORDS', 'HEAD_PRE_WORDS', 'TEAM_PHRASE_ROWS', 'LOCATION_MARKER_WORDS', 'EXCLUDE_GROUP_KINDS', 'DIGITAL_EVIDENCE', 'ALIAS_DEMOTIONS', 'PRECEDENCE', 'ROLE_PRIORITY', 'CONTEXT_ROLE_HINTS', 'FOLD_MAP', 'MAX_MARK_RUN', 'MAX_MATCH_CHARS', 'IN_EXACT', 'JOB_SEGMENT_WORDS', 'JOB_SEGMENT_AGENT_NOUN_WORDS', 'GENERIC_DESIGN_ROWS', 'WORD_TOKEN', 'HEAD_CONDITIONAL_SET', 'HEAD_CONNECTOR_SET', 'HEAD_MODIFIER_SET', 'TAIL_ADJACENT_SET', 'LOCATION_MARKER_SET', 'BARE_DESIGNER_SET', 'NUMERAL_WORD', 'GENDER_GROUP', 'SPACED_DASH', 'SEGMENT_DELIMITER']) {
      expect(text, name).toContain(`"${name}"`);
    }
    expect(text).toContain('"digital"');
    expect(text).not.toContain('"yes"');
  });

  test('the serialiser keeps arrays, sets, maps, plain objects, regular expressions and primitives, and skips only functions', () => {
    const modules = { 'm.ts': { LIST: ['a'], SET: new Set(['b']), MAP: new Map([['c', 1]]), OBJECT: { d: ['e'] }, PATTERN: /f/u, NAME: 'g', COUNT: 3, FLAG: true, run: () => 1 } };
    const [[, entries]] = serialiseModules(modules);
    expect(entries.map(([key]) => key)).toEqual(['COUNT', 'FLAG', 'LIST', 'MAP', 'NAME', 'OBJECT', 'PATTERN', 'SET']);
    expect(JSON.stringify(entries)).toContain('"b"');
    expect(JSON.stringify(entries)).toContain('"regexp"');
  });

  test('a NEW exported table of a digest module is in the serialisation without any other edit (the serialiser enumerates the exports)', () => {
    const before = JSON.stringify(serialiseModules({ 'm.ts': { A: ['x'] } }));
    const after = JSON.stringify(serialiseModules({ 'm.ts': { A: ['x'], B: ['y'] } }));
    expect(after).not.toBe(before);
    expect(after).toContain('"B"');
  });

  test('the rule modules of the nine languages and `xx` hold only rows that RULES holds, and the barrel re-exports the digested constants', async () => {
    const { RULES, LANGUAGE_RULES } = await import('./rules/index.ts');
    const ids = new Set(RULES.map((row) => row.id));
    for (const file of FILES.filter((name) => /^rules\/(?:en|es|de|fr|nl|pt|it|pl|sv|xx)\.ts$/u.test(name))) {
      const namespace = await load(file);
      for (const key of constantsOf(namespace)) for (const row of namespace[key] as readonly { id: string }[]) expect(ids.has(row.id), `${file}: ${row.id}`).toBe(true);
    }
    expect(LANGUAGE_RULES.every((row) => ids.has(row.id))).toBe(true);
    const barrel = await load('index.ts');
    const precedence = await load('precedence.ts');
    const confidence = await load('confidence.ts');
    const types = await load('types.ts');
    const normalise = await load('normalise.ts');
    const version = await load('version.ts');
    expect(barrel.RULES).toBe(RULES);
    expect(barrel.PRECEDENCE).toBe(precedence.PRECEDENCE);
    expect(barrel.ROLE_PRIORITY).toBe(precedence.ROLE_PRIORITY);
    expect(barrel.GENERIC_ROLES).toBe(precedence.GENERIC_ROLES);
    expect(barrel.MIN_ROLE_CONFIDENCE).toBe(confidence.MIN_ROLE_CONFIDENCE);
    expect(barrel.DECISIONS).toBe(types.DECISIONS);
    expect(barrel.LANGUAGES).toBe(types.LANGUAGES);
    expect(barrel.MAX_MATCH_CHARS).toBe(normalise.MAX_MATCH_CHARS);
    expect(barrel.ROLE_RULES_VERSION).toBe(version.ROLE_RULES_VERSION);
  });
});
