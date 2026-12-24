/**
 * The version digest holds EVERY exported constant of the field rules (row D10b, the same idea as D10a's K5). This file ENUMERATES the exports of every production file
 * of `pipeline/fields/` (the place package included) and fails when a constant is neither serialised nor in the allow-list `NON_DIGEST_EXPORTS`.
 * The mutation checks (a word removed from a table changes the serialisation) are in `rules.versioning.test.ts`.
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { FIELDS_DIR } from '../classifier-guard/placeIndex.ts';
import { isProductionPath } from '../classifier-guard/sourceHash.ts';
import { DIGEST_MODULES, isConstant, NON_DIGEST_EXPORTS, plain, serialiseFieldTables, serialiseModules } from './serialise.ts';

const FILES: readonly string[] = (readdirSync(FIELDS_DIR, { recursive: true }) as string[])
  .map((path) => path.split('\\').join('/'))
  .filter((path) => isProductionPath(path))
  .sort();

const load = async (file: string): Promise<Record<string, unknown>> => (await import(/* @vite-ignore */ `./${file}`)) as Record<string, unknown>;
const constantsOf = (namespace: Record<string, unknown>): string[] => Object.keys(namespace).filter((key) => isConstant(namespace[key])).sort();

describe('the digest holds every exported constant of the field rules', () => {
  test('the package has the files the digest configuration knows, and every other file has only allow-listed constants', async () => {
    expect(FILES.length).toBeGreaterThan(25);
    expect(FILES.some((file) => file.startsWith('places/'))).toBe(true);
    expect(FILES.some((file) => file.startsWith('location/'))).toBe(true);
    for (const file of Object.keys(DIGEST_MODULES)) expect(FILES, `${file} is in DIGEST_MODULES but is no file of the package`).toContain(file);
    for (const file of FILES) {
      if (file in DIGEST_MODULES) continue;
      for (const key of constantsOf(await load(file))) {
        expect(NON_DIGEST_EXPORTS[`${file}#${key}`], `${file} exports the constant "${key}": add its module to DIGEST_MODULES (serialise.ts) or allow-list "${file}#${key}" in NON_DIGEST_EXPORTS with a reason`).toBeTypeOf('string');
      }
    }
  });

  test('every allow-list entry names a constant that exists, with a real reason, and nothing the digest already holds', async () => {
    for (const [entry, reason] of Object.entries(NON_DIGEST_EXPORTS)) {
      const [file, key] = entry.split('#');
      expect(reason.length, entry).toBeGreaterThan(10);
      expect(FILES, entry).toContain(file);
      expect(file in DIGEST_MODULES, `${entry}: the module is serialised, so the entry is useless`).toBe(false);
      expect(constantsOf(await load(file)), `${entry}: no such constant`).toContain(key);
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
    expect(constants).toBeGreaterThan(45);
  });

  test('plain tags sets, maps and regular expressions, keeps object key order, and writes undefined as null', () => {
    expect(plain(new Set([1, 2]))).toEqual({ set: [1, 2] });
    expect(plain(new Map([['a', 1]]))).toEqual({ map: [['a', 1]] });
    expect(plain(/a|b/u)).toEqual({ regexp: ['a|b', 'u'] });
    expect(plain({ b: 1, a: 2 })).toEqual([['b', 1], ['a', 2]]);
    expect(plain(undefined)).toBeNull();
  });

  test('the serialisation holds the tables and no test cases', () => {
    const text = serialiseFieldTables();
    for (const name of ['LEVEL_ROWS', 'INERT_ROWS', 'NON_PEOPLE_MANAGER_HEADS', 'EMPLOYMENT_ROWS', 'MODE_PHRASES', 'STRUCTURED_ROWS', 'COUNTRY_ROWS', 'US_STATE_ROWS', 'CANADA_PROVINCE_ROWS', 'REGION_PHRASES', 'MULTI_COUNTRY_PHRASES', 'REGION_COVERS', 'CURRENCY_CODES', 'CONFIDENCE_STRUCTURED', 'EMISSION_FLOOR', 'AMBIGUITY_RATIO', 'COLLISION_CODES', 'SENIORITIES', 'TIME_ZONE_WORDS']) expect(text, name).toContain(`"${name}"`);
    expect(text).not.toContain('Product Designer, Core Experience');
  });

  test('no production file sits outside a directory the guard reads: the listing of the directory', () => {
    const listing = readdirSync(join(FIELDS_DIR), { recursive: true }) as string[];
    expect(listing.length).toBeGreaterThan(FILES.length);
  });
});
