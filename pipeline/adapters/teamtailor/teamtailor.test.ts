// Row D26b: the Teamtailor adapter through the REAL guardedFetch, classifyFetch, validatePostings and normalizePosting, with fakeFetch, a fake clock and the fake permits and robots of fakes.ts (and the REAL
// robots gate where the robots file is the point). Every fixture is asserted twice: the FetchResult the adapter returned AND what the classifier makes of it. Tables of cases in data; no timer, no network, no wall clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { FetchResult, RobotsGate } from '../../core/adapter.ts';
import type { FetchClassification } from '../../core/classifyFetch.ts';
import type { FetchLike } from '../../core/adapter.ts';
import { abortError, fakeClock, fakeFetch, fakeRobots, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { createMemoryRobotsCacheStore } from '../../etiquette/robots/cacheStore.ts';
import { createRobotsGate } from '../../etiquette/robots/gate.ts';
import { makeEtiquettePolicy, ROBOTS_PRODUCT_TOKEN, USER_AGENT } from '../../etiquette/policy.ts';
import { FEED_MEDIA_TYPES, MAX_COMPLETE_JOBS, MAX_PAGES, PAGE_SIZE, PAGE_STEP, SLUG_PATTERN, TEAMTAILOR_DOMAIN, TEAMTAILOR_MAX_RESPONSE_BYTES, teamtailorHost, teamtailorPageUrl } from './adapter.ts';
import { PROBE_BODY_LIMIT } from './notFound.ts';
import { boardRef, boardRoutes, bytesFetch, descriptionOfSize, EMPTY_PAGE, expectedOffsets, guidOf, HOST, itemsOf, itemXml, NOT_FOUND_HEADERS, pageOf, pageOfItems, pageUrl, PAGE_0, rig, ROBOTS_URL, rss, RSS_HEADERS, servedRoutes, SLUG, status, XML_DECLARATION, type Rig, type ServerOptions } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const fixtureBytes = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const REAL_GUIDS = ['82546f09-6291-4192-bf2d-56ee67f982c6', '798727e6-9e59-4da5-a7d3-bde582595e20', '0b80340a-1cce-43ba-8124-fcea40d95431', '663e11e4-e66c-4302-b706-c5d503853aa0', '95244296-dd17-4589-85e8-1959fda359a8', '1439142b-09df-46b8-a1f2-3e17005508bf', '4807a9aa-0bdf-4140-9b79-be65eb5ea33e'];

const HTML_TYPE = { 'content-type': 'text/html; charset=utf-8' };
const REAL_404 = status(404, NOT_FOUND_HEADERS, fixture('real-tenant-404.html'));

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 200)}`);
  return result.body;
}
const requestsOf = (r: Rig) => r.fetcher.calls;

/** The real 7-item capture as page 0, and the empty channel that confirms its end at offset 7 (D26b-2: every short page is confirmed). */
const realRoutes = (): Record<string, FakeRoute> => ({ [PAGE_0]: rss(fixture('real-feed.xml')), [pageUrl(7)]: EMPTY_PAGE });
/** One page of `n` items answered by `body`, and the empty channel that confirms the end after it. */
const oneBoard = (body: string, n = 1): Record<string, FakeRoute> => ({ [PAGE_0]: rss(body), [pageUrl(n)]: EMPTY_PAGE });
const EMPTY_BYTES = new TextEncoder().encode(pageOfItems([]));
/** A `fetch` that answers the first page with `first` and every other request (the confirmation) with the empty channel. */
const firstThenEmpty = (first: () => Response): FetchLike => async (input) => (new URL(String(input)).searchParams.get('offset') === '0' ? first() : new Response(EMPTY_BYTES, { status: 200, headers: RSS_HEADERS }));
const bytesFirst = (bytes: Uint8Array): FetchLike => firstThenEmpty(() => new Response(bytes as BodyInit, { status: 200, headers: RSS_HEADERS }));

/**
 * A rig over a LIVE board: `items` is served as a real server would and `afterRequest(n)` runs once the n-th request (1-based) has been answered, so a test changes the board WHILE the adapter pages (the case of D26b-1).
 * Returns the rig and the requests it made.
 */
function liveRig(items: string[], afterRequest: (n: number) => void = () => undefined, options: ServerOptions = {}) {
  const inner = fakeFetch(servedRoutes(items, options));
  let n = 0;
  const fetch: FetchLike = async (input, init) => {
    const response = await inner(input, init);
    n += 1;
    afterRequest(n);
    return response;
  };
  return { r: rig({ fetch }), calls: inner.calls };
}
const guidAt = (items: readonly string[], index: number): string => /<guid>([^<]+)<\/guid>/.exec(items[index])?.[1] as string;

describe('the real feed, end to end through the real classifier', () => {
  test('7 items: the page and ONE confirming request, no detail, nothing unchanged, no total, a complete pagination, healthy with count 7', async () => {
    const r = rig({ routes: realRoutes() });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual(['https://bakkenbaeck.teamtailor.com/jobs.rss?offset=0&per_page=100', 'https://bakkenbaeck.teamtailor.com/jobs.rss?offset=7&per_page=100']); // the page, and the request that confirms its end
    expect(body.postings.map((posting) => posting.externalId)).toEqual(REAL_GUIDS);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 2, totalReported: null, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 0, succeeded: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 7, receiptAdvance: true, applyMisses: true });
    for (const posting of body.postings) {
      const normalized = normalizePosting(posting);
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.descHash).not.toBeNull();
      expect(normalized.teamRaw).toBeNull();
      expect(normalized.employmentTypeRaw).toBeNull();
    }
    expect(validatePostings(body.postings, { source: 'teamtailor' }, []).ok).toBe(true);
  });

  test('the request: the exact URL, GET, the accept header, the User-Agent and nothing else; redirects are not followed by fetch itself', async () => {
    const r = rig({ routes: realRoutes() });
    await r.poll();
    expect(requestsOf(r)).toEqual([PAGE_0, pageUrl(7)]);
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/rss+xml, application/xml;q=0.9'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('the request went through the robots gate and the permits of the ONE company host, given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: realRoutes(), robots });
    await r.poll();
    expect(robots.checked).toEqual([PAGE_0, pageUrl(7)]); // the confirming request is asked of the gate too
    expect(r.permits.acquired).toEqual([HOST, HOST]);
    expect(r.permits.released).toHaveLength(2);
  });

  test('a known map is ignored: there is no change stamp, so every poll is a full body and nothing is "unchanged"', async () => {
    const r = rig({ routes: realRoutes(), known: Object.fromEntries(REAL_GUIDS.map((id) => [id, 'whatever'])) });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged).toEqual([]);
    expect(body.postings).toHaveLength(7);
    expect(requestsOf(r)).toHaveLength(2);
  });

  test('the feed under every accepted content type is the same board (exact media-type token, utf-8 or no charset)', async () => {
    expect(FEED_MEDIA_TYPES).toEqual(['application/rss+xml', 'application/xml', 'text/xml']);
    for (const contentType of ['application/rss+xml; charset=utf-8', 'application/rss+xml', 'APPLICATION/RSS+XML; Charset=UTF-8', 'application/xml', 'text/xml; charset=utf-8', 'text/xml;charset="utf-8"']) {
      const r = rig({ routes: { ...realRoutes(), [PAGE_0]: rss(fixture('real-feed.xml'), { headers: { 'content-type': contentType } }) } });
      const { classification } = await r.poll();
      expect(classification, contentType).toMatchObject({ outcome: 'healthy', count: 7 });
    }
  });

  test('the 2-item page and the empty page past the end are healthy boards of 2 and 0', async () => {
    const small = await rig({ routes: oneBoard(fixture('real-page-small.xml'), 2) }).poll();
    expect(small.classification).toMatchObject({ outcome: 'healthy', count: 2 });
    const empty = await rig({ routes: { [PAGE_0]: rss(fixture('real-page-past-end.xml')) } }).poll();
    expect(empty.classification).toMatchObject({ outcome: 'healthy', count: 0, receiptAdvance: true });
    expect(parsed(empty.result).pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 }); // an empty first page needs no confirmation
  });

  test('an empty channel is suspect against a stored count (1 to 0 and 5 to 0 alike): not a closure', async () => {
    for (const stored of [1, 5]) {
      const r = rig({ routes: { [PAGE_0]: rss(fixture('real-page-past-end.xml')) }, board: { lastJobCount: stored } });
      const { classification } = await r.poll();
      expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    }
  });
});

describe('the board failures (one fixture each): the result and the classification', () => {
  interface Case {
    readonly name: string;
    readonly route: FakeRoute | readonly FakeRoute[];
    readonly result: Partial<FetchResult> & { kind: FetchResult['kind'] };
    readonly outcome: FetchClassification['outcome'];
    readonly reason: FetchClassification['reason'];
    readonly requests?: number;
    readonly gone?: boolean;
  }
  const malformed = { kind: 'ok', status: 200, body: { kind: 'malformed' } as never } as const;
  const schemaChanged = { kind: 'ok', status: 200, body: { kind: 'schema_changed' } as never } as const;
  const feed = fixture('real-feed.xml');
  const CASES: readonly Case[] = [
    { name: 'the real 404 of an unknown tenant (the vendor title, a UUID request id)', route: REAL_404, result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (another HTML page)', route: status(404, { ...HTML_TYPE, 'x-request-id': NOT_FOUND_HEADERS['x-request-id'] }, fixture('synthetic-404-generic.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 as JSON', route: status(404, { 'content-type': 'application/json', 'x-request-id': NOT_FOUND_HEADERS['x-request-id'] }, fixture('synthetic-json-200.json')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, NOT_FOUND_HEADERS, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 with the real page (never definitive here)', route: status(410, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 403 with the real page (a switched-off feed, UNVERIFIED: an ordinary unexpected status for now)', route: status(403, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 403 with an empty body', route: status(403), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 502 (retried twice by guardedFetch, then reported)', route: status(502), result: { kind: 'http_error', status: 502 }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 without Retry-After (retried twice, then an ordinary server error)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 with Retry-After: 120 (not retried: the host is parked)', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120' }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120' }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: 'a 206 partial content (not a complete body)', route: status(206, RSS_HEADERS, feed), result: { kind: 'http_error', status: 206 }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'an HTML page served with a 200 and a text/html content type', route: rss(fixture('synthetic-html-200.html'), { headers: HTML_TYPE }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an HTML page served with a 200 and an RSS content type (a DOCTYPE)', route: rss(fixture('synthetic-html-200.html')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a JSON body served with a 200 and an RSS content type', route: rss(fixture('synthetic-json-200.json')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a JSON body served as application/json', route: rss(fixture('synthetic-json-200.json'), { headers: { 'content-type': 'application/json' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an Atom feed served as application/atom+xml', route: rss(fixture('synthetic-atom-200.xml'), { headers: { 'content-type': 'application/atom+xml' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an Atom feed served with an RSS content type (a well-formed document of another root)', route: rss(fixture('synthetic-atom-200.xml')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'the real feed served as text/html', route: rss(feed, { headers: HTML_TYPE }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as application/xhtml+xml', route: rss(feed, { headers: { 'content-type': 'application/xhtml+xml' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as text/plain', route: rss(feed, { headers: { 'content-type': 'text/plain' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with no content type', route: rss(feed, { headers: {} }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a list of content types', route: rss(feed, { headers: { 'content-type': 'application/rss+xml, text/html' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a charset that is not UTF-8', route: rss(feed, { headers: { 'content-type': 'application/rss+xml; charset=iso-8859-1' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a charset that has no value', route: rss(feed, { headers: { 'content-type': 'application/rss+xml; charset=' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a duplicate charset', route: rss(feed, { headers: { 'content-type': 'application/rss+xml; charset=utf-8; charset=iso-8859-1' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a well-formed XHTML error page served as RSS under a 200 (root html: not a schema change)', route: rss(`${XML_DECLARATION}<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Error</title></head><body><p>Service unavailable</p></body></html>`), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a truncated XML body', route: rss(fixture('synthetic-truncated.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an empty 200', route: rss(''), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the plain text "Not Found" under a 200', route: rss('Not Found', { headers: { 'content-type': 'text/plain' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a DOCTYPE with internal entities (billion laughs)', route: rss(fixture('synthetic-doctype-entities.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a plain DOCTYPE', route: rss(fixture('synthetic-doctype-plain.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a processing instruction', route: rss(fixture('synthetic-processing-instruction.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a declaration naming ISO-8859-1', route: rss(fixture('synthetic-encoding-latin1.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an undefined entity (&nbsp;) in plain text', route: rss(fixture('synthetic-nbsp.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an XML declaration of version 1.1', route: rss(feed.replace('version="1.0"', 'version="1.1"')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: '200,000 repeated titles inside one item (retained: one)', route: rss(pageOfItems([itemXml(1, { extra: '<title>x</title>'.repeat(200_000) })])), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    ...[
      'synthetic-wrong-root.xml',
      'synthetic-rss-version-1.xml',
      'synthetic-rss-no-version.xml',
      'synthetic-two-channels.xml',
      'synthetic-no-channel.xml',
      'synthetic-text-in-channel.xml',
      'synthetic-item-in-wrapper.xml',
      'synthetic-element-in-leaf.xml',
      'synthetic-no-guid.xml',
      'synthetic-guid-blank.xml',
      'synthetic-guid-repeated-in-page.xml',
      'synthetic-title-blank.xml',
      'synthetic-repeated-title.xml',
      'synthetic-no-link.xml',
      'synthetic-link-other-host.xml',
      'synthetic-link-http.xml',
      'synthetic-link-port.xml',
      'synthetic-pubdate-malformed.xml',
      'synthetic-pubdate-iso.xml',
      'synthetic-pubdate-impossible.xml',
      'synthetic-pubdate-weekday-mismatch.xml',
      'synthetic-pubdate-year-10000.xml',
      'synthetic-pubdate-missing.xml',
      'synthetic-no-description.xml',
      'synthetic-description-only-fffd.xml',
      'synthetic-no-locations-element.xml',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: rss(fixture(file)), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' })),
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
    const r = rig({ routes: { [PAGE_0]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    expect(classification.notFoundCountsTowardGone).toBe(gone === true);
    expect(classification.applyMisses).toBe(false);
    expect(classification.receiptAdvance).toBe(false);
    expect(requestsOf(r)).toHaveLength(requests ?? 1);
  });

  test('two leading UTF-8 BOMs are malformed (the decoder strips one, a second is refused), one is healthy', async () => {
    const bom = [0xef, 0xbb, 0xbf];
    const body = new TextEncoder().encode(pageOf(1));
    const one = await rig({ fetch: bytesFirst(new Uint8Array([...bom, ...body])) }).poll();
    expect(one.classification).toMatchObject({ outcome: 'healthy', count: 1 });
    const two = await rig({ fetch: bytesFetch(new Uint8Array([...bom, ...bom, ...body])) }).poll();
    expect(two.result).toEqual({ kind: 'ok', status: 200, body: { kind: 'malformed', message: 'the body starts with a second byte order mark' } });
    expect(two.classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('bytes that are not valid UTF-8 are malformed (never a partial read), with no value in the message', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode(`${XML_DECLARATION}<rss version="2.0"><channel><item><title>K`), 0xf6, ...new TextEncoder().encode('ln</title></item></channel></rss>')]);
    const { result, classification } = await rig({ fetch: bytesFetch(bytes) }).poll();
    expect(result).toEqual({ kind: 'ok', status: 200, body: { kind: 'malformed', message: 'the body is not valid UTF-8' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('the schema message names a path and no value', async () => {
    const { result } = await rig({ routes: { [PAGE_0]: rss(fixture('synthetic-pubdate-malformed.xml')) } }).poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^channel\.item\[0\]\.pubDate is not an RFC 822 date/) } });
    expect(JSON.stringify(result)).not.toContain('last Tuesday');
  });

  test('the healthy variants of the fixtures: CRLF and a BOM, entities, an empty and a markup-only description, unknown elements, another prefix', async () => {
    for (const name of ['synthetic-entities.xml', 'synthetic-description-empty.xml', 'synthetic-description-markup-only.xml', 'synthetic-unknown-elements.xml', 'synthetic-locations-with-unknown-namespace-prefix.xml', 'synthetic-remote-status-unknown.xml', 'synthetic-remote-status-absent.xml', 'synthetic-locations-none.xml', 'synthetic-locations-three.xml']) {
      const { classification } = await rig({ routes: oneBoard(fixture(name)) }).poll();
      expect(classification, name).toMatchObject({ outcome: 'healthy', count: 1 });
    }
    const crlf = await rig({ fetch: bytesFirst(new TextEncoder().encode(fixture('real-feed.xml').replaceAll('\n', '\r\n'))) }).poll();
    expect(crlf.classification).toMatchObject({ outcome: 'healthy', count: 7 });
    const bom = await rig({ fetch: bytesFirst(new Uint8Array([0xef, 0xbb, 0xbf, ...fixtureBytes('real-feed.xml')])) }).poll();
    expect(bom.classification).toMatchObject({ outcome: 'healthy', count: 7 });
  });

  test('a posting the validator refuses (a department of 501 characters) fails the whole board, as D2 decided; it is never silently cut', async () => {
    const { classification } = await rig({ routes: oneBoard(pageOfItems([itemXml(1, { department: 'd'.repeat(501) })])) }).poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a 300 KB description is cut to 100,000 characters and the board stays healthy', async () => {
    const body = pageOfItems([itemXml(1, { description: descriptionOfSize(300_000) })]);
    expect(body.length).toBeGreaterThan(300_000);
    const { result, classification } = await rig({ routes: oneBoard(body) }).poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
    expect(parsed(result).postings[0].descriptionText).toHaveLength(100_000);
  });

  test('a 1 MB title fails validation (a title is at most 500 characters): the cleaner is never run on it, and the run is quick', async () => {
    const started = performance.now();
    const { classification } = await rig({ routes: oneBoard(pageOfItems([itemXml(1, { title: 'T'.repeat(1_000_000) })])) }).poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('pagination: pages overlap by one item, and a short page is CONFIRMED by an empty one (D26b-1, D26b-2)', () => {
  const offsets = (...values: number[]): string[] => values.map((offset) => pageUrl(offset));

  test('the page URL is exact for every offset, 100 items a page, the slug encoded; the step between pages is 99', () => {
    expect(PAGE_SIZE).toBe(100);
    expect(PAGE_STEP).toBe(99);
    expect(pageUrl(0)).toBe('https://bakkenbaeck.teamtailor.com/jobs.rss?offset=0&per_page=100');
    expect(pageUrl(99)).toBe('https://bakkenbaeck.teamtailor.com/jobs.rss?offset=99&per_page=100');
    expect(pageUrl(198)).toBe('https://bakkenbaeck.teamtailor.com/jobs.rss?offset=198&per_page=100');
    expect(teamtailorPageUrl('a-b-1', 0)).toBe('https://a-b-1.teamtailor.com/jobs.rss?offset=0&per_page=100');
    for (const url of [pageUrl(0), pageUrl(99)]) expect(new URL(url).host).toBe(HOST);
  });

  interface Case {
    readonly name: string;
    /** The jobs the board holds. */
    readonly total: number;
    /** The URLs asked for, as offsets, in order. */
    readonly asked: readonly number[];
    readonly complete: boolean;
    readonly outcome: FetchClassification['outcome'];
    readonly reason: FetchClassification['reason'];
  }
  const TABLE: readonly Case[] = [
    { name: 'an empty channel on the first page: the board is empty, ONE request, nothing to confirm', total: 0, asked: [0], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: '7 jobs: a short page, then the empty confirmation at offset 7', total: 7, asked: [0, 7], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: '99 jobs: still a short page, the confirmation at offset 99', total: 99, asked: [0, 99], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: 'exactly 100 jobs: a full page, then ONE item (the overlap) and the empty confirmation at 100: complete, 100 postings', total: 100, asked: [0, 99, 100], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: '101 jobs: the second page holds the overlap and one new job; the confirmation at 101', total: 101, asked: [0, 99, 101], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: '137 jobs: 100, then 38 items (the overlap and 37 new), the confirmation at 137', total: 137, asked: [0, 99, 137], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: '198 jobs: the second page is 99 items with its overlap (short), the confirmation at 198', total: 198, asked: [0, 99, 198], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: '199 jobs: the second page is FULL (100 items with its overlap), a third page holds the overlap only', total: 199, asked: [0, 99, 198, 199], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: '250 jobs over 3 pages and the confirmation', total: 250, asked: [0, 99, 198, 250], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: `${MAX_COMPLETE_JOBS} jobs (the most a run can confirm): 28 full pages, a short page, the confirmation is the 30th request`, total: MAX_COMPLETE_JOBS, asked: [...Array.from({ length: 29 }, (_, k) => k * 99), MAX_COMPLETE_JOBS], complete: true, outcome: 'healthy', reason: 'healthy' },
    { name: `${MAX_COMPLETE_JOBS + 1} jobs: the 29th page is full and the end cannot be confirmed inside the cap: INCOMPLETE, 30 requests`, total: MAX_COMPLETE_JOBS + 1, asked: Array.from({ length: 30 }, (_, k) => k * 99), complete: false, outcome: 'failed', reason: 'pagination_incomplete' },
    { name: '3,000 jobs: the cap is reached on full pages, INCOMPLETE, never healthy', total: 3_000, asked: Array.from({ length: 30 }, (_, k) => k * 99), complete: false, outcome: 'failed', reason: 'pagination_incomplete' },
  ];

  test.each(TABLE)('$name', async ({ total, asked, complete, outcome, reason }) => {
    const r = rig({ routes: boardRoutes(total) });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual(offsets(...asked)); // the exact URLs, in order, one at a time, none twice, none past the cap
    expect(asked).toEqual(expectedOffsets(total).slice(0, MAX_PAGES));
    const body = parsed(result);
    expect(body.pagination).toEqual({ pagesFetched: asked.length, totalReported: null, complete, skippedByAdapter: 0 });
    if (complete) {
      expect(body.postings.map((posting) => posting.externalId)).toEqual(Array.from({ length: total }, (_, i) => guidOf(i + 1))); // each job once, in feed order, the overlap dropped
    } else {
      expect(new Set(body.postings.map((posting) => posting.externalId)).size).toBe(body.postings.length);
    }
    expect(classification).toMatchObject({ outcome, reason, applyMisses: outcome === 'healthy', receiptAdvance: outcome === 'healthy' });
    if (outcome === 'healthy') expect(classification.count).toBe(total);
  });

  test('the cap constants: 30 requests; the most jobs a complete run holds is 2,871 (28 full pages, a short page of 99, and the confirmation)', () => {
    expect(MAX_PAGES).toBe(30);
    expect(MAX_COMPLETE_JOBS).toBe(2_871);
    expect(MAX_COMPLETE_JOBS).toBe(PAGE_SIZE + 27 * PAGE_STEP + 98);
  });

  test('a capped run never reaches a 31st request, even when the board goes on', async () => {
    const r = rig({ routes: boardRoutes(5_000) });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(MAX_PAGES);
    expect(requestsOf(r)).not.toContain(pageUrl(MAX_PAGES * PAGE_STEP));
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false });
  });

  describe('D26b-1: the board changes WHILE we page (the overlap check)', () => {
    const board = (count: number): string[] => itemsOf(count);
    const INCOMPLETE = { outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: false } as const;

    test('a job removed behind the cursor after page 1 of a 150-job board (job 50): incomplete at the second request; job 101 (still listed) is never read as gone', async () => {
      const items = board(150);
      const { r, calls } = liveRig(items, (n) => {
        if (n === 1) items.splice(49, 1); // job 50 is unpublished after the first page was read
      });
      const { result, classification } = await r.poll();
      expect(calls).toEqual(offsets(0, 99));
      expect(parsed(result).pagination).toMatchObject({ pagesFetched: 2, complete: false });
      expect(parsed(result).postings.some((posting) => posting.externalId === guidOf(101))).toBe(false); // job 101 was never returned: so the run must not be healthy
      expect(classification).toMatchObject(INCOMPLETE);
    });

    test('a job removed at the overlap itself (job 100, the last item of page 1): incomplete', async () => {
      const items = board(150);
      const { r } = liveRig(items, (n) => {
        if (n === 1) items.splice(99, 1);
      });
      expect((await r.poll()).classification).toMatchObject(INCOMPLETE);
    });

    test('a job ADDED at the top after page 1: incomplete (the first guid of page 2 is job 99, not job 100)', async () => {
      const items = board(150);
      const { r, calls } = liveRig(items, (n) => {
        if (n === 1) items.unshift(itemXml(900));
      });
      const { classification } = await r.poll();
      expect(calls).toEqual(offsets(0, 99));
      expect(classification).toMatchObject(INCOMPLETE);
    });

    test('a removal on page 2 of 3 (250 jobs, job 150 removed after the second request): incomplete at the third request', async () => {
      const items = board(250);
      const { r, calls } = liveRig(items, (n) => {
        if (n === 2) items.splice(149, 1);
      });
      const { classification } = await r.poll();
      expect(calls).toEqual(offsets(0, 99, 198));
      expect(classification).toMatchObject(INCOMPLETE);
    });

    test('a job added on page 2 of 3, behind the cursor: incomplete', async () => {
      const items = board(250);
      const { r } = liveRig(items, (n) => {
        if (n === 2) items.splice(120, 0, itemXml(901));
      });
      expect((await r.poll()).classification).toMatchObject(INCOMPLETE);
    });

    test('a removal AHEAD of the cursor (job 120, not yet read when page 1 was) is a real removal: the overlap holds and the run is healthy with 149 jobs, job 120 absent', async () => {
      const items = board(150);
      const { r } = liveRig(items, (n) => {
        if (n === 1) items.splice(119, 1);
      });
      const { result, classification } = await r.poll();
      expect(classification).toMatchObject({ outcome: 'healthy', count: 149 });
      expect(parsed(result).postings.map((posting) => posting.externalId)).not.toContain(guidOf(120));
    });

    test('an empty page where the overlap item should be (the board shrank to 99 jobs under us): incomplete, not a short list', async () => {
      const items = board(150);
      const { r } = liveRig(items, (n) => {
        if (n === 1) items.length = 90;
      });
      expect((await r.poll()).classification).toMatchObject(INCOMPLETE);
    });

    test('a guid met again on a later page that is NOT the overlap is incomplete too', async () => {
      const items = board(250);
      items[150] = items[5]; // the same job listed twice
      const { r } = liveRig(items);
      const { classification } = await r.poll();
      expect(classification).toMatchObject(INCOMPLETE);
    });

    test('with nothing changing, a 150-job board is healthy with all 150 (the guard has no false alarm)', async () => {
      const items = board(150);
      const { r, calls } = liveRig(items);
      const { result, classification } = await r.poll();
      expect(calls).toEqual(offsets(0, 99, 150));
      expect(classification).toMatchObject({ outcome: 'healthy', count: 150 });
      expect(parsed(result).postings.map((posting) => posting.externalId)).toEqual(items.map((_item, index) => guidAt(items, index)));
    });

    test('a drifted run applies no miss and moves no receipt (the lifecycle mode is none)', async () => {
      const items = board(150);
      const { r } = liveRig(items, (n) => {
        if (n === 1) items.splice(49, 1);
      });
      const { classification } = await r.poll();
      expect(classification).toMatchObject({ outcome: 'failed', applyMisses: false, receiptAdvance: false, resetsNotFoundCount: false, comparable: null });
    });
  });

  describe('D26b-2: a short page is confirmed by an empty channel (a server that returned less than asked is never the end)', () => {
    const INCOMPLETE = { outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false } as const;
    const CAPPED: [string, number, number, number[]][] = [
      ['a 40-job board answered with 25 items', 40, 25, [0, 25]],
      ['an 80-of-150 answer', 150, 80, [0, 80]],
      ['a server that returns 10 items per page for 25 jobs (per_page ignored)', 25, 10, [0, 10]],
      ['a cap of 99 on a 150-job board (just under the page size)', 150, 99, [0, 99]],
      ['a cap of 1', 5, 1, [0, 1]],
    ];
    test.each(CAPPED)('%s: incomplete at the CONFIRMATION, nothing healthy', async (_name, total, cap, asked) => {
      const r = rig({ routes: boardRoutes(total, undefined, { cap }) });
      const { result, classification } = await r.poll();
      expect(requestsOf(r)).toEqual(offsets(...asked));
      expect(parsed(result).pagination).toMatchObject({ pagesFetched: 2, complete: false });
      expect(classification).toMatchObject(INCOMPLETE);
    });

    test('the same boards without the cap are healthy (the confirmation is what tells them apart)', async () => {
      for (const total of [40, 25]) expect((await rig({ routes: boardRoutes(total) }).poll()).classification).toMatchObject({ outcome: 'healthy', count: total });
    });

    test('a cap of exactly 100 is the vendor default: nothing changes', async () => {
      const { classification } = await rig({ routes: boardRoutes(250, undefined, { cap: 100 }) }).poll();
      expect(classification).toMatchObject({ outcome: 'healthy', count: 250 });
    });

    test('a short page then a confirmation that holds ONE item is incomplete, not "one more job"', async () => {
      const r = rig({ routes: boardRoutes(7, undefined, { overrides: { 7: rss(pageOf(1, 8)) } }) });
      expect((await r.poll()).classification).toMatchObject(INCOMPLETE);
    });

    const CONFIRMATIONS: [string, FakeRoute, Partial<FetchResult> & { kind: FetchResult['kind'] }, FetchClassification['outcome'], FetchClassification['reason'], number][] = [
      ['a 500', status(500), { kind: 'http_error', status: 500 }, 'failed', 'server_error', 2],
      ['a 503 without Retry-After (retried twice)', status(503), { kind: 'http_error', status: 503 }, 'failed', 'server_error', 4],
      ['a 429 with Retry-After', status(429, { 'retry-after': '120' }), { kind: 'http_error', status: 429, retryAfterRaw: '120' }, 'failed', 'rate_limited', 2],
      ['the real vendor 404 page (not the board\'s: it answered the first request)', REAL_404, { kind: 'http_error', status: 404, definitiveNotFound: false }, 'not_found', 'not_found_unconfirmed', 2],
      ['a 403', status(403), { kind: 'http_error', status: 403, definitiveNotFound: false }, 'failed', 'unexpected_status', 2],
      ['a redirect', status(302, { location: pageUrl(0) }), { kind: 'http_error', status: 302, definitiveNotFound: false }, 'failed', 'unexpected_status', 2],
      ['an HTML page under a 200', rss(fixture('synthetic-html-200.html'), { headers: HTML_TYPE }), { kind: 'ok', body: { kind: 'malformed' } as never }, 'failed', 'body_malformed', 2],
      ['an HTML page with the RSS content type', rss(fixture('synthetic-html-200.html')), { kind: 'ok', body: { kind: 'malformed' } as never }, 'failed', 'body_malformed', 2],
      ['a JSON body', rss(fixture('synthetic-json-200.json')), { kind: 'ok', body: { kind: 'malformed' } as never }, 'failed', 'body_malformed', 2],
      ['a truncated body', rss(fixture('synthetic-truncated.xml')), { kind: 'ok', body: { kind: 'malformed' } as never }, 'failed', 'body_malformed', 2],
      ['a well-formed document of another root', rss(fixture('synthetic-atom-200.xml')), { kind: 'ok', body: { kind: 'schema_changed' } as never }, 'failed', 'schema_changed', 2],
      ['a channel with no description-less item but a missing guid', rss(fixture('synthetic-no-guid.xml')), { kind: 'ok', body: { kind: 'schema_changed' } as never }, 'failed', 'schema_changed', 2],
    ];
    test.each(CONFIRMATIONS)('a failing confirmation is that failure, never healthy: %s', async (_name, route, expected, outcome, reason, requests) => {
      const r = rig({ routes: { [PAGE_0]: rss(pageOf(7, 1)), [pageUrl(7)]: route } });
      const { result, classification } = await r.poll();
      expect(result).toMatchObject(expected);
      expect(classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: false });
      expect(requestsOf(r)).toHaveLength(requests);
    });

    test('a network failure on the confirmation is a transport error', async () => {
      const r = rig({ routes: { [PAGE_0]: rss(pageOf(7, 1)), [pageUrl(7)]: { error: new TypeError('fetch failed') } } });
      const { result, classification } = await r.poll();
      expect(result).toMatchObject({ kind: 'transport_error', error: 'network' });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'network_error' });
    });

    test('an abort before the confirmation is aborted, and the confirmation is never asked for', async () => {
      const controller = new AbortController();
      const items = itemsOf(7);
      const { r, calls } = liveRig(items, (n) => {
        if (n === 1) controller.abort();
      });
      const aborted = rig({ fetch: r.ctx.fetch, signal: controller.signal });
      const { result } = await aborted.poll();
      expect(result).toEqual({ kind: 'aborted' });
      expect(calls).toEqual(offsets(0));
    });

    test('the confirmation is asked of the robots gate and takes a permit like any request', async () => {
      const robots = fakeRobots();
      const r = rig({ routes: boardRoutes(7), robots });
      await r.poll();
      expect(robots.checked).toEqual(offsets(0, 7));
      expect(r.permits.acquired).toEqual([HOST, HOST]);
    });

    test('a robots file that starts to disallow before the confirmation blocks the run: nothing is kept', async () => {
      const robots: RobotsGate = { check: async (url) => (url === pageUrl(7) ? { kind: 'disallowed' } : { kind: 'allowed' }) };
      const r = rig({ routes: boardRoutes(7), robots });
      const { result, classification } = await r.poll();
      expect(result).toEqual({ kind: 'robots_blocked' });
      expect(requestsOf(r)).toEqual(offsets(0));
      expect(classification).toMatchObject({ outcome: 'blocked', suppressPostings: true });
    });
  });

  test('a guid repeated WITHIN one page is a schema change (parse), not a drift: the page is judged alone', async () => {
    const r = rig({ routes: { [PAGE_0]: rss(fixture('synthetic-guid-repeated-in-page.xml')) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  test('a page of 101 items (the feed ignored per_page) is a schema change, never read as two pages', async () => {
    const r = rig({ routes: { [PAGE_0]: rss(pageOfItems(itemsOf(101))) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(1);
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  describe('a failure on a LATER page ends the run and nothing read before it is kept (a 150-job board, the failing page is the second request)', () => {
    const CASES: [string, FakeRoute, Partial<FetchResult> & { kind: FetchResult['kind'] }, FetchClassification['outcome'], FetchClassification['reason'], number][] = [
      ['a 500', status(500), { kind: 'http_error', status: 500 }, 'failed', 'server_error', 2],
      ['a 503 without Retry-After (retried twice)', status(503), { kind: 'http_error', status: 503 }, 'failed', 'server_error', 4],
      ['a 429 with Retry-After', status(429, { 'retry-after': '120' }), { kind: 'http_error', status: 429, retryAfterRaw: '120' }, 'failed', 'rate_limited', 2],
      ['the real vendor 404 page (a 404 on a later page is NOT the board\'s: the board answered page 1)', REAL_404, { kind: 'http_error', status: 404, definitiveNotFound: false }, 'not_found', 'not_found_unconfirmed', 2],
      ['a 403', status(403), { kind: 'http_error', status: 403, definitiveNotFound: false }, 'failed', 'unexpected_status', 2],
      ['an HTML page under a 200', rss(fixture('synthetic-html-200.html'), { headers: HTML_TYPE }), { kind: 'ok', body: { kind: 'malformed' } as never }, 'failed', 'body_malformed', 2],
      ['a truncated body', rss(fixture('synthetic-truncated.xml')), { kind: 'ok', body: { kind: 'malformed' } as never }, 'failed', 'body_malformed', 2],
      ['a schema change', rss(fixture('synthetic-no-guid.xml')), { kind: 'ok', body: { kind: 'schema_changed' } as never }, 'failed', 'schema_changed', 2],
      ['a redirect', status(302, { location: pageUrl(0) }), { kind: 'http_error', status: 302, definitiveNotFound: false }, 'failed', 'unexpected_status', 2],
    ];
    test.each(CASES)('%s on page 2', async (_name, route, expected, outcome, reason, requests) => {
      const r = rig({ routes: boardRoutes(150, undefined, { overrides: { 99: route } }) });
      const { result, classification } = await r.poll();
      expect(result).toMatchObject(expected);
      expect(classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: false });
      expect(requestsOf(r)).toHaveLength(requests);
    });

    test('a network failure on page 2 is a transport error (the first page is not kept)', async () => {
      const r = rig({ routes: boardRoutes(150, undefined, { overrides: { 99: { error: new TypeError('fetch failed') } } }) });
      const { result, classification } = await r.poll();
      expect(result).toMatchObject({ kind: 'transport_error', error: 'network' });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'network_error' });
    });

    test('a page 2 over the cap is body_too_large for the whole run', async () => {
      const big = rss(pageOfItems([itemXml(100), itemXml(101, { description: 'x'.repeat(8 * 1024 * 1024 + 10) })]));
      const r = rig({ routes: boardRoutes(150, undefined, { overrides: { 99: big } }) });
      const { result, classification } = await r.poll();
      expect(result).toEqual({ kind: 'body_too_large', limitBytes: TEAMTAILOR_MAX_RESPONSE_BYTES });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
    });
  });
});

describe('no redirect is followed (D26b-2): a 3xx is an http_error, exactly one request, never a second', () => {
  const OTHER = `https://${HOST}/other`;
  const CASES: [string, FakeRoute][] = [
    ['a 301 to another path of the host', status(301, { location: OTHER })],
    ['a 302 to the main site', status(302, { location: 'https://www.teamtailor.com/' })],
    ['a 302 to another tenant\'s feed', status(302, { location: 'https://other.teamtailor.com/jobs.rss?offset=0&per_page=100' })],
    ['a 307 to the same URL with a query', status(307, { location: `${PAGE_0}&x=1` })],
    ['a 308 to a custom career domain', status(308, { location: 'https://careers.example.com/jobs.rss' })],
    ['a 301 with the vendor 404 page as its body', status(301, { ...NOT_FOUND_HEADERS, location: OTHER }, fixture('real-tenant-404.html'))],
    ['a 302 with no Location', status(302)],
  ];
  test.each(CASES)('%s', async (_name, route) => {
    const r = rig({ routes: { [PAGE_0]: route, [OTHER]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([PAGE_0]); // one request only: the target is never asked for
    expect(result).toMatchObject({ kind: 'http_error', definitiveNotFound: false });
    expect((result as { status: number }).status).toBeGreaterThanOrEqual(301);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', notFoundCountsTowardGone: false, applyMisses: false });
  });
});

describe('the 404 is definitive only for the first page URL, a complete body of at most 5,000 bytes, the vendor title once and a UUID request id', () => {
  const real = fixture('real-tenant-404.html');

  test.each([
    ['the real page padded with white space to exactly 5,000 bytes (the boundary)', real.padEnd(PROBE_BODY_LIMIT - (Buffer.byteLength(real) - real.length), ' '), true],
    ['one byte more', real.padEnd(PROBE_BODY_LIMIT - (Buffer.byteLength(real) - real.length) + 1, ' '), false],
    ['the page and then 9,000 more characters of text', `${real}${'x'.repeat(9_000)}`, false],
    ['a 20,000-character body that contains the page', `${'y'.repeat(10_000)}${real}`, false],
    ['the page twice', `${real}${real}`, false],
    ['a BOM-prefixed copy of the page (a BOM does not stop the match)', `﻿${real}`, true],
  ])('a 404 whose body is %s', async (_name, body, definitive) => {
    const r = rig({ routes: { [PAGE_0]: status(404, NOT_FOUND_HEADERS, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: definitive });
    expect(classification).toMatchObject(definitive ? { outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true } : { outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test.each([
    ['no request id (a proxy answering the exact URL with a copy of the page)', { 'content-type': 'text/html; charset=utf-8' }],
    ['a request id that is not a UUID', { 'content-type': 'text/html; charset=utf-8', 'x-request-id': 'req_12345' }],
    ['an empty request id', { 'content-type': 'text/html; charset=utf-8', 'x-request-id': '' }],
    ['a UUID in another header', { 'content-type': 'text/html; charset=utf-8', 'x-trace-id': '389084ac-7e30-4fea-9ad4-9f4e1b1531d8' }],
    ['the right id but text/plain', { 'content-type': 'text/plain', 'x-request-id': '389084ac-7e30-4fea-9ad4-9f4e1b1531d8' }],
    ['the right id but no content type', { 'x-request-id': '389084ac-7e30-4fea-9ad4-9f4e1b1531d8' }],
  ])('the real body with %s is NOT definitive (it never counts toward gone)', async (_name, headers) => {
    const r = rig({ routes: { [PAGE_0]: status(404, headers, real) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('the answer to a request that was NOT redirected is the one judged: the final URL is the requested URL', async () => {
    const r = rig({ routes: { [PAGE_0]: REAL_404 } });
    expect((await r.poll()).result).toMatchObject({ definitiveNotFound: true });
  });

  test('the 404 body is read as bytes: a 5,000-BYTE body of multi-byte characters (fewer than 5,000 characters) is still too long', async () => {
    // the vendor title has an em dash (3 bytes); a body of 3-byte characters of exactly 2,000 characters is 6,000 bytes
    const body = `${real.slice(0, 700)}${'—'.repeat(1_700)}${real.slice(700)}`;
    expect(Buffer.byteLength(body)).toBeGreaterThan(PROBE_BODY_LIMIT);
    expect(body.length).toBeLessThan(PROBE_BODY_LIMIT);
    const r = rig({ routes: { [PAGE_0]: status(404, NOT_FOUND_HEADERS, body) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });
});

describe('the body cap: 8 MiB per request, exact, streamed', () => {
  const CAP = TEAMTAILOR_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  test('the cap is 8 MiB, above the etiquette default and far above the captured 39,248-byte page and a generated full page', () => {
    expect(CAP).toBe(8 * 1024 * 1024);
    expect(CAP).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(makeEtiquettePolicy().maxResponseBytes).toBe(5 * 1024 * 1024);
    expect(fixture('real-feed.xml').length).toBeLessThan(CAP / 100);
  });

  /**
   * A valid page of exactly `total` bytes (an XML COMMENT after its one item is padded: a node of text over 2 MiB is refused by the XML layer, so the padding cannot sit in a description), streamed in 1 MiB
   * chunks, then `trailing` more bytes in one last chunk.
   */
  function streamOf(total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0): ReadableStream<Uint8Array> {
    const [head, tail] = pageOfItems([itemXml(1), '<!--@@FILL@@-->']).split('@@FILL@@').map((part) => encoder.encode(part)) as [Uint8Array, Uint8Array];
    const fill = total - head.byteLength - tail.byteLength;
    expect(fill).toBeGreaterThan(0);
    let step = 0;
    let sent = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (step === 0) {
          controller.enqueue(head);
          flags.delivered += head.byteLength;
          step = 1;
        } else if (step === 1) {
          const size = Math.min(CHUNK, fill - sent);
          if (size > 0) {
            controller.enqueue(new Uint8Array(size).fill(0x78));
            sent += size;
            flags.delivered += size;
          }
          if (sent >= fill) step = 2;
        } else if (step === 2) {
          controller.enqueue(tail);
          flags.delivered += tail.byteLength;
          step = 3;
        } else if (step === 3 && trailing > 0) {
          controller.enqueue(new Uint8Array(trailing).fill(0x20));
          flags.delivered += trailing;
          step = 4;
        } else {
          controller.close();
        }
      },
      cancel() {
        flags.cancelled = true;
      },
    });
  }

  test('a chunked page of exactly 8 MiB passes (read to its end, never cancelled)', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: firstThenEmpty(() => new Response(streamOf(CAP, flags), { status: 200, headers: RSS_HEADERS })) });
    const { result, classification } = await r.poll();
    expect(flags).toEqual({ cancelled: false, delivered: CAP });
    expect(parsed(result).postings).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('a description of 2 MiB + 1 characters is malformed (the node guard of the XML layer), well inside the 8 MiB cap', async () => {
    const body = pageOfItems([itemXml(1, { description: 'a'.repeat(2 * 1024 * 1024 + 1) })]);
    expect(Buffer.byteLength(body)).toBeLessThan(CAP);
    const { result, classification } = await rig({ routes: oneBoard(body) }).poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'malformed', message: 'a text node is longer than 2097152 characters' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('one byte more is body_too_large with the cap as its limit, the stream is cancelled before its end, class failed', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: firstThenEmpty(() => new Response(streamOf(CAP + 1, flags, CHUNK), { status: 200, headers: RSS_HEADERS })) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
    expect(flags.cancelled).toBe(true);
    expect(flags.delivered).toBeLessThanOrEqual(CAP + 1 + CHUNK);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });

  test('a generated board of 100 items at about 6 KB each (a full page of about 600 KB, the captured average): the page, the overlap page and the confirmation, 100 postings', async () => {
    const items = itemsOf(100, 1, () => ({ description: descriptionOfSize(5_000) }));
    const body = pageOfItems(items);
    expect(Buffer.byteLength(body)).toBeGreaterThan(550_000);
    expect(Buffer.byteLength(body)).toBeLessThan(700_000);
    const r = rig({ routes: servedRoutes(items) });
    const started = performance.now();
    const { result, classification } = await r.poll();
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(requestsOf(r)).toEqual([pageUrl(0), pageUrl(99), pageUrl(100)]);
    expect(parsed(result).postings).toHaveLength(100);
    expect(parsed(result).pagination).toMatchObject({ pagesFetched: 3, complete: true });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 100 });
  });

  test('the whole capped run (30 full pages at 6 KB: 2,971 postings, about 18 MB read) is refused as incomplete, quickly', async () => {
    const items = itemsOf(5_000, 1, () => ({ description: descriptionOfSize(5_000) }));
    const r = rig({ routes: servedRoutes(items) });
    const started = performance.now();
    const { result, classification } = await r.poll();
    expect(performance.now() - started).toBeLessThan(30_000);
    expect(requestsOf(r)).toHaveLength(MAX_PAGES);
    expect(parsed(result).postings).toHaveLength(100 + 29 * 99);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete' });
  });
});

describe('an abort at any point is aborted, never an exception', () => {
  test('an already-aborted signal: aborted, no request', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = rig({ routes: { [PAGE_0]: rss(fixture('real-feed.xml')) }, signal: controller.signal });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'aborted' });
  });

  test('an abort between two pages stops the loop with aborted and no more requests (the first page is not kept)', async () => {
    const controller = new AbortController();
    const base = rig({ routes: boardRoutes(105) });
    const fetcher = base.fetcher;
    const abortAfterFirstPage = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const response = await fetcher(input, init);
      if (String(input) === pageUrl(0)) controller.abort();
      return response;
    };
    const r = rig({ fetch: abortAfterFirstPage, signal: controller.signal });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(fetcher.calls).toEqual([pageUrl(0)]); // the second page is never asked for
    expect(classification).toMatchObject({ outcome: 'aborted', reason: 'aborted', applyMisses: false });
  });

  test('an abort while a page request hangs is aborted', async () => {
    const controller = new AbortController();
    const r = rig({ routes: boardRoutes(150, undefined, { overrides: { 99: { hang: true } } }), signal: controller.signal });
    const pending = r.poll();
    await Promise.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.abort();
    const { result } = await pending;
    expect(result).toEqual({ kind: 'aborted' });
  });

  test('an abort DURING the body read is aborted, one attempt, nothing parsed', async () => {
    const controller = new AbortController();
    let attempts = 0;
    let reachedBody: () => void = () => undefined;
    const inBody = new Promise<void>((resolve) => (reachedBody = resolve));
    const encoder = new TextEncoder();
    const slow = async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      attempts += 1;
      const signal = init?.signal as AbortSignal;
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          signal.addEventListener('abort', () => stream.error(abortError()));
        },
        pull(stream) {
          stream.enqueue(encoder.encode(`${XML_DECLARATION}<rss version="2.0"><channel><item><title>`));
          reachedBody();
          return new Promise<void>(() => undefined); // never another chunk: the read is pending until the abort
        },
      });
      return new Response(body, { status: 200, headers: RSS_HEADERS });
    };
    const r = rig({ fetch: slow, signal: controller.signal });
    const pending = r.poll();
    await inBody;
    controller.abort();
    const { result, classification } = await pending;
    expect(result).toEqual({ kind: 'aborted' });
    expect(attempts).toBe(1);
    expect(classification).toMatchObject({ outcome: 'aborted', reason: 'aborted' });
  });

  test('a network failure and a timeout are transport errors (the guard retried twice)', async () => {
    const network = rig({ routes: { [PAGE_0]: { error: new TypeError('fetch failed') } } });
    expect((await network.poll()).result).toMatchObject({ kind: 'transport_error', error: 'network' });
    expect(requestsOf(network)).toHaveLength(3);
    const timeout = rig({ routes: { [PAGE_0]: { error: timeoutError() } } });
    expect((await timeout.poll()).result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
  });
});

describe('robots: the per-host gate decides, the adapter adds nothing (the REAL gate on a tenant file)', () => {
  /** The real robots gate over a scripted robots.txt for every host. */
  function gateFor(robotsText: string, status = 200): RobotsGate & { readonly asked: string[] } {
    const asked: string[] = [];
    const clock = fakeClock();
    const gate = createRobotsGate({
      store: createMemoryRobotsCacheStore(),
      fetchRobots: async (host) => {
        asked.push(host);
        return { kind: 'response', status, body: robotsText, truncated: false };
      },
      now: clock.now,
      policy: makeEtiquettePolicy(),
    });
    return Object.assign(gate, { asked });
  }

  test('the recorded robots.txt of the sample tenant allows /jobs.rss (a named bot is blocked, the rest is open): healthy', async () => {
    const gate = gateFor(fixture('real-robots.txt'));
    const r = rig({ routes: realRoutes(), robots: gate });
    const { classification } = await r.poll();
    expect(gate.asked).toEqual([HOST]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 7 });
  });

  test.each([
    ['a tenant file that disallows /jobs.rss', 'User-agent: *\nDisallow: /jobs.rss\n'],
    ['a tenant file that disallows everything', 'User-agent: *\nDisallow: /\n'],
    ['a tenant file that disallows /jobs', 'User-agent: *\nDisallow: /jobs\n'],
    ['a tenant file that names our product token', `User-agent: ${ROBOTS_PRODUCT_TOKEN}\nDisallow: /\n\nUser-agent: *\nDisallow:\n`],
  ])('%s: robots_blocked, no feed request, postings suppressed', async (_name, robotsText) => {
    const gate = gateFor(robotsText);
    const r = rig({ routes: { [PAGE_0]: rss(fixture('real-feed.xml')) }, robots: gate });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'blocked', reason: 'robots_disallowed', suppressPostings: true });
  });

  test('a tenant file that disallows /jobs.rss for another agent only does not block us', async () => {
    const r = rig({ routes: realRoutes(), robots: gateFor('User-agent: somebot\nDisallow: /jobs.rss\n\nUser-agent: *\nDisallow: /app/\n') });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy' });
  });

  test('a robots refresh that failed with expired rules defers the board: no feed request', async () => {
    const gate: RobotsGate = { check: async () => ({ kind: 'refresh_failed_expired' }) };
    const r = rig({ routes: { [PAGE_0]: rss(fixture('real-feed.xml')) }, robots: gate });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_refresh_failed' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'defer', reason: 'robots_refresh_failed' });
  });

  test('every request is asked of the gate: a file that starts to disallow between page 1 and page 2 blocks the run (nothing is kept)', async () => {
    const asked: string[] = [];
    const robots: RobotsGate = {
      async check(url) {
        asked.push(url);
        return url === pageUrl(99) ? { kind: 'disallowed' } : { kind: 'allowed' };
      },
    };
    const r = rig({ routes: boardRoutes(105), robots });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(asked).toEqual([pageUrl(0), pageUrl(99)]);
    expect(requestsOf(r)).toEqual([pageUrl(0)]);
    expect(classification).toMatchObject({ outcome: 'blocked', suppressPostings: true });
  });

  test('the robots.txt URL itself is never fetched by the adapter (the gate does it, once per host per day)', async () => {
    const r = rig({ routes: { [PAGE_0]: rss(fixture('real-feed.xml')) } });
    await r.poll();
    expect(requestsOf(r)).not.toContain(ROBOTS_URL);
  });
});

