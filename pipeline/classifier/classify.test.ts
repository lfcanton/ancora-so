/**
 * Decision tests (row D10a): the three decisions, per-language tables, traps, precedence, department and team.
 * Each test says which decision of the brief it proves.
 */
import { describe, expect, test } from 'vitest';
import { classifyRole } from './classify.ts';
import { invariantProblems } from './testing/invariants.ts';
import { ROLE_RULES_VERSION } from './version.ts';
import { CHECKER_CASES, CONTEXT_CASES, LANGUAGE_CASES, OTHER_LANGUAGE_CASES, REAL_IN_SCOPE_CASES, TRAP_CASES, TRUE_POSITIVE_CASES } from './testing/cases.ts';
import type { RoleResult } from './types.ts';

const classify = (titleRaw: string, departmentRaw: string | null = null, teamRaw: string | null = null): RoleResult => classifyRole({ titleRaw, departmentRaw, teamRaw });

/** The invariants of decision 1, checked on every result any test produces. */
function expectInvariants(result: RoleResult, label = ''): void {
  expect(invariantProblems(result), label).toEqual([]);
}

describe('the version label (decision 1)', () => {
  test('ROLE_RULES_VERSION is the label C6 stores', () => {
    expect(ROLE_RULES_VERSION).toMatch(/^rules-role-\d+$/);
  });
});

describe('decision 1: the result shape and its invariants', () => {
  test('an exact role phrase is in_scope at 0.95 with its family from the taxonomy', () => {
    expect(classify('Product Designer')).toEqual({ decision: 'in_scope', family: 'design', role: 'product', confidence: 0.95, rules: ['en-product-alias-1'] });
  });

  test('a looser phrase is in_scope at 0.85', () => {
    const result = classify('UX Architect');
    expect(result).toMatchObject({ decision: 'in_scope', role: 'uxui', confidence: 0.85 });
    expect(classify('Information Architect, UX')).toMatchObject({ decision: 'in_scope', role: 'uxui', confidence: 0.85 });
    expect(classify('Information Architect')).toMatchObject({ decision: 'uncertain', role: null });
  });

  test('uncertain and out_of_scope carry no family and no role', () => {
    expect(classify('Designer')).toMatchObject({ decision: 'uncertain', family: null, role: null });
    expect(classify('Account Executive')).toMatchObject({ decision: 'out_of_scope', family: null, role: null });
  });

  test('the same input always gives the same output', () => {
    for (const title of ['Product Designer', 'Designer', 'Sales Manager', 'UX Researcher and Content Designer', '']) {
      expect(classify(title)).toEqual(classify(title));
    }
  });

  test('a missing department or team (undefined from a loose caller), a non-string title and no input at all do not throw', () => {
    expect(classifyRole({ titleRaw: 'Designer' } as never).decision).toBe('uncertain');
    expect(classifyRole({ titleRaw: 42, departmentRaw: {}, teamRaw: [] } as never).decision).toBe('out_of_scope');
    expect(classifyRole(undefined as never).decision).toBe('out_of_scope');
    expect(classifyRole({ titleRaw: 'Designer', departmentRaw: undefined, teamRaw: 'UX Research' } as never)).toMatchObject({ decision: 'in_scope', role: 'research' });
  });

  test('the input object is not changed', () => {
    const frozen = Object.freeze({ titleRaw: 'Designer', departmentRaw: 'Design Systems', teamRaw: null });
    expect(() => classifyRole(frozen)).not.toThrow();
  });
});

