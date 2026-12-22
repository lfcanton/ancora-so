import { describe, expect, test } from 'vitest';
import { computeInputHash, INPUT_HASH_FIELDS, INPUT_HASH_VERSION, type InputHashInput } from './inputHash.ts';

const BASE: InputHashInput = {
  titleRaw: 'Senior Product Designer (m/f/d)',
  locationRaw: 'Berlin, Germany',
  workplaceRaw: 'hybrid',
  employmentTypeRaw: 'Full-time',
  salaryRaw: '€75k–90k',
  departmentRaw: 'Design',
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
      departmentRaw: BASE.departmentRaw,
      salaryRaw: BASE.salaryRaw,
      employmentTypeRaw: BASE.employmentTypeRaw,
      workplaceRaw: BASE.workplaceRaw,
      locationRaw: BASE.locationRaw,
      titleRaw: BASE.titleRaw,
    };
    expect(computeInputHash(reordered)).toBe(hash);
  });

  test('pins the encoding: a change to it must bump INPUT_HASH_VERSION', () => {
    expect(INPUT_HASH_VERSION).toBe(1);
    expect(computeInputHash(BASE)).toBe('7c5404444bf43b736454f2c9a124e4fe99d0005cf9a91ad5d375b23a530294a0');
  });

  test.each(INPUT_HASH_FIELDS)('a change to %s changes the hash', (field) => {
    expect(computeInputHash({ ...BASE, [field]: `${BASE[field]} edited` })).not.toBe(computeInputHash(BASE));
  });

  test('the department is covered (C6 amendment, research-marketing §5.6)', () => {
    expect(INPUT_HASH_FIELDS).toContain('departmentRaw');
    expect(computeInputHash({ ...BASE, departmentRaw: 'Marketing' })).not.toBe(computeInputHash(BASE));
  });

  test('null, undefined and the empty string are the same "absent" value', () => {
    const absent = computeInputHash({ titleRaw: 'Designer' });
    expect(computeInputHash({ titleRaw: 'Designer', salaryRaw: null })).toBe(absent);
    expect(computeInputHash({ titleRaw: 'Designer', salaryRaw: '', departmentRaw: '' })).toBe(absent);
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
