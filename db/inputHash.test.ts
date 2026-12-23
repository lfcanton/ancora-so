import { describe, expect, test } from 'vitest';
import { canonicalLocations, canonicalSalary, computeInputHash, INPUT_HASH_FIELDS, INPUT_HASH_VERSION, type InputHashInput } from './inputHash.ts';

const BASE: InputHashInput = {
  titleRaw: 'Senior Product Designer (m/f/d)',
  locationRaw: 'Berlin, Germany',
  workplaceRaw: 'hybrid',
  employmentTypeRaw: 'Full-time',
  salaryRaw: '€75k–90k',
  departmentRaw: 'Design',
  teamRaw: 'Brand',
  descHash: 'abc123',
  salaryStruct: '["75000","90000","EUR","year"]',
  locationsRaw: '["Berlin, Germany"]',
};

describe('computeInputHash', () => {
  test('is a lower-case SHA-256 hex digest, stable for the same input', () => {
    const hash = computeInputHash(BASE);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(computeInputHash({ ...BASE })).toBe(hash);
    // Property order of the input object does not matter.
    const reordered: InputHashInput = {
      locationsRaw: BASE.locationsRaw,
      salaryStruct: BASE.salaryStruct,
      descHash: BASE.descHash,
      teamRaw: BASE.teamRaw,
      departmentRaw: BASE.departmentRaw,
      salaryRaw: BASE.salaryRaw,
      employmentTypeRaw: BASE.employmentTypeRaw,
      workplaceRaw: BASE.workplaceRaw,
      locationRaw: BASE.locationRaw,
      titleRaw: BASE.titleRaw,
    };
    expect(computeInputHash(reordered)).toBe(hash);
  });

  test('pins the encoding: a change to it must bump INPUT_HASH_VERSION (the vector was recomputed outside the code for version 3, in Python)', () => {
    expect(INPUT_HASH_VERSION).toBe(3);
    expect(computeInputHash(BASE)).toBe('bae392b1145762922ea120d820c3b410c7d0a7f2794cbb1650d2bc586807b8d9');
  });

  test.each(INPUT_HASH_FIELDS)('a change to %s changes the hash', (field) => {
    expect(computeInputHash({ ...BASE, [field]: `${BASE[field]} edited` })).not.toBe(computeInputHash(BASE));
  });

  test('the department is covered (C6 amendment, research-marketing §5.6)', () => {
    expect(INPUT_HASH_FIELDS).toContain('departmentRaw');
    expect(computeInputHash({ ...BASE, departmentRaw: 'Marketing' })).not.toBe(computeInputHash(BASE));
  });

  test('the team is covered, right after the department (D8a, backlog 167): it is not the department and not nothing', () => {
    expect(INPUT_HASH_FIELDS.indexOf('teamRaw')).toBe(INPUT_HASH_FIELDS.indexOf('departmentRaw') + 1);
    expect(computeInputHash({ ...BASE, teamRaw: 'Growth' })).not.toBe(computeInputHash(BASE));
    expect(computeInputHash({ ...BASE, teamRaw: null })).not.toBe(computeInputHash(BASE));
    // A team text is not a department text: the same words in the other field hash differently.
    expect(computeInputHash({ titleRaw: 'T', departmentRaw: 'Brand' })).not.toBe(computeInputHash({ titleRaw: 'T', teamRaw: 'Brand' }));
    // The version is part of what is hashed: versions never agree, even with no team.
    expect(INPUT_HASH_FIELDS).toEqual(['titleRaw', 'locationRaw', 'workplaceRaw', 'employmentTypeRaw', 'salaryRaw', 'departmentRaw', 'teamRaw', 'descHash', 'salaryStruct', 'locationsRaw']);
  });

  test('the structured pay and the location list are covered, at the end of the list (D9a-1, version 3)', () => {
    expect(INPUT_HASH_FIELDS.slice(-3)).toEqual(['descHash', 'salaryStruct', 'locationsRaw']);
    expect(computeInputHash({ ...BASE, salaryStruct: '["75000","95000","EUR","year"]' })).not.toBe(computeInputHash(BASE));
    expect(computeInputHash({ ...BASE, salaryStruct: null })).not.toBe(computeInputHash(BASE));
    expect(computeInputHash({ ...BASE, locationsRaw: '["Berlin, Germany","Paris"]' })).not.toBe(computeInputHash(BASE));
    expect(computeInputHash({ ...BASE, locationsRaw: null })).not.toBe(computeInputHash(BASE));
  });

  test('null, undefined and the empty string are the same "absent" value', () => {
    const absent = computeInputHash({ titleRaw: 'Designer' });
    expect(computeInputHash({ titleRaw: 'Designer', salaryRaw: null })).toBe(absent);
    expect(computeInputHash({ titleRaw: 'Designer', salaryRaw: '', departmentRaw: '', teamRaw: '' })).toBe(absent);
    expect(computeInputHash({ titleRaw: 'Designer', salaryRaw: ' ' })).not.toBe(absent);
  });

  test('values cannot slide across a field boundary', () => {
    const a = computeInputHash({ titleRaw: 'ab', locationRaw: 'c' });
    const b = computeInputHash({ titleRaw: 'a', locationRaw: 'bc' });
    const c = computeInputHash({ titleRaw: 'abc' });
    const d = computeInputHash({ locationRaw: 'abc' });
    expect(new Set([a, b, c, d]).size).toBe(4);
  });

  test('values are hashed as stored: case, whitespace and Unicode form all count', () => {
    const hash = computeInputHash(BASE);
    expect(computeInputHash({ ...BASE, titleRaw: BASE.titleRaw?.toLowerCase() })).not.toBe(hash);
    expect(computeInputHash({ ...BASE, titleRaw: `${BASE.titleRaw} ` })).not.toBe(hash);
    expect(computeInputHash({ ...BASE, locationRaw: 'Zürich' })).not.toBe(computeInputHash({ ...BASE, locationRaw: 'Zürich' }));
  });

  test('handles multi-byte text without error', () => {
    expect(computeInputHash({ titleRaw: 'プロダクトデザイナー', descHash: '😀' })).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('canonicalSalary', () => {
  const pay = (min: number | null, max: number | null, currency: string | null = 'EUR', period: string | null = 'year') => ({ min, max, currency, period });

  test.each([
    ['no pay', null, null],
    ['a range', pay(60000, 80000), '["60000","80000","EUR","year"]'],
    ['a minimum only', pay(60000, null), '["60000",null,"EUR","year"]'],
    ['a maximum only (Recruitee-style: same amount, other member)', pay(null, 60000), '[null,"60000","EUR","year"]'],
    ['null members everywhere', pay(null, null, null, null), '[null,null,null,null]'],
    ['no currency, no period', pay(1, 2, null, null), '["1","2",null,null]'],
    ['1e3 is 1000', pay(1e3, 2e3), '["1000","2000","EUR","year"]'],
    ['-0 is 0', pay(-0, 5), '["0","5","EUR","year"]'],
    ['a fraction', pay(12.5, 13.75, 'USD', 'hour'), '["12.5","13.75","USD","hour"]'],
  ])('%s', (_name, salary, expected) => {
    expect(canonicalSalary(salary)).toBe(expected);
  });

  test('1e3 and 1000, -0 and 0 are the same text; minimum-only and maximum-only are not', () => {
    expect(canonicalSalary(pay(1e3, null))).toBe(canonicalSalary(pay(1000, null)));
    expect(canonicalSalary(pay(-0, null))).toBe(canonicalSalary(pay(0, null)));
    expect(canonicalSalary(pay(60000, null))).not.toBe(canonicalSalary(pay(null, 60000)));
    expect(canonicalSalary(pay(1, 2, 'EUR'))).not.toBe(canonicalSalary(pay(1, 2, 'USD')));
    expect(canonicalSalary(pay(1, 2, 'EUR', 'year'))).not.toBe(canonicalSalary(pay(1, 2, 'EUR', 'month')));
  });
});

describe('canonicalLocations', () => {
  test.each([
    ['an empty list is no value', [], null],
    ['one entry', ['Berlin'], '["Berlin"]'],
    ['two entries, in order', ['Berlin', 'Paris'], '["Berlin","Paris"]'],
    ['quotes and backslashes are escaped', ['A "B" \\ C'], '["A \\"B\\" \\\\ C"]'],
  ])('%s', (_name, list, expected) => {
    expect(canonicalLocations(list)).toBe(expected);
  });

  test('order, entry boundaries and whitespace all matter', () => {
    expect(canonicalLocations(['A | B'])).not.toBe(canonicalLocations(['A', 'B']));
    expect(canonicalLocations(['A', 'B'])).not.toBe(canonicalLocations(['B', 'A']));
    expect(canonicalLocations(['Berlin'])).not.toBe(canonicalLocations(['Berlin ']));
    expect(canonicalLocations(['Berlin'])).not.toBe(canonicalLocations([' Berlin']));
  });
});
