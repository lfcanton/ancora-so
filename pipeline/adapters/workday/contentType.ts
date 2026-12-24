/**
 * Content-Type handling for the Workday adapter (D26d). PURE. One tokenizer, two questions:
 * - is a 2xx answer JSON (`isJsonContentType`): the media type token is exactly `application/json` (compared case-insensitive; a
 *   `+json` suffix type, `text/json` and every other type are NOT accepted), and a `charset` parameter, when there is one, has a
 *   value and is `utf-8` (the adapter decodes the bytes as UTF-8), and there is at most one `charset` parameter;
 * - what is the media type of a 404 or 422 (`mediaTypeOf`, used by `notFound.ts`).
 * A value containing a comma is a LIST of types (D8c-13), not one: it has no media type here and is never accepted.
 * The same rules as `personio/contentType.ts` (D8d-8), written for JSON; a third adapter with the same need should hoist both into `common/`.
 */

/** The accepted media type of the feed, as a one-line table. */
export const JSON_MEDIA_TYPES: readonly string[] = ['application/json'];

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

/** What the `charset` parameters say: none, exactly one `utf-8` (any case, optional double quotes), or a rejected one (no value, another value, a second one). */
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

export function isJsonContentType(contentType: string | null): boolean {
  if (contentType === null) return false;
  if (!JSON_MEDIA_TYPES.includes(mediaTypeOf(contentType))) return false;
  return charsetState(contentType) !== 'rejected';
}

/** HTML or XHTML by type: what a challenge page, a login page or a proxy error page is served as. */
export function isHtmlContentType(contentType: string | null): boolean {
  if (contentType === null) return false;
  const type = mediaTypeOf(contentType);
  return type === 'text/html' || type === 'application/xhtml+xml';
}
