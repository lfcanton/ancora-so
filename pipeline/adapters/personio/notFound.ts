/**
 * `isDefinitiveNotFound` for Personio (D8d, contracts C2 "404/410 on the board URL"). A board that does not exist (or whose
 * feed the employer has not activated: UNVERIFIED which) answers `404 text/html; charset=utf-8` with Personio's "Page Not
 * Found" HTML page (2.4 KB, `<title>Page Not Found</title>`, assets from `assets.cdn.personio.de`), captured 2026-12-22
 * (`docs/briefs/row-d8d-samples/not-found.headers.txt`).
 *
 * THIS EVIDENCE IS WEAKER THAN LEVER'S AND GREENHOUSE'S. Those answer a JSON error object of their own; this is an HTML page,
 * and a not-found page is the most copied thing on the web. The rule relies on four things, each a line of the table below:
 * the status, the media type token, TWO markers in the body (the page's own title and Personio's asset host), and one origin
 * header (D8b-3, D8c-9): `content-security-policy` naming `personio.de`, which the real 404 and the real 200 both carry
 * (`*.headers.txt`). To be taken for a gone board a forger would have to send a 404 from the exact URL we asked, `text/html`,
 * a body of at most `PROBE_BODY_LIMIT` characters with the page title AND Personio's CDN host, AND a CSP that names
 * personio.de. A CDN, WAF or load-balancer error page carries none of these; another site copying Personio's page would
 * have to copy its header too. What this still cannot tell: Personio itself answering the same page for another reason
 * (a feed switched off, a removed path): that is UNVERIFIED (backlog 213 covers the residual for every ATS). The whole rule
 * is the table, so the Lead can tighten it. A 410, a 403 and everything else are never definitive.
 *
 * The adapter hands this function a body only when it is COMPLETE (at most `PROBE_BODY_LIMIT` characters, read from the raw
 * bytes so a leading BOM is still there) and when the answer came from the board URL it asked for (the final URL equals the
 * requested one).
 */
import type { NotFoundProbe } from '../../core/adapter.ts';
import { mediaTypeOf } from './contentType.ts';

/**
 * THE RULE, one line per condition. Change it here only. `bodyMarkers` must ALL appear in the body (case-sensitive);
 * an origin header's `contains` is matched case-insensitively against its trimmed value.
 */
export const NOT_FOUND_RULE = {
  status: 404,
  mediaType: 'text/html',
  bodyMarkers: ['<title>Page Not Found</title>', 'assets.cdn.personio.de'],
  originHeaders: [{ name: 'content-security-policy', contains: 'personio.de' }],
} as const;

/** A body of at most this many characters is probed (the captured page is 2,472 bytes); a longer one is NOT definitive. */
export const PROBE_BODY_LIMIT = 8_000;

export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  if (probe.status !== NOT_FOUND_RULE.status) return false;
  if (probe.contentType === null || mediaTypeOf(probe.contentType) !== NOT_FOUND_RULE.mediaType) return false;
  if (probe.bodyText === null || probe.bodyText.length > PROBE_BODY_LIMIT) return false;
  // Origin evidence: without headers handed over, nothing proves who answered.
  if (probe.headers === undefined) return false;
  for (const header of NOT_FOUND_RULE.originHeaders) {
    const value = probe.headers.get(header.name)?.trim().toLowerCase() ?? '';
    if (value === '' || !value.includes(header.contains)) return false;
  }
  return NOT_FOUND_RULE.bodyMarkers.every((marker) => probe.bodyText?.includes(marker) === true);
}
