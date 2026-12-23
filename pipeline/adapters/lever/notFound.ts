/**
 * `isDefinitiveNotFound` for Lever (D8a, contracts C2 "404/410 on the board URL"). The Postings API
 * answers a board that does not exist, on both hosts (`api.lever.co`, `api.eu.lever.co`), with
 * `404 application/json` and the body exactly `{"ok":false,"error":"Document not found"}` (captured
 * 2026-12-22). Only that shape counts toward `gone` (media type `application/json` and the exact two-member body,
 * checked on the raw text: D8a-1); a 404 from a proxy (an HTML page, an empty body,
 * any other JSON, the same JSON with another key) is a wrong path or an outage, not the ATS saying the
 * board is gone. A 410 is never definitive here: the API has not been seen to send one (unverified),
 * so it stays on the ladder.
 *
 * The adapter hands this function a body only when it is COMPLETE (at most `PROBE_BODY_LIMIT` characters)
 * and when the answer came from the board URL it asked for (same rule as Greenhouse after D7b-1).
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/** A body of at most this many characters is probed; a longer one is NOT definitive: the probe never judges half a body. */
export const PROBE_BODY_LIMIT = 2_000;

/**
 * The media type of a `Content-Type` header: the type token only, lower-case, parameters (`; charset=utf-8`) dropped.
 * A value containing a comma is a LIST of types (`application/json; charset=utf-8, text/html`), not one: it has no
 * media type here (D8c-2), so it never equals the one the rule asks for.
 */
function mediaType(contentType: string): string {
  if (contentType.includes(',')) return '';
  return (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/** JSON insignificant white space (RFC 8259): space, tab, line feed, carriage return. */
const WS = '[ \\t\\n\\r]*';
const OK_MEMBER = `"ok"${WS}:${WS}false`;
const ERROR_MEMBER = `"error"${WS}:${WS}"Document not found"`;
/**
 * The ONLY two bodies that count (D8a-1): an object of exactly the members `ok` = `false` and
 * `error` = `"Document not found"`, in either order, with JSON white space between tokens and nothing
 * else. It is checked on the RAW text, not on parsed JSON: a parser keeps the last of two equal member
 * names, so `{"ok":true,"ok":false,...}` would pass a parsed check. A duplicate member, a third member,
 * another value or an escaped spelling of the text all fail here (the check is deliberately literal).
 */
const BOARD_NOT_FOUND_BODY = new RegExp(`^\\{${WS}(?:${OK_MEMBER}${WS},${WS}${ERROR_MEMBER}|${ERROR_MEMBER}${WS},${WS}${OK_MEMBER})${WS}\\}$`);
/** ASCII white space, trimmed from both ends of the body before the pattern (a trailing newline is common). */
const ASCII_WS_ENDS = /^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g;

export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  if (probe.status !== 404) return false;
  if (probe.contentType === null || mediaType(probe.contentType) !== 'application/json') return false;
  if (probe.bodyText === null || probe.bodyText.length > PROBE_BODY_LIMIT) return false;
  return BOARD_NOT_FOUND_BODY.test(probe.bodyText.replace(ASCII_WS_ENDS, ''));
}
