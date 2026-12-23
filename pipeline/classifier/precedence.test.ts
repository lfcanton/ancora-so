/**
 * Role precedence (row D10a decision 3, D10a-5): the SPECIFIC and GENERIC sets, every pair of roles in both orders,
 * and the context-hint table. The pair table is generated from the sets and from `ROLE_PHRASES`, so a role added to
 * `lib/taxonomy.ts` without a placement or without a phrase fails here.
 */
import { describe, expect, test } from 'vitest';
import { ROLES } from '../../lib/taxonomy.ts';
import { classifyRole } from './classify.ts';
import { CONTEXT_ROLE_HINTS, GENERIC_ROLES, ROLE_PRIORITY, SPECIFIC_ROLES } from './precedence.ts';
import { RULES } from './rules/index.ts';
import { ROLE_PHRASES } from './testing/cases.ts';
import { AMBIGUOUS } from './types.ts';

const classify = (titleRaw: string) => classifyRole({ titleRaw, departmentRaw: null, teamRaw: null });
const roleKeys = ROLES.map((role) => role.key);

describe('SPECIFIC and GENERIC roles partition the taxonomy (D10a-5)', () => {
  test('interaction design is a specific role; uxui and product are generic', () => {
    expect([...SPECIFIC_ROLES].sort()).toEqual(['content', 'interaction', 'ops', 'research', 'service', 'systems']);
    expect([...GENERIC_ROLES].sort()).toEqual(['product', 'uxui']);
  });

  test('every role of the taxonomy is in exactly one of the two sets, and nothing else is', () => {
    expect([...SPECIFIC_ROLES, ...GENERIC_ROLES].sort()).toEqual([...roleKeys].sort());
    expect(SPECIFIC_ROLES.filter((role) => GENERIC_ROLES.includes(role))).toEqual([]);
  });

  test('every role has a phrase that names it alone, and the phrase is in scope with that role', () => {
    expect(Object.keys(ROLE_PHRASES).sort()).toEqual([...roleKeys].sort());
    for (const role of roleKeys) expect(classify(ROLE_PHRASES[role]), role).toMatchObject({ decision: 'in_scope', role, confidence: 0.95 });
  });

  test('the priority order lists every role once; among the generic roles uxui comes before product', () => {
    expect([...ROLE_PRIORITY].sort()).toEqual([...roleKeys].sort());
    expect(ROLE_PRIORITY.indexOf('uxui')).toBeLessThan(ROLE_PRIORITY.indexOf('product'));
  });
});

/** Every unordered pair of roles, from the sets. */
const pairs: { a: string; b: string; kind: 'specific+specific' | 'specific+generic' | 'generic+generic' }[] = [];
roleKeys.forEach((a, index) => {
  for (const b of roleKeys.slice(index + 1)) {
    const specific = [a, b].filter((role) => SPECIFIC_ROLES.includes(role)).length;
    pairs.push({ a, b, kind: specific === 2 ? 'specific+specific' : specific === 1 ? 'specific+generic' : 'generic+generic' });
  }
});

describe('all pairs of roles in both orders (D10a-5)', () => {
  test('there are 28 pairs: 15 specific pairs, 12 specific plus generic, 1 generic pair', () => {
    expect(pairs.length).toBe(28);
    expect(pairs.filter((pair) => pair.kind === 'specific+specific').length).toBe(15);
    expect(pairs.filter((pair) => pair.kind === 'specific+generic').length).toBe(12);
    expect(pairs.filter((pair) => pair.kind === 'generic+generic').length).toBe(1);
  });

  test.each(pairs.flatMap((pair) => [[pair.kind, pair, pair.a, pair.b] as const, [pair.kind, pair, pair.b, pair.a] as const]))('%s: %j then %s', (_kind, pair, first, second) => {
    const result = classify(`${ROLE_PHRASES[first]} - ${ROLE_PHRASES[second]}`);
    if (pair.kind === 'specific+specific') {
      expect(result).toMatchObject({ decision: 'uncertain', role: null });
      expect(result.rules).toContain('engine:roles-conflict');
    } else if (pair.kind === 'specific+generic') {
      const specific = [first, second].find((role) => SPECIFIC_ROLES.includes(role));
      expect(result).toMatchObject({ decision: 'in_scope', role: specific, confidence: 0.85 });
    } else {
      expect(result).toMatchObject({ decision: 'in_scope', role: GENERIC_ROLES.slice().sort((x, y) => ROLE_PRIORITY.indexOf(x) - ROLE_PRIORITY.indexOf(y))[0], confidence: 0.85 });
    }
  });

  test('Product Designer, Design Systems stays systems at 0.85', () => {
    expect(classify('Product Designer, Design Systems')).toMatchObject({ decision: 'in_scope', role: 'systems', confidence: 0.85 });
  });
});

describe('the context hints (D10a-4)', () => {
  test('every hint is an ambiguous rule of the tables and names a role of the taxonomy', () => {
    for (const [id, role] of Object.entries(CONTEXT_ROLE_HINTS)) {
      const row = RULES.find((candidate) => candidate.id === id);
      expect(row?.role, id).toBe(AMBIGUOUS);
      expect(roleKeys, id).toContain(role);
    }
  });

  test('every demoted taxonomy alias that is ambiguous in a language table names its role in the context', () => {
    expect(CONTEXT_ROLE_HINTS['en-a-research']).toBe('research');
    expect(CONTEXT_ROLE_HINTS['en-a-copywriter']).toBe('content');
  });
});
