/**
 * The Teamtailor adapter (D26b): the public RSS feed of a company's career site, PAGED, every description in it (architecture §4.3; there is no index-then-detail step and no change stamp). Research §2.1d,
 * S3g: terms Unclear, low risk, eligible (J134). Every request goes through `guardedFetch` (`pipeline/etiquette`), which owns the host check, the robots gate, the permits, the breaker, the retries, the
 * timeout, `Crawl-delay` and (with the cap passed below) the byte cap; none of that is repeated here.
 *
 * `GET https://{slug}.teamtailor.com/jobs.rss?offset={N}&per_page=100` (the HOST is per company; a company's own career domain, which also serves `/jobs.rss`, is NOT in this row). One request at a time, in order.
 *
 * PAGING WITH AN OVERLAP OF ONE (D26b-1). The feed is an offset list, and the board may change between two requests. Plain offsets (0, 100, 200 ...) cannot see a REMOVAL on a page already read: every later item moves up
 * one place, the item that sat on the page boundary lands on the page already read, no page returns it, and a job that is still listed reads as gone. So the offsets are 0, 99, 198 ... (step `PAGE_STEP` = 99) with
 * `per_page=100`: page k (k at least 1) must START with the item that ENDED page k-1, and that first item is dropped as the overlap. A page whose first guid is not the previous page's last guid (an addition or a
 * removal moved the list), or that is empty where the overlap item should be, makes the run INCOMPLETE. A guid met again anywhere else is incomplete too.
 *
 * THE END, CONFIRMED (D26b-2). A page with fewer than `PAGE_SIZE` items ends the list, but a SHORT page may also be a server that returned less than asked (a `per_page` cap): so after a short NON-EMPTY page of n
 * items read at `offset`, ONE confirming request at `offset + n` (the first position not read) must answer a valid EMPTY channel. Any item there makes the run incomplete; a confirmation that fails ends the run with that
 * failure. An EMPTY page (an empty board, page 0) needs no confirmation. Every board therefore costs one request more than its pages. The vendor's 100-per-page default is documented; the maximum `per_page` and the end
 * of the list stay UNVERIFIED beyond the one capture (`?offset=100&per_page=50` on 7 jobs: a valid empty channel).
 *
 * A run is INCOMPLETE when the page cap `MAX_PAGES` (requests in total, the confirming one included) is reached before the list is confirmed, or on any sign above. An incomplete run is never healthy: the classifier
 * answers `failed` / `pagination_incomplete`, the lifecycle mode is `none` (nothing is stored but the fetch row, no miss is applied, nothing closes or hides, the receipt does not move) and the postings it carries are
 * discarded (`lifecycle/mode.ts`). Pages are never merged across runs. The first page's `ETag` and conditional GET are NOT used (unverified).
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large, robots_blocked, robots_refresh_failed) is returned as is, whichever request it came on (nothing read before it is kept);
 * - a non-2xx response is `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a 404 on the FIRST page answered by the page URL itself, with a complete body of at most `PROBE_BODY_LIMIT`
 *   bytes that is Teamtailor's own error page AND carrying a UUID `x-request-id`: `notFound.ts`; 410, 403, a 404 on a later page and everything else are false). NO REDIRECT IS FOLLOWED (`redirect: 'none'`): a 3xx is
 *   `http_error` (`unexpected_status`), never a second request, so the adapter can never read another path or another host as this board's;
 * - a 2xx whose content type is not RSS/XML, whose bytes are not valid UTF-8 or whose text is not well-formed XML is `ok` with `malformed`; a well-formed document of the wrong shape is `ok` with `schema_changed`;
 *   a page that fails ends the run: what the earlier pages held is dropped;
 * - otherwise `ok` with every posting built, `unchanged: []`, `details: { required: 0, succeeded: 0 }` and a `pagination` that says how many pages were read and whether the list was seen to its end.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the board's `ats`, a slug that could change the host or the path, and a host that is not `{slug}.teamtailor.com`.
 */
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import type { RawPosting } from '../../core/rawPosting.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isContentTypeOf } from '../personio/contentType.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { PAGE_SIZE, parsePageBytes, type TeamtailorItem } from './parse.ts';
import { TEAMTAILOR_SOURCE, toRawPosting } from './posting.ts';

