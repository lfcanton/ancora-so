/**
 * A posted date the feed gave that lies in the FUTURE is not a date we can trust (row D27c, backlog 251 f): `9999-12-31` is a feed's placeholder or a typo, tomorrow's date can be the feed's own
 * timezone, and showing "Posted in 2099" is a false statement (principle 1). The rule, shared by the adapters whose feed gives a real posted date (Workable's `published_on`, Teamtailor's `pubDate`):
 * a date whose UTC day is later than the observation day PLUS ONE DAY (the clock-skew and time-zone allowance) is read as NO date: the adapter says `unknown` ("Not stated"); the board is not failed,
 * and nothing is guessed in its place. A date on the observation day, yesterday or tomorrow passes; the day after tomorrow does not. An observation instant that is not a real instant trusts nothing.
 * Pure: the observation instant is an argument (the adapter's `ctx.now()`), never read here.
 */
const MS_PER_DAY = 86_400_000;

/** Is `posted` a date we may show, read at `observedAt`? */
export function isPlausiblePostedDate(posted: Date, observedAt: Date): boolean {
  const postedMs = posted.getTime();
  const observedMs = observedAt.getTime();
  if (!Number.isFinite(postedMs) || !Number.isFinite(observedMs)) return false;
  const observationDay = Math.floor(observedMs / MS_PER_DAY) * MS_PER_DAY;
  const postedDay = Math.floor(postedMs / MS_PER_DAY) * MS_PER_DAY;
  return postedDay <= observationDay + MS_PER_DAY;
}
