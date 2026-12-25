/**
 * Strict `loc` query parsing for `/out/{id}?loc={n}` (W5, AC-M1).
 *
 * Only a plain non-negative integer string is accepted: no sign, no decimal,
 * no whitespace, no leading zeros and no trailing junk. Anything else is a
 * 404; the route never guesses or falls back to location 0.
 */

const LOC_PATTERN = /^(?:0|[1-9][0-9]*)$/;

/** Parse one raw `loc` value, or null when it is not a plain non-negative integer. */
export function parseLoc(raw: string | null | undefined): number | null {
  if (typeof raw !== 'string' || !LOC_PATTERN.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

/** Parse the request query: exactly one `loc` parameter is required. */
export function parseLocFromParams(params: URLSearchParams): number | null {
  const values = params.getAll('loc');
  if (values.length !== 1) return null;
  return parseLoc(values[0]);
}

export type OptionalLoc =
  | { present: false; value: undefined }
  | { present: true; value: number | null };

/**
 * Optional `loc` for `/out/{id}`: absent is allowed (the posting's own
 * apply_url); a present value is parsed as strictly as before, and any
 * malformed, empty or repeated form is invalid (null), never a fallback.
 */
export function parseOptionalLocFromParams(params: URLSearchParams): OptionalLoc {
  const values = params.getAll('loc');
  if (values.length === 0) return { present: false, value: undefined };
  if (values.length !== 1) return { present: true, value: null };
  return { present: true, value: parseLoc(values[0]) };
}
