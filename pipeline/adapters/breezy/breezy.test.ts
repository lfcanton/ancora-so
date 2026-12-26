// Row D28c: the Breezy HR adapter through the REAL guardedFetch, classifyFetch, validatePostings and normalizePosting, with fakeFetch and a fake clock. Every fixture is
// asserted twice: the FetchResult the adapter returned AND what the classifier makes of it. Tables of cases in data; no timer, no network, no wall clock. The robots gate,
// the challenge hold and the 2 s pace are in `etiquette.test.ts`.
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import type { FetchClassification } from '../../core/classifyFetch.ts';
import { abortError, fakeRobots, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { makeEtiquettePolicy, USER_AGENT } from '../../etiquette/policy.ts';
import { BREEZY_MAX_RESPONSE_BYTES, breezyFeedUrl, FEED_MEDIA_TYPES, MIN_REQUEST_GAP_MS } from './adapter.ts';
import { BREEZY_DOMAIN, breezyHost, RESERVED_LABELS } from './tenants.ts';
import { isDefinitiveNotFound, PROBE_BODY_LIMIT } from './notFound.ts';
import { MAX_POSTINGS } from './parse.ts';
import { boardOf, boardRef, bytesFetch, captured, challenge429, EMPTY_FEED, FEED_URL, HOST, json, JSON_HEADERS, postingOf, rig, SLUG, status, text, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const HTML_TYPE = { 'content-type': 'text/html; charset=utf-8' };
const REAL_404 = captured(404, fixture('real-tenant-404.headers.txt'), fixture('real-tenant-404.html'));

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 220)}`);
  return result.body;
}
const requestsOf = (r: Rig) => r.fetcher.calls;
const realRig = (options: Parameters<typeof rig>[0] = {}) => rig({ routes: { [FEED_URL]: text(fixture('real-list.json')) }, ...options });

test('every streetAddress.custom in the fixtures is Street 1 (J174)', () => expect(readdirSync(new URL('./fixtures/', import.meta.url)).flatMap((name) => { try { const walk = (v: unknown): unknown[] => typeof v !== 'object' || v === null ? [] : Array.isArray(v) ? v.flatMap(walk) : Object.entries(v).flatMap(([k, x]) => k === 'streetAddress' && typeof x === 'object' && x !== null && 'custom' in x && (x as { custom?: unknown }).custom !== 'Street 1' ? [x] : walk(x)); return walk(JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))); } catch { return []; } })).toEqual([]));

describe('the real list (17 postings), end to end through the real classifier', () => {
  test('17 postings: ONE request, nothing unchanged, no total, a complete pagination, healthy with count 17', async () => {
    const r = realRig();
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual(['https://mapon.breezy.hr/json']);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([
      '11ae0295dd26', 'e408ab21bd9c', '19e8fa03b9b2', '8fd128215a2c', '05dec8ab1097', '19133d28f0bb', '5094cdefc51a', 'b8a955e50798', '3ff9666a04dc', '54826e17daea', '5155374a95dd', '470eff8e55f4', 'ab9ce803e441', '71e752ed5b1e', '861487e277ce', 'c5a6f9ff352f', 'c44f6b542530',
    ]);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 0, succeeded: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 17, receiptAdvance: true, applyMisses: true });
    for (const posting of body.postings) {
      expect(posting.descriptionText).toBe('');
      const normalized = normalizePosting(posting);
      expect(normalized.atsRevision).toBe(posting.revision);
      expect(normalized.descHash).toBeNull();
      expect(normalized.descExcerpt).toBeNull();
      expect(normalized.salary).toBeNull();
      expect(normalized.salaryRaw).toBeNull();
      expect(normalized.employmentTypeRaw).toBe('Full-Time');
    }
    expect(validatePostings(body.postings, { source: 'breezy' }, []).ok).toBe(true);
  });

  test('the request: exact URL (no query, no locale), GET, accept and User-Agent only, no cookie; the guard never follows redirects itself', async () => {
    const r = realRig();
    await r.poll();
    expect(requestsOf(r)).toEqual([FEED_URL]);
    expect(FEED_URL).toBe('https://mapon.breezy.hr/json');
    expect(new URL(FEED_URL).search).toBe('');
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('a set-cookie in the answer is never kept or sent (the next poll carries no cookie header)', async () => {
    const route = text(fixture('real-list.json'), { headers: { ...JSON_HEADERS, 'set-cookie': 'breezy_session=abc; path=/; HttpOnly' } });
    const r = rig({ routes: { [FEED_URL]: [route, route] } });
    await r.poll();
    await r.poll();
    expect(requestsOf(r)).toEqual([FEED_URL, FEED_URL]);
    for (const init of r.fetcher.inits) expect(new Headers(init?.headers).has('cookie')).toBe(false);
  });

  test('one request per poll: the whole list comes in one body, nothing is asked a second time for any posting', async () => {
    const r = realRig();
    await r.poll();
    await r.poll();
    expect(requestsOf(r)).toEqual([FEED_URL, FEED_URL]);
  });

  test('the list under every accepted content type is the same board (exact media-type token, utf-8 or no charset)', async () => {
    expect(FEED_MEDIA_TYPES).toEqual(['application/json']);
    for (const contentType of ['application/json; charset=utf-8', 'application/json', 'APPLICATION/JSON; Charset=UTF-8', 'application/json;charset="utf-8"']) {
      const r = rig({ routes: { [FEED_URL]: text(fixture('real-list.json'), { headers: { 'content-type': contentType } }) } });
      const { classification } = await r.poll();
      expect(classification, contentType).toMatchObject({ outcome: 'healthy', count: 17 });
    }
  });

  test('`[]` is a healthy board of 0 when nothing is stored; against a stored count it is SUSPECT, never a closure', async () => {
    const empty = await rig({ routes: { [FEED_URL]: text(fixture('synthetic-empty.json')) } }).poll();
    expect(empty.classification).toMatchObject({ outcome: 'healthy', count: 0, receiptAdvance: true });
    expect(parsed(empty.result).postings).toEqual([]);
    for (const stored of [1, 5]) {
      const { classification } = await rig({ routes: { [FEED_URL]: EMPTY_FEED }, board: { lastJobCount: stored } }).poll();
      expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    }
  });

  test('an empty array under any accepted content type is the same empty board', async () => {
    const r = rig({ routes: { [FEED_URL]: text('[]', { headers: { 'content-type': 'application/json' } }) } });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });
});

describe('the fields through the adapter: dates, remotes, places, blank type, empty description', () => {
  const one = async (file: string) => {
    const r = rig({ routes: { [FEED_URL]: text(fixture(file)) } });
    const { result, classification } = await r.poll();
    expect(classification, file).toMatchObject({ outcome: 'healthy', count: 1 });
    return parsed(result).postings[0];
  };

  test('the future, blank, malformed and relative dates: healthy, postedAt unknown with null value (never a guessed date)', async () => {
    for (const file of ['synthetic-published-date-future.json', 'synthetic-published-date-blank.json', 'synthetic-published-date-malformed.json', 'synthetic-published-date-relative.json']) {
      expect((await one(file)).postedAt, file).toEqual({ value: null, precision: 'unknown' });
    }
  });

  test('is_remote true/false/null/a string: workplaceRaw remote only for the boolean true', async () => {
    expect((await one('synthetic-is-remote-true.json')).workplaceRaw).toBe('remote');
    expect((await one('synthetic-is-remote-false.json')).workplaceRaw).toBeNull();
    expect((await one('synthetic-is-remote-null.json')).workplaceRaw).toBeNull();
    expect((await one('synthetic-is-remote-string.json')).workplaceRaw).toBeNull();
  });

  test('country Worldwide/empty/missing: Worldwide is never a country; the empty and missing country leave the city alone', async () => {
    const worldwide = await one('synthetic-country-worldwide.json');
    expect(worldwide).toMatchObject({ locationRaw: null, locationsRaw: [], workplaceRaw: 'remote' });
    expect(JSON.stringify(worldwide)).not.toContain('Worldwide');
    expect(await one('synthetic-country-empty.json')).toMatchObject({ locationRaw: 'Rīga', locationsRaw: [], workplaceRaw: null });
    expect(await one('synthetic-country-missing.json')).toMatchObject({ locationRaw: 'Rīga', locationsRaw: [], workplaceRaw: null });
  });

  test('locations empty falls back to location; two locations list both with the first as locationRaw', async () => {
    expect(await one('synthetic-locations-empty.json')).toMatchObject({ locationRaw: 'Saurieši, Latvia', locationsRaw: [], workplaceRaw: null });
    expect(await one('synthetic-locations-two.json')).toMatchObject({ locationRaw: 'Saurieši, Latvia', locationsRaw: ['Saurieši, Latvia', 'Tallinn, Estonia'], workplaceRaw: null });
  });

  test('a blank type gives no employment label; a filled department and salary text stay null pay', async () => {
    expect((await one('synthetic-blank-type.json')).employmentTypeRaw).toBeNull();
    const filled = await one('synthetic-department-filled.json');
    expect(filled).toMatchObject({ departmentRaw: 'Operations', salary: null, salaryRaw: null });
    expect(JSON.stringify(filled)).not.toContain('€2,400');
  });

  test('a JSON body served as text/plain is malformed (wrong content type), never parsed', async () => {
    const r = rig({ routes: { [FEED_URL]: text(fixture('synthetic-wrong-content-type.json'), { headers: { 'content-type': 'text/plain' } }) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', status: 200, body: { kind: 'malformed', message: 'the answer is not application/json' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });
});

describe('the board failures (one fixture each): the result and the classification', () => {
  interface Case {
    readonly name: string;
    readonly route: FakeRoute | readonly FakeRoute[];
    readonly result: Partial<FetchResult> & { readonly kind: FetchResult['kind'] };
    readonly outcome: FetchClassification['outcome'];
    readonly reason: FetchClassification['reason'];
    readonly requests?: number;
    readonly gone?: boolean;
  }
  const malformed = { kind: 'ok', status: 200, body: { kind: 'malformed' } as never } as const;
  const schemaChanged = { kind: 'ok', status: 200, body: { kind: 'schema_changed' } as never } as const;
  const real = fixture('real-list.json');
  const CASES: readonly Case[] = [
    // ---- the real answer and the 404 shapes ----
    { name: 'the real list', route: text(real), result: { kind: 'ok', status: 200 }, outcome: 'healthy', reason: 'healthy', requests: 1 },
    { name: 'the real 404 of an unknown tenant (the vendor title, server envoy, text/html)', route: REAL_404, result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (another HTML page, server envoy)', route: status(404, { 'content-type': 'text/html; charset=utf-8', server: 'envoy' }, fixture('synthetic-404-generic.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'the real 404 page without server envoy (a copy served by something else)', route: status(404, { 'content-type': 'text/html; charset=utf-8', server: 'cloudflare' }, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'the real 404 page with no server header', route: status(404, { 'content-type': 'text/html; charset=utf-8' }, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 as JSON', route: status(404, { 'content-type': 'application/json', server: 'envoy' }, '{"error":"not found"}'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, { 'content-type': 'text/html; charset=utf-8', server: 'envoy' }, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 with the real page (never definitive)', route: status(410, { 'content-type': 'text/html; charset=utf-8', server: 'envoy' }, fixture('real-tenant-404.html')), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    // ---- a 403 and a challenge ----
    { name: 'a 403 (the shared D26d sign): challenged, not definitive', route: status(403), result: { kind: 'challenged', status: 403 }, outcome: 'failed', reason: 'host_challenged' },
    { name: 'a Cloudflare-style challenge: 429 + cf-mitigated + an HTML page (SYNTHETIC: never seen on Breezy)', route: challenge429(fixture('synthetic-challenge-429.html')), result: { kind: 'challenged', status: 429 }, outcome: 'failed', reason: 'host_challenged' },
    { name: 'a 503 carrying cf-mitigated', route: { status: 503, headers: { ...HTML_TYPE, 'cf-mitigated': 'challenge' }, body: fixture('synthetic-challenge-429.html') }, result: { kind: 'challenged', status: 503 }, outcome: 'failed', reason: 'host_challenged' },
    // ---- rate limits and server errors that are not a challenge ----
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120', definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: 'a 503 with Retry-After: 90', route: status(503, { 'retry-after': '90' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '90', definitiveNotFound: false }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 503 without Retry-After (the guard retries twice)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 206 partial content is not a body', route: status(206, JSON_HEADERS, real), result: { kind: 'http_error', status: 206 }, outcome: 'failed', reason: 'unexpected_status' },
    // ---- a 200 that is not our document ----
    { name: 'an HTML page served as 200 with a text/html type: the shared challenge sign, never zero jobs', route: text(fixture('synthetic-html-200.html'), { headers: HTML_TYPE }), result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged' },
    { name: 'an HTML page served as 200 under a JSON type: the shared challenge sign, never zero jobs', route: text(fixture('synthetic-html-200.html')), result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged' },
    { name: 'an XML document served as 200 with an XML type: malformed', route: text(fixture('synthetic-xml-200.xml'), { headers: { 'content-type': 'application/xml' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an XML document served as 200 under a JSON type: markup where JSON was asked for, the shared challenge sign', route: text(fixture('synthetic-xml-200.xml')), result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged' },
    { name: 'an object root', route: text(fixture('synthetic-object-root.json')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'a JSON string root', route: text(fixture('synthetic-string-root.json')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'JSON null', route: text(fixture('synthetic-null.json')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'truncated JSON', route: text(fixture('synthetic-truncated.json')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real list served as text/plain (wrong content type)', route: text(real, { headers: { 'content-type': 'text/plain' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real list served as application/ld+json (not the exact token)', route: text(real, { headers: { 'content-type': 'application/ld+json' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real list served with a charset that is not UTF-8', route: text(real, { headers: { 'content-type': 'application/json; charset=iso-8859-1' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real list served with a list of content types', route: text(real, { headers: { 'content-type': 'application/json, text/html' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real list served with no content type', route: text(real, { headers: {} }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an empty 200', route: text(''), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    ...[
      'synthetic-duplicate-id.json',
      'synthetic-missing-id.json',
      'synthetic-missing-name.json',
      'synthetic-url-other-host.json',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: text(fixture(file)), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' })),
    // ---- healthy 200 variants ----
    ...[
      'synthetic-published-date-future.json',
      'synthetic-published-date-blank.json',
      'synthetic-published-date-malformed.json',
      'synthetic-published-date-relative.json',
      'synthetic-is-remote-true.json',
      'synthetic-is-remote-false.json',
      'synthetic-is-remote-null.json',
      'synthetic-is-remote-string.json',
      'synthetic-country-worldwide.json',
      'synthetic-country-empty.json',
      'synthetic-country-missing.json',
      'synthetic-locations-empty.json',
      'synthetic-locations-two.json',
      'synthetic-blank-type.json',
      'synthetic-department-filled.json',
    ].map((file): Case => ({ name: `healthy: ${file}`, route: text(fixture(file)), result: { kind: 'ok', status: 200 }, outcome: 'healthy', reason: 'healthy', requests: 1 })),
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
    const r = rig({ routes: { [FEED_URL]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    expect(classification.notFoundCountsTowardGone).toBe(gone === true);
    if (outcome === 'failed' || outcome === 'not_found') expect(classification).toMatchObject({ applyMisses: false, receiptAdvance: false });
    expect(requestsOf(r)).toHaveLength(requests ?? 1);
    expect(requestsOf(r)).toEqual(Array(requests ?? 1).fill(FEED_URL));
  });

  test('the real 404 is definitive once more through the adapter: the body is read RAW, within 20,000 BYTES, and only from the requested URL', async () => {
    const realPage = fixture('real-tenant-404.html');
    const pad = (bytes: number): string => `<!-- ${'x'.repeat(bytes)} -->`;
    for (const [name, route, definitive] of [
      ['the real page', REAL_404, true],
      ['the real page plus padding up to exactly 20,000 bytes', captured(404, fixture('real-tenant-404.headers.txt'), realPage + pad(PROBE_BODY_LIMIT - Buffer.byteLength(realPage) - 9)), true],
      ['the real page plus one byte past 20,000', captured(404, fixture('real-tenant-404.headers.txt'), realPage + pad(PROBE_BODY_LIMIT - Buffer.byteLength(realPage) - 9 + 1)), false],
    ] as const) {
      const { result } = await rig({ routes: { [FEED_URL]: route } }).poll();
      expect(result, name).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: definitive });
    }
    expect(isDefinitiveNotFound({ status: 404, contentType: 'text/html; charset=utf-8', bodyText: realPage, headers: new Headers({ server: 'envoy' }) })).toBe(true);
  });

  test('the 404 body is measured by BYTES: under 20,000 characters but over 20,000 bytes (multi-byte text) is still too long', async () => {
    const realPage = fixture('real-tenant-404.html');
    const head = realPage.slice(0, realPage.indexOf('</head>'));
    const tail = realPage.slice(realPage.indexOf('</head>'));
    const under = head + `<!-- ${'é'.repeat(3_000)} -->` + tail;
    expect(Buffer.byteLength(under)).toBeLessThanOrEqual(PROBE_BODY_LIMIT);
    expect((await rig({ routes: { [FEED_URL]: captured(404, fixture('real-tenant-404.headers.txt'), under) } }).poll()).result).toMatchObject({ definitiveNotFound: true });
    const wide = head + `<!-- ${'é'.repeat(10_000)} -->` + tail;
    expect(wide.length).toBeLessThan(PROBE_BODY_LIMIT);
    expect(Buffer.byteLength(wide)).toBeGreaterThan(PROBE_BODY_LIMIT);
    expect((await rig({ routes: { [FEED_URL]: captured(404, fixture('real-tenant-404.headers.txt'), wide) } }).poll()).result).toMatchObject({ definitiveNotFound: false });
  });

  test('the schema message names a path and no value', async () => {
    const { result } = await rig({ routes: { [FEED_URL]: text(fixture('synthetic-url-other-host.json')) } }).poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringContaining('postings[0].url') } });
    expect(JSON.stringify(result)).not.toContain('other.breezy.hr');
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
    const bytes = new Uint8Array([...new TextEncoder().encode('[{"name":"K'), 0xf6, ...new TextEncoder().encode('ln"}]')]);
    const { result, classification } = await rig({ fetch: bytesFetch(bytes) }).poll();
    expect(result).toEqual({ kind: 'ok', status: 200, body: { kind: 'malformed', message: 'the body is not valid UTF-8' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('a posting the validator refuses (a department of 501 characters) fails the whole board, as D2 decided; it is never silently cut', async () => {
    const { classification } = await rig({ routes: { [FEED_URL]: json([postingOf(1, { department: 'd'.repeat(501) })]) } }).poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a 1 MB title fails validation (a title is at most 500 characters): the cleaner is never run on it, and the run is quick', async () => {
    const started = performance.now();
    const { result, classification } = await rig({ routes: { [FEED_URL]: json([postingOf(1, { name: 'T'.repeat(1_000_000) })]) } }).poll();
    expect(result).toMatchObject({ kind: 'ok', status: 200, body: { kind: 'parsed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
    expect(performance.now() - started).toBeLessThan(5_000);
  });
});

describe('the posting cap (MAX_POSTINGS): over it is never healthy and never stored', () => {
  const board = (count: number) => boardOf(count);

  test.each([
    ['0 postings', 0, 'healthy'],
    ['1 posting', 1, 'healthy'],
    ['MAX_POSTINGS - 1', MAX_POSTINGS - 1, 'healthy'],
    ['MAX_POSTINGS exactly', MAX_POSTINGS, 'healthy'],
    ['MAX_POSTINGS + 1', MAX_POSTINGS + 1, 'failed'],
    ['1,500 postings', 1_500, 'failed'],
  ] as const)('%s', async (_name, count, outcome) => {
    const r = rig({ routes: { [FEED_URL]: text(board(count)) } });
    const { result, classification } = await r.poll();
    expect(classification.outcome).toBe(outcome);
    if (outcome === 'healthy') {
      expect(classification).toMatchObject({ count, receiptAdvance: true });
      expect(parsed(result).postings).toHaveLength(count);
    } else {
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: `the body holds ${count} postings, more than the ${MAX_POSTINGS} this adapter reads` } });
      expect(classification).toMatchObject({ reason: 'schema_changed', receiptAdvance: false, applyMisses: false });
    }
    expect(requestsOf(r)).toEqual([FEED_URL]);
  });

  test('the cap constant is 1,000', () => {
    expect(MAX_POSTINGS).toBe(1_000);
  });

  test('a generated list of MAX_POSTINGS at about the real size (about 1 KB a posting) is about 1 MB, inside the 2 MiB body cap: healthy, all validate', async () => {
    const sized = (n: number) => postingOf(n, { extra: { pad: 'x'.repeat(350) } });
    const body = JSON.stringify(Array.from({ length: MAX_POSTINGS }, (_, i) => sized(i + 1)));
    expect(body.length).toBeGreaterThan(1_000_000);
    expect(body.length).toBeLessThan(BREEZY_MAX_RESPONSE_BYTES);
    const { result, classification } = await rig({ routes: { [FEED_URL]: text(body) } }).poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: MAX_POSTINGS });
    expect(validatePostings(parsed(result).postings, { source: 'breezy' }, []).ok).toBe(true);
  }, 60_000);
});

describe('no redirect is followed: a 3xx is an http_error, exactly one request, never a second, never definitive', () => {
  const OTHER = `https://${HOST}/other`;
  const CASES: [string, FakeRoute][] = [
    ['a 301 to another path of the host', status(301, { location: OTHER })],
    ['a 302 to the main site', status(302, { location: 'https://www.breezy.hr/' })],
    ['a 302 to another tenant\'s feed', status(302, { location: 'https://other.breezy.hr/json' })],
    ['a 302 to the localised feed', status(302, { location: `https://${HOST}/en/json` })],
    ['a 307 to the same URL with a query', status(307, { location: `${FEED_URL}?x=1` })],
    ['a 308 to a custom careers domain', status(308, { location: 'https://careers.example.com/json' })],
    ['a 301 with the vendor 404 page as its body', status(301, { 'content-type': 'text/html; charset=utf-8', server: 'envoy', location: OTHER }, fixture('real-tenant-404.html'))],
    ['a 302 with no Location', status(302)],
  ];
  test.each(CASES)('%s', async (_name, route) => {
    const r = rig({ routes: { [FEED_URL]: route, [OTHER]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([FEED_URL]); // one request only: the target is never asked for
    expect(result).toMatchObject({ kind: 'http_error', definitiveNotFound: false });
    expect((result as { status: number }).status).toBeGreaterThanOrEqual(301);
    // NOTE (reported, not fixed): the brief says reason `redirect`; the classifier has no such reason and C2/C3 classify a 3xx as `unexpected_status` (backlog 272 d).
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', notFoundCountsTowardGone: false, applyMisses: false });
  });
});

describe('the body cap: 2 MiB per request, exact, streamed', () => {
  const CAP = BREEZY_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  test('the cap is 2 MiB, above the real 17,705-byte list and the etiquette default (5 MiB is higher still); it holds MAX_POSTINGS at about 1 KB each', () => {
    expect(CAP).toBe(2 * 1024 * 1024);
    expect(CAP).toBeLessThan(makeEtiquettePolicy().maxResponseBytes);
    expect(Buffer.byteLength(fixture('real-list.json'))).toBe(17_163); // street addresses replaced (J174)
    expect(MAX_POSTINGS * 1_040).toBeLessThan(CAP);
    expect(CAP).toBeGreaterThanOrEqual(2 * MAX_POSTINGS * 1_040);
  });

  /** A valid list of exactly `total` bytes (trailing white space after its one posting is padding), streamed in 1 MiB chunks, then `trailing` more bytes in one last chunk. */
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

  test('a chunked list of exactly 2 MiB passes (read to its end, never cancelled)', async () => {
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
          stream.enqueue(encoder.encode('[{"id":"1","name":"'));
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

describe('preconditions THROW (a programmer or data error, not a board failure)', () => {
  const CASES: [string, Parameters<typeof boardRef>[0], RegExp][] = [
    ['a board of another ats', { ats: 'personio' }, /board of ats "personio"/],
    ['a board of ats greenhouse', { ats: 'greenhouse' }, /board of ats "greenhouse"/],
    ['a host that is not {slug}.breezy.hr (another tenant)', { host: 'other.breezy.hr' }, /the host "other\.breezy\.hr", not mapon\.breezy\.hr/],
    ['a custom careers domain (not in this row)', { host: 'careers.example.com' }, /the host "careers\.example\.com"/],
    ['the marketing site', { host: 'www.breezy.hr' }, /the host "www\.breezy\.hr"/],
    ['the bare domain', { host: 'breezy.hr' }, /the host "breezy\.hr"/],
    ['a host with a port', { host: `${HOST}:443` }, /the host/],
    ['a host in capitals', { host: HOST.toUpperCase() }, /the host/],
    ['a host that is the tenant under another domain', { host: 'mapon.breezy.hr.evil.example' }, /the host/],
    ['a slug with a dot (it would change the host)', { slug: 'a.b', host: 'a.b.breezy.hr' }, /not a lower-case DNS label/],
    ['a slug with a slash', { slug: 'a/b', host: 'a/b.breezy.hr' }, /not a lower-case DNS label/],
    ['a slug in capitals', { slug: 'Mapon', host: 'Mapon.breezy.hr' }, /not a lower-case DNS label/],
    ['a slug starting with a hyphen', { slug: '-mapon', host: '-mapon.breezy.hr' }, /not a lower-case DNS label/],
    ['a slug of 64 characters', { slug: 'a'.repeat(64), host: `${'a'.repeat(64)}.breezy.hr` }, /not a lower-case DNS label/],
    ['an empty slug', { slug: '', host: '.breezy.hr' }, /not a lower-case DNS label/],
    ['a slug with an at sign (userinfo)', { slug: 'x@evil', host: 'x@evil.breezy.hr' }, /not a lower-case DNS label/],
    ['a tenant NOT in tenants.json (never listed)', { slug: 'ancoranosuchtenant98765' }, /tenants\.json/],
    ['a tenant with a valid slug that is not in tenants.json', { slug: 'acme' }, /tenants\.json/],
    ...RESERVED_LABELS.map((label): [string, Parameters<typeof boardRef>[0], RegExp] => [`the vendor's own label "${label}" as a slug`, { slug: label, host: `${label}.breezy.hr` }, /vendor's own labels/]),
  ];
  test.each(CASES)('%s', async (_name, change, message) => {
    const robots = fakeRobots();
    const r = rig({ routes: { [FEED_URL]: text(fixture('real-list.json')) }, robots, board: change });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(TypeError);
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(robots.checked).toEqual([]);
    expect(r.permits.acquired).toEqual([]);
    expect(requestsOf(r)).toEqual([]);
  });

  test('the curated tenant itself is fetched', async () => {
    const r = realRig();
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).resolves.toMatchObject({ kind: 'ok' });
  });

  test('the slug pattern, the reserved labels, the host helper and the feed URL', () => {
    expect(RESERVED_LABELS).toEqual(['www', 'app', 'api', 'assets', 'assets-cdn', 'developer', 'help', 'jobs', 'static']);
    expect(BREEZY_DOMAIN).toBe('breezy.hr');
    expect(breezyHost(SLUG)).toBe('mapon.breezy.hr');
    expect(breezyFeedUrl('mapon')).toBe('https://mapon.breezy.hr/json');
    expect(breezyFeedUrl('a-b-1')).toBe('https://a-b-1.breezy.hr/json');
    expect(breezyFeedUrl('x@evil')).toBe('https://x%40evil.breezy.hr/json');
    expect(MIN_REQUEST_GAP_MS).toBe(2_000);
    for (const slug of ['mapon', 'a', 'a'.repeat(63), 'a-b', 'wwwx', 'my-api', 'assetsx']) expect(boardRef({ slug, host: `${slug}.breezy.hr` }).slug, slug).toBe(slug);
  });
});
