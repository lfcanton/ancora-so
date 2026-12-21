import { describe, expect, test } from 'vitest';
import {
  DenyAllRateLimiter,
  InMemoryDailyRateLimiter,
  MAX_RATE_LIMIT_KEYS,
  RATE_LIMIT_DAYS_KEPT,
  createDefaultDailyRateLimiter,
  rateLimitDay,
  type RateLimitInput,
} from './rateLimit';

const HASH_A = '0123456789abcdef';
const HASH_B = 'fedcba9876543210';
const NOON = Date.parse('2026-12-20T12:00:00.000Z');
const NEXT_DAY = Date.parse('2026-12-21T00:00:01.000Z');
const EIGHT_DAYS_LATER = Date.parse('2026-12-28T12:00:00.000Z');

function input(ipHash: string, nowMs: number): RateLimitInput {
  return { ipHash, nowMs };
}

describe('daily RateLimiter shared with the W6 seam (W7)', () => {
  test('allows up to the limit per (UTC day, ip hash), then denies', () => {
    const limiter = new InMemoryDailyRateLimiter(10);
    for (let attempt = 0; attempt < 10; attempt += 1) {
      expect(limiter.allow(input(HASH_A, NOON + attempt)), `${attempt}`).toBe(true);
    }
    expect(limiter.allow(input(HASH_A, NOON + 10))).toBe(false);
    expect(limiter.count('2026-12-20', HASH_A)).toBe(10);
    // Another IP hash still has its own budget.
    expect(limiter.allow(input(HASH_B, NOON))).toBe(true);
    expect(limiter.count('2026-12-20', HASH_B)).toBe(1);
    // The next UTC day resets the count.
    expect(limiter.allow(input(HASH_A, NEXT_DAY))).toBe(true);
    expect(rateLimitDay(NOON)).toBe('2026-12-20');
    expect(rateLimitDay(NEXT_DAY)).toBe('2026-12-21');
    expect(limiter.count('2026-12-20', HASH_A)).toBe(10);
  });

  test('counts limits per limiter so 5 and 10 coexist', () => {
    const five = new InMemoryDailyRateLimiter(5);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(five.allow(input(HASH_A, NOON))).toBe(true);
    }
    expect(five.allow(input(HASH_A, NOON))).toBe(false);
  });

  test('rejects malformed hashes and invalid timestamps fail-closed', () => {
    const limiter = new InMemoryDailyRateLimiter(10);
    expect(limiter.allow(input('203.0.113.9', NOON))).toBe(false);
    expect(limiter.allow(input('0123456789ABCDEF', NOON))).toBe(false);
    expect(limiter.allow(input('', NOON))).toBe(false);
    expect(limiter.allow(input(HASH_A, Number.NaN))).toBe(false);
    expect(limiter.allow(null as unknown as RateLimitInput)).toBe(false);
    expect(limiter.size).toBe(0);
  });

  test('is bounded and prunes keys older than 7 days', () => {
    const limiter = new InMemoryDailyRateLimiter(10);
    for (let index = 0; index < MAX_RATE_LIMIT_KEYS + 5; index += 1) {
      const hash = index.toString(16).padStart(16, '0');
      expect(limiter.allow(input(hash, NOON))).toBe(true);
    }
    expect(limiter.size).toBeLessThanOrEqual(MAX_RATE_LIMIT_KEYS);

    // A fresh limiter prunes the old day after RATE_LIMIT_DAYS_KEPT days.
    const days = new InMemoryDailyRateLimiter(1);
    expect(days.allow(input(HASH_A, NOON))).toBe(true);
    expect(days.allow(input(HASH_A, EIGHT_DAYS_LATER))).toBe(true);
    expect(days.count('2026-12-20', HASH_A)).toBe(0);
    expect(days.count('2026-12-28', HASH_A)).toBe(1);
    expect(RATE_LIMIT_DAYS_KEPT).toBe(7);
  });

  test('production default denies every write; dev/test gets the in-memory limiter', () => {
    expect(createDefaultDailyRateLimiter(10, 'production')).toBeInstanceOf(
      DenyAllRateLimiter,
    );
    expect(createDefaultDailyRateLimiter(10, 'development')).toBeInstanceOf(
      InMemoryDailyRateLimiter,
    );
    expect(createDefaultDailyRateLimiter(10, 'test')).toBeInstanceOf(
      InMemoryDailyRateLimiter,
    );
    const deny: import('./rateLimit').RateLimiter = new DenyAllRateLimiter();
    expect(deny.allow(input(HASH_A, NOON))).toBe(false);
  });
});
