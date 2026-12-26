/**
 * `isDefinitiveNotFound` for Teamtailor (D26b-4, contracts C2 "404/410 on the board URL"). One captured answer (2026-12-25; the body is `fixtures/real-tenant-404.html`, the headers remain in `docs/briefs/row-d26b-samples/not-found-tenant.headers.txt`): an unknown tenant host
 * answers `404 text/html; charset=utf-8`, `server: nginx`, `x-request-id` (a UUID), 837 bytes of HTML whose `<title>` is `Teamtailor — 404 the page you are looking for could not be found`.
 *
 * THE EVIDENCE: the exact URL we asked for (the adapter hands a body only when the final URL equals the requested one; it follows no redirect), the media type token exactly `text/html`, the RAW body
 * holding the vendor's own title string ONCE, that one occurrence being the text of the page's one `<title>` element (not a heading, a comment or a script string; row D27c), and being complete (at most
 * `PROBE_BODY_LIMIT` bytes), AND an `x-request-id` header that is a UUID. To be taken for a gone board a forger would have to
 * answer the very URL with a 404, `text/html`, a page that names Teamtailor in that exact title string, and a UUID request id. A CDN, a WAF, a proxy or a parked-domain page would not carry
 * the title (it is the vendor's own words and names the vendor, unlike Workable's generic `Not Found`); the header alone is weak (any Rails or nginx stack sets a request id), so it is a second
 * condition, never the first. JUDGEMENT: sufficient to say "Teamtailor's own generic error page answered this host". It is NOT proof of the stronger sentence "the tenant does not exist": a tenant whose feed
 * was switched off, or a route that moved, may answer the same page (never seen: UNVERIFIED, backlog). The consequence is bounded: the classifier counts a definitive 404 toward `gone` only when two of
 * them, at least 24 h apart, come with no healthy fetch in between (C2). 403, 410, 429, 5xx, a 3xx and everything else are NEVER definitive.
 *
 * The body is compared RAW: not trimmed, not parsed, no other casing. The whole rule is the table below, so the Lead can tighten it.
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/** A body longer than this many bytes is NOT probed and is never definitive: the probe never judges half a body. The capture is 837 bytes. */
export const PROBE_BODY_LIMIT = 5_000;

/** THE RULE, one line per condition. Change it here only. */
export const NOT_FOUND_RULE = {
  status: 404,
  mediaType: 'text/html',
  /** The vendor's own page title, with the em dash (U+2014): it must occur exactly once in the raw body. */
  title: 'Teamtailor — 404 the page you are looking for could not be found',
  /** The origin header and the shape its value must have: a UUID (the capture's `x-request-id` is `389084ac-7e30-4fea-9ad4-9f4e1b1531d8`). */
  originHeader: { name: 'x-request-id', value: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i },
} as const;

/** The media type of a `Content-Type` header: the type token only, lower-case, parameters dropped; a value with a comma is a LIST, not one: it has no media type here. */
function mediaType(contentType: string): string {
  if (contentType.includes(',')) return '';
  return (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/** How many times `needle` occurs in `text` (non-overlapping); linear, no regular expression. */
function occurrences(text: string, needle: string): number {
  let count = 0;
  for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) count += 1;
  return count;
}

/** The text of every `<title>` element of `html` outside HTML comments: the tag in any case, whitespace allowed before its `>`, no attribute (strict on purpose), no markup inside. Linear: a bounded body, no nested quantifier. */
function titleElements(html: string): string[] {
  let outside = '';
  let from = 0;
  for (let open = html.indexOf('<!--'); open !== -1; open = html.indexOf('<!--', from)) {
    outside += html.slice(from, open);
    const close = html.indexOf('-->', open + 4);
    if (close === -1) return [...outside.matchAll(/<title\s*>([^<]*)<\/title\s*>/gi)].map((match) => match[1] ?? ''); // an unclosed comment swallows the rest
    from = close + 3;
  }
  outside += html.slice(from);
  return [...outside.matchAll(/<title\s*>([^<]*)<\/title\s*>/gi)].map((match) => match[1] ?? '');
}

export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  if (probe.status !== NOT_FOUND_RULE.status) return false;
  if (probe.contentType === null || mediaType(probe.contentType) !== NOT_FOUND_RULE.mediaType) return false;
  if (probe.bodyText === null || probe.bodyText.length > PROBE_BODY_LIMIT) return false;
  // Origin evidence: without headers handed over, nothing proves who answered.
  if (probe.headers === undefined) return false;
  const requestId = probe.headers.get(NOT_FOUND_RULE.originHeader.name)?.trim() ?? '';
  if (!NOT_FOUND_RULE.originHeader.value.test(requestId)) return false;
  if (occurrences(probe.bodyText, NOT_FOUND_RULE.title) !== 1) return false;
  // That one occurrence must BE the page's title: exactly one `<title>` element, and the vendor's string in it.
  const titles = titleElements(probe.bodyText);
  return titles.length === 1 && occurrences(titles[0] ?? '', NOT_FOUND_RULE.title) === 1;
}
