/**
 * `isDefinitiveNotFound` for Ashby (D8b, contracts C2 "404/410 on the board URL"). The job board API
 * answers a board that does not exist with `404 text/plain; charset=utf-8`, the body exactly `Not Found`
 * (9 bytes) and the header `x-ashby-request-id` (captured 2026-12-22, Cloudflare in front).
 *
 * THE BODY ALONE IS NOT EVIDENCE (D8b-3). Lever's and Greenhouse's 404s are the API's own JSON (a shape a proxy
 * does not make up); this one is a plain text body that a proxy, a CDN or a WAF could also send for a path it
 * does not route. So the evidence is the body PLUS `x-ashby-request-id`, a response header Ashby's own servers
 * set (both captures carry it, the 200 and the 404): a generic proxy, a CDN or a WAF error page does not know
 * it. To be taken for a gone board a forger would have to send a 404, `text/plain`, the exact body AND a
 * non-empty `x-ashby-request-id`, from the exact URL we asked. What this still cannot tell: Ashby itself
 * answering the same 404 for a reason other than a missing board (a changed API path, a gateway rule). The
 * whole rule is the one table below, so the Lead can tighten it (require a second sighting, a header shape).
 *
 * The adapter hands this function a body only when it is COMPLETE (at most `PROBE_BODY_LIMIT` characters, read
 * from the raw bytes so a leading BOM is still there) and when the answer came from the board URL it asked
 * for (the final URL equals the requested one). 410 and everything else is never definitive: the API has not
 * been seen to send a 410 (unverified).
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/** THE RULE, one line per condition. Change it here only. */
export const NOT_FOUND_RULE = { status: 404, mediaType: 'text/plain', body: 'Not Found', originHeader: 'x-ashby-request-id' } as const;

/** A body of at most this many characters is probed; a longer one is NOT definitive: the probe never judges half a body. */
export const PROBE_BODY_LIMIT = 200;

/**
 * The media type of a `Content-Type` header: the type token only, lower-case, parameters (`; charset=utf-8`) dropped.
 * A value containing a comma is a LIST of types (`application/json; charset=utf-8, text/html`), not one: it has no
 * media type here (D8c-2), so it never equals the one the rule asks for.
 */
function mediaType(contentType: string): string {
  if (contentType.includes(',')) return '';
  return (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/** ASCII white space, trimmed from both ends of the body before the comparison (a trailing newline is common). */
const ASCII_WS_ENDS = /^[\t\n\v\f\r ]+|[\t\n\v\f\r ]+$/g;

export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  if (probe.status !== NOT_FOUND_RULE.status) return false;
  if (probe.contentType === null || mediaType(probe.contentType) !== NOT_FOUND_RULE.mediaType) return false;
  if (probe.bodyText === null || probe.bodyText.length > PROBE_BODY_LIMIT) return false;
  // Origin evidence: the header only Ashby sets, with a value. Without headers handed over, nothing proves who answered.
  const origin = probe.headers?.get(NOT_FOUND_RULE.originHeader) ?? null;
  if (origin === null || origin.trim() === '') return false;
  return probe.bodyText.replace(ASCII_WS_ENDS, '') === NOT_FOUND_RULE.body;
}
