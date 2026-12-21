/**
 * Server-side salted IP hashing (W7, AC-D4, AC-C2, AC-B2).
 *
 * Reads the client address from the request headers, hashes it with
 * HMAC-SHA-256 truncated to 16 lowercase hex and returns only the hash. The
 * raw IP is never stored, logged, echoed or returned by the writing routes.
 *
 * The salt rotates at UTC midnight. When `JB_IP_SALT` is set, each UTC day's
 * salt is derived from it (`HMAC(JB_IP_SALT, day)`), so every instance agrees
 * for that day; otherwise a per-process random 32-byte salt is created for the
 * day and kept in memory. Random salts older than 7 days are deleted; hashes
 * themselves are dropped from stored entries after 7 days by the sinks.
 *
 * Node-only module (`node:crypto`), imported only by the route handlers and
 * unit tests, never by client components.
 */
import { createHmac, randomBytes } from 'node:crypto';

export const IP_HASH_LENGTH = 16;
export const IP_SALT_RETENTION_DAYS = 7;
export const IP_SALT_DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const DAY_MS = 24 * 60 * 60 * 1000;

const randomSalts = new Map<string, string>();

function dayStartMs(day: string): number | null {
  const ms = Date.parse(`${day}T00:00:00.000Z`);
  return Number.isFinite(ms) ? ms : null;
}

function pruneRandomSalts(currentDay: string): void {
  const currentMs = dayStartMs(currentDay);
  if (currentMs === null) return;
  for (const day of randomSalts.keys()) {
    const ms = dayStartMs(day);
    if (ms === null || currentMs - ms >= IP_SALT_RETENTION_DAYS * DAY_MS) {
      randomSalts.delete(day);
    }
  }
}

function dailySalt(day: string): string {
  const master =
    typeof process !== 'undefined' && process.env
      ? process.env.JB_IP_SALT
      : undefined;
  if (typeof master === 'string' && master.trim() !== '') {
    // Deterministic per UTC day: the daily salt rotates at midnight.
    return createHmac('sha256', master).update(`ancora-ip-salt:${day}`).digest('hex');
  }
  const existing = randomSalts.get(day);
  if (existing !== undefined) return existing;
  pruneRandomSalts(day);
  const salt = randomBytes(32).toString('hex');
  randomSalts.set(day, salt);
  return salt;
}

/** UTC calendar day `YYYY-MM-DD` for a valid Date; throws on an invalid date. */
export function ipSaltDay(date: Date): string {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) {
    throw new RangeError('Invalid date');
  }
  return date.toISOString().slice(0, 10);
}

/**
 * Salted, daily-rotating 16-hex hash of a client IP. Never returns or stores
 * the raw IP.
 */
export function hashIp(ip: string, now: Date = new Date()): string {
  const day = ipSaltDay(now);
  const subject = typeof ip === 'string' && ip.length > 0 ? ip : 'unknown';
  const salt = dailySalt(day);
  return createHmac('sha256', salt)
    .update(subject, 'utf8')
    .digest('hex')
    .slice(0, IP_HASH_LENGTH);
}

function firstHeaderValue(request: Request, name: string): string {
  const raw = request.headers.get(name);
  if (typeof raw !== 'string') return '';
  const first = raw.split(',')[0]?.trim() ?? '';
  return first;
}

/**
 * Client address from the hosting headers (Vercel first, then proxy
 * conventions). Returns `unknown` when absent so every request still hashes
 * to one shared rate-limit bucket. Callers must hash this value and never
 * store or log it.
 */
export function clientIpFromRequest(request: Request): string {
  const candidates = [
    firstHeaderValue(request, 'x-vercel-forwarded-for'),
    firstHeaderValue(request, 'x-forwarded-for'),
    firstHeaderValue(request, 'x-real-ip'),
  ];
  for (const candidate of candidates) {
    if (candidate.length > 0) return candidate;
  }
  return 'unknown';
}

/** Hash the request's client address for the given time. */
export function hashRequestIp(request: Request, now: Date = new Date()): string {
  return hashIp(clientIpFromRequest(request), now);
}

/** Test seam: forget the in-memory random salts. */
export function resetIpSaltMemoryForTests(): void {
  randomSalts.clear();
}

/** Test introspection: number of random daily salts currently held. */
export function ipSaltMemorySizeForTests(): number {
  return randomSalts.size;
}
