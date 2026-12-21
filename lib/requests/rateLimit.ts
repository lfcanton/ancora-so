/**
 * Daily per-IP-hash rate limiting for the request-writing routes (W7, AC-D4,
 * AC-C2, §4.3). Shares the `RateLimiter` port with W6's metrics seam
 * (`lib/metrics/beacon.ts`): `allow({ ipHash, nowMs })`, where `nowMs` is the
 * server clock and the UTC day is derived from it. No `next/*` here.
 *
 * The bounded in-memory limiter is for dev and tests only: at most
 * `MAX_RATE_LIMIT_KEYS` (day, ipHash) keys are kept and keys older than 7 days
 * are pruned. The safe production default denies everything; the production
 * request sinks already answer `unavailable` until S1 connects Redis, so a
 * production limiter never lets a write through on its own.
 */
import type { RateLimiter, RateLimitInput } from '../metrics';
import { isE2eEnabled, type SeamEnv } from '../e2e/seam';

export type { RateLimiter, RateLimitInput };

export const RECHECK_DAILY_LIMIT = 10;
export const SUGGEST_DAILY_LIMIT = 5;
export const RATE_LIMIT_DAYS_KEPT = 7;
export const MAX_RATE_LIMIT_KEYS = 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const IP_HASH_PATTERN = /^[0-9a-f]{16}$/;

/** UTC day `YYYY-MM-DD` for an epoch-millisecond timestamp, or null if invalid. */
export function rateLimitDay(nowMs: number): string | null {
  if (typeof nowMs !== 'number' || !Number.isFinite(nowMs)) return null;
  const date = new Date(nowMs);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function dayStartMs(day: string): number | null {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ms) ? ms : null;
}

interface RateEntry {
  day: string;
  ipHash: string;
  count: number;
}

/**
 * Bounded in-memory daily limiter keyed by (UTC day, salted IP hash). Dev and
 * tests only: it is per-process and is replaced by Redis in S1.
 */
export class InMemoryDailyRateLimiter implements RateLimiter {
  private readonly counts = new Map<string, RateEntry>();
  readonly limit: number;

  constructor(limit: number) {
    if (!Number.isInteger(limit) || limit < 1) {
      throw new RangeError('limit must be a positive integer');
    }
    this.limit = limit;
  }

  allow(input: RateLimitInput): boolean {
    if (!input || typeof input !== 'object') return false;
    const { ipHash, nowMs } = input;
    if (typeof ipHash !== 'string' || !IP_HASH_PATTERN.test(ipHash)) {
      return false;
    }
    const day = rateLimitDay(nowMs);
    if (day === null) return false;
    this.prune(day);
    const key = `${day}:${ipHash}`;
    const current = this.counts.get(key);
    if (current !== undefined) {
      if (current.count >= this.limit) return false;
      current.count += 1;
      return true;
    }
    if (this.counts.size >= MAX_RATE_LIMIT_KEYS) {
      const oldest = this.counts.keys().next().value;
      if (oldest !== undefined) this.counts.delete(oldest);
    }
    this.counts.set(key, { day, ipHash, count: 1 });
    return true;
  }

  private prune(currentDay: string): void {
    const currentMs = dayStartMs(currentDay);
    if (currentMs === null) return;
    for (const [key, entry] of this.counts) {
      const ms = dayStartMs(entry.day);
      if (ms === null || currentMs - ms >= RATE_LIMIT_DAYS_KEPT * DAY_MS) {
        this.counts.delete(key);
      }
    }
  }

  count(day: string, ipHash: string): number {
    return this.counts.get(`${day}:${ipHash}`)?.count ?? 0;
  }

  get size(): number {
    return this.counts.size;
  }

  clear(): void {
    this.counts.clear();
  }
}

/** Safe production default until S1: denies every write. */
export class DenyAllRateLimiter implements RateLimiter {
  allow(): boolean {
    return false;
  }
}

/**
 * Single swap point for a daily limiter implementation. S1 replaces the
 * production branch with a Redis-backed limiter; the in-memory branch is for
 * dev and tests only.
 */
export function createDefaultDailyRateLimiter(
  limit: number,
  nodeEnv: string | undefined = process.env.NODE_ENV,
  env: SeamEnv = process.env,
): RateLimiter {
  if (isE2eEnabled(env)) return new InMemoryDailyRateLimiter(limit);
  return nodeEnv === 'production'
    ? new DenyAllRateLimiter()
    : new InMemoryDailyRateLimiter(limit);
}