export { PAGE_SIZE };

/** The domain every board host ends with, after `{slug}.`. */
export const TEAMTAILOR_DOMAIN = 'teamtailor.com';
/** What a board slug may look like: one lower-case DNS label (it is the first label of the host, so it must be safe there). */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The host of a board: `{slug}.teamtailor.com`. */
export const teamtailorHost = (slug: string): string => `${slug}.${TEAMTAILOR_DOMAIN}`;

/** The media types the feed may answer with: the captured one first. Exact token, `charset` (when there is one) UTF-8 (`personio/contentType.ts`, reused). */
export const FEED_MEDIA_TYPES: readonly string[] = ['application/rss+xml', 'application/xml', 'text/xml'];

/** The step between two page offsets: one less than the page size, so each page starts on the last item of the page before it (the overlap of D26b-1). */
export const PAGE_STEP = PAGE_SIZE - 1;

/**
 * The most REQUESTS one run makes (pages and the confirming request together): 30. A list is complete only when its last short page AND the confirmation fit: 28 full pages (100 jobs, then 99 new each) and a short page
 * of 99 items (98 new) is 29 requests, the confirmation the 30th, so a board of at most `MAX_COMPLETE_JOBS` (2,871) jobs can complete; a bigger one (none is known: the captured one has 7 jobs) is INCOMPLETE, never healthy
 * and never cut. The cost model prices a first poll at robots.txt + this many requests (`runner/cost/constants.ts`, a test pins the two numbers together). UNVERIFIED: the largest real Teamtailor board.
 */
export const MAX_PAGES = 30;
/** The most jobs a COMPLETE run can hold under `MAX_PAGES`: 100 + 27 x 99 on 28 full pages, + 98 new on a short page of 99, the confirmation being the 30th request. */
export const MAX_COMPLETE_JOBS = PAGE_SIZE + (MAX_PAGES - 3) * PAGE_STEP + (PAGE_SIZE - 2);

/**
 * The body cap for every Teamtailor request: 8 MiB, 1.6 times the etiquette default (5 MiB). How it was chosen: the captured 7-item feed is 39,248 bytes, so an item costs about 5.6 KB with its description (1.4 to 6.9 KB
 * of escaped HTML), and a FULL page of 100 is about 560 KB (the test builds one at 6 KB an item, 600 KB). 8 MiB leave room for 80 KB an item (13 times the captured average: a description with inline styles and long
 * lists), 1.6 times what the default cap holds. A body above it is `body_too_large`, a failure (class `failed`) that ends the run. UNVERIFIED: the size of a real full page; the first live run must measure one.
 */
export const TEAMTAILOR_MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/rss+xml, application/xml;q=0.9' } };

/** The URL of the page at `offset`. The slug goes through `encodeURIComponent` (the slug pattern already forbids anything it would change). Exported so the freshness sample (row D22) asks the very URL the adapter asks. */
export const teamtailorPageUrl = (slug: string, offset: number): string => `https://${encodeURIComponent(slug)}.${TEAMTAILOR_DOMAIN}/jobs.rss?offset=${offset}&per_page=${PAGE_SIZE}`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== TEAMTAILOR_SOURCE) throw new TypeError(`the Teamtailor adapter was given a board of ats "${board.ats}"`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Teamtailor adapter was given a board slug that is not a lower-case DNS label (1 to 63 letters, digits or "-", not starting or ending with "-")');
  if (board.host !== teamtailorHost(board.slug)) throw new TypeError(`the Teamtailor adapter was given the host "${board.host}", not ${teamtailorHost(board.slug)}`);
}

type Read =
  /** Anything that ends the run: a terminal result, an HTTP error, a malformed or changed body. */
  | { readonly kind: 'end'; readonly result: FetchResult }
  | { readonly kind: 'page'; readonly items: readonly TeamtailorItem[]; readonly status: number };

