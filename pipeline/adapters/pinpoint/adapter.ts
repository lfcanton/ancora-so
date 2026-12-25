/**
 * The Pinpoint adapter (D28a): the public postings feed of a company's careers site, ONE request per board, every description in it (architecture §4.3; there is no index-then-detail step, no change stamp and no
 * pagination). Research §2.1e "Pinpoint (S3j-1)": terms Unclear, low risk, eligible (J139). Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check, the robots gate, the
 * permits, the breaker, the retries, the timeout, `Crawl-delay` and (with the cap passed below) the byte cap; none of that is repeated here. The guarded fetch keeps NO cookie jar and sends none: the feed
 * answers with a session cookie, and it is ignored.
 *
 * `GET https://{slug}.pinpointhq.com/postings.json` (the HOST is per company: the careers site's own; a custom careers domain is NOT in this row, UNVERIFIED). No locale prefix, no query, no filter.
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large, robots_blocked, robots_refresh_failed) is returned as is;
 * - a non-2xx response is `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a 404 answered by the feed URL itself, with a complete body of at most `PROBE_BODY_LIMIT` BYTES that is
 *   Pinpoint's own error page AND carrying its `x-pinpoint-version` and a UUID `x-request-id`: `notFound.ts`; 410, 403, a 5xx and everything else are false). NO REDIRECT IS FOLLOWED (`redirect: 'none'`): a 3xx is
 *   `http_error` (`unexpected_status`), never a second request, so the adapter can never read another path or another host as this board's;
 * - a 2xx whose content type is not `application/json` (exact media-type token, `charset` UTF-8 or absent), whose bytes are not valid UTF-8 or whose text is not JSON is `ok` with `malformed`; JSON of the wrong shape
 *   (not an object, no `data` array, more than `MAX_POSTINGS` postings, a posting without an id, a title or an own-host url, a repeated id, a deadline that is not an instant) is `ok` with `schema_changed`;
 * - otherwise `ok` with every OPEN posting built, `unchanged: []` and `details: { required: 0, succeeded: 0 }`. A posting whose `deadline_at` is at or before `ctx.now()` is not built (principle 1) and is counted in
 *   `skippedByAdapter`; the feed reports no total, so that count is information only. An empty `data` is a valid empty board: the classifier judges it.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the board's `ats`, a slug that could change the host or is one of the vendor's own labels, and a host that is not `{slug}.pinpointhq.com`.
 */
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isContentTypeOf } from '../personio/contentType.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseFeedBytes } from './parse.ts';
import { isOpenAt, PINPOINT_SOURCE, toRawPosting } from './posting.ts';

/** The domain every board host ends with, after `{slug}.`. */
export const PINPOINT_DOMAIN = 'pinpointhq.com';

/**
 * The labels of Pinpoint's OWN hosts (`www.pinpointhq.com` the marketing site, `developers.` the docs, `help.`, `api.`, `app.`, `admin.`): they are subdomains of the same domain but are not careers sites, so they
 * are never a slug (`www.pinpointhq.com/postings.json` is not a board). The list is the ones this build knows (the vendor's own site and docs were read in S3j); others, if any, are UNVERIFIED.
 */
export const RESERVED_LABELS: readonly string[] = ['www', 'developers', 'help', 'api', 'app', 'admin'];

/** What a board slug may look like: one lower-case DNS label (it is the first label of the host, so it must be safe there), and not one of `RESERVED_LABELS`. */
export const SLUG_PATTERN = new RegExp(`^(?!(?:${RESERVED_LABELS.join('|')})$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`);

/** The host of a board: `{slug}.pinpointhq.com`. */
export const pinpointHost = (slug: string): string => `${slug}.${PINPOINT_DOMAIN}`;

/** The media types the feed may answer with: the captured one. Exact token, `charset` (when there is one) UTF-8 (`personio/contentType.ts`, reused). */
export const FEED_MEDIA_TYPES: readonly string[] = ['application/json'];

