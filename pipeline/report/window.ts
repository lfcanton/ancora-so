/**
 * The windows of the weekly report (row D20): pure date arithmetic on injected values, every span ELAPSED milliseconds (never a calendar interval: a DST change in any time zone
 * moves a calendar week by an hour; elapsed time does not). The daily counters are bucketed by UTC date, so their window is whole UTC days.
 */
import { DAY_MS, MONTH_DAYS, WEEK_MS } from './constants.ts';
import type { ReportWindow } from './types.ts';

const utcDate = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
/** Midnight UTC of the day of `ms`. */
const utcMidnight = (ms: number): number => Math.floor(ms / DAY_MS) * DAY_MS;

/**
 * `now` is the clock of the report. `weekStart` pins the start of the week (default: `now` minus 168 elapsed hours); the week is then `[weekStart, weekStart + 168 h)` and must not
 * end after `now`. Throws `RangeError` on an invalid date or a week that ends in the future.
 */
export function computeWindow(now: Date, weekStart?: Date): ReportWindow {
  const nowMs = now.getTime();
  if (!Number.isFinite(nowMs)) throw new RangeError('now is not a valid date');
  const startMs = weekStart === undefined ? nowMs - WEEK_MS : weekStart.getTime();
  if (!Number.isFinite(startMs)) throw new RangeError('weekStart is not a valid date');
  const endMs = startMs + WEEK_MS;
  if (endMs > nowMs) throw new RangeError('the week ends after now');
  const counterTo = utcMidnight(endMs);
  const counterFrom = counterTo - WEEK_MS;
  return {
    now: now.toISOString(),
    start: new Date(startMs).toISOString(),
    end: new Date(endMs).toISOString(),
    previousStart: new Date(startMs - WEEK_MS).toISOString(),
    counterFrom: utcDate(counterFrom),
    counterTo: utcDate(counterTo),
    counterPreviousFrom: utcDate(counterFrom - WEEK_MS),
    monthFrom: utcDate(counterTo - MONTH_DAYS * DAY_MS),
  };
}