describe('decision 2: the meaning of the three decisions', () => {
  test('an include and an exclude term together are uncertain, never out_of_scope and never in_scope, unless precedence says so', () => {
    expect(classify('Product Designer, Brand').decision).toBe('uncertain');
    expect(classify('Senior Product Design Engineer').decision).toBe('uncertain');
  });

  test('a bare exclude (no include term) is out_of_scope; no signal at all is out_of_scope with no rule', () => {
    expect(classify('Graphic Designer')).toMatchObject({ decision: 'out_of_scope' });
    expect(classify('Graphic Designer').rules).toContain('en-x-graphic');
    expect(classify('Account Executive, Enterprise').rules).toContain('en-x-sales');
    expect(classify('Barista')).toMatchObject({ decision: 'out_of_scope', rules: [] });
  });

  test('an ambiguous term alone is uncertain: a bare Designer, Design Lead, Creative, a design stem in an unlisted language', () => {
    for (const title of ['Designer', 'Design Lead', 'Head of Design', 'Creative Lead', 'Researcher', 'UX Lead', 'Copywriter']) {
      expect(classify(title).decision, title).toBe('uncertain');
    }
    for (const { title } of OTHER_LANGUAGE_CASES) expect(classify(title).decision, title).toBe('uncertain');
  });

  test('the design stem of an unlisted language is not defeated by an exclude row that matches only part of the title (D10a-8)', () => {
    for (const { title } of OTHER_LANGUAGE_CASES) {
      const result = classify(title);
      expect(result.rules.filter((rule) => rule.includes('-x-')), title).toEqual([]);
      expect(result.rules.some((rule) => rule.startsWith('xx-a-')), title).toBe(true);
    }
    expect(classify('Designer grafik').decision).toBe('out_of_scope');
  });

  test('confidence orders as the brief says: exact 0.95, looser 0.85, uncertain below 0.8', () => {
    expect(classify('UX Researcher').confidence).toBe(0.95);
    expect(classify('Product Designer, Design Systems').confidence).toBe(0.85);
    expect(classify('Designer').confidence).toBeLessThan(0.8);
    expect(classify('Product Designer, Brand').confidence).toBeLessThan(0.8);
  });
});

describe.each(LANGUAGE_CASES)('decision 3, test b: $language', ({ language, in: inCases, out, uncertain }) => {
  test('at least 8 in-scope and 8 out-of-scope titles', () => {
    expect(inCases.length, `${language} in`).toBeGreaterThanOrEqual(8);
    expect(out.length, `${language} out`).toBeGreaterThanOrEqual(8);
  });

  test.each(inCases.map((item) => [item.title, item.role] as const))('in_scope: %s is %s', (title, role) => {
    const result = classify(title);
    expect(result.decision).toBe('in_scope');
    expect(result.role).toBe(role);
    expectInvariants(result, title);
  });

  test.each(out.map((item) => [item.title] as const))('out_of_scope: %s', (title) => {
    const result = classify(title);
    expect(result.decision).toBe('out_of_scope');
    expectInvariants(result, title);
  });

  test.each(uncertain.map((item) => [item.title] as const))('uncertain: %s', (title) => {
    const result = classify(title);
    expect(result.decision).toBe('uncertain');
    expectInvariants(result, title);
  });
});

describe('decision 3, test d: trap table and precedence table', () => {
  test.each(TRAP_CASES.map((item) => [item.title, item.decision, item.role ?? null, item.why] as const))('%s is %s %s (%s)', (title, decision, role) => {
    const result = classify(title);
    expect(result.decision).toBe(decision);
    expect(result.role).toBe(role);
    expectInvariants(result, title);
  });

  test('the precedence rows are the ones that fired', () => {
    expect(classify('Technical Recruiter, Product Design').rules).toContain('engine:p-recruiting');
    expect(classify('Product Manager, Design Systems').rules).toContain('engine:p-product-management');
    expect(classify('Senior Design Systems Engineer').rules).toContain('engine:p-engineering-systems');
    expect(classify('Product Designer, Brand').rules).toContain('engine:p-default');
  });

  test('the role priority: a specific role beats generic ones, two specific ones conflict, generic ones follow the order', () => {
    expect(classify('Product Designer, Design Systems').rules).toContain('engine:specific-wins');
    expect(classify('UX Researcher and Content Designer').rules).toContain('engine:roles-conflict');
    expect(classify('Product Designer / UX Designer').rules).toContain('engine:priority');
  });
});

