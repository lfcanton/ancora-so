// Row D27c (backlog 251 f): the shared rule for a posted date in the future, with a controlled clock. No request, no wall clock.
import { describe, expect, test } from 'vitest';
import { isPlausiblePostedDate } from './postedDate.ts';

const OBSERVED = new Date('2026-12-26T10:00:00.000Z');

describe('a posted date is trusted up to the observation day plus one day', () => {
  test.each<[string, string, boolean]>([
    ['a year ago', '2025-12-26T00:00:00.000Z', true],
    ['yesterday', '2026-12-25T00:00:00.000Z', true],
    ['the observation day, at midnight', '2026-12-26T00:00:00.000Z', true],
    ['the observation day, later than the observation instant (the same UTC day)', '2026-12-26T23:59:59.999Z', true],
    ['tomorrow, at midnight (the allowance)', '2026-12-27T00:00:00.000Z', true],
    ['tomorrow, at the end of the day (still the allowed day)', '2026-12-27T23:59:59.999Z', true],
    ['the day after tomorrow, at midnight', '2026-12-28T00:00:00.000Z', false],
    ['two days ahead, at midnight', '2026-12-28T00:00:00.000Z', false],
    ['a month ahead', '2027-01-26T00:00:00.000Z', false],
    ['the end of the range, 9999-12-31', '9999-12-31T00:00:00.000Z', false],
  ])('%s: %s is %s', (_name, posted, expected) => {
    expect(isPlausiblePostedDate(new Date(posted), OBSERVED)).toBe(expected);
  });

  test('the day is the UTC day of the observation: just before midnight UTC, tomorrow is still tomorrow', () => {
    const lateEvening = new Date('2026-12-26T23:59:59.999Z');
    expect(isPlausiblePostedDate(new Date('2026-12-27T00:00:00.000Z'), lateEvening)).toBe(true);
    expect(isPlausiblePostedDate(new Date('2026-12-28T00:00:00.000Z'), lateEvening)).toBe(false);
    const justAfter = new Date('2026-12-27T00:00:00.000Z');
    expect(isPlausiblePostedDate(new Date('2026-12-28T00:00:00.000Z'), justAfter)).toBe(true);
    expect(isPlausiblePostedDate(new Date('2026-12-29T00:00:00.000Z'), justAfter)).toBe(false);
  });

  test('an instant that is not a real instant trusts nothing', () => {
    expect(isPlausiblePostedDate(new Date('nope'), OBSERVED)).toBe(false);
    expect(isPlausiblePostedDate(new Date('2026-12-01T00:00:00.000Z'), new Date('nope'))).toBe(false);
  });
});
