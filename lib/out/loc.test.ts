import { describe, expect, test } from 'vitest';
import {
  parseLoc,
  parseLocFromParams,
  parseOptionalLocFromParams,
} from './loc';

describe('parseLoc (W5 click-out location index)', () => {
  test('accepts plain non-negative integer strings', () => {
    expect(parseLoc('0')).toBe(0);
    expect(parseLoc('1')).toBe(1);
    expect(parseLoc('2')).toBe(2);
    expect(parseLoc('10')).toBe(10);
    expect(parseLoc('9007199254740991')).toBe(Number.MAX_SAFE_INTEGER);
  });

  test('rejects missing, signed, decimal, padded, junk and unsafe values', () => {
    const bad: Array<string | null | undefined> = [
      null,
      undefined,
      '',
      ' ',
      ' 0',
      '0 ',
      '-1',
      '+1',
      '1.0',
      '1.5',
      '.5',
      '01',
      '00',
      '1abc',
      'abc',
      '0x1',
      '1e2',
      'Infinity',
      'NaN',
      '9007199254740992',
      '999999999999999999999999',
    ];
    for (const raw of bad) {
      expect(parseLoc(raw), String(raw)).toBeNull();
    }
  });

  test('the query must carry exactly one loc parameter', () => {
    expect(parseLocFromParams(new URLSearchParams('loc=0'))).toBe(0);
    expect(parseLocFromParams(new URLSearchParams('loc=2&other=x'))).toBe(2);
    expect(parseLocFromParams(new URLSearchParams(''))).toBeNull();
    expect(parseLocFromParams(new URLSearchParams('loc=0&loc=1'))).toBeNull();
    expect(parseLocFromParams(new URLSearchParams('loc='))).toBeNull();
  });

  test('optional loc: absent is allowed, present follows the strict rules', () => {
    expect(parseOptionalLocFromParams(new URLSearchParams(''))).toEqual({
      present: false,
      value: undefined,
    });
    expect(parseOptionalLocFromParams(new URLSearchParams('other=x'))).toEqual({
      present: false,
      value: undefined,
    });
    expect(parseOptionalLocFromParams(new URLSearchParams('loc=0'))).toEqual({
      present: true,
      value: 0,
    });
    expect(
      parseOptionalLocFromParams(new URLSearchParams('loc=2&other=x')),
    ).toEqual({ present: true, value: 2 });
    for (const query of ['loc=', 'loc=01', 'loc=0&loc=1', 'loc=-1', 'loc=abc']) {
      expect(
        parseOptionalLocFromParams(new URLSearchParams(query)),
        query,
      ).toEqual({ present: true, value: null });
    }
  });
});