describe('decision 4, test e: department and team', () => {
  test.each(CONTEXT_CASES.map((item) => [`${item.title} | ${item.department ?? '-'} | ${item.team ?? '-'}`, item] as const))('%s', (_name, item) => {
    const result = classify(item.title, item.department, item.team);
    expect(result.decision, item.why).toBe(item.decision);
    expect(result.role, item.why).toBe(item.role ?? null);
    if (item.decision === 'in_scope' && item.title.toLowerCase().includes('designer') && item.role && !item.title.toLowerCase().startsWith('product')) {
      expect(result.confidence, item.why).toBe(0.85);
    }
    expectInvariants(result, item.title);
  });

  test('a raise reports the department rule it used', () => {
    expect(classify('Designer', 'Design Systems').rules).toContain('dept:en-systems-alias-0');
  });
});

describe('the fix rounds of D10a: the Checker findings D10a-1 to D10a-5, D10a-8, R1 to R4 and G1 to G4 (tables of titles)', () => {
  test('the table covers every finding and holds the Checker titles', () => {
    expect(CHECKER_CASES.length).toBeGreaterThanOrEqual(220);
    for (const finding of ['D10a-1', 'D10a-2', 'D10a-3', 'D10a-4', 'D10a-8', 'G1 head segment', 'H1 grammar', 'H2 job heads', 'H2 recall', 'H2 keeps', 'G1 keeps', 'G1 grammar', 'G1 excluded', 'G1 residual', 'G2 assistant', 'G3 whole words', 'G3 physical goods', 'G4 stems', 'R2 assistant', 'R2 exemptions', 'R3 physical goods', 'R3 bicycles', 'R3 plain phrase', 'R3 evidence', 'R4 stems', 'stays']) expect(CHECKER_CASES.some((item) => item.finding.startsWith(finding)), finding).toBe(true);
  });

  test.each(CHECKER_CASES.map((item) => [`${item.finding}: ${item.title}${item.department ? ` | ${item.department}` : ''}`, item] as const))('%s', (_name, item) => {
    const result = classify(item.title, item.department ?? null, item.team ?? null);
    expect(result.decision).toBe(item.decision);
    expect(result.role).toBe(item.role ?? null);
    // A title the Checker reproduced as visible is never in scope again, except the ones the table pins as in scope on purpose.
    if (item.decision !== 'in_scope') expect(result.family).toBeNull();
    expectInvariants(result, item.title);
  });

  test('a design phrase next to a non-design head names the subject of the job, not the job (D10a-1): the exclude row fires and the result is never in_scope', () => {
    for (const item of CHECKER_CASES.filter((candidate) => candidate.finding.startsWith('D10a-1'))) {
      const result = classify(item.title, item.department ?? null, item.team ?? null);
      expect(result.decision, item.title).not.toBe('in_scope');
      if (item.title !== 'Information Architect' && item.title !== 'UI and UI Specialist') expect(result.rules.some((rule) => rule.includes('-x-')), item.title).toBe(true);
    }
  });

  test('the nine titles of D10a-2 are the ones the Checker listed, in six languages', () => {
    expect(CHECKER_CASES.filter((item) => item.finding.startsWith('D10a-2')).length).toBe(9);
  });
});

describe('the new exclude tables keep the common true positives and the real titles in scope', () => {
  test('there are at least 60 common titles, of all eight roles, and every one is in scope with its role', () => {
    expect(TRUE_POSITIVE_CASES.length).toBeGreaterThanOrEqual(60);
    expect(new Set(TRUE_POSITIVE_CASES.map((item) => item.role)).size).toBe(8);
  });

  test.each(TRUE_POSITIVE_CASES.map((item) => [item.title, item.role] as const))('%s is in scope as %s', (title, role) => {
    const result = classify(title);
    expect(result).toMatchObject({ decision: 'in_scope', role });
    expectInvariants(result, title);
  });

  test.each(REAL_IN_SCOPE_CASES.map((item) => [item.title, item.role] as const))('real title: %s stays in scope as %s', (title, role) => {
    expect(classify(title)).toMatchObject({ decision: 'in_scope', role });
  });
});

describe('decision 5: no model, no database, no write', () => {
  test('the package returns a value and nothing else (the scans in neutral.test.ts prove no I/O, clock or model import)', () => {
    expect(typeof classify('Designer')).toBe('object');
  });
});
