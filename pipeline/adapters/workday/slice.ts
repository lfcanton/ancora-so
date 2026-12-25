/**
 * The detail slice sized from the time a run has left (row D15b, backlog 244e). PURE. `MAX_DETAILS_PER_RUN` bounds a run in COUNT; the shard budget and the lease bound it in TIME,
 * and the two do not agree when a tenant states a longer `Crawl-delay`, when the run starts late (a second wave of the shard), or when the list itself was slow: a run that asks for
 * more details than the time left was ABORTED with nothing saved and repeated the same requests for ever. The slice is therefore the largest number of details whose requests still
 * fit before the deadline, never more than the count cap, never below 0:
 *
 *   slice = min(MAX_DETAILS_PER_RUN, floor((timeLeft - margin) / gap))
 *
 * `gap` is the time between two request starts: the adapter's own 2 s, or, when the list pages showed a larger spacing (a `Crawl-delay` of 3 s, a slow host), the spacing the list
 * walk actually took. The brief's formula subtracts the list pages from the time left; the slice is sized AFTER the list walk, when the time left no longer contains them.
 */

/** The time kept clear of the deadline: one request budget (the guard's 20 s timeout), so the last request is never one the deadline would refuse. */
export const DETAIL_TIME_MARGIN_MS = 20_000;

/** The spacing of request STARTS as the list walk showed it: the walk's duration over its gaps (pages - 1), never below `minGapMs`. One page shows nothing: `minGapMs`. */
export function observedGapMs(walkMs: number, pages: number, minGapMs: number): number {
  if (!Number.isFinite(walkMs) || pages < 2) return minGapMs;
  return Math.max(minGapMs, Math.ceil(walkMs / (pages - 1)));
}

/**
 * D27d: the gap after a request that took `elapsedMs` from its call to its answer (the wait for the host's gap INCLUDED: the permit is held inside the call). A tenant that states a `Crawl-delay` the list walk did not
 * show (a list of one page shows nothing) or a host that is slower than assumed makes every detail take that long: the time left is sized with the larger of the two from then on, so the loop stops politely
 * before a request the deadline would refuse, instead of being aborted with everything it fetched lost. Never smaller than `gapMs`; a number that is not a finite duration changes nothing.
 */
export function widenedGapMs(gapMs: number, elapsedMs: number): number {
  return Number.isFinite(elapsedMs) && elapsedMs > gapMs ? Math.ceil(elapsedMs) : gapMs;
}

export function detailSliceSize(input: { readonly timeLeftMs: number | undefined; readonly gapMs: number; readonly max: number; readonly marginMs?: number }): number {
  if (input.timeLeftMs === undefined) return input.max;
  const margin = input.marginMs ?? DETAIL_TIME_MARGIN_MS;
  const fits = Math.floor((input.timeLeftMs - margin) / input.gapMs);
  return Math.max(0, Math.min(input.max, Number.isFinite(fits) ? fits : 0));
}

/**
 * True when the time left does not hold one more request (its gap and the margin), NO time left included (D15c-1: the end of a slice is a stop, not "the deadline will abort"). What was fetched is returned as deferred;
 * the commit's fence still refuses a poll whose lease is gone.
 */
export function noTimeForAnother(timeLeftMs: number | undefined, gapMs: number, marginMs: number = DETAIL_TIME_MARGIN_MS): boolean {
  return timeLeftMs !== undefined && timeLeftMs < marginMs + gapMs;
}

/**
 * D15c-1: no time left for another request: `gapMs` or less (the wait for the host's gap comes AFTER the check, so a request that starts needs the gap to fit), 0 for "none at all" (the end of a slice, the lease or
 * the budget). The list walk stops there and returns everything as deferred; no new request starts.
 */
export const timeIsOver = (timeLeftMs: number | undefined, gapMs = 0): boolean => timeLeftMs !== undefined && timeLeftMs <= gapMs;
