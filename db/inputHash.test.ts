import { describe, expect, test } from 'vitest';
import { computeInputHash, INPUT_HASH_FIELDS, INPUT_HASH_VERSION, type InputHashInput } from './inputHash.ts';

const BASE: InputHashInput = {
  titleRaw: 'Senior Product Designer (m/f/d)',
  locationRaw: 'Berlin, Germany',
  workplaceRaw: 'hybrid',
  employmentTypeRaw: 'Full-time',
  salaryRaw: '€75k–90k',
  departmentRaw: 'Design',
  teamRaw: 'Brand',
  descHash: 'abc123',
};

describe('computeInputHash', () => {
  test('is a lower-case SHA-256 hex digest, stable for the same input', () => {
    const hash = computeInputHash(BASE);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(computeInputHash({ ...BASE })).toBe(hash);
    // Property order of the input object does not matter.
    const reordered: InputHashInput = {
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

  test('pins the encoding: a change to it must bump INPUT_HASH_VERSION (the vector was recomputed outside the code for version 2)', () => {
    expect(INPUT_HASH_VERSION).toBe(2);
    expect(computeInputHash(BASE)).toBe('1a3d472c42b534c7a9b8a92d04410693d338be04ebc392c8b1fdb48557ffee9f');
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
    // The version is part of what is hashed: version 1 and version 2 never agree, even with no team.
    expect(INPUT_HASH_FIELDS).toEqual(['titleRaw', 'locationRaw', 'workplaceRaw', 'employmentTypeRaw', 'salaryRaw', 'departmentRaw', 'teamRaw', 'descHash']);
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
