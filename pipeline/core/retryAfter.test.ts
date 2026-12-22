import { describe, expect, test } from 'vitest';
import { parseRetryAfter, type RetryAfter } from './retryAfter.ts';

const NOW = new Date('2026-12-22T10:00:00.000Z');

describe('parseRetryAfter: state table', () => {
  const cases: [string, string | null | undefined, RetryAfter][] = [
    ['null header', null, { kind: 'absent' }],
    ['undefined header', undefined, { kind: 'absent' }],
    ['empty header', '', { kind: 'absent' }],
    ['blank header', '   ', { kind: 'absent' }],
    ['seconds', '120', { kind: 'delay', ms: 120_000, form: 'seconds' }],
    ['zero seconds', '0', { kind: 'delay', ms: 0, form: 'seconds' }],
    ['seconds with spaces around', ' 30 ', { kind: 'delay', ms: 30_000, form: 'seconds' }],
    ['leading zeros', '007', { kind: 'delay', ms: 7_000, form: 'seconds' }],
    ['24 hours exactly', '86400', { kind: 'delay', ms: 86_400_000, form: 'seconds' }],
    ['a date in the future', 'Tue, 22 Dec 2026 12:00:00 GMT', { kind: 'delay', ms: 7_200_000, form: 'http-date' }],
    ['a date in the past', 'Mon, 21 Dec 2026 09:00:00 GMT', { kind: 'delay', ms: 0, form: 'http-date' }],
    ['a date equal to now', 'Tue, 22 Dec 2026 10:00:00 GMT', { kind: 'delay', ms: 0, form: 'http-date' }],
    ['a negative number', '-5', { kind: 'invalid', raw: '-5' }],
    ['a plus sign', '+5', { kind: 'invalid', raw: '+5' }],
    ['a fraction', '1.5', { kind: 'invalid', raw: '1.5' }],
    ['a unit', '5 s', { kind: 'invalid', raw: '5 s' }],
    ['two values', '120, 240', { kind: 'invalid', raw: '120, 240' }],
    ['words', 'soon', { kind: 'invalid', raw: 'soon' }],
    ['an ISO date', '2026-12-22T12:00:00Z', { kind: 'invalid', raw: '2026-12-22T12:00:00Z' }],
    ['a wrong weekday', 'Mon, 22 Dec 2026 12:00:00 GMT', { kind: 'invalid', raw: 'Mon, 22 Dec 2026 12:00:00 GMT' }],
    ['an impossible day', 'Tue, 31 Feb 2026 12:00:00 GMT', { kind: 'invalid', raw: 'Tue, 31 Feb 2026 12:00:00 GMT' }],
    ['a non-GMT zone', 'Tue, 22 Dec 2026 12:00:00 PST', { kind: 'invalid', raw: 'Tue, 22 Dec 2026 12:00:00 PST' }],
  ];
  test.each(cases)('%s', (_name, raw, expected) => {
    expect(parseRetryAfter(raw, NOW)).toEqual(expected);
  });

  test('an absurdly long digit string is infinite, never NaN', () => {
    const parsed = parseRetryAfter('9'.repeat(400), NOW);
    expect(parsed).toEqual({ kind: 'delay', ms: Number.POSITIVE_INFINITY, form: 'seconds' });
  });

  test('a huge but finite number keeps its value', () => {
    expect(parseRetryAfter('31536000000', NOW)).toEqual({ kind: 'delay', ms: 31_536_000_000_000, form: 'seconds' });
  });
});
