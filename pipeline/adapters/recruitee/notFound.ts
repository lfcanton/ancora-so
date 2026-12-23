/**
 * `isDefinitiveNotFound` for Recruitee (D8c, contracts C2 "404/410 on the board URL"). The offers API answers a
 * board that does not exist with `404 application/json; charset=utf-8`, the body exactly `{"error":"Not Found"}`
 * (21 bytes) and no redirect (captured 2026-12-22, `docs/briefs/row-d8c-samples/not-found.headers.txt`).
 *
 * THE BODY ALONE IS NOT EVIDENCE (D8b-3 applied, D8c-9). `{"error":"Not Found"}` is the stock error of many JSON
 * services, so a generic 404 of a proxy, a gateway or another app could send it. The evidence is the media type,
 * the exact body AND two response headers the real 404 carries (and so does the 200 of a live board): `server:
 * Cowboy` (the Erlang HTTP server Recruitee runs on) and a non-empty `x-request-id`. To be taken for a gone board a
 * forger would have to send a 404 from the exact URL we asked, `application/json`, the exact one-member body,
 * `server: Cowboy` AND a request id. WEAKER than Ashby's rule: neither header NAMES Recruitee (`x-ashby-request-id`
 * does name Ashby), so any other Cowboy application answering this exact JSON under this host would pass. A CDN, a
 * WAF or a load balancer error page would not (they send their own `server` and an HTML or text body). What this
 * still cannot tell: Recruitee itself answering the same 404 for another reason (a changed API path). The whole
 * rule is the table below, so the Lead can tighten it (a second sighting, a header shape).
 *
 * The adapter hands this function a body only when it is COMPLETE (at most `PROBE_BODY_LIMIT` characters, read from
 * the raw bytes so a leading BOM is still there) and when the answer came from the board URL it asked for (the final
 * URL equals the requested one). 403 and 410 and everything else are never definitive: the API has not been seen to
 * send one for a board that is gone (an employer can switch the API off; that answer is UNVERIFIED: backlog).
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/**
 * THE RULE, one line per condition. Change it here only. `originHeaders` are matched case-insensitively on the
 * header NAME; a value of `null` asks only for a non-empty value, a string asks for that value (case-insensitive,
 * trimmed).
 */
export const NOT_FOUND_RULE = {
  status: 404,
  mediaType: 'application/json',
  originHeaders: [
    { name: 'server', value: 'cowboy' },
    { name: 'x-request-id', value: null },
  ],
} as const;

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
/**
 * The ONLY body that counts: an object of exactly the one member `error` = `"Not Found"`, with JSON white space
 * between tokens and nothing else. It is checked on the RAW text, not on parsed JSON: a parser keeps the last of two
 * equal member names, so a duplicate member would pass a parsed check. A second member, another value or an
 * escaped spelling of the text all fail here (the check is deliberately literal).
 */
const BOARD_NOT_FOUND_BODY = new RegExp(`^\\{${WS}"error"${WS}:${WS}"Not Found"${WS}\\}$`);
/** ASCII white space, trimmed from both ends of the body before the pattern (a trailing newline is common). */
const ASCII_WS_ENDS = /^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g;

export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  if (probe.status !== NOT_FOUND_RULE.status) return false;
  if (probe.contentType === null || mediaType(probe.contentType) !== NOT_FOUND_RULE.mediaType) return false;
  if (probe.bodyText === null || probe.bodyText.length > PROBE_BODY_LIMIT) return false;
  // Origin evidence: without headers handed over, nothing proves who answered.
  if (probe.headers === undefined) return false;
  for (const header of NOT_FOUND_RULE.originHeaders) {
    const value = probe.headers.get(header.name)?.trim() ?? '';
    if (value === '') return false;
    if (header.value !== null && value.toLowerCase() !== header.value) return false;
  }
  return BOARD_NOT_FOUND_BODY.test(probe.bodyText.replace(ASCII_WS_ENDS, ''));
}
