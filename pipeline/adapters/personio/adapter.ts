/**
 * The Personio adapter (D8d): ONE request per board, the whole XML feed with every description in it (architecture §4.3;
 * there is no index-then-detail step, no change stamp, no pagination). Every request goes through `guardedFetch`
 * (`pipeline/etiquette`), which owns the host check, the robots gate, the permits, the breaker, the retries, the timeout,
 * `Crawl-delay` and (with the cap passed below) the byte cap; none of that is repeated here.
 *
 * `GET https://{slug}.jobs.personio.de/xml` (the HOST is per company; `{slug}.jobs.personio.com` is accepted too but is
 * UNVERIFIED live). The `?language=` parameter is never sent.
 *
 * Request outcomes (the classifier decides what each one means; this file only reports):
 * - a terminal `guardedFetch` result (aborted, host_unavailable, transport_error, body_too_large, robots_blocked,
 *   robots_refresh_failed) is returned as is;
 * - a non-2xx response is `http_error` with the raw `Retry-After` and `definitiveNotFound` (true only for a 404 answered by
 *   the board URL itself, with a complete body of at most `PROBE_BODY_LIMIT` characters that is Personio's own "Page Not
 *   Found" page AND carrying the origin header of `notFound.ts`; 410, 403 and everything else are false);
 * - a 2xx whose content type is not XML, whose bytes are not valid UTF-8 or whose text is not well-formed XML is `ok` with
 *   `malformed`; a well-formed document of the wrong shape is `ok` with `schema_changed`;
 * - otherwise `ok` with every position built, `unchanged: []` and `details: { required: 0, succeeded: 0 }`.
 *
 * Preconditions THROW, because they are a programmer or data error and not a board failure: the board's `ats`, a slug that
 * could change the host or the path, and a host that is not `{slug}.jobs.personio.de` or `{slug}.jobs.personio.com`.
 */
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import { guardedFetch, type GuardDeps } from '../../etiquette/guardedFetch.ts';
import { isXmlContentType } from './contentType.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { parseFeedBytes } from './parse.ts';
import { PERSONIO_SOURCE, toRawPosting } from './posting.ts';

/** The domains a board host may end with, after `{slug}.jobs.`. `.de` is the captured one; `.com` is UNVERIFIED live. */
export const PERSONIO_DOMAINS: readonly string[] = ['personio.de', 'personio.com'];
/** What a board slug may look like: one lower-case DNS label (it is the first label of the host, so it must be safe there). */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The host of a board: `{slug}.jobs.personio.de` (the captured domain) or, with another `domain`, `.com`. */
export const personioHost = (slug: string, domain: string = PERSONIO_DOMAINS[0]): string => `${slug}.jobs.${domain}`;

/**
 * The body cap for the Personio request: 32 MiB, six times the etiquette default (5 MiB). The captured board `socialhub`
 * (2 positions) is 63 KB, about 30 KB per position, so a 200-position board is about 6 MB: over the default cap and so
 * `body_too_large` forever under it. The feed has no pagination, so the cap is raised instead (the same pattern and number
 * as `LEVER_MAX_RESPONSE_BYTES`, `ASHBY_MAX_RESPONSE_BYTES` and `RECRUITEE_MAX_RESPONSE_BYTES`, whose captures were 3.3 to
 * 4.7 MB; a sibling constant, not a shared file, so each adapter can move alone). A body above it is still
 * `body_too_large`, a failure (class `failed`). BACKLOG: the memory and the parse time of a 6 MB body, per board, per poll,
 * are measured on a generated body only; the first live run must measure a real one.
 */
export const PERSONIO_MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

const REQUEST_INIT: RequestInit = { headers: { accept: 'application/xml, text/xml' } };

/** The board's feed URL (the host is per company). Exported so the freshness sample (row D22) asks the very URL the adapter asks. */
export const personioBoardUrl = (host: string): string => `https://${host}/xml`;

function assertBoard(board: BoardRef): void {
  if (board.ats !== PERSONIO_SOURCE) throw new TypeError(`the Personio adapter was given a board of ats "${board.ats}"`);
  if (!SLUG_PATTERN.test(board.slug)) throw new TypeError('the Personio adapter was given a board slug that is not a lower-case DNS label (1 to 63 letters, digits or "-", not starting or ending with "-")');
  if (!PERSONIO_DOMAINS.some((domain) => board.host === personioHost(board.slug, domain))) {
    throw new TypeError(`the Personio adapter was given the host "${board.host}", not ${PERSONIO_DOMAINS.map((domain) => personioHost(board.slug, domain)).join(' or ')}`);
  }
}

export function createPersonioAdapter(deps: GuardDeps): Adapter {
  async function fetchBoard(board: BoardRef, ctx: FetchContext): Promise<FetchResult> {
    assertBoard(board);
    const url = personioBoardUrl(board.host);

    const result = await guardedFetch(ctx, board, url, REQUEST_INIT, deps, { maxResponseBytes: PERSONIO_MAX_RESPONSE_BYTES });
    if (result.kind !== 'response') return result;
    const response = result.response;
    const status = response.status;

    if (status < 200 || status > 299) {
      let definitive = false;
      if (status === 404 || status === 410) {
        // The 404 is the board's own only when (a) the answer comes from the URL we asked for (a same-host redirect to
        // another path never counts), (b) the whole body fits the probe cap (a longer body is not read by halves) and
        // (c) the headers carry the origin evidence of `notFound.ts`. The body is decoded from the raw bytes with
        // `ignoreBOM` so the text handed over is exactly the bytes' text, a leading BOM included (`Response.text()` would
        // strip it). `isDefinitiveNotFound` only tests that the body CONTAINS both markers, so a leading BOM does not stop a
        // match: a BOM-prefixed copy of the page is accepted. It does not look for a BOM and rejects nothing because of one.
        const body = new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer());
        const wholeBody = body.length <= PROBE_BODY_LIMIT;
        const bodyText = wholeBody && result.finalUrl === url ? body : null;
        definitive = isDefinitiveNotFound({ status, contentType: response.headers.get('content-type'), bodyText, headers: response.headers });
      }
      return { kind: 'http_error', status, retryAfterRaw: response.headers.get('retry-after'), definitiveNotFound: definitive };
    }

    // An HTML page, JSON or plain text under a 200 is not the feed: it is malformed, whatever it contains (nothing is parsed).
    if (!isXmlContentType(response.headers.get('content-type'))) {
      return { kind: 'ok', status, body: { kind: 'malformed', message: 'the content type is not text/xml or application/xml (UTF-8)' } };
    }
    const parsed = parseFeedBytes(await response.arrayBuffer());
    if (parsed.kind !== 'ok') return { kind: 'ok', status, body: parsed };
    return {
      kind: 'ok',
      status,
      body: {
        kind: 'parsed',
        postings: parsed.value.map((position) => toRawPosting(position, ctx.now())),
        unchanged: [],
        pagination: { pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 },
        details: { required: 0, succeeded: 0 },
      },
    };
  }

  return { source: PERSONIO_SOURCE, fetchBoard, isDefinitiveNotFound };
}