export function createTeamtailorAdapter(deps: GuardDeps): Adapter {
  /** ONE request for the page at `offset`, judged: the body parsed, or the result that ends the run. Only the request at offset 0 can be a board-level "not found". */
  async function readPage(board: BoardRef, ctx: FetchContext, offset: number): Promise<Read> {
    const url = teamtailorPageUrl(board.slug, offset);
    const result = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { maxResponseBytes: TEAMTAILOR_MAX_RESPONSE_BYTES, redirect: 'none' });
    if (result.kind !== 'response') return { kind: 'end', result };
    const response = result.response;
    const status = response.status;

    if (status < 200 || status > 299) {
      let definitive = false;
      if (status === 404 && offset === 0) {
        // The 404 is the board's own only when (a) the answer comes from the URL we asked for (a redirect is never followed), (b) the whole body fits the probe cap in BYTES (a longer body is not read by halves) and
        // (c) it carries the evidence of `notFound.ts`. The body is decoded from the raw bytes with `ignoreBOM`, so the text handed over is exactly the bytes' text. A 404 on a LATER request is not the board's:
        // the board answered the requests before it.
        const bytes = await response.arrayBuffer();
        const bodyText = bytes.byteLength <= PROBE_BODY_LIMIT && result.finalUrl === url ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) : null;
        definitive = isDefinitiveNotFound({ status, contentType: response.headers.get('content-type'), bodyText, headers: response.headers });
      }
      return { kind: 'end', result: { kind: 'http_error', status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound: definitive } };
    }

    // An HTML page, JSON or plain text under a 200 is not the feed: it is malformed, whatever it contains (nothing is parsed).
    if (!isContentTypeOf(response.headers.get('content-type'), FEED_MEDIA_TYPES)) {
      return { kind: 'end', result: { kind: 'ok', status, body: { kind: 'malformed', message: 'the content type is not application/rss+xml, application/xml or text/xml (UTF-8)' } } };
    }
    const parsed = parsePageBytes(await response.arrayBuffer(), board.host);
    if (parsed.kind !== 'ok') return { kind: 'end', result: { kind: 'ok', status, body: parsed } };
    return { kind: 'page', items: parsed.value.items, status };
  }

  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);

    const postings: RawPosting[] = [];
    const seen = new Set<string>();
    let requests = 0;
    let complete = false;
    let status = 200;
    /** The guid that ended the previous page: the next page must start with it. Null before the first page. */
    let lastGuid: string | null = null;
    let offset = 0;

    while (requests < MAX_PAGES) {
      if (ctx.signal.aborted) return { kind: 'aborted' };
      const read = await readPage(board, ctx, offset);
      if (read.kind === 'end') return read.result;
      requests += 1;
      status = read.status;
      const items = read.items;

      let fresh = items;
      if (lastGuid !== null) {
        // The overlap: this page must start with the item that ended the last one. An empty page, or another first guid, means the list moved while we paged (an addition, or a removal that pulled the later items back).
        if (items.length === 0 || items[0].guid !== lastGuid) break;
        fresh = items.slice(1);
      }
      // A guid met on an earlier page (not the overlap) is the same sign: the board changed while we paged.
      if (fresh.some((item) => seen.has(item.guid))) break;
      for (const item of fresh) {
        seen.add(item.guid);
        postings.push(toRawPosting(item, ctx.now()));
      }

      if (items.length === PAGE_SIZE) {
        lastGuid = items[items.length - 1].guid;
        offset += PAGE_STEP;
        continue;
      }
      // A short page. An empty first page is an empty board: the end, nothing to confirm.
      if (items.length === 0) {
        complete = true;
        break;
      }
      // A short non-empty page may be the end of the list or a server that returned less than asked: ONE confirming request at the first position not read must answer an empty channel.
      if (requests >= MAX_PAGES) break;
      if (ctx.signal.aborted) return { kind: 'aborted' };
      const confirmation = await readPage(board, ctx, offset + items.length);
      if (confirmation.kind === 'end') return confirmation.result;
      requests += 1;
      status = confirmation.status;
      complete = confirmation.items.length === 0;
      break;
    }

    return {
      kind: 'ok',
      status,
      body: {
        kind: 'parsed',
        postings,
        unchanged: [],
        pagination: { pagesFetched: requests, totalReported: null, complete, skippedByAdapter: 0 },
        details: { required: 0, succeeded: 0 },
      },
    };
  }

  return { source: TEAMTAILOR_SOURCE, fetchBoard, isDefinitiveNotFound };
}
