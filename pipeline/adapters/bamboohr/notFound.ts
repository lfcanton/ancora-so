/**
 * Not-found rules for BambooHR (D28b-6, contracts C2 "404/410 on the board URL"). Two captured answers (2026-12-25; the 404 body is `fixtures/real-detail-404.json`, the headers remain in `docs/briefs/row-d28b-samples/`):
 *
 * - a posting id that does not exist (the DETAIL): `404 application/json`, body `{"type":"not_found","title":"Resource not found.","details":"Looks like the id you provided doesn't exist.","meta":[]}`;
 * - a tenant that does not exist OR whose careers page is switched off (the LIST and the detail alike): NOT a 404 but `302` to `https://www.bamboohr.com` with an HTML body. A wrong slug and a switched-off
 *   page look the same, so that answer proves NOTHING about the tenant: it is `http_error` / `unexpected_status` ("feed off or tenant unknown, not checked"), never zero jobs and never a not-found.
 *
 * THE BOARD (the list): `isDefinitiveNotFound` is ALWAYS FALSE (as Workday's, D26d-4). A list 404 was never seen (the research saw only the 302), so no list answer is evidence that a tenant is gone, and a board
 * that is `gone` is never fetched again. A list 404 reaches the classifier as `not_found` / `not_found_unconfirmed` (it counts toward nothing and the board is retried on the ladder); the adapter never reads its body.
 *
 * THE POSTING (the detail): `isDefinitiveJobNotFound` is the rule of decision 6. THE BODY IS WEAK EVIDENCE ON ITS OWN (D8b-3 applied): a JSON object with `type: "not_found"` is a short, generic shape that any
 * API of this style might send, and the answer carries no header of the vendor's own (`server: cloudflare` is shared by every Cloudflare customer; `x-request-id` is a number, not a mark of origin). The evidence is
 * the exact status 404, the media type token exactly `application/json`, a complete body of at most `PROBE_BODY_LIMIT` characters that parses as an object whose `type` is exactly `not_found`, and (the adapter
 * checks it, as Greenhouse's and Workable's do) the answer to the very URL asked for, with no redirect followed. What it still cannot tell: whether BambooHR answers the same body for a posting that is closed
 * but still exists (UNVERIFIED: a closed posting was never captured). It is therefore WEAK EVIDENCE FOR THE POSTING and never a board-level answer: the adapter does not report it as `definitiveNotFound`; a
 * detail that answers it ends the details loop like any other failed detail (Greenhouse's rule: the posting vanished between list and detail), the run is `failed` / `details_failed` and commits nothing but
 * the fetch row, and a posting is closed only by two complete healthy lists (AC-F1), never by one 404. `isDefinitiveJobNotFound` is exported for a freshness method of a later row; nothing in the pipeline reads it today.
 *
 * 403, 410, 429, a 5xx and every 3xx are never definitive: the feed has not been seen to send one for a posting that is gone.
 */
import type { NotFoundProbe } from '../../core/adapter.ts';
import { mediaTypeOf } from '../workday/contentType.ts';

/** A body longer than this many characters is NOT probed and is never definitive: the probe never judges half a body. The capture is 118 characters. */
export const PROBE_BODY_LIMIT = 2_000;

/** THE DETAIL RULE, one line per condition. Change it here only. */
export const JOB_NOT_FOUND_RULE = { status: 404, mediaType: 'application/json', type: 'not_found' } as const;

/** The board-level answer: ALWAYS FALSE (see the file comment). */
export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  void probe; // read by nothing on purpose: no list answer is definitive
  return false;
}

/** The posting-level answer: the detail of an id that does not exist. WEAK evidence for the posting (see above): never read as a board-level answer. */
export function isDefinitiveJobNotFound(probe: NotFoundProbe): boolean {
  if (probe.status !== JOB_NOT_FOUND_RULE.status) return false;
  if (probe.contentType === null || mediaTypeOf(probe.contentType) !== JOB_NOT_FOUND_RULE.mediaType) return false;
  if (probe.bodyText === null || probe.bodyText.length > PROBE_BODY_LIMIT) return false;
  let body: unknown;
  try {
    body = JSON.parse(probe.bodyText);
  } catch {
    return false;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  return (body as { type?: unknown }).type === JOB_NOT_FOUND_RULE.type;
}
