/**
 * Pure status selection for the job facts route (W4b).
 *
 * One switch decides what a `getJob` result means for the route, its response
 * status and its cache policy. The route renders by status, the proxy can set
 * the real 410 for confirmed closures, and metadata is chosen from the same
 * status so the page, metadata and HTTP response never disagree.
 */
import type {
  DataResult,
  JobPayload,
  UnavailableResult,
} from '../data';

export type JobPageStatus =
  | 'open'
  | 'closed'
  | 'unavailable'
  | 'notFound'
  | 'error';

/**
 * W4b-6 / contracts C1: closed pages are cached publicly for at most 300 s
 * (satisfies both AC-D2 "at most 1 h" and C1 "cached member data <= 300 s"),
 * capped further by the earliest expiry among the similar roles shown.
 */
export const CLOSED_MAX_AGE_SECONDS = 300;

function timeToMillis(value: string | number | Date): number | null {
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'number'
        ? value
        : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** Whole seconds a closed 410 may be cached, never below 0 (W4b-6). */
export function closedMaxAgeSeconds(
  result: { similar_roles?: ReadonlyArray<{ expires_at: string }> },
  now: string | number | Date,
): number {
  const shown = (result.similar_roles ?? []).slice(0, 4);
  if (shown.length === 0) return CLOSED_MAX_AGE_SECONDS;
  let earliest: number | null = null;
  for (const role of shown) {
    const expiresMs = timeToMillis(role.expires_at);
    if (expiresMs === null) continue;
    if (earliest === null || expiresMs < earliest) earliest = expiresMs;
  }
  if (earliest === null) return CLOSED_MAX_AGE_SECONDS;
  const nowMs = timeToMillis(now);
  if (nowMs === null) return 0;
  const seconds = Math.floor((earliest - nowMs) / 1000);
  return Math.max(0, Math.min(CLOSED_MAX_AGE_SECONDS, seconds));
}

/** Cache-Control header for a closed 410 response (W4b-6). */
export function closedCacheControl(
  result: { similar_roles?: ReadonlyArray<{ expires_at: string }> },
  now: string | number | Date,
): string {
  return `public, max-age=${closedMaxAgeSeconds(result, now)}`;
}

export function jobPageStatus(result: DataResult<JobPayload>): JobPageStatus {
  switch (result.status) {
    case 'ok':
      return 'open';
    case 'closed':
      return 'closed';
    case 'unavailable':
      return 'unavailable';
    case 'notFound':
      return 'notFound';
    case 'error':
      return 'error';
  }
  const exhaustive: never = result;
  return exhaustive;
}

export function jobHttpStatus(status: JobPageStatus): 200 | 404 | 410 {
  switch (status) {
    case 'open':
    case 'unavailable':
      return 200;
    case 'closed':
      return 410;
    case 'error':
      // W4b-10 / contracts C1: readers fail closed to the unavailable state
      // (HTTP 200, noindex), never to a permanent 404 for a transient error.
      return 200;
    case 'notFound':
      return 404;
  }
}

/** The last healthy check to show in the unavailable state, when known. */
export function unavailableTimestamp(
  result: Pick<UnavailableResult, 'verified_at' | 'last_checked_at'>,
): string | null {
  return result.verified_at ?? result.last_checked_at ?? null;
}
