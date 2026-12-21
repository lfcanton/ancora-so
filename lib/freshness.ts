/**
 * Shared freshness skew rule (W11, backlog 124, principle 1): a `verified_at`
 * a few minutes in the future is tolerated as clock skew (fresh, age 0); more
 * than five minutes ahead is not a real receipt and is treated as not stated.
 * Pure: no clock, no `next/*`.
 */

export const MAX_FUTURE_VERIFIED_SKEW_MS = 5 * 60 * 1000;

/** True when the timestamp is more than five minutes ahead of now. */
export function isVerifiedAhead(
  isoTime: string,
  nowMs: number,
): boolean {
  const ms = Date.parse(isoTime);
  return (
    Number.isFinite(ms) &&
    Number.isFinite(nowMs) &&
    ms - nowMs > MAX_FUTURE_VERIFIED_SKEW_MS
  );
}

/**
 * Age in milliseconds clamped at 0, or null when the timestamp is invalid or
 * more than five minutes ahead (not stated). Never negative.
 */
export function clampedAgeMs(
  isoTime: string,
  nowMs: number,
): number | null {
  const ms = Date.parse(isoTime);
  if (!Number.isFinite(ms) || !Number.isFinite(nowMs)) return null;
  if (isVerifiedAhead(isoTime, nowMs)) return null;
  return Math.max(0, nowMs - ms);
}
