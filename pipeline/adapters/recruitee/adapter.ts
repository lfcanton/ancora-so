/**
 * The Recruitee adapter (D8c): ONE request per board, the whole feed with every description in it
 * (architecture §4.3; there is no index-then-detail step, no change stamp we use, no pagination). Every request
 * goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check, the robots gate, the permits, the
 * breaker, the retries, the timeout, `Crawl-delay` and (with the cap passed below) the byte cap; none of that is
 * repeated here.
 *
 * `GET https://{slug}.recruitee.com/api/offers/` (the HOST is per company: `board.host` is `{slug}.recruitee.com`).
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large,
 *   robots_blocked, robots_refresh_failed) is returned as is;
 * - a non-2xx response is `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a
 *   404 answered by the board URL itself, with a complete body of at most `PROBE_BODY_LIMIT` characters that is
 *   the API's `{"error":"Not Found"}` AND carrying the origin headers of `notFound.ts`; 403 and 410 are false);
 * - a 2xx that is not JSON is `ok` with `malformed`, JSON of the wrong shape is `ok` with `schema_changed`;
 * - otherwise `ok` with every offer built, `unchanged: []` and `details: { required: 0, succeeded: 0 }`.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the board's `ats`,
 * a slug that could change the host or the path, and a host that is not `{slug}.recruitee.com`.
 */
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseBoard } from './parse.ts';
import { RECRUITEE_SOURCE, toRawPosting } from './posting.ts';

/** The domain every board host ends with: the HOST is per company (`{slug}.recruitee.com`). */
export const RECRUITEE_DOMAIN = 'recruitee.com';
/** What a board slug may look like: one lower-case DNS label (it is the first label of the host, so it must be safe there). */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The host of a board: `{slug}.recruitee.com`. */
export const recruiteeHost = (slug: string): string => `${slug}.${RECRUITEE_DOMAIN}`;

/**
 * The body cap for the Recruitee request: 32 MiB, six times the etiquette default (5 MiB). The captured board
 * `aaff` (307 offers) is 4.7 MB (4,738,311 bytes), just under the default, so a slightly bigger board would be
 * `body_too_large` forever under it. The feed has no pagination, so the cap is raised instead (the same pattern and
 * number as `LEVER_MAX_RESPONSE_BYTES` and `ASHBY_MAX_RESPONSE_BYTES`; a sibling constant, not a shared file, so each
 * adapter can move alone). A body above it is still `body_too_large`, a failure (class `failed`). BACKLOG: the
 * memory and the parse time of a 5 MB body, per board, per poll, are unmeasured live; the first live run must measure them.
 */
export const RECRUITEE_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/json' } };

/** The board's feed URL (the host is per company). Exported so the freshness sample (row D22) asks the very URL the adapter asks. */
export const recruiteeBoardUrl = (host: string): string => `https://${host}/api/offers/`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== RECRUITEE_SOURCE) throw new TypeError(`the Recruitee adapter was given a board of ats "${board.ats}"`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Recruitee adapter was given a board slug that is not a lower-case DNS label (1 to 63 letters, digits or "-", not starting or ending with "-")');
  if (board.host !== recruiteeHost(board.slug)) throw new TypeError(`the Recruitee adapter was given the host "${board.host}", not ${recruiteeHost(board.slug)}`);
}

export function createRecruiteeAdapter(deps: GuardDeps): Adapter {
  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const url = recruiteeBoardUrl(board.host);

    const result = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { maxResponseBytes: RECRUITEE_MAX_RESPONSE_BYTES });
    if (result.kind !== 'response') return result;
    const response = result.response;
    const status = response.status;

    if (status < 200 || status > 299) {
      let definitive = false;
      if (status === 404 || status === 410) {
        // The 404 is the board's own only when (a) the answer comes from the URL we asked for (a same-host redirect to
        // another path never counts), (b) the whole body fits the probe cap (a longer body is not read by halves) and
        // (c) the headers carry the origin evidence of `notFound.ts`. The body is decoded from the raw bytes with
        // `ignoreBOM`, because `Response.text()` would strip a leading BOM and a BOM-prefixed body is not the API's.
        const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
        const wholeBody = body.length <= PROBE_BODY_LIMIT;
        const bodyText = wholeBody && result.finalUrl === url ? body : null;
        definitive = isDefinitiveNotFound({ status, contentType: response.headers.get('content-type'), bodyText, headers: response.headers });
      }
      return { kind: 'http_error', status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound: definitive };
    }

    const parsed = parseBoard(await response.text());
    if (parsed.kind !== 'ok') return { kind: 'ok', status, body: parsed };
    // `close_at` is read against ONE instant for the whole board: the poll's clock, taken once the body is in.
    const now = ctx.now();
    return {
      kind: 'ok',
      status,
      body: {
        kind: 'parsed',
        postings: parsed.value.map((offer) => toRawPosting(offer, now)),
        unchanged: [],
        pagination: { pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 },
        details: { required: 0, succeeded: 0 },
      },
    };
  }

  return { source: RECRUITEE_SOURCE, fetchBoard, isDefinitiveNotFound };
}
