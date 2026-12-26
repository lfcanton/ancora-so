/**
 * The Lever adapter (D8a): ONE request per board, the whole feed with every description in it
 * (architecture §4.3; there is no index-then-detail step, no change stamp, no pagination in use).
 * Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check, the
 * robots gate, the permits, the breaker, the retries, the timeout and (with the cap passed below) the
 * byte cap; none of that is repeated here. `Crawl-delay` is honoured by `guardedFetch` too (D7c): the
 * adapter does nothing about it.
 *
 * `GET https://{api.lever.co | api.eu.lever.co}/v0/postings/{slug}?mode=json`. The EU host answers the
 * same shape (UNVERIFIED against a live EU board: no EU slug was known when this was written).
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large,
 *   robots_blocked, robots_refresh_failed) is returned as is;
 * - a non-2xx response is `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a
 *   404 answered by the board URL itself, with a complete body of at most `PROBE_BODY_LIMIT` characters
 *   that is the API's own JSON; 410 is false);
 * - a 2xx that is not JSON is `ok` with `malformed`, JSON of the wrong shape is `ok` with `schema_changed`;
 * - otherwise `ok` with every posting built, `unchanged: []` and `details: { required: 0, succeeded: 0 }`.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the
 * board's `ats`, its `host` and a slug that could change the URL path.
 */
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseBoard } from './parse.ts';
import { LEVER_SOURCE, toRawPosting } from './posting.ts';

export const LEVER_HOST = 'api.lever.co';
export const LEVER_EU_HOST = 'api.eu.lever.co';
export const LEVER_HOSTS: readonly string[] = [LEVER_HOST, LEVER_EU_HOST];
/** What a board slug may look like (the path segment is also `encodeURIComponent`-ed). */
export const SLUG_PATTERN = /^[A-Za-z0-9_-]{1,100}$/;

/**
 * The body cap for the Lever request: 32 MiB, six times the etiquette default (5 MiB). The captured
 * board `palantir` (315 postings) is 6.2 MB, above the default, so a single request under the default
 * would be `body_too_large` forever. The feed has no pagination we can rely on (`skip` and `limit` are
 * unverified and an unstable order across pages could fake a closure), so the cap is raised instead; a
 * body above it is still `body_too_large`, a failure (class `failed`). BACKLOG: the memory and the parse
 * time of a 6 MB body, per board, per poll, are unmeasured; the first live run must measure them.
 */
export const LEVER_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/json' } };

/** The board's feed URL. Exported so the freshness sample (row D22) asks the very URL the adapter asks. */
export const leverBoardUrl = (host: string, slug: string): string => `https://${host}/v0/postings/${encodeURIComponent(slug)}?mode=json`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== LEVER_SOURCE) throw new TypeError(`the Lever adapter was given a board of ats "${board.ats}"`);
  if (!LEVER_HOSTS.includes(board.host)) throw new TypeError(`the Lever adapter was given the host "${board.host}", not ${LEVER_HOST} or ${LEVER_EU_HOST}`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Lever adapter was given a board slug that is not 1 to 100 letters, digits, "_" or "-"');
}

export function createLeverAdapter(deps: GuardDeps): Adapter {
  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const url = leverBoardUrl(board.host, board.slug);

    const result = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { maxResponseBytes: LEVER_MAX_RESPONSE_BYTES });
    if (result.kind !== 'response') return result;
    const response = result.response;
    const status = response.status;

    if (status < 200 || status > 299) {
      let definitive = false;
      if (status === 404 || status === 410) {
        // The 404 is the board's own only when (a) the answer comes from the URL we asked for (a same-host redirect to
        // another path never counts) and (b) the whole body fits the probe cap: a longer body is not read by halves.
        const body = await response.text();
        const wholeBody = body.length <= PROBE_BODY_LIMIT;
        const bodyText = wholeBody && result.finalUrl === url ? body : null;
        definitive = isDefinitiveNotFound({ status, contentType: response.headers.get('content-type'), bodyText });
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

  return { source: LEVER_SOURCE, fetchBoard, isDefinitiveNotFound };
}
