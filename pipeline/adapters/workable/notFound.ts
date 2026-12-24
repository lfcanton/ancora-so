/**
 * `isDefinitiveNotFound` for Workable (D26a-5, contracts C2 "404/410 on the board URL"). Two captured answers (2026-12-24, `docs/briefs/row-d26a-samples/not-found-*.headers.txt`):
 *
 * - an unknown list slug: `404 text/plain; charset=utf-8`, body exactly `Not Found` (9 bytes);
 * - an unknown shortcode (the detail): `404 text/plain; charset=utf-8`, body exactly `Job not found` (13 bytes).
 *
 * THE BODY ALONE IS NOT EVIDENCE (D8b-3 applied). `Not Found` in plain text is the stock 404 of a proxy, a CDN, a gateway or any web server, and `server: cloudflare` is shared by
 * every Cloudflare customer. The evidence is the media type, the exact body AND the three response headers the real answers carry, all of them Workable's own (the 200s of a live
 * board carry them too): `x-sv` (64 lower-case hex digits; the SAME value on all four captures, so it names a build or a deployment and not a company: only its shape is tested,
 * never its value), `x-kb` and `x-ts` (present with a value; `false` and `0` seen). To be taken for a gone board a forger would have to send a 404 from the exact URL we asked,
 * `text/plain`, the exact body, a 64-hex `x-sv` and the two other headers. A CDN or WAF error page would not (their own `server`, an HTML body, no `x-sv`). WEAKER than a
 * header that names the vendor in its NAME (Ashby's `x-ashby-request-id`): the three names are short and generic, and anyone who copied one real response could replay them.
 * What this still cannot tell: Workable itself answering the same 404 for another reason (a moved API path answers every board the same way), or an employer who switched the
 * widget off (never seen: UNVERIFIED, backlog). The whole rule is the table below, so the Lead can tighten it.
 *
 * The adapter hands this function a body only when it is COMPLETE (at most `PROBE_BODY_LIMIT` characters, read from the raw bytes so a leading BOM is still there) and when the
 * answer came from the URL it asked for (the final URL equals the requested one). The body is compared RAW: not trimmed, not parsed, no other casing (`Not Found\n` is not the capture).
 * 403, 410 and everything else are never definitive: the feed has not been seen to send one for a board that is gone.
 *
 * The LIST rule is the board-level one (`Adapter.isDefinitiveNotFound`). The DETAIL rule is WEAK EVIDENCE FOR THE POSTING: the adapter never reports it as a board-level answer, a
 * failed detail makes the run `failed` / `details_failed`, and a posting is closed only by two complete healthy lists (AC-F1), never by one 404 (`isDefinitiveJobNotFound` is
 * exported for a freshness method of a later row, and nothing in the pipeline reads it today).
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/** A body longer than this is NOT probed and is never definitive: the probe never judges half a body. */
export const PROBE_BODY_LIMIT = 2_000;

/** One origin header of the rule: a header NAME and the shape its value must have. */
interface OriginHeader {
  readonly name: string;
  /** `null`: any non-empty value. A pattern: the trimmed value must match it. */
  readonly value: RegExp | null;
}

/** THE RULE, one line per condition. Change it here only. */
export const NOT_FOUND_RULES = {
  /** An unknown board slug. */
  list: { status: 404, mediaType: 'text/plain', body: 'Not Found' },
  /** An unknown shortcode. */
  detail: { status: 404, mediaType: 'text/plain', body: 'Job not found' },
  originHeaders: [
    { name: 'x-sv', value: /^[0-9a-f]{64}$/ },
    { name: 'x-kb', value: null },
    { name: 'x-ts', value: null },
  ] as readonly OriginHeader[],
} as const;

/**
 * The media type of a `Content-Type` header: the type token only, lower-case, parameters (`; charset=utf-8`) dropped. A value containing a comma is a LIST of types, not
 * one: it has no media type here, so it never equals the one the rule asks for.
 */
function mediaType(contentType: string): string {
  if (contentType.includes(',')) return '';
  return (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
}

function matches(rule: { readonly status: number; readonly mediaType: string; readonly body: string }, probe: NotFoundProbe): boolean {
  if (probe.status !== rule.status) return false;
  if (probe.contentType === null || mediaType(probe.contentType) !== rule.mediaType) return false;
  if (probe.bodyText === null || probe.bodyText.length > PROBE_BODY_LIMIT) return false;
  // Origin evidence: without headers handed over, nothing proves who answered.
  if (probe.headers === undefined) return false;
  for (const header of NOT_FOUND_RULES.originHeaders) {
    const value = probe.headers.get(header.name)?.trim() ?? '';
    if (value === '') return false;
    if (header.value !== null && !header.value.test(value)) return false;
  }
  return probe.bodyText === rule.body;
}

/** The board-level answer: an unknown slug. */
export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  return matches(NOT_FOUND_RULES.list, probe);
}

/** The job-level answer: an unknown shortcode. WEAK evidence for the posting (see above): never read as a board-level answer. */
export function isDefinitiveJobNotFound(probe: NotFoundProbe): boolean {
  return matches(NOT_FOUND_RULES.detail, probe);
}
