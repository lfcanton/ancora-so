/** Salary (row D10b, decision 7): validation of the structured pay only. */
import { describe, expect, test } from 'vitest';
import { CURRENCY_CODES } from './currencies.ts';
import { classifySalary, MAX_AMOUNT } from './salary.ts';
import { SALARY_CASES } from './testing/cases.ts';
import { REAL_SAMPLES } from './testing/realSamples.ts';
import { SALARY_PERIODS } from './types.ts';

describe('the cases', () => {
  test.each(SALARY_CASES.map((row) => [row.name, row] as const))('%s', (_name, row) => {
    const result = classifySalary(row.input);
    expect(result.salary).toEqual(row.expected);
    expect(result.rules).toEqual(row.expected === null ? (row.input === null || row.input === undefined ? [] : [expect.stringMatching(/^salary\.rejected\./)]) : ['salary.structured']);
  });

  test('every case marked real is a salary of the recorded samples', () => {
    const real = new Set(REAL_SAMPLES.flatMap((row) => (row[6] === null ? [] : [JSON.stringify(row[6])])));
    for (const row of SALARY_CASES) if (row.real === true) expect(real.has(JSON.stringify(row.input)), row.name).toBe(true);
  });
});

describe('the tables', () => {
  test('every period of the closed list, every currency of the table (positive), and a lower-case or fabricated code (negative)', () => {
    for (const period of SALARY_PERIODS) expect(classifySalary({ min: 1, max: 2, currency: 'EUR', period }).salary?.period, period).toBe(period);
    expect(SALARY_PERIODS).toContain('week');
    expect(new Set(CURRENCY_CODES).size).toBe(CURRENCY_CODES.length);
    for (const code of CURRENCY_CODES) {
      expect(code, code).toMatch(/^[A-Z]{3}$/);
      expect(classifySalary({ min: 1, max: 2, currency: code, period: 'year' }).salary?.currency, code).toBe(code);
      expect(classifySalary({ min: 1, max: 2, currency: code.toLowerCase(), period: 'year' }).salary, code.toLowerCase()).toBeNull();
    }
    expect(CURRENCY_CODES.length).toBeGreaterThan(150);
    for (const code of ['EUR', 'USD', 'GBP', 'CAD', 'CHF', 'SEK', 'NOK', 'DKK', 'PLN', 'AUD', 'JPY', 'BRL', 'INR', 'SGD']) expect(CURRENCY_CODES).toContain(code);
    expect(CURRENCY_CODES).toContain('XCG');
    for (const retired of ['HRK', 'SLL', 'VEF', 'ANG', 'ZWL', 'XAU', 'XXX']) expect(CURRENCY_CODES).not.toContain(retired);
  });

  test('the amount limit is the PostgreSQL integer', () => {
    expect(MAX_AMOUNT).toBe(2_147_483_647);
  });

  test('every real salary of the samples is kept', () => {
    for (const row of REAL_SAMPLES) if (row[6] !== null) expect(classifySalary(row[6]).salary, JSON.stringify(row[6])).not.toBeNull();
  });
});

describe('robustness', () => {
  test('never throws on any value, never converts, never infers', () => {
    for (const value of [undefined, null, 0, 1, '', 'x', [], {}, true, Symbol('x'), () => 1, { min: BigInt(1) }, { currency: {} }, Object.create(null), JSON.parse('{"__proto__": {"min": 1}}')]) {
      expect(() => classifySalary(value)).not.toThrow();
    }
    expect(classifySalary({ min: 5000, max: 6000, currency: 'EUR', period: 'year' }).salary).toEqual({ min: 5000, max: 6000, currency: 'EUR', period: 'year' });
    // an inherited member is not a member
    const inherited = Object.create({ min: 1, max: 2, currency: 'EUR', period: 'year' });
    expect(classifySalary(inherited).salary).toBeNull();
  });

  test('the result is a fresh object', () => {
    const input = { min: 1, max: 2, currency: 'EUR', period: 'year' };
    const first = classifySalary(input).salary;
    const second = classifySalary(input).salary;
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(first).not.toBe(input);
  });
});
