// Row D26d, W-AC4: the relative posted-date phrase is described, never turned into a timestamp.
import { describe, expect, test } from 'vitest';
import { CLOCK_SKEW_MS, describeListedAs, MAX_RELATIVE_DAYS, relativeDate, RELATIVE_KINDS, type RelativeDate } from './relativeDate.ts';

const FETCHED = new Date('2026-12-24T10:00:00.000Z');
const HOUR = 3_600_000;

describe('relativeDate: the four forms, a variant, garbage and an empty string', () => {
  const cases: readonly { readonly name: string; readonly raw: string; readonly expected: RelativeDate }[] = [
    // the four forms
    { name: 'Posted Today', raw: 'Posted Today', expected: { kind: 'today' } },
    { name: 'Posted Yesterday', raw: 'Posted Yesterday', expected: { kind: 'yesterday' } },
    { name: 'Posted 3 Days Ago', raw: 'Posted 3 Days Ago', expected: { kind: 'days', days: 3 } },
    { name: 'Posted 30+ Days Ago is a LOWER bound', raw: 'Posted 30+ Days Ago', expected: { kind: 'over', days: 30 } },
    // number boundaries
    { name: 'Posted 1 Day Ago (singular)', raw: 'Posted 1 Day Ago', expected: { kind: 'days', days: 1 } },
    { name: 'Posted 2 Days Ago', raw: 'Posted 2 Days Ago', expected: { kind: 'days', days: 2 } },
    { name: 'Posted 29 Days Ago', raw: 'Posted 29 Days Ago', expected: { kind: 'days', days: 29 } },
    { name: 'Posted 30 Days Ago (no plus: exactly 30)', raw: 'Posted 30 Days Ago', expected: { kind: 'days', days: 30 } },
    { name: 'Posted 31 Days Ago', raw: 'Posted 31 Days Ago', expected: { kind: 'days', days: 31 } },
    { name: 'Posted 999 Days Ago (three digits)', raw: 'Posted 999 Days Ago', expected: { kind: 'days', days: 999 } },
    { name: 'Posted 1000 Days Ago is not a form (four digits)', raw: 'Posted 1000 Days Ago', expected: { kind: 'unknown' } },
    { name: 'Posted 0 Days Ago is not a form (never "today")', raw: 'Posted 0 Days Ago', expected: { kind: 'unknown' } },
    { name: 'Posted 03 Days Ago (leading zero)', raw: 'Posted 03 Days Ago', expected: { kind: 'unknown' } },
    { name: 'Posted 7+ Days Ago keeps its lower bound', raw: 'Posted 7+ Days Ago', expected: { kind: 'over', days: 7 } },
    { name: 'Posted -3 Days Ago', raw: 'Posted -3 Days Ago', expected: { kind: 'unknown' } },
    { name: 'Posted 3.5 Days Ago', raw: 'Posted 3.5 Days Ago', expected: { kind: 'unknown' } },
    // case, space and locale variants
    { name: 'lower case', raw: 'posted today', expected: { kind: 'today' } },
    { name: 'upper case', raw: 'POSTED 3 DAYS AGO', expected: { kind: 'days', days: 3 } },
    { name: 'mixed case yesterday', raw: 'pOsTeD yEsTeRdAy', expected: { kind: 'yesterday' } },
    { name: 'surrounding white space', raw: '  Posted Today \n', expected: { kind: 'today' } },
    { name: 'a run of spaces between words', raw: 'Posted   3   Days   Ago', expected: { kind: 'days', days: 3 } },
    { name: 'a no-break space between words', raw: 'Posted Today', expected: { kind: 'today' } },
    { name: 'a Spanish phrase (any other locale is unknown, never a guess)', raw: 'Publicado hace 3 días', expected: { kind: 'unknown' } },
    { name: 'a German phrase', raw: 'Vor 3 Tagen veröffentlicht', expected: { kind: 'unknown' } },
    // garbage
    { name: 'a date', raw: '2026-12-24', expected: { kind: 'unknown' } },
    { name: 'a date-time', raw: '2026-12-24T10:00:00Z', expected: { kind: 'unknown' } },
    { name: 'text before the phrase', raw: 'Job Posted Today', expected: { kind: 'unknown' } },
    { name: 'text after the phrase', raw: 'Posted Today!', expected: { kind: 'unknown' } },
    { name: 'a second phrase', raw: 'Posted Today Posted Yesterday', expected: { kind: 'unknown' } },
    { name: 'Posted Tomorrow', raw: 'Posted Tomorrow', expected: { kind: 'unknown' } },
    { name: 'Posted 3 Weeks Ago', raw: 'Posted 3 Weeks Ago', expected: { kind: 'unknown' } },
    { name: 'Posted Days Ago (no number)', raw: 'Posted Days Ago', expected: { kind: 'unknown' } },
    { name: 'Posted 3 Days', raw: 'Posted 3 Days', expected: { kind: 'unknown' } },
    { name: 'Posted 3++ Days Ago', raw: 'Posted 3++ Days Ago', expected: { kind: 'unknown' } },
    { name: 'a script', raw: '<script>alert(1)</script>', expected: { kind: 'unknown' } },
    { name: 'a long run', raw: 'Posted '.repeat(10_000), expected: { kind: 'unknown' } },
    { name: 'a newline inside the phrase', raw: 'Posted\nToday', expected: { kind: 'today' } }, // white space is white space
    // empty
    { name: 'the empty string', raw: '', expected: { kind: 'unknown' } },
    { name: 'white space only', raw: ' \t\n', expected: { kind: 'unknown' } },
  ];

  test.each(cases)('$name', ({ raw, expected }) => {
    expect(relativeDate(raw, FETCHED)).toEqual(expected);
  });

  test('the result is a closed description: only the five kinds, and never a timestamp or a Date in it', () => {
    const kinds = new Set<string>();
    for (const { raw } of cases) {
      const result = relativeDate(raw, FETCHED);
      kinds.add(result.kind);
      expect(Object.keys(result).every((key) => key === 'kind' || key === 'days')).toBe(true);
      expect(JSON.stringify(result)).not.toMatch(/20\d\d-/);
      for (const value of Object.values(result)) expect(value instanceof Date).toBe(false);
    }
    expect([...kinds].sort()).toEqual([...RELATIVE_KINDS].sort());
  });

  test('days is set for days and over only, and over is a lower bound (30+ stays 30, never 31 and never an exact date)', () => {
    expect(relativeDate('Posted Today', FETCHED)).not.toHaveProperty('days');
    expect(relativeDate('Posted Yesterday', FETCHED)).not.toHaveProperty('days');
    expect(relativeDate('Posted 5 Days Ago', FETCHED)).toEqual({ kind: 'days', days: 5 });
    expect(relativeDate('Posted 30+ Days Ago', FETCHED)).toEqual({ kind: 'over', days: 30 });
    expect(MAX_RELATIVE_DAYS).toBe(999);
  });

  test('the answer does not depend on the anchor, which is only validated: the same phrase read years apart is the same description', () => {
    expect(relativeDate('Posted Today', new Date('2020-01-01T00:00:00Z'))).toEqual(relativeDate('Posted Today', new Date('2030-06-30T23:59:59Z')));
  });

  test('an invalid anchor is a RangeError (the caller forgot the check time), whatever the phrase', () => {
    expect(() => relativeDate('Posted Today', new Date(Number.NaN))).toThrow(RangeError);
    expect(() => relativeDate('garbage', new Date('nope'))).toThrow(RangeError);
  });

  test('the comment-level promise: the time zone of "Today" is unknown, so no function returns an instant (the module exports none)', async () => {
    const exported = await import('./relativeDate.ts');
    const names = Object.keys(exported);
    expect(names.filter((name) => /timestamp|toDate|postedAt|instant/i.test(name))).toEqual([]);
  });
});