/**
 * The body cap for the Pinpoint request: 16 MiB, three times the etiquette default (5 MiB). How it was chosen: the captured 2-posting feed is 22,573 bytes, so a posting costs about 11 KB with its four HTML parts
 * (1 to 3 KB each), and the most postings the adapter reads (`MAX_POSTINGS`, 1,000) is about 11 MB at that average: 16 MiB leaves 1.5 times room at the cap count (a larger average, 16 KB a posting, is the
 * cap itself). There is no paging, so a bigger feed cannot be read in parts: it is `body_too_large`, a failure (class `failed`), never a truncated read. The default cap would refuse a board of about 450
 * postings. BACKLOG: no large real board has been measured; the first live run must (and must say whether a large board pages without saying so).
 */
export const PINPOINT_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/json' } };

/** The feed URL of a board. Exported so the freshness sample (row D22) asks the very URL the adapter asks. The slug goes through `encodeURIComponent` (the slug pattern already forbids anything it would change). */
export const pinpointFeedUrl = (slug: string): string => `https://${encodeURIComponent(slug)}.${PINPOINT_DOMAIN}/postings.json`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== PINPOINT_SOURCE) throw new TypeError(`the Pinpoint adapter was given a board of ats "${board.ats}"`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Pinpoint adapter was given a board slug that is not a lower-case DNS label (1 to 63 letters, digits or "-", not starting or ending with "-") or is one of the vendor\'s own labels');
  if (board.host !== pinpointHost(board.slug)) throw new TypeError(`the Pinpoint adapter was given the host "${board.host}", not ${pinpointHost(board.slug)}`);
}

export function createPinpointAdapter(deps: GuardDeps): Adapter {
  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const url = pinpointFeedUrl(board.slug);

    const result = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { maxResponseBytes: PINPOINT_MAX_RESPONSE_BYTES, redirect: 'none' });
    if (result.kind !== 'response') return result;
    const response = result.response;
    const status = response.status;

    if (status < 200 || status > 299) {
      let definitive = false;
      if (status === 404) {
        // The 404 is the board's own only when (a) the answer comes from the URL we asked for (a redirect is never followed), (b) the whole body fits the probe cap in BYTES (a longer body is not read by halves) and
        // (c) it carries the evidence of `notFound.ts`. The body is decoded from the raw bytes with `ignoreBOM`, so the text handed over is exactly the bytes' text.
        const bytes = await response.arrayBuffer();
        const bodyText = bytes.byteLength <= PROBE_BODY_LIMIT && result.finalUrl === url ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) : null;
        definitive = isDefinitiveNotFound({ status, contentType: response.headers.get('content-type'), bodyText, headers: response.headers });
      }
      return { kind: 'http_error', status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound: definitive };
    }

    // An HTML page, XML or plain text under a 200 is not the feed: it is malformed, whatever it contains (nothing is parsed).
    if (!isContentTypeOf(response.headers.get('content-type'), FEED_MEDIA_TYPES)) {
      return { kind: 'ok', status, body: { kind: 'malformed', message: 'the content type is not application/json (UTF-8)' } };
    }
    const parsed = parseFeedBytes(await response.arrayBuffer(), board.host);
    if (parsed.kind !== 'ok') return { kind: 'ok', status, body: parsed };

    // A deadline that has passed closes the posting for applications: it is not emitted (a job that stops being listed closes by the normal rule). The clock is `ctx.now()`, read once.
    const observedAt = ctx.now();
    const open = parsed.value.postings.filter((posting) => isOpenAt(posting, observedAt));
    return {
      kind: 'ok',
      status,
      body: {
        kind: 'parsed',
        postings: open.map(toRawPosting),
        unchanged: [],
        pagination: { pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: parsed.value.postings.length - open.length },
        details: { required: 0, succeeded: 0 },
      },
    };
  }

  return { source: PINPOINT_SOURCE, fetchBoard, isDefinitiveNotFound };
}
