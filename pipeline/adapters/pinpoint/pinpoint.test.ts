// Row D28a: the Pinpoint adapter through the REAL guardedFetch, classifyFetch, validatePostings and normalizePosting, with fakeFetch, a fake clock and the fake permits and robots of fakes.ts (and the REAL robots gate where the
// robots file is the point). Every fixture is asserted twice: the FetchResult the adapter returned AND what the classifier makes of it. Tables of cases in data; no timer, no network, no wall clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { FetchResult, RobotsGate } from '../../core/adapter.ts';
import type { FetchClassification } from '../../core/classifyFetch.ts';
import { abortError, fakeClock, fakeRobots, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { createMemoryRobotsCacheStore } from '../../etiquette/robots/cacheStore.ts';
import { createRobotsGate } from '../../etiquette/robots/gate.ts';
import { makeEtiquettePolicy, ROBOTS_PRODUCT_TOKEN, USER_AGENT } from '../../etiquette/policy.ts';
import { FEED_MEDIA_TYPES, PINPOINT_DOMAIN, PINPOINT_MAX_RESPONSE_BYTES, pinpointFeedUrl, pinpointHost, RESERVED_LABELS, SLUG_PATTERN } from './adapter.ts';
import { MAX_POSTINGS } from './parse.ts';
import { PROBE_BODY_LIMIT } from './notFound.ts';
import { boardOf, boardRef, bytesFetch, descriptionOfSize, EMPTY_FEED, feedOf, FEED_URL, HOST, json, JSON_HEADERS, NOT_FOUND_HEADERS, postingOf, rig, ROBOTS_URL, SLUG, status, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const HTML_TYPE = { 'content-type': 'text/html; charset=utf-8' };
const REAL_404 = status(404, NOT_FOUND_HEADERS, fixture('real-tenant-404.html'));

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 200)}`);
  return result.body;
}
const requestsOf = (r: Rig) => r.fetcher.calls;

/** The real feed, as the sample tenant `workwithus` serves it. */
const realRig = (options: Parameters<typeof rig>[0] = {}) => rig({ routes: { [FEED_URL]: json(fixture('real-feed.json')) }, ...options });

describe('the real feed, end to end through the real classifier', () => {
  test('2 postings: ONE request, nothing unchanged, no total, a complete pagination, healthy with count 2', async () => {
    const r = realRig();
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual(['https://workwithus.pinpointhq.com/postings.json']);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['610925', '642185']);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 0, succeeded: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 2, receiptAdvance: true, applyMisses: true });
    for (const posting of body.postings) {
      const normalized = normalizePosting(posting);
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.descHash).not.toBeNull();
      expect(normalized.teamRaw).toBeNull();
      expect(normalized.employmentTypeRaw).toBe('Full Time');
    }
    expect(validatePostings(body.postings, { source: 'pinpoint' }, []).ok).toBe(true);
  });

  test('the request: the exact URL (no locale prefix, no query, no filter), GET, the accept header, the User-Agent and nothing else (no cookie); redirects are not followed by fetch itself', async () => {
    const r = realRig();
    await r.poll();
    expect(requestsOf(r)).toEqual([FEED_URL]);
    expect(FEED_URL).toBe('https://workwithus.pinpointhq.com/postings.json');
    expect(new URL(FEED_URL).search).toBe('');
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('a session cookie in the answer is never kept or sent (the next poll carries no cookie header)', async () => {
    const route = json(fixture('real-feed.json'), { headers: { ...JSON_HEADERS, 'set-cookie': '_pinpoint_session=abc; path=/; HttpOnly' } });
    const r = rig({ routes: { [FEED_URL]: [route, route] } });
    await r.poll();
    await r.poll();
    expect(requestsOf(r)).toEqual([FEED_URL, FEED_URL]);
    for (const init of r.fetcher.inits) expect(new Headers(init?.headers).has('cookie')).toBe(false);
  });

  test('the request went through the robots gate and the permit of the ONE company host, given back', async () => {
    const robots = fakeRobots();
    const r = realRig({ robots });
    await r.poll();
    expect(robots.checked).toEqual([FEED_URL]);
    expect(r.permits.acquired).toEqual([HOST]);
    expect(r.permits.released).toHaveLength(1);
  });

  test('a known map is ignored: there is no change stamp, so every poll is a full body and nothing is "unchanged"', async () => {
    const r = realRig({ known: { '610925': 'whatever', '642185': 'whatever' } });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged).toEqual([]);
    expect(body.postings).toHaveLength(2);
    expect(requestsOf(r)).toHaveLength(1);
  });

  test('the feed under every accepted content type is the same board (exact media-type token, utf-8 or no charset)', async () => {
    expect(FEED_MEDIA_TYPES).toEqual(['application/json']);
    for (const contentType of ['application/json; charset=utf-8', 'application/json', 'APPLICATION/JSON; Charset=UTF-8', 'application/json;charset="utf-8"']) {
      const r = rig({ routes: { [FEED_URL]: json(fixture('real-feed.json'), { headers: { 'content-type': contentType } }) } });
      const { classification } = await r.poll();
      expect(classification, contentType).toMatchObject({ outcome: 'healthy', count: 2 });
    }
  });

  test('`data: []` is a healthy board of 0 when nothing is stored; against a stored count (1 to 0 and 5 to 0 alike) it is SUSPECT, never a closure', async () => {
    const empty = await rig({ routes: { [FEED_URL]: json(fixture('synthetic-empty-data.json')) } }).poll();
    expect(empty.classification).toMatchObject({ outcome: 'healthy', count: 0, receiptAdvance: true });
    expect(parsed(empty.result).postings).toEqual([]);
    for (const stored of [1, 5]) {
      const { classification } = await rig({ routes: { [FEED_URL]: EMPTY_FEED }, board: { lastJobCount: stored } }).poll();
      expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    }
  });

  test('the feed\'s postings of one job are separate postings: two postings that share a `job.id` are both returned, each its own page', async () => {
    const shared = { id: '609522', requisition_id: 'PIN-0415', department: { id: '1', name: 'Design' }, division: null, structure_custom_group_one: null };
    const r = rig({ routes: { [FEED_URL]: json(feedOf([postingOf(1, { job: shared }), postingOf(2, { job: shared })])) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings.map((posting) => posting.externalId)).toEqual(['700001', '700002']);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });
});

describe('a deadline that has passed closes the posting for applications: it is not emitted (principle 1)', () => {
  const NOW = '2026-12-25T10:00:00.000Z';
  const board = (deadlines: (string | null)[]) => feedOf(deadlines.map((deadline, index) => postingOf(index + 1, { deadline_at: deadline })));

  test('past, exactly now, one millisecond ahead, far ahead and none: the first two are dropped and counted, the others stay', async () => {
    const r = rig({ now: NOW, routes: { [FEED_URL]: json(board(['2026-12-01T23:59:59.000Z', NOW, '2026-12-25T10:00:00.001Z', '2027-06-01T00:00:00.000Z', null])) } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['700003', '700004', '700005']);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 2 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 3 });
  });

  test('an offset deadline is read as the instant it is', async () => {
    const r = rig({ now: NOW, routes: { [FEED_URL]: json(board(['2026-12-25T11:00:00+02:00', '2026-12-25T11:00:00+00:00'])) } }); // 09:00Z (past) and 11:00Z (ahead)
    expect(parsed((await r.poll()).result).postings.map((posting) => posting.externalId)).toEqual(['700002']);
  });

  test('the fixtures: a deadline in the past is not emitted, one in the future is, a malformed one fails the board', async () => {
    const past = await rig({ now: NOW, routes: { [FEED_URL]: json(fixture('synthetic-deadline-past.json')) } }).poll();
    expect(parsed(past.result).postings).toEqual([]);
    expect(past.classification).toMatchObject({ outcome: 'healthy', count: 0 });
    const future = await rig({ now: NOW, routes: { [FEED_URL]: json(fixture('synthetic-deadline-future.json')) } }).poll();
    expect(parsed(future.result).postings).toHaveLength(1);
    const malformed = await rig({ now: NOW, routes: { [FEED_URL]: json(fixture('synthetic-deadline-malformed.json')) } }).poll();
    expect(malformed.result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^data\[0\]\.deadline_at is not an ISO 8601 instant/) } });
    expect(malformed.classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  test('a board whose every posting is closed is an empty board: against a stored count it is suspect, the normal closing rule decides, nothing closes at once', async () => {
    const r = rig({ now: NOW, routes: { [FEED_URL]: json(board(['2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z'])) }, board: { lastJobCount: 2 } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false });
  });

  test('the clock the rule reads is the context\'s: the same feed one day later drops the posting', async () => {
    const feed = json(board(['2026-12-26T00:00:00.000Z']));
    expect(parsed((await rig({ now: NOW, routes: { [FEED_URL]: feed } }).poll()).result).postings).toHaveLength(1);
    expect(parsed((await rig({ now: '2026-12-26T00:00:00.000Z', routes: { [FEED_URL]: feed } }).poll()).result).postings).toHaveLength(0);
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
  const feed = fixture('real-feed.json');
  const CASES: readonly Case[] = [
    { name: 'the real 404 of an unknown tenant (the vendor title, the vendor header, a UUID request id)', route: REAL_404, result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (another HTML page, the vendor headers)', route: status(404, NOT_FOUND_HEADERS, fixture('synthetic-404-generic.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'the real 404 page without the vendor header (a copy served by something else)', route: status(404, { 'content-type': NOT_FOUND_HEADERS['content-type'], 'x-request-id': NOT_FOUND_HEADERS['x-request-id'] }, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 as JSON', route: status(404, { ...NOT_FOUND_HEADERS, 'content-type': 'application/json' }, '{"error":"not found"}'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, NOT_FOUND_HEADERS, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 with the real page (never definitive here)', route: status(410, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 403 with the real page (a switched-off careers site, UNVERIFIED: an ordinary unexpected status for now)', route: status(403, NOT_FOUND_HEADERS, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 403 with an empty body', route: status(403), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 502 (retried twice by guardedFetch, then reported)', route: status(502), result: { kind: 'http_error', status: 502 }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 without Retry-After (retried twice, then an ordinary server error)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 with Retry-After: 120 (not retried: the host is parked)', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120' }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120' }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: 'a 206 partial content (not a complete body)', route: status(206, JSON_HEADERS, feed), result: { kind: 'http_error', status: 206 }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'an HTML page served with a 200 and a text/html content type', route: json(fixture('synthetic-html-200.html'), { headers: HTML_TYPE }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an HTML page served with a 200 and a JSON content type', route: json(fixture('synthetic-html-200.html')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an XML document served with a 200 and an XML content type', route: json(fixture('synthetic-xml-200.xml'), { headers: { 'content-type': 'application/xml' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an XML document served with a 200 and a JSON content type', route: json(fixture('synthetic-xml-200.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a bare JSON array', route: json(fixture('synthetic-bare-array.json')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'truncated JSON', route: json(fixture('synthetic-truncated.json')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: '`data` not an array', route: json(fixture('synthetic-data-not-array.json')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'no `data` key', route: json(fixture('synthetic-no-data.json')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'the real feed served as text/html', route: json(feed, { headers: HTML_TYPE }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as text/javascript', route: json(feed, { headers: { 'content-type': 'text/javascript' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as application/ld+json (not the exact token)', route: json(feed, { headers: { 'content-type': 'application/ld+json' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as text/plain', route: json(feed, { headers: { 'content-type': 'text/plain' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with no content type', route: json(feed, { headers: {} }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a list of content types', route: json(feed, { headers: { 'content-type': 'application/json, text/html' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a charset that is not UTF-8', route: json(feed, { headers: { 'content-type': 'application/json; charset=iso-8859-1' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a charset that has no value', route: json(feed, { headers: { 'content-type': 'application/json; charset=' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a duplicate charset', route: json(feed, { headers: { 'content-type': 'application/json; charset=utf-8; charset=iso-8859-1' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an empty 200', route: json(''), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the plain text "Not Found" under a 200', route: json('Not Found', { headers: { 'content-type': 'text/plain' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    ...[
      'synthetic-missing-id.json',
      'synthetic-blank-id.json',
      'synthetic-numeric-id.json',
      'synthetic-duplicate-id.json',
      'synthetic-missing-title.json',
      'synthetic-blank-title.json',
      'synthetic-url-other-host.json',
      'synthetic-url-other-tenant.json',
      'synthetic-url-http.json',
      'synthetic-url-missing.json',
      'synthetic-description-absent.json',
      'synthetic-description-only-fffd.json',
      'synthetic-deadline-malformed.json',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: json(fixture(file)), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' })),
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
    const r = rig({ routes: { [FEED_URL]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    expect(classification.notFoundCountsTowardGone).toBe(gone === true);
    expect(classification.applyMisses).toBe(false);
    expect(classification.receiptAdvance).toBe(false);
    expect(requestsOf(r)).toHaveLength(requests ?? 1);
  });

  test('the schema message names a path and no value', async () => {
    const { result } = await rig({ routes: { [FEED_URL]: json(fixture('synthetic-deadline-malformed.json')) } }).poll();
    expect(JSON.stringify(result)).not.toContain('next Friday');
  });

  test('two leading UTF-8 BOMs are malformed (the decoder strips one, a second is not JSON), one is healthy', async () => {
    const bom = [0xef, 0xbb, 0xbf];
    const body = new TextEncoder().encode(boardOf(1));
    const one = await rig({ fetch: bytesFetch(new Uint8Array([...bom, ...body])) }).poll();
    expect(one.classification).toMatchObject({ outcome: 'healthy', count: 1 });
    const two = await rig({ fetch: bytesFetch(new Uint8Array([...bom, ...bom, ...body])) }).poll();
    expect(two.result).toMatchObject({ kind: 'ok', body: { kind: 'malformed' } });
    expect(two.classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('bytes that are not valid UTF-8 are malformed (never a partial read), with no value in the message', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('{"data":[{"title":"K'), 0xf6, ...new TextEncoder().encode('ln"}]}')]);
    const { result, classification } = await rig({ fetch: bytesFetch(bytes) }).poll();
    expect(result).toEqual({ kind: 'ok', status: 200, body: { kind: 'malformed', message: 'the body is not valid UTF-8' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('the healthy variants of the fixtures: an unknown key, a markup-only description, an unknown workplace type, a null job, a null location, Remote with and without a city', async () => {
    for (const name of ['synthetic-unknown-keys.json', 'synthetic-description-markup-only.json', 'synthetic-workplace-unknown.json', 'synthetic-job-null.json', 'synthetic-location-null.json', 'synthetic-location-remote-with-city.json', 'synthetic-location-remote-no-city.json', 'synthetic-location-country-only.json', 'synthetic-reporting-to.json', 'synthetic-compensation-filled.json']) {
      const { classification } = await rig({ routes: { [FEED_URL]: json(fixture(name)) } }).poll();
      expect(classification, name).toMatchObject({ outcome: 'healthy' });
    }
  });

  test('a posting the validator refuses (a department of 501 characters) fails the whole board, as D2 decided; it is never silently cut', async () => {
    const { classification } = await rig({ routes: { [FEED_URL]: json(feedOf([postingOf(1, { job: { id: '1', requisition_id: 'R', department: { id: '1', name: 'd'.repeat(501) } } })])) } }).poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a 300 KB description is cut to 100,000 characters and the board stays healthy', async () => {
    const body = feedOf([postingOf(1, { description: descriptionOfSize(300_000) })]);
    expect(body.length).toBeGreaterThan(300_000);
    const { result, classification } = await rig({ routes: { [FEED_URL]: json(body) } }).poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
    expect(parsed(result).postings[0].descriptionText).toHaveLength(100_000);
  });

  test('a 1 MB title fails validation (a title is at most 500 characters): the cleaner is never run on it, and the run is quick', async () => {
    const started = performance.now();
    const { classification } = await rig({ routes: { [FEED_URL]: json(feedOf([postingOf(1, { title: 'T'.repeat(1_000_000) })])) } }).poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('the posting cap (MAX_POSTINGS): over it is never healthy and never stored', () => {
  const bare = (n: number) => postingOf(n, { description: 'x', key_responsibilities: null, skills_knowledge_expertise: null, benefits: null });
  const board = (count: number) => feedOf(Array.from({ length: count }, (_, i) => bare(i + 1)));

  test.each([
    ['0 postings', 0, 'healthy'],
    ['1 posting', 1, 'healthy'],
    ['MAX_POSTINGS - 1', MAX_POSTINGS - 1, 'healthy'],
    ['MAX_POSTINGS exactly', MAX_POSTINGS, 'healthy'],
    ['MAX_POSTINGS + 1', MAX_POSTINGS + 1, 'failed'],
    ['5,000 postings', 5_000, 'failed'],
  ] as const)('%s', async (_name, count, outcome) => {
    const r = rig({ routes: { [FEED_URL]: json(board(count)) } });
    const { result, classification } = await r.poll();
    expect(classification.outcome).toBe(outcome);
    if (outcome === 'healthy') {
      expect(classification).toMatchObject({ count, receiptAdvance: true });
      expect(parsed(result).postings).toHaveLength(count);
    } else {
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: `the data array holds ${count} postings, more than the ${MAX_POSTINGS} this adapter reads` } });
      expect(classification).toMatchObject({ reason: 'schema_changed', receiptAdvance: false, applyMisses: false });
    }
    expect(requestsOf(r)).toEqual([FEED_URL]); // one request, never a second page: there is none
  });

  test('the cap constant is 1,000', () => {
    expect(MAX_POSTINGS).toBe(1_000);
  });

  test('a board of MAX_POSTINGS at about the real posting size (11 KB with its four parts) is about 11 MB, inside the body cap: healthy, all validate', async () => {
    const sized = (n: number) => postingOf(n, { description: descriptionOfSize(5_000), key_responsibilities: descriptionOfSize(2_000), skills_knowledge_expertise: descriptionOfSize(2_000), benefits: descriptionOfSize(2_000) });
    const text = feedOf(Array.from({ length: MAX_POSTINGS }, (_, i) => sized(i + 1)));
    expect(text.length).toBeGreaterThan(10_000_000);
    expect(text.length).toBeLessThan(PINPOINT_MAX_RESPONSE_BYTES);
    const { result, classification } = await rig({ routes: { [FEED_URL]: json(text) } }).poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: MAX_POSTINGS });
    expect(validatePostings(parsed(result).postings, { source: 'pinpoint' }, []).ok).toBe(true);
  }, 60_000);
});

describe('no redirect is followed (D28a-2): a 3xx is an http_error, exactly one request, never a second', () => {
  const OTHER = `https://${HOST}/other`;
  const CASES: [string, FakeRoute][] = [
    ['a 301 to another path of the host', status(301, { location: OTHER })],
    ['a 302 to the main site', status(302, { location: 'https://www.pinpointhq.com/' })],
    ['a 302 to another tenant\'s feed', status(302, { location: 'https://other.pinpointhq.com/postings.json' })],
    ['a 302 to the localised feed', status(302, { location: `https://${HOST}/en/postings.json` })],
    ['a 307 to the same URL with a query', status(307, { location: `${FEED_URL}?x=1` })],
    ['a 308 to a custom careers domain', status(308, { location: 'https://careers.example.com/postings.json' })],
    ['a 301 with the vendor 404 page as its body', status(301, { ...NOT_FOUND_HEADERS, location: OTHER }, fixture('real-tenant-404.html'))],
    ['a 302 with no Location', status(302)],
  ];
  test.each(CASES)('%s', async (_name, route) => {
    const r = rig({ routes: { [FEED_URL]: route, [OTHER]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([FEED_URL]); // one request only: the target is never asked for
    expect(result).toMatchObject({ kind: 'http_error', definitiveNotFound: false });
    expect((result as { status: number }).status).toBeGreaterThanOrEqual(301);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', notFoundCountsTowardGone: false, applyMisses: false });
  });
});

describe('the 404 is definitive only for the feed URL, a complete body of at most 20,000 bytes, the vendor title once, its header and a UUID request id', () => {
  const real = fixture('real-tenant-404.html');
  const pad = (bytes: number): string => `<!-- ${'x'.repeat(bytes)} -->`;

  test.each([
    ['the real page', real, true],
    ['the real page plus padding up to exactly 20,000 bytes', real + pad(20_000 - Buffer.byteLength(real) - 9), true],
    ['the real page plus one byte past 20,000', real + pad(20_000 - Buffer.byteLength(real) - 9 + 1), false],
    ['the real page plus a 1 MB tail', real + pad(1_000_000), false],
    ['the real page twice', real + real, false],
  ])('%s', async (_name, body, expected) => {
    const r = rig({ routes: { [FEED_URL]: status(404, NOT_FOUND_HEADERS, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: expected });
    expect(classification.notFoundCountsTowardGone).toBe(expected);
  });

  test('the body is read as bytes: a body under 20,000 CHARACTERS but over 20,000 BYTES (multi-byte text) is still too long', async () => {
    const head = real.slice(0, real.indexOf('</head>'));
    const tail = real.slice(real.indexOf('</head>'));
    const under = head + `<!-- ${'é'.repeat(3_000)} -->` + tail; // about 18 kB in bytes
    expect(Buffer.byteLength(under)).toBeLessThanOrEqual(PROBE_BODY_LIMIT);
    expect((await rig({ routes: { [FEED_URL]: status(404, NOT_FOUND_HEADERS, under) } }).poll()).result).toMatchObject({ definitiveNotFound: true });
    const wide = head + `<!-- ${'é'.repeat(5_100)} -->` + tail;
    expect(wide.length).toBeLessThan(PROBE_BODY_LIMIT);
    expect(Buffer.byteLength(wide)).toBeGreaterThan(PROBE_BODY_LIMIT);
    expect((await rig({ routes: { [FEED_URL]: status(404, NOT_FOUND_HEADERS, wide) } }).poll()).result).toMatchObject({ definitiveNotFound: false });
  });
});

describe('the body cap: 16 MiB per request, exact, streamed', () => {
  const CAP = PINPOINT_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  test('the cap is 16 MiB, above the etiquette default and far above the captured 22,573-byte feed', () => {
    expect(CAP).toBe(16 * 1024 * 1024);
    expect(CAP).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(makeEtiquettePolicy().maxResponseBytes).toBe(5 * 1024 * 1024);
    expect(fixture('real-feed.json').length).toBeLessThan(CAP / 100);
  });

  /** A valid feed of exactly `total` bytes (trailing white space after its one posting is padding), streamed in 1 MiB chunks, then `trailing` more bytes in one last chunk. */
  function streamOf(total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0): ReadableStream<Uint8Array> {
    const head = encoder.encode(boardOf(1));
    const fill = total - head.byteLength;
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
            controller.enqueue(new Uint8Array(size).fill(0x20));
            sent += size;
            flags.delivered += size;
          }
          if (sent >= fill) step = 2;
        } else if (step === 2 && trailing > 0) {
          controller.enqueue(new Uint8Array(trailing).fill(0x20));
          flags.delivered += trailing;
          step = 3;
        } else {
          controller.close();
        }
      },
      cancel() {
        flags.cancelled = true;
      },
    });
  }

  test('a chunked feed of exactly 16 MiB passes (read to its end, never cancelled)', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: async () => new Response(streamOf(CAP, flags), { status: 200, headers: JSON_HEADERS }) });
    const { result, classification } = await r.poll();
    expect(flags).toEqual({ cancelled: false, delivered: CAP });
    expect(parsed(result).postings).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('one byte more is body_too_large with the cap as its limit, the stream is cancelled before its end, class failed', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: async () => new Response(streamOf(CAP + 1, flags, CHUNK), { status: 200, headers: JSON_HEADERS }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
    expect(flags.cancelled).toBe(true);
    expect(flags.delivered).toBeLessThanOrEqual(CAP + 1 + CHUNK);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });
});

