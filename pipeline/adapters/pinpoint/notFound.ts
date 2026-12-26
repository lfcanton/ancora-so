/**
 * `isDefinitiveNotFound` for Pinpoint (D28a-4, contracts C2 "404/410 on the board URL"). One captured answer (2026-12-25; the body is `fixtures/real-tenant-404.html`, the headers remain in `docs/briefs/row-d28a-samples/not-found-tenant.headers.txt`): an unknown tenant host answers
 * `404 text/html; charset=utf-8`, `cache-control: no-cache`, a UUID `x-request-id`, an `x-pinpoint-version` header (a build id and a timestamp) and 11,990 bytes of the vendor's own HTML error page, whose
 * `<title>` is `404 Not Found | Pinpoint`.
 *
 * THE EVIDENCE: the exact URL we asked for (the adapter hands a body only when the final URL equals the requested one; it follows no redirect), the media type token exactly `text/html`, a complete body (at most
 * `PROBE_BODY_LIMIT` bytes) whose RAW text holds the vendor's title string ONCE, that one occurrence being the text of the page's one `<title>` element (not a heading, a comment or a script string; the D27c
 * rule), the `x-pinpoint-version` header present with a value, AND an `x-request-id` that is a UUID. To be taken for a gone board a forger would have to answer the very URL with a 404, `text/html`, a page
 * that carries the vendor's name in that exact title, a header whose NAME is the vendor's and a UUID request id. A CDN, a WAF, a proxy or a parked-domain page would carry none of the three vendor marks
 * (the title, `x-pinpoint-version`, the header that exists only on Pinpoint's own stack); but the page itself is a GENERIC Rails error page ("We cannot find that page."), the title string is copyable from
 * one request, and `x-pinpoint-version` is a build id anyone can replay: the evidence says "Pinpoint's own stack answered this host with its 404 page", NOT "this tenant does not exist". A tenant that
 * switched its careers site off, a route that moved, or a 404 for a path Pinpoint renamed may answer the very same page: NEVER SEEN, UNVERIFIED, backlog. The consequence is bounded: the classifier counts a
 * definitive 404 toward `gone` only when two of them, at least 24 h apart, come with no healthy fetch in between (C2). 403, 410, 429, 5xx, a 3xx and everything else are NEVER definitive.
 *
 * The body is compared RAW: not trimmed, not parsed, no other casing. The whole rule is the table below, so the Lead can tighten it.
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/** A body longer than this many BYTES is NOT probed and is never definitive: the probe never judges half a body. The capture is 11,990 bytes. */
export const PROBE_BODY_LIMIT = 20_000;

/** THE RULE, one line per condition. Change it here only. */
export const NOT_FOUND_RULE = {
  status: 404,
  mediaType: 'text/html',
  /** The vendor's own page title: it must occur exactly once in the raw body, and be the text of the page's one `<title>` element. */
  title: '404 Not Found | Pinpoint',
  /** The vendor's own header (any non-empty value: the capture's is a commit hash and a timestamp, `ae5da66d...-1798148959`, which changes with every deployment). */
  versionHeader: 'x-pinpoint-version',
  /** The request id header and the shape its value must have: a UUID (the capture's is `598f1be6-3560-4e99-8325-079745e40f13`). */
  requestIdHeader: { name: 'x-request-id', value: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i },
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
  if ((probe.headers.get(NOT_FOUND_RULE.versionHeader)?.trim() ?? '') === '') return false;
  const requestId = probe.headers.get(NOT_FOUND_RULE.requestIdHeader.name)?.trim() ?? '';
  if (!NOT_FOUND_RULE.requestIdHeader.value.test(requestId)) return false;
  if (occurrences(probe.bodyText, NOT_FOUND_RULE.title) !== 1) return false;
  // That one occurrence must BE the page's title: exactly one `<title>` element, and the vendor's string in it.
  const titles = titleElements(probe.bodyText);
  return titles.length === 1 && occurrences(titles[0] ?? '', NOT_FOUND_RULE.title) === 1;
}
