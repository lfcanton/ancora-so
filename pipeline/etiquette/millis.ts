/**
 * Whole-millisecond arithmetic for the gap (row D7c, fix round D7c-5 and D7c-6). PURE.
 *
 * Every spacing we promise is a MINIMUM, so every conversion to whole milliseconds rounds UP.
 * `ceilMs` is that conversion with one guard: a value within a RELATIVE 1e-12 of a whole number is
 * that number, because `1.001 * 1000` is `1000.9999999999999` and `0.07 * 1000` is
 * `70.00000000000001`, and a gap of 1 ms more than asked for no reason is also a lie. A real
 * fraction (`1.0004 s` is `1000.4000000000001 ms`) rounds up (`1001`), and a positive value never
 * becomes 0 (`0.0001 s` is `1 ms`).
 */

/**
 * How close to a whole number a millisecond value must be, RELATIVE to the value, to be taken for
 * that number. 1e-12 of the product absorbs machine error (a double carries about 1e-16 per
 * operation) and nothing a person could have written: `1.0000000005 s` is `1000.0000005 ms`, 5e-10
 * of the product, so it is a real fraction and rounds up to 1001.
 */
const RELATIVE_TOLERANCE = 1e-12;

/** Is `ms` within machine error of the whole number `nearest`? */
function isNearWhole(ms: number, nearest: number): boolean {
  return Math.abs(ms - nearest) <= Math.abs(ms) * RELATIVE_TOLERANCE;
}

/** The smallest whole number of milliseconds that is at least `ms`; at least 1 for any positive `ms`. NaN and non-positive: NaN. */
export function ceilMs(ms: number): number {
  if (!(ms > 0)) return Number.NaN;
  const nearest = Math.round(ms);
  const whole = isNearWhole(ms, nearest) ? nearest : Math.ceil(ms);
  return Math.max(1, whole);
}

/** `seconds` as whole milliseconds, rounded up (`1.0004` is 1001, `0.5` is 500, `0.0001` is 1, `30` is 30000). Not above 0 or not finite: NaN. */
export function secondsToMsCeil(seconds: number): number {
  return Number.isFinite(seconds) ? ceilMs(seconds * 1000) : Number.NaN;
}

/** Is `seconds` an exact number of milliseconds (a multiple of 0.001, up to machine error only)? 0 is. */
export function isWholeMillisecondSeconds(seconds: number): boolean {
  if (!Number.isFinite(seconds)) return false;
  const ms = seconds * 1000;
  return isNearWhole(ms, Math.round(ms));
}