describe('an abort at any point is aborted, never an exception', () => {
  test('an already-aborted signal: aborted, no request', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = realRig({ signal: controller.signal });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'aborted' });
  });

  test('an abort while the request hangs is aborted', async () => {
    const controller = new AbortController();
    const r = rig({ routes: { [FEED_URL]: { hang: true } }, signal: controller.signal });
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
          stream.enqueue(encoder.encode('{"data":[{"id":"1","title":'));
          reachedBody();
          return new Promise<void>(() => undefined); // never another chunk: the read is pending until the abort
        },
      });
      return new Response(body, { status: 200, headers: JSON_HEADERS });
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
    const network = rig({ routes: { [FEED_URL]: { error: new TypeError('fetch failed') } } });
    expect((await network.poll()).result).toMatchObject({ kind: 'transport_error', error: 'network' });
    expect(requestsOf(network)).toHaveLength(3);
    const timeout = rig({ routes: { [FEED_URL]: { error: timeoutError() } } });
    expect((await timeout.poll()).result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
  });
});

describe('robots: the per-host gate decides, the adapter adds nothing (the REAL gate on a tenant file)', () => {
  /** The real robots gate over a scripted robots.txt for every host. */
  function gateFor(robotsText: string, httpStatus = 200): RobotsGate & { readonly asked: string[] } {
    const asked: string[] = [];
    const clock = fakeClock();
    const gate = createRobotsGate({
      store: createMemoryRobotsCacheStore(),
      fetchRobots: async (host) => {
        asked.push(host);
        return { kind: 'response', status: httpStatus, body: robotsText, truncated: false };
      },
      now: clock.now,
      policy: makeEtiquettePolicy(),
    });
    return Object.assign(gate, { asked });
  }

  test('the recorded robots.txt of the sample tenant allows /postings.json (it disallows /mydata, /admin and /companies): healthy', async () => {
    const gate = gateFor(fixture('real-robots.txt'));
    const r = realRig({ robots: gate });
    const { classification } = await r.poll();
    expect(gate.asked).toEqual([HOST]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });

  test.each([
    ['a tenant file that disallows /postings.json', 'User-agent: *\nDisallow: /postings.json\n'],
    ['a tenant file that disallows everything', 'User-agent: *\nDisallow: /\n'],
    ['a tenant file that disallows /postings', 'User-agent: *\nDisallow: /postings\n'],
    ['a tenant file that names our product token', `User-agent: ${ROBOTS_PRODUCT_TOKEN}\nDisallow: /\n\nUser-agent: *\nDisallow:\n`],
  ])('%s: robots_blocked, no feed request, postings suppressed', async (_name, robotsText) => {
    const gate = gateFor(robotsText);
    const r = realRig({ robots: gate });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'blocked', reason: 'robots_disallowed', suppressPostings: true });
  });

  test('a tenant file that disallows /postings.json for another agent only does not block us', async () => {
    const r = realRig({ robots: gateFor('User-agent: somebot\nDisallow: /postings.json\n\nUser-agent: *\nDisallow: /admin\n') });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy' });
  });

  test('a robots refresh that failed with expired rules defers the board: no feed request', async () => {
    const gate: RobotsGate = { check: async () => ({ kind: 'refresh_failed_expired' }) };
    const r = realRig({ robots: gate });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_refresh_failed' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'defer', reason: 'robots_refresh_failed' });
  });

  test('the robots.txt URL itself is never fetched by the adapter (the gate does it, once per host per day)', async () => {
    const r = realRig();
    await r.poll();
    expect(requestsOf(r)).not.toContain(ROBOTS_URL);
  });
});

