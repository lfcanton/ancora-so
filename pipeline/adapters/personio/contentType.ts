/**
 * Content-Type handling for the Personio adapter (D8d). PURE. Two questions, one tokenizer:
 * - is a 2xx answer XML (`isXmlContentType`): the media type token is exactly `text/xml` or `application/xml`
 *   (case-insensitive; `application/xhtml+xml`, `text/html` and every other type are not), and a `charset` parameter, when
 *   there is one, has a value and is `utf-8` (the adapter decodes the bytes as UTF-8, so another declared charset would be
 *   read wrong), and there is at most one `charset` parameter (D8d-8);
 * - what is the media type of a 404 (`mediaTypeOf`, used by `notFound.ts`).
 * A value containing a comma is a LIST of types (D8c-13), not one: it has no media type here and is never accepted.
 * The real feed answers `text/xml` with NO charset parameter (captured 2026-12-22); the body's own XML declaration says UTF-8.
 */

/** The accepted media types of the feed, as a one-line table. */
export const XML_MEDIA_TYPES: readonly string[] = ['text/xml', 'application/xml'];

/** The media type of a `Content-Type` header: the type token only, lower-case, parameters dropped; `''` for a list (a comma). */
export function mediaTypeOf(contentType: string): string {
  if (contentType.includes(',')) return '';
  return (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/** The header split on semicolons outside double quotes, or null when a quoted string is unterminated. */
function splitParameters(contentType: string): string[] | null {
  const parameters: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < contentType.length; index += 1) {
    const char = contentType[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') {
      quoted = true;
    } else if (char === ';') {
      parameters.push(contentType.slice(start, index));
      start = index + 1;
    }
  }
  if (quoted) return null;
  parameters.push(contentType.slice(start));
  return parameters;
}

/**
 * What the `charset` parameters of a type say (D8d-8): none, or one that is exactly `utf-8` (any case, optional double
 * quotes), or a rejected one: a parameter with no value (`charset=`, a bare `charset`), a value that is not `utf-8`, or a
 * second `charset` parameter (a duplicate, or a different one: the decoder cannot tell which the sender meant).
 */
function charsetState(contentType: string): 'none' | 'utf-8' | 'rejected' {
  const parameters = splitParameters(contentType);
  if (parameters === null) return 'rejected';
  let state: 'none' | 'utf-8' = 'none';
  for (const parameter of parameters.slice(1)) {
    const equals = parameter.indexOf('=');
    const name = (equals === -1 ? parameter : parameter.slice(0, equals)).trim().toLowerCase();
    if (name !== 'charset') continue;
    if (state !== 'none' || equals === -1) return 'rejected';
    const value = parameter.slice(equals + 1).trim().replace(/^"(.*)"$/, '$1').toLowerCase();
    if (value !== 'utf-8') return 'rejected';
    state = 'utf-8';
  }
  return state;
}

/**
 * The rule above for ANY list of accepted media types (exact token, no list, at most one `charset` and it is `utf-8`): exported so the other XML adapter (Teamtailor, D26b: `application/rss+xml`
 * too) reuses the one tokenizer and never copies it.
 */
export function isContentTypeOf(contentType: string | null, mediaTypes: readonly string[]): boolean {
  if (contentType === null) return false;
  if (!mediaTypes.includes(mediaTypeOf(contentType))) return false;
  return charsetState(contentType) !== 'rejected';
}

export function isXmlContentType(contentType: string | null): boolean {
  return isContentTypeOf(contentType, XML_MEDIA_TYPES);
}
