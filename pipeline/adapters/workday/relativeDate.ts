/**
 * Workday's list gives the posting date ONLY as a relative phrase: `Posted Today`, `Posted Yesterday`, `Posted 3 Days Ago`,
 * `Posted 30+ Days Ago` (the first two seen live on 2026-12-24, the others from secondary sources: UNVERIFIED). Principle 1
 * (D26d, W-AC4): such a phrase is NEVER turned into an exact "posted on". Three facts keep it honest, and each one is written
 * here so the next reader does not "improve" it:
 * - the phrase is relative to the moment it was READ (the check), not to now: "Posted Today" read three days ago is not today's;
 * - "30+" is a LOWER bound (30 days or more), never 30;
 * - the time zone of "Today" is unknown (UNVERIFIED), so the day boundary is uncertain by one day on each side: a phrase
 *   says "about this many days before the check, give or take one", and nothing finer.
 * So `relativeDate` returns a CLOSED description of the phrase and never a timestamp, and the only sentence a reader may say
 * is the one `describeListedAs` builds, anchored to the moment the phrase was READ: `Listed as "Posted today" when read 2 h ago`.
 * It never says "checked": "checked N ago" is reserved for the time since the board's last healthy fetch (principle 1), and an unchanged
 * posting is not rewritten, so its phrase keeps the time of its first read (D26d-9).
 *
 * Both functions are PURE: no clock (the caller passes the instants), no randomness, no locale (the phrase is English as the
 * feed sends it; any other phrase is `unknown`, never a guess).
 */

export const RELATIVE_KINDS = ['today', 'yesterday', 'days', 'over', 'unknown'] as const;
export type RelativeKind = (typeof RELATIVE_KINDS)[number];

/**
 * What a posted-date phrase says. `days` is set for `days` (that many days before the check) and for `over` (that many days
 * or MORE: a lower bound). It is absent for `today`, `yesterday` and `unknown`. There is no timestamp in this type, on purpose.
 */
export type RelativeDate =
  | { readonly kind: 'today' }
  | { readonly kind: 'yesterday' }
  | { readonly kind: 'days'; readonly days: number }
  | { readonly kind: 'over'; readonly days: number }
  | { readonly kind: 'unknown' };

/** The longest number of days the phrase may carry (three digits): anything longer is not a phrase of the feed. */
export const MAX_RELATIVE_DAYS = 999;

const UNKNOWN: RelativeDate = { kind: 'unknown' };

/**
 * The forms, case-insensitive, any run of white space (a no-break space included) between the words: `posted today`,
 * `posted yesterday`, `posted N day(s) ago`, `posted N+ day(s) ago`. N is 1 to 3 digits without a leading zero and is at
 * least 1 (`Posted 0 Days Ago` is not a form the feed has been seen to send: unknown, never "today").
 */
const PHRASE = /^posted\s+(?:(today)|(yesterday)|([1-9][0-9]{0,2})(\+)?\s+days?\s+ago)$/i;

/**
 * `fetchedAt` is the instant the phrase was read. It is not used to compute a date (that is the point), and is required so
 * a caller cannot forget the anchor: an invalid `Date` throws a `RangeError`.
 */
export function relativeDate(raw: string, fetchedAt: Date): RelativeDate {
  if (!Number.isFinite(fetchedAt.getTime())) throw new RangeError('relativeDate: fetchedAt must be a valid Date');
  const match = PHRASE.exec(raw.trim());
  if (match === null) return UNKNOWN;
  if (match[1] !== undefined) return { kind: 'today' };
  if (match[2] !== undefined) return { kind: 'yesterday' };
  const days = Number(match[3]);
  return match[4] === undefined ? { kind: 'days', days } : { kind: 'over', days };
}

/** The phrase as the web may say it: lower-case, canonical, no date. */
function describeRelative(relative: RelativeDate): string | null {
  switch (relative.kind) {
    case 'today':
      return 'Posted today';
    case 'yesterday':
      return 'Posted yesterday';
    case 'days':
      return `Posted ${relative.days} ${relative.days === 1 ? 'day' : 'days'} ago`;
    case 'over':
      return `Posted ${relative.days}+ days ago`;
    case 'unknown':
      return null;
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A clock that is a little ahead of ours is not an error: up to this much, "checked" in the future reads "just now". */
export const CLOCK_SKEW_MS = 5 * MINUTE;

/** How long ago, in the largest whole unit: `just now`, `N min ago`, `N h ago` (under 48 h), `N days ago`. */
function ago(elapsedMs: number): string {
  if (elapsedMs < MINUTE) return 'just now';
  if (elapsedMs < HOUR) return `${Math.floor(elapsedMs / MINUTE)} min ago`;
  if (elapsedMs < 2 * DAY) return `${Math.floor(elapsedMs / HOUR)} h ago`;
  return `${Math.floor(elapsedMs / DAY)} days ago`;
}

/**
 * The ONE sentence a reader may show for a Workday posting date: what the feed said, anchored to when it was READ:
 * `Listed as "Posted today" when read 2 h ago` (never "checked": that word means the last healthy fetch of the board). `raw` is the stored phrase, `checkedAt` the instant it was read (the name is kept for the callers), `now` the
 * reader's clock. Null (say nothing) when the phrase is not one of the known forms (it is never shown half-understood), when
 * an instant is invalid, or when the read time is in the future by more than the clock-skew allowance. It is never a date.
 */
export function describeListedAs(raw: string, checkedAt: Date, now: Date): string | null {
  if (!Number.isFinite(checkedAt.getTime()) || !Number.isFinite(now.getTime())) return null;
  const phrase = describeRelative(relativeDate(raw, checkedAt));
  if (phrase === null) return null;
  const elapsed = now.getTime() - checkedAt.getTime();
  if (elapsed < -CLOCK_SKEW_MS) return null;
  return `Listed as "${phrase}" when read ${ago(Math.max(0, elapsed))}`;
}