describe('preconditions THROW (a programmer or data error, not a board failure)', () => {
  const CASES: [string, Parameters<typeof boardRef>[0], RegExp][] = [
    ['a board of another ats', { ats: 'personio' }, /board of ats "personio"/],
    ['a board of ats teamtailor', { ats: 'teamtailor' }, /board of ats "teamtailor"/],
    ['a host that is not {slug}.pinpointhq.com (another tenant)', { host: 'other.pinpointhq.com' }, /the host "other\.pinpointhq\.com", not workwithus\.pinpointhq\.com/],
    ['a custom careers domain (not in this row)', { host: 'careers.example.com' }, /the host "careers\.example\.com"/],
    ['the marketing site', { host: 'www.pinpointhq.com' }, /the host "www\.pinpointhq\.com"/],
    ['the bare domain', { host: 'pinpointhq.com' }, /the host "pinpointhq\.com"/],
    ['a host with a port', { host: `${HOST}:443` }, /the host/],
    ['a host in capitals', { host: HOST.toUpperCase() }, /the host/],
    ['a host that is the tenant under another domain', { host: 'workwithus.pinpointhq.com.evil.example' }, /the host/],
    ['a slug with a dot (it would change the host)', { slug: 'a.b', host: 'a.b.pinpointhq.com' }, /not a lower-case DNS label/],
    ['a slug with a slash', { slug: 'a/b', host: 'a/b.pinpointhq.com' }, /not a lower-case DNS label/],
    ['a slug in capitals', { slug: 'WorkWithUs', host: 'WorkWithUs.pinpointhq.com' }, /not a lower-case DNS label/],
    ['a slug starting with a hyphen', { slug: '-work', host: '-work.pinpointhq.com' }, /not a lower-case DNS label/],
    ['a slug of 64 characters', { slug: 'a'.repeat(64), host: `${'a'.repeat(64)}.pinpointhq.com` }, /not a lower-case DNS label/],
    ['an empty slug', { slug: '', host: '.pinpointhq.com' }, /not a lower-case DNS label/],
    ['a slug with an at sign (userinfo)', { slug: 'x@evil', host: 'x@evil.pinpointhq.com' }, /not a lower-case DNS label/],
    ...RESERVED_LABELS.map((label): [string, Parameters<typeof boardRef>[0], RegExp] => [`the vendor's own label "${label}" as a slug`, { slug: label, host: `${label}.pinpointhq.com` }, /vendor's own labels/]),
  ];
  test.each(CASES)('%s', async (_name, change, message) => {
    const r = realRig({ board: change });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
  });

  test('the slug pattern, the reserved labels and the host helper (one DNS label of 1 to 63 characters)', () => {
    expect(RESERVED_LABELS).toEqual(['www', 'developers', 'help', 'api', 'app', 'admin']);
    for (const slug of ['workwithus', 'a', 'a'.repeat(63), 'a-b', 'wwwx', 'my-api', 'administrator', 'helpdesk', 'a1']) expect(SLUG_PATTERN.test(slug), slug).toBe(true);
    for (const slug of ['a'.repeat(64), 'a_b', 'A', '-a', 'a-', '', 'a.b', ...RESERVED_LABELS]) expect(SLUG_PATTERN.test(slug), slug).toBe(false);
    expect(PINPOINT_DOMAIN).toBe('pinpointhq.com');
    expect(pinpointHost(SLUG)).toBe('workwithus.pinpointhq.com');
  });

  test('the only host ever requested is the board\'s own and the only path is /postings.json: the URL is exact for every legal slug', () => {
    expect(pinpointFeedUrl('workwithus')).toBe('https://workwithus.pinpointhq.com/postings.json');
    expect(pinpointFeedUrl('a-b-1')).toBe('https://a-b-1.pinpointhq.com/postings.json');
    for (const slug of ['a', 'a'.repeat(63), 'wwwx']) {
      const url = new URL(pinpointFeedUrl(slug));
      expect([url.protocol, url.host, url.pathname, url.search, url.hash]).toEqual(['https:', `${slug}.pinpointhq.com`, '/postings.json', '', '']);
    }
  });

  test('another tenant is judged on its own host: its postings link to it, and a posting linking to the first tenant fails', async () => {
    const other = rig({ board: { slug: 'acme', host: 'acme.pinpointhq.com' }, routes: { 'https://acme.pinpointhq.com/postings.json': json(boardOf(1).replaceAll('workwithus', 'acme')) } });
    expect((await other.poll()).classification).toMatchObject({ outcome: 'healthy', count: 1 });
    const crossed = rig({ board: { slug: 'acme', host: 'acme.pinpointhq.com' }, routes: { 'https://acme.pinpointhq.com/postings.json': json(boardOf(1)) } });
    expect((await crossed.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });
});
