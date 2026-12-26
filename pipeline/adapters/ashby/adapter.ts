/**
 * The Ashby adapter (D8b): ONE request per board, the whole feed with every description and (asked for)
 * the compensation in it (architecture §4.3; there is no index-then-detail step, no change stamp, no
 * pagination). Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check,
 * the robots gate, the permits, the breaker, the retries, the timeout, `Crawl-delay` and (with the cap
 * passed below) the byte cap; none of that is repeated here.
 *
 * `GET https://api.ashbyhq.com/posting-api/job-board/{slug}?includeCompensation=true`.
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large,
 *   robots_blocked, robots_refresh_failed) is returned as is;
 * - a non-2xx response is `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a
 *   404 answered by the board URL itself, with a complete body of at most `PROBE_BODY_LIMIT` characters that is
 *   the API's plain `Not Found` AND carrying Ashby's own `x-ashby-request-id` header; 410 is false). That evidence is
 *   weaker than Lever's, which is why the header is required: see `notFound.ts`;
 * - a 2xx that is not JSON is `ok` with `malformed`, JSON of the wrong shape is `ok` with `schema_changed`;
 * - otherwise `ok` with every job built, `unchanged: []` and `details: { required: 0, succeeded: 0 }`.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the
 * board's `ats`, its `host` and a slug that could change the URL path.
 */
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseBoard } from './parse.ts';
import { ASHBY_SOURCE, toRawPosting } from './posting.ts';

export const ASHBY_HOST = 'api.ashbyhq.com';
/** What a board slug may look like (the path segment is also `encodeURIComponent`-ed). A slug with a dot or another character is UNVERIFIED live: it throws. */
export const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The body cap for the Ashby request: 32 MiB, six times the etiquette default (5 MiB). The captured board
 * `ramp` (180 jobs) is 3.3 MB, close enough to the default that a bigger board would be `body_too_large`
 * forever under it. The feed has no pagination, so the cap is raised instead (the same pattern and number as
 * `LEVER_MAX_RESPONSE_BYTES`; a sibling constant, not a shared file, so each adapter can move alone). A body
 * above it is still `body_too_large`, a failure (class `failed`). BACKLOG: the memory and the parse time of a
 * 3 to 6 MB body, per board, per poll, are unmeasured live; the first live run must measure them.
 */
export const ASHBY_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/json' } };

/** The board's feed URL. Exported so the freshness sample (row D22) asks the very URL the adapter asks. */
export const ashbyBoardUrl = (host: string, slug: string): string => `https://${host}/posting-api/job-board/${encodeURIComponent(slug)}?includeCompensation=true`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== ASHBY_SOURCE) throw new TypeError(`the Ashby adapter was given a board of ats "${board.ats}"`);
  if (board.host !== ASHBY_HOST) throw new TypeError(`the Ashby adapter was given the host "${board.host}", not ${ASHBY_HOST}`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Ashby adapter was given a board slug that is not 1 to 100 letters, digits, "_" or "-"');
}

export function createAshbyAdapter(deps: GuardDeps): Adapter {
  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const url = ashbyBoardUrl(board.host, board.slug);

    const result = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { maxResponseBytes: ASHBY_MAX_RESPONSE_BYTES });
    if (result.kind !== 'response') return result;
    const response = result.response;
    const status = response.status;

    if (status < 200 || status > 299) {
      let definitive = false;
      if (status === 404 || status === 410) {
        // The 404 is the board's own only when (a) the answer comes from the URL we asked for (a same-host redirect to
        // another path never counts), (b) the whole body fits the probe cap (a longer body is not read by halves) and
        // (c) the headers carry Ashby's own `x-ashby-request-id` (see `notFound.ts`). The body is decoded from the raw
        // bytes with `ignoreBOM`, because `Response.text()` would strip a leading BOM and a BOM-prefixed body is not the API's.
        const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
        const wholeBody = body.length <= PROBE_BODY_LIMIT;
        const bodyText = wholeBody && result.finalUrl === url ? body : null;
        definitive = isDefinitiveNotFound({ status, contentType: response.headers.get('content-type'), bodyText, headers: response.headers });
      }
      return { kind: 'http_error', status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound: definitive };
    }

    const parsed = parseBoard(await response.text());
    if (parsed.kind !== 'ok') return { kind: 'ok', status, body: parsed };
    return {
      kind: 'ok',
      status,
      body: {
        kind: 'parsed',
        postings: parsed.value.map((posting) => toRawPosting(posting, ctx.now())),
        unchanged: [],
        pagination: { pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 },
        details: { required: 0, succeeded: 0 },
      },
    };
  }

  return { source: ASHBY_SOURCE, fetchBoard, isDefinitiveNotFound };
}