describe('describeListedAs: a statement anchored to the check, never a date', () => {
  const cases: readonly { readonly name: string; readonly raw: string; readonly checkedAt: Date; readonly now: Date; readonly expected: string | null }[] = [
    { name: 'Today, checked 2 h ago (the brief\'s example)', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(FETCHED.getTime() + 2 * HOUR), expected: 'Listed as "Posted today" when read 2 h ago' },
    { name: 'Yesterday, just now', raw: 'Posted Yesterday', checkedAt: FETCHED, now: FETCHED, expected: 'Listed as "Posted yesterday" when read just now' },
    { name: '3 days, 59 s ago is still just now', raw: 'Posted 3 Days Ago', checkedAt: FETCHED, now: new Date(FETCHED.getTime() + 59_000), expected: 'Listed as "Posted 3 days ago" when read just now' },
    { name: '1 day singular', raw: 'Posted 1 Day Ago', checkedAt: FETCHED, now: new Date(FETCHED.getTime() + 60_000), expected: 'Listed as "Posted 1 day ago" when read 1 min ago' },
    { name: '30+ stays a lower bound', raw: 'Posted 30+ Days Ago', checkedAt: FETCHED, now: new Date(FETCHED.getTime() + 59 * 60_000), expected: 'Listed as "Posted 30+ days ago" when read 59 min ago' },
    { name: '47 h is still hours', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(FETCHED.getTime() + 47 * HOUR + 59 * 60_000), expected: 'Listed as "Posted today" when read 47 h ago' },
    { name: '48 h becomes days', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(FETCHED.getTime() + 48 * HOUR), expected: 'Listed as "Posted today" when read 2 days ago' },
    { name: 'read 10 days ago: "Posted Today" is still said as of the check', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(FETCHED.getTime() + 10 * 24 * HOUR), expected: 'Listed as "Posted today" when read 10 days ago' },
    { name: 'the phrase is shown canonical, not as the feed typed it', raw: 'pOSTED   tODAY', checkedAt: FETCHED, now: FETCHED, expected: 'Listed as "Posted today" when read just now' },
    { name: 'a clock a little behind (4 min) reads just now', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(FETCHED.getTime() - 4 * 60_000), expected: 'Listed as "Posted today" when read just now' },
    { name: 'a clock exactly at the skew allowance is still just now', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(FETCHED.getTime() - CLOCK_SKEW_MS), expected: 'Listed as "Posted today" when read just now' },
    { name: 'checked in the future beyond the allowance is not said', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(FETCHED.getTime() - CLOCK_SKEW_MS - 1), expected: null },
    { name: 'an unknown phrase is not said', raw: 'Publicado hace 3 días', checkedAt: FETCHED, now: FETCHED, expected: null },
    { name: 'an empty phrase is not said', raw: '', checkedAt: FETCHED, now: FETCHED, expected: null },
    { name: 'an invalid checkedAt is not said', raw: 'Posted Today', checkedAt: new Date(Number.NaN), now: FETCHED, expected: null },
    { name: 'an invalid now is not said', raw: 'Posted Today', checkedAt: FETCHED, now: new Date(Number.NaN), expected: null },
  ];

  test.each(cases)('$name', ({ raw, checkedAt, now, expected }) => {
    expect(describeListedAs(raw, checkedAt, now)).toBe(expected);
  });

  test('D26d-9: no sentence says "checked": that word is reserved for the last healthy fetch of the board (principle 1); the sentence says when the phrase was READ', () => {
    for (const { raw, checkedAt, now } of cases) {
      const sentence = describeListedAs(raw, checkedAt, now);
      if (sentence !== null) {
        expect(sentence).not.toMatch(/checked/i);
        expect(sentence).toContain(' when read ');
      }
    }
  });

  test('no sentence carries a calendar date or a year', () => {
    for (const { raw, checkedAt, now } of cases) {
      const sentence = describeListedAs(raw, checkedAt, now);
      if (sentence !== null) expect(sentence).not.toMatch(/\d{4}|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i);
    }
  });
});
