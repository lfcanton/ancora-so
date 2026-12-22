/**
 * `Retry-After` (RFC 9110 §10.2.3): either delay-seconds (digits only) or an HTTP-date in the
 * IMF-fixdate form. Pure: `now` is passed in.
 *
 * Strict on purpose. "1.5", "-3", "+3", "5 s", two values joined by a comma, and any
 * non-IMF date are `invalid`: the classifier then falls back to the backoff ladder instead
 * of trusting a number it had to guess at.
 */
export type RetryAfter =
  | { readonly kind: 'absent' }
  | { readonly kind: 'invalid'; readonly raw: string }
  | {
      readonly kind: 'delay';
      /** Milliseconds from `now`; never negative; Infinity for an absurdly long digit string. */
      readonly ms: number;
      readonly form: 'seconds' | 'http-date';
    };

const IMF_FIXDATE = /^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun), \d{2} (?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{4} \d{2}:\d{2}:\d{2} GMT$/;

export function parseRetryAfter(raw: string | null | undefined, now: Date): RetryAfter {
  if (raw === null || raw === undefined) return { kind: 'absent' };
  const value = raw.trim();
  if (value === '') return { kind: 'absent' };
  if (/^\d+$/.test(value)) {
    const seconds = Number(value);
    return { kind: 'delay', ms: Number.isFinite(seconds) ? seconds * 1000 : Number.POSITIVE_INFINITY, form: 'seconds' };
  }
  if (IMF_FIXDATE.test(value)) {
    const at = Date.parse(value);
    // Round-trip: a wrong weekday or an impossible day ("Wed, 31 Feb ...") does not survive it.
    if (Number.isFinite(at) && new Date(at).toUTCString() === value) {
      return { kind: 'delay', ms: Math.max(0, at - now.getTime()), form: 'http-date' };
    }
  }
  return { kind: 'invalid', raw: value };
}