describe('preconditions THROW (a programmer or data error, not a board failure)', () => {
  const CASES: [string, Parameters<typeof boardRef>[0], RegExp][] = [
    ['a board of another ats', { ats: 'personio' }, /board of ats "personio"/],
    ['a board of ats workable', { ats: 'workable' }, /board of ats "workable"/],
    ['a host that is not {slug}.teamtailor.com (another tenant)', { host: 'other.teamtailor.com' }, /the host "other\.teamtailor\.com", not bakkenbaeck\.teamtailor\.com/],
    ['a custom career domain (not in this row)', { host: 'careers.example.com' }, /the host "careers\.example\.com"/],
    ['the bare domain', { host: 'teamtailor.com' }, /the host "teamtailor\.com"/],
    ['a host with a port', { host: `${HOST}:443` }, /the host/],
    ['a host in capitals', { host: HOST.toUpperCase() }, /the host/],
    ['a slug with a dot (it would change the host)', { slug: 'a.b', host: 'a.b.teamtailor.com' }, /not a lower-case DNS label/],
    ['a slug with a slash', { slug: 'a/b', host: 'a/b.teamtailor.com' }, /not a lower-case DNS label/],
    ['a slug in capitals', { slug: 'Bakken', host: 'Bakken.teamtailor.com' }, /not a lower-case DNS label/],
    ['a slug starting with a hyphen', { slug: '-bakken', host: '-bakken.teamtailor.com' }, /not a lower-case DNS label/],
    ['a slug of 64 characters', { slug: 'a'.repeat(64), host: `${'a'.repeat(64)}.teamtailor.com` }, /not a lower-case DNS label/],
    ['an empty slug', { slug: '', host: '.teamtailor.com' }, /not a lower-case DNS label/],
    ['a slug with an at sign (userinfo)', { slug: 'x@evil', host: 'x@evil.teamtailor.com' }, /not a lower-case DNS label/],
  ];
  test.each(CASES)('%s', async (_name, change, message) => {
    const r = rig({ routes: { [PAGE_0]: rss(fixture('real-feed.xml')) }, board: change });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
  });

  test('the slug pattern and the host helper (one DNS label of 1 to 63 characters)', () => {
    expect(SLUG_PATTERN.test('bakkenbaeck')).toBe(true);
    expect(SLUG_PATTERN.test('a')).toBe(true);
    expect(SLUG_PATTERN.test('a'.repeat(63))).toBe(true);
    expect(SLUG_PATTERN.test('a'.repeat(64))).toBe(false);
    expect(SLUG_PATTERN.test('a-b')).toBe(true);
    expect(SLUG_PATTERN.test('a_b')).toBe(false);
    expect(TEAMTAILOR_DOMAIN).toBe('teamtailor.com');
    expect(teamtailorHost(SLUG)).toBe('bakkenbaeck.teamtailor.com');
  });

  test('the only host ever requested is the board\'s own, the path is only /jobs.rss: checked over a 3-page board and its confirmation', async () => {
    const r = rig({ routes: boardRoutes(250) });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 250 });
    expect(requestsOf(r)).toEqual([pageUrl(0), pageUrl(99), pageUrl(198), pageUrl(250)]);
    for (const url of requestsOf(r)) {
      const parsedUrl = new URL(url);
      expect([parsedUrl.protocol, parsedUrl.host, parsedUrl.pathname]).toEqual(['https:', HOST, '/jobs.rss']);
    }
    expect(r.permits.acquired).toEqual([HOST, HOST, HOST, HOST]);
  });
});

