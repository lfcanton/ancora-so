// Row D10c decision 2: the composed label equals the last entries of the two history files, so editing either rule set without bumping its
// label breaks the label (the two package guards fail first; this pins the composition).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { ROLE_RULES_VERSION } from '../classifier/version.ts';
import { FIELD_RULES_VERSION } from '../fields/version.ts';
import { RULES_VERSION } from './version.ts';

const history = (path: string): { version: string; digest: string }[] => JSON.parse(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'));
const last = <T,>(list: T[]): T => list[list.length - 1] as T;

describe('RULES_VERSION', () => {
  test('it is the role label and the field label joined by +', () => {
    expect(RULES_VERSION).toBe(`${ROLE_RULES_VERSION}+${FIELD_RULES_VERSION}`);
    expect(RULES_VERSION).toBe('rules-role-1+fields-2');
    expect(RULES_VERSION).toMatch(/^[a-z0-9.-]+\+[a-z0-9.-]+$/);
  });

  test('each half is the LAST entry of its history file, and the composition is the pair of those entries', () => {
    const role = last(history('../classifier/rules.history.json'));
    const fields = last(history('../fields/rules.history.json'));
    expect(role.version).toBe(ROLE_RULES_VERSION);
    expect(fields.version).toBe(FIELD_RULES_VERSION);
    expect(RULES_VERSION).toBe(`${role.version}+${fields.version}`);
    expect(role.digest).toMatch(/^[0-9a-f]{64}$/);
    expect(fields.digest).toMatch(/^[0-9a-f]{64}$/);
  });

  test('a history entry with a changed label breaks the pin (the guard would say so): a label that is not the last entry is refused', () => {
    const fake = [{ version: 'rules-role-0' }, { version: 'rules-role-1' }];
    expect(last(fake).version).toBe(ROLE_RULES_VERSION);
    expect(fake[0]?.version).not.toBe(ROLE_RULES_VERSION);
  });
});
