/**
 * Pure date, salary and freshness formatting for the job facts page (W4a).
 *
 * No Next imports and no clock reads: callers pass ISO strings and the
 * request-time `now`. Every server-rendered date uses UTC so the HTML does
 * not depend on the server's local time zone, and no relative age is printed
 * in the server HTML (the client computes the receipt age from verified_at
 * against the serverNow-anchored clock).
 */
import type { Salary } from '../data/schema';
import type { FactsWorkMode } from '../../components/product/FactsBody';

const DAY_MS = 24 * 60 * 60 * 1000;

function toMillis(value: string | number | Date | null | undefined): number | null {
  if (value === null || value === undefined) return null;
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'number'
        ? value
        : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Short absolute date in UTC, for example "Dec 18". */
export function formatShortDateUtc(
  value: string | number | Date | null | undefined,
): string | null {
  const ms = toMillis(value);
  if (ms === null) return null;
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(ms));
}

/** Absolute date with an explicit UTC label, for example "Dec 18, 2026 UTC". */
export function formatDateUtcLabel(
  value: string | number | Date | null | undefined,
): string | null {
  const ms = toMillis(value);
  if (ms === null) return null;
  const formatted = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(ms));
  return `${formatted} UTC`;
}

/** Absolute check time fallback for the SSR receipt, e.g. "Dec 20, 10:42 UTC". */
export function checkedFallbackLabel(verifiedAt: string | null | undefined): string {
  const ms = toMillis(verifiedAt);
  if (ms === null) return '';
  const formatted = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'UTC',
  }).format(new Date(ms));
  return `${formatted} UTC`;
}

/** UTC calendar-day key (YYYY-MM-DD), used to compare posted and first-seen dates. */
export function utcDayKey(
  value: string | number | Date | null | undefined,
): string | null {
  const ms = toMillis(value);
  if (ms === null) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Same display rule as the fixture's `formatSalary` for result rows. */
export function formatSalary(salary: Salary | null | undefined): string | null {
  if (!salary) return null;
  const symbols: Record<string, string> = {
    EUR: '€',
    GBP: '£',
    USD: '$',
    NZD: 'NZ$',
  };
  const prefix = symbols[salary.cur] ?? `${salary.cur} `;
  const amount = (value: number): string => {
    if (Math.abs(value) >= 1000) {
      const thousands = value / 1000;
      const rounded = Number.isInteger(thousands)
        ? String(thousands)
        : String(Number(thousands.toFixed(1)));
      return `${rounded}k`;
    }
    return String(value);
  };
  const range =
    salary.max !== null && salary.max !== salary.min
      ? `${amount(salary.min)}–${amount(salary.max)}`
      : amount(salary.min);
  return `${prefix}${range} / ${salary.per}`;
}

/** Minutes since verified_at at a now value; null when either is invalid. */
export function ageMinutesSince(
  verifiedAt: string,
  now: string | number | Date,
): number | null {
  const verifiedMs = toMillis(verifiedAt);
  const nowMs = toMillis(now);
  if (verifiedMs === null || nowMs === null) return null;
  return Math.max(0, (nowMs - verifiedMs) / 60000);
}

/** Whole days from now until an ISO date (used only for tests and metadata). */
export function daysUntil(
  target: string | null | undefined,
  now: string | number | Date,
): number | null {
  const targetMs = toMillis(target);
  const nowMs = toMillis(now);
  if (targetMs === null || nowMs === null) return null;
  return Math.round((targetMs - nowMs) / DAY_MS);
}

export function workModeLabel(mode: FactsWorkMode | null | undefined): string | null {
  if (!mode) return null;
  return mode === 'onsite' ? 'On-site' : mode === 'hybrid' ? 'Hybrid' : 'Remote';
}