describe('the postings of a multi-page board', () => {
  test('250 jobs over 3 pages: in feed order across pages, each once, all validate, healthy with count 250', async () => {
    const r = rig({ routes: boardRoutes(250) });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(Array.from({ length: 250 }, (_, i) => guidOf(i + 1)));
    expect(validatePostings(body.postings, { source: 'teamtailor' }, []).ok).toBe(true);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 250, receiptAdvance: true, applyMisses: true });
    expect(body.pagination).toEqual({ pagesFetched: 4, totalReported: null, complete: true, skippedByAdapter: 0 });
  });

  test('exactly 300 jobs: three pages, the fourth holds the overlap and 3 new ones, the confirmation at 300', async () => {
    const r = rig({ routes: boardRoutes(300) });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([pageUrl(0), pageUrl(99), pageUrl(198), pageUrl(297), pageUrl(300)]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 300 });
  });

  test('the same job under a new guid is a different posting (AC-P1): guids are the identity, nothing else', async () => {
    const r = rig({ routes: oneBoard(pageOfItems([itemXml(1), itemXml(2, { title: 'Role 1', link: `https://${HOST}/jobs/7000001-role-1` })]), 2) });
    const body = parsed((await r.poll()).result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([guidOf(1), guidOf(2)]);
  });

  test('a board that is a different board\'s slug is judged on its own host (the link check uses the board\'s host)', async () => {
    const other = boardRef({ slug: 'acme' });
    const r = rig({ board: { slug: 'acme', host: other.host }, routes: { [pageUrl(0, 'acme')]: rss(pageOfItems([itemXml(1, { link: `https://acme.teamtailor.com/jobs/7000001-role-1` })])), [pageUrl(1, 'acme')]: EMPTY_PAGE } });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy', count: 1 });
    const wrong = rig({ board: { slug: 'acme', host: other.host }, routes: { [pageUrl(0, 'acme')]: rss(pageOfItems([itemXml(1)])) } });
    expect((await wrong.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });
});
