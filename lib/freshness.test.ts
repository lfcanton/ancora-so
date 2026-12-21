import { describe, expect, test } from 'vitest';
import {
  MAX_FUTURE_VERIFIED_SKEW_MS,
  clampedAgeMs,
  isVerifiedAhead,
} from './freshness';

describe('W11-2 shared verified_at future skew predicate', () => {
  const nowMs = Date.parse('2026-12-20T12:00:00.000Z');
  const at = (seconds: number) => new Date(nowMs + seconds * 1000).toISOString();
  const PAST_TEN_MIN = new Date(nowMs - 10 * 60 * 1000).toISOString();

  test('isVerifiedAhead is false at +4:59 and +5:00, true at +5:01, +6 min and +1 day', () => {
    expect(MAX_FUTURE_VERIFIED_SKEW_MS).toBe(5 * 60 * 1000);
    expect(isVerifiedAhead(at(4 * 60 + 59), nowMs)).toBe(false);
    expect(isVerifiedAhead(at(5 * 60), nowMs)).toBe(false);
    expect(isVerifiedAhead(at(5 * 60 + 1), nowMs)).toBe(true);
    expect(isVerifiedAhead(at(6 * 60), nowMs)).toBe(true);
    expect(isVerifiedAhead(at(24 * 60 * 60), nowMs)).toBe(true);
    expect(isVerifiedAhead('not-a-time', nowMs)).toBe(false);
  });

  test('clampedAgeMs returns 0 up to +5:00, the past age, and null beyond or invalid', () => {
    expect(clampedAgeMs(at(4 * 60 + 59), nowMs)).toBe(0);
    expect(clampedAgeMs(at(5 * 60), nowMs)).toBe(0);
    expect(clampedAgeMs(at(5 * 60 + 1), nowMs)).toBeNull();
    expect(clampedAgeMs(at(6 * 60), nowMs)).toBeNull();
    expect(clampedAgeMs(at(24 * 60 * 60), nowMs)).toBeNull();
    expect(clampedAgeMs(PAST_TEN_MIN, nowMs)).toBe(10 * 60 * 1000);
    expect(clampedAgeMs('not-a-time', nowMs)).toBeNull();
    expect(clampedAgeMs(at(0), Number.NaN)).toBeNull();
  });
});
