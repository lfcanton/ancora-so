// Row D8d: the Personio adapter through the REAL guardedFetch, classifyFetch, validatePostings and normalizePosting, with
// fakeFetch, a fake clock and the fake permits and robots of fakes.ts. Every fixture is asserted twice: the FetchResult the
// adapter returned AND what the classifier makes of it. Tables of cases in data; no timer, no network, no wall clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { FetchResult, RobotsGate } from '../../core/adapter.ts';
import type { FetchClassification } from '../../core/classifyFetch.ts';
import { abortError, fakeRobots, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { DEFAULT_POLICY } from '../../core/policy.ts';
import { validatePostings } from '../../core/validate.ts';
import { HostParkedError } from '../../etiquette/errors.ts';
import { makeEtiquettePolicy, USER_AGENT } from '../../etiquette/policy.ts';
import { createPersonioAdapter, PERSONIO_DOMAINS, PERSONIO_MAX_RESPONSE_BYTES, personioHost, SLUG_PATTERN } from './adapter.ts';
import { MAX_NODE_TEXT_CHARS, MAX_POSITIONS } from './xml.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { BOARD_URL, boardRef, boardUrl, bytesFetch, feedOf, HOST, HTML_404_HEADERS, idOf, positionsOf, positionXml, rig, SLUG, xml, XML_DECLARATION, XML_HEADERS, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const fixtureBytes = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));
const REAL_IDS = ['2924629', '1467305'];

const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });
const HTML_TYPE = { 'content-type': 'text/html; charset=utf-8' };
const REAL_404 = status(404, HTML_404_HEADERS, fixture('real-board-404.html'));

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 200)}`);
  return result.body;
}

const requestsOf = (r: Rig) => r.fetcher.calls;

describe('the real feed, end to end through the real classifier', () => {
  test('2 positions: ONE request, no detail, nothing unchanged, no total, healthy with count 2', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('real-feed.xml')) } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(REAL_IDS);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 0, succeeded: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 2, receiptAdvance: true, applyMisses: true });
    for (const posting of body.postings) {
      const normalized = normalizePosting(posting);
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.descHash).not.toBeNull();
      expect(normalized.teamRaw).toBeNull();
      expect(normalized.employmentTypeRaw).toBe('permanent | full-time');
    }
    expect(validatePostings(body.postings, { source: 'personio' }, []).ok).toBe(true);
  });

  test('the URL is the company host and exactly /xml (no query, no ?language=); the request carries the accept header, the User-Agent and nothing else', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('real-feed.xml')) } });
    await r.poll();
    expect(requestsOf(r)).toEqual(['https://socialhub.jobs.personio.de/xml']);
    expect(new URL(requestsOf(r)[0]).search).toBe('');
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/xml, text/xml'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('the request went through the robots gate and the permits of the ONE company host, given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('real-feed.xml')) }, robots });
    await r.poll();
    expect(robots.checked).toEqual([BOARD_URL]);
    expect(r.permits.acquired).toEqual([HOST]);
    expect(r.permits.released).toHaveLength(1);
  });

  test('a known map is ignored: there is no change stamp, so every poll is a full body and nothing is "unchanged"', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('real-feed.xml')) }, known: Object.fromEntries(REAL_IDS.map((id) => [id, 'whatever'])) });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged).toEqual([]);
    expect(body.postings).toHaveLength(2);
    expect(requestsOf(r)).toHaveLength(1);
  });

  test('the real board with empty descriptions (row PERS1): 3 positions with empty jobDescriptions are healthy', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('real-empty-descriptions.xml')) } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['2919702', '2919688', '2919708']);
    expect(body.postings.map((posting) => posting.descriptionText)).toEqual(['', '', '']);
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 3, receiptAdvance: true, applyMisses: true });
    expect(validatePostings(body.postings, { source: 'personio' }, []).ok).toBe(true);
  });

  test('the feed under every accepted content type is the same board', async () => {
    for (const contentType of ['text/xml', 'application/xml', 'text/xml; charset=utf-8', 'TEXT/XML; Charset=UTF-8', 'application/xml;charset=utf-8']) {
      const r = rig({ routes: { [BOARD_URL]: xml(fixture('real-feed.xml'), { headers: { 'content-type': contentType } }) } });
      const { classification } = await r.poll();
      expect(classification, contentType).toMatchObject({ outcome: 'healthy', count: 2 });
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
  const CASES: readonly Case[] = [
    { name: 'the real 404 (text/html, Personio\'s "Page Not Found" page, the CSP of the capture)', route: REAL_404, result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (another HTML page)', route: status(404, HTML_TYPE, fixture('synthetic-generic-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 as JSON', route: status(404, { 'content-type': 'application/json' }, fixture('synthetic-404.json')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, HTML_404_HEADERS, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 with the real page (never definitive here)', route: status(410, HTML_404_HEADERS, fixture('real-board-404.html')), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 403 with the real page (a switched-off feed, UNVERIFIED: an ordinary unexpected status for now)', route: status(403, HTML_404_HEADERS, fixture('real-board-404.html')), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 403 with an empty body', route: status(403), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 502 (retried twice by guardedFetch, then reported)', route: status(502), result: { kind: 'http_error', status: 502 }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 without Retry-After (retried twice, then an ordinary server error)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 with Retry-After: 120 (not retried: the host is parked)', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120' }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120' }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: 'an HTML page served with a 200 and a text/html content type', route: xml(fixture('synthetic-html-200.html'), { headers: HTML_TYPE }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an HTML page served with a 200 and an XML content type (a DOCTYPE)', route: xml(fixture('synthetic-html-200.html')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as text/html', route: xml(fixture('real-feed.xml'), { headers: HTML_TYPE }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as application/xhtml+xml', route: xml(fixture('real-feed.xml'), { headers: { 'content-type': 'application/xhtml+xml' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served as JSON', route: xml(fixture('real-feed.xml'), { headers: { 'content-type': 'application/json' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with no content type', route: xml(fixture('real-feed.xml'), { headers: {} }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a list of content types', route: xml(fixture('real-feed.xml'), { headers: { 'content-type': 'text/xml, text/html' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a charset that is not UTF-8', route: xml(fixture('real-feed.xml'), { headers: { 'content-type': 'text/xml; charset=iso-8859-1' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a charset that has no value', route: xml(fixture('real-feed.xml'), { headers: { 'content-type': 'text/xml; charset=' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the real feed served with a duplicate charset', route: xml(fixture('real-feed.xml'), { headers: { 'content-type': 'text/xml; charset=utf-8; charset=iso-8859-1' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a well-formed XHTML error page served as XML under a 200 (root html: not a schema change)', route: xml('<?xml version="1.0" encoding="UTF-8"?>\n<html xmlns="http://www.w3.org/1999/xhtml"><head><title>Error</title></head><body><p>Service unavailable</p></body></html>'), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a well-formed HTML root in capitals served as XML under a 200', route: xml('<HTML><BODY>Not Found</BODY></HTML>'), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an XML declaration of version 1.1', route: xml(fixture('real-feed.xml').replace('version="1.0"', 'version="1.1"')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an XML declaration of version 1.2', route: xml(fixture('real-feed.xml').replace('version="1.0"', 'version="1.2"')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a numeric reference to U+0001 in a title under version 1.0', route: xml(feedOf([positionXml(1, { name: 'Designer&#1;' })])), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a numeric reference to U+0001 in a title under version 1.1', route: xml(feedOf([positionXml(1, { name: 'Designer&#1;' })], '<?xml version="1.1" encoding="UTF-8"?>\n')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a truncated XML body', route: xml(fixture('synthetic-truncated.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an empty 200', route: xml(''), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the plain text "Not Found" under a 200', route: xml('Not Found', { headers: { 'content-type': 'text/plain' } }), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a DOCTYPE with internal entities (billion laughs)', route: xml(fixture('synthetic-doctype-entities.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a plain DOCTYPE', route: xml(fixture('synthetic-doctype-plain.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a processing instruction', route: xml(fixture('synthetic-processing-instruction.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a declaration naming ISO-8859-1', route: xml(fixture('synthetic-encoding-latin1.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an undefined entity (&nbsp;) in plain text', route: xml(fixture('synthetic-nbsp.xml')), result: malformed, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a well-formed XML document with another root', route: xml(fixture('synthetic-wrong-root.xml')), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'a position inside an unknown child of another position (D8d-4)', route: xml(feedOf([positionXml(1, { extra: '  <wrap><position><id>9</id></position></wrap>' }), positionXml(2)])), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: 'a wrapper at the root level holding positions beside a healthy one (D8d-4)', route: xml(feedOf([positionXml(1), '<holder>' + positionXml(2) + '</holder>'])), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    { name: '200,000 repeated offices inside one position (D8d-3)', route: xml(feedOf([positionXml(1, { extra: '<office>x</office>'.repeat(200_000) })])), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' },
    ...[
      'synthetic-no-id.xml',
      'synthetic-id-not-digits.xml',
      'synthetic-id-too-long.xml',
      'synthetic-name-blank.xml',
      'synthetic-no-apply-url.xml',
      'synthetic-created-no-offset.xml',
      'synthetic-created-impossible.xml',
      'synthetic-duplicate-id.xml',
      'synthetic-repeated-office.xml',
      'synthetic-no-description.xml',
      'synthetic-position-in-position.xml',
      'synthetic-text-in-root.xml',
      'synthetic-element-in-leaf.xml',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: xml(fixture(file)), result: schemaChanged, outcome: 'failed', reason: 'schema_changed' })),
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
    const r = rig({ routes: { [BOARD_URL]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    expect(classification.notFoundCountsTowardGone).toBe(gone === true);
    expect(requestsOf(r)).toHaveLength(requests ?? 1);
  });

  test('two leading UTF-8 BOMs are malformed (the decoder strips one, a second is refused), one is healthy', async () => {
    const bom = [0xef, 0xbb, 0xbf];
    const body = new TextEncoder().encode(feedOf([positionXml(1)]));
    const one = await rig({ fetch: bytesFetch(new Uint8Array([...bom, ...body])) }).poll();
    expect(one.classification).toMatchObject({ outcome: 'healthy', count: 1 });
    const two = await rig({ fetch: bytesFetch(new Uint8Array([...bom, ...bom, ...body])) }).poll();
    expect(two.result).toEqual({ kind: 'ok', status: 200, body: { kind: 'malformed', message: 'the body starts with a second byte order mark' } });
    expect(two.classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed', applyMisses: false, receiptAdvance: false });
  });

  test('bytes that are not valid UTF-8 are malformed (never a partial read), with no value in the message', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode(`${XML_DECLARATION}<workzag-jobs><position><name>K`), 0xf6, ...new TextEncoder().encode('ln</name></position></workzag-jobs>')]);
    const r = rig({ fetch: bytesFetch(bytes) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'ok', status: 200, body: { kind: 'malformed', message: 'the body is not valid UTF-8' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed', applyMisses: false, receiptAdvance: false });
  });

  test('a UTF-8 BOM and CRLF line ends are fine (a healthy board of 1)', async () => {
    for (const name of ['synthetic-bom.xml', 'synthetic-crlf.xml']) {
      const r = rig({ fetch: bytesFetch(fixtureBytes(name)) });
      const { classification } = await r.poll();
      expect(classification, name).toMatchObject({ outcome: 'healthy', count: 1 });
    }
  });

  test('entities: &amp;, the numeric &#039; and &#x20AC; are decoded once in plain text nodes', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('synthetic-entities.xml')) } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
    expect(parsed(result).postings[0]).toMatchObject({ titleRaw: "Q&A Lead 'Senior' €5 <b>", locationRaw: 'Köln' });
  });

  test('the schema message names a path and no value', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('synthetic-id-not-digits.xml')) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'position[0].id is not 1 to 20 digits' } });
  });

  test.each([
    ['<workzag-jobs/>', 'synthetic-empty-selfclosing.xml'],
    ['<workzag-jobs></workzag-jobs>', 'synthetic-empty-pair.xml'],
  ])('an empty board (%s) is healthy with count 0 when nothing was stored', async (_name, file) => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture(file)) } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0, receiptAdvance: true });
  });

  test('an empty board is suspect against a stored count (1 to 0 and 5 to 0 alike): not a closure', async () => {
    for (const stored of [1, 5]) {
      const r = rig({ routes: { [BOARD_URL]: xml(fixture('synthetic-empty-selfclosing.xml')) }, board: { lastJobCount: stored } });
      const { classification } = await r.poll();
      expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    }
  });

  test('a position the validator refuses (a URL that is not a URL) fails the whole board, as D2 decided', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(feedOf([positionXml(1, { applyUrl: 'not a url' })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a department of 501 characters fails validation (the column is 500), it is never silently cut', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(feedOf([positionXml(1, { department: 'd'.repeat(501) })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('additionalOffices and subcompany present: ignored, the board is healthy and locationsRaw stays empty', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('synthetic-additional-offices.xml')) } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
    expect(parsed(result).postings[0]).toMatchObject({ locationRaw: 'Berlin', locationsRaw: [] });
  });

  test('a position with only a combined description block (no jobDescriptions) is healthy', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('synthetic-combined-only.xml')) } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
    expect(parsed(result).postings[0].descriptionText).toBe('Only the combined text.\nSecond & last.');
  });

  test('a 300 KB description is cut to 100,000 characters and the board stays healthy', async () => {
    const body = feedOf([positionXml(1, { sections: [{ name: 'Big', value: `<p>${'word '.repeat(60_000)}</p>` }], combined: null })]);
    expect(body.length).toBeGreaterThan(300_000);
    const r = rig({ routes: { [BOARD_URL]: xml(body) } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
    expect(parsed(result).postings[0].descriptionText).toHaveLength(100_000);
  });

  test('a literal &amp;lt; inside CDATA reaches the stored text as &lt; (htmlToText once, no double decoding)', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('synthetic-cdata-escaped-lt.xml')) } });
    const { result } = await r.poll();
    expect(parsed(result).postings[0].descriptionText).toBe('Code\nUse &lt;b&gt; for bold &amp; more.');
  });
});

describe('the 404 is definitive only for the board URL, a complete body and the origin header (the Greenhouse D7b-1, Lever D8a, Ashby D8b rigor)', () => {
  const realPage = fixture('real-board-404.html');

  test('a same-host redirect to ANOTHER path and its 404 is not definitive (the answer is not for the URL we asked)', async () => {
    const other = `https://${HOST}/other`;
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: other }), [other]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, other]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a redirect to a query of the same board URL is not definitive either', async () => {
    const moved = `${BOARD_URL}?language=de`;
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: moved }), [moved]: REAL_404 } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('a redirect that comes back to the board URL itself and ends in the captured 404 is definitive (the final URL is the one we asked for)', async () => {
    const hop = `${BOARD_URL}?x=1`;
    const r = rig({ routes: { [BOARD_URL]: [status(301, { location: hop }), REAL_404], [hop]: status(301, { location: BOARD_URL }) } });
    const { result } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, hop, BOARD_URL]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
  });

  test.each([
    ['the page and then 9,000 more characters of text', `${realPage}${'x'.repeat(9_000)}`],
    ['the page padded with white space past the 8,000-character cap', `${realPage}${' '.repeat(8_000)}`],
    ['a 20,000-character body that contains the page', `${'y'.repeat(10_000)}${realPage}`],
  ])('a 404 whose body is %s is NOT definitive', async (_name, body) => {
    const r = rig({ routes: { [BOARD_URL]: status(404, HTML_404_HEADERS, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a body of exactly the probe cap (the page and white space up to 8,000 characters) is still definitive (the boundary)', async () => {
    const body = realPage.padEnd(8_000, ' ');
    expect(body).toHaveLength(8_000);
    const r = rig({ routes: { [BOARD_URL]: status(404, HTML_404_HEADERS, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  test('one character past the probe cap is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, HTML_404_HEADERS, realPage.padEnd(8_001, ' ')) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test.each([
    ['no origin header (a proxy answering the exact URL with a copy of the page)', HTML_TYPE],
    ['x-powered-by: Express only', { ...HTML_TYPE, 'x-powered-by': 'Express' }],
    ['a CSP that does not name personio.de', { ...HTML_TYPE, 'content-security-policy': "default-src 'self'" }],
    ['an empty CSP', { ...HTML_TYPE, 'content-security-policy': '' }],
  ])('a 404 with the real type and body but %s is NOT definitive (it never counts toward gone)', async (_name, headers) => {
    const r = rig({ routes: { [BOARD_URL]: status(404, headers, realPage) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('the captured 404 headers (type and CSP) with the real page are definitive: the evidence is the header plus the page', async () => {
    const r = rig({ routes: { [BOARD_URL]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  // Backlog 206: `Response.text()` strips a leading UTF-8 BOM, so the body is decoded from the raw bytes.
  test('a page with a leading BOM is still read (the bytes are decoded with ignoreBOM): the markers are inside, so it is definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, HTML_404_HEADERS, `\uFEFF${realPage}`) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
  });

  test('the adapter\'s exported isDefinitiveNotFound without headers answers false: nothing proves who answered', () => {
    expect(isDefinitiveNotFound({ status: 404, contentType: 'text/html; charset=utf-8', bodyText: realPage })).toBe(false);
  });

  test('a 410 with the real page is never definitive, even from the board URL; neither is a 403', async () => {
    for (const code of [410, 403]) {
      const r = rig({ routes: { [BOARD_URL]: status(code, HTML_404_HEADERS, realPage) } });
      expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: code, definitiveNotFound: false });
    }
  });

  test('the media type is compared as a token: application/json with a text/html profile parameter is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, { ...HTML_404_HEADERS, 'content-type': 'application/json; profile=text/html' }, realPage) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('D8c-13: a comma-separated list of media types is not text/html, so the 404 is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, { ...HTML_404_HEADERS, 'content-type': 'text/html; charset=utf-8, application/json' }, realPage) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('a 404 body of 6 MB is not read as a probe', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, HTML_404_HEADERS, `${realPage}${' '.repeat(6_000_000)}`) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });
});

describe('429 and 503 with Retry-After: the host is parked and the board honours the header', () => {
  test('Retry-After: 120 parks the company host for 120 s, and the board waits the larger of the ladder step and the header', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(429, { 'retry-after': '120' }) } });
    const { classification } = await r.poll();
    expect(r.permits.parked).toEqual([{ host: HOST, until: new Date(r.clock.now().getTime() + 120_000) }]);
    expect(classification.parkHost).toEqual({ host: HOST, until: new Date(r.clock.now().getTime() + 120_000) });
    expect(classification.retry).toMatchObject({ kind: 'retry_after' });
    expect((classification.retry as { afterMs: number }).afterMs).toBeGreaterThanOrEqual(120_000);
  });

  test('a 429 without a header parks the host for the floor', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(429) } });
    await r.poll();
    expect(r.permits.parked).toEqual([{ host: HOST, until: new Date(r.clock.now().getTime() + DEFAULT_POLICY.minRateLimitWaitMs) }]);
  });
});

describe('the response cap (decision 2): a 6 MB board is read, a 33 MiB one is a failure', () => {
  /** A board of `count` real-shaped positions with a description of about `chars` characters each. */
  const big = (count: number, chars: number): string => feedOf(positionsOf(count, (n) => ({ sections: [{ name: 'Big', value: `<p>${`${n} `.padEnd(chars, 'x')}</p>` }], combined: null })));

  test('the cap is 32 MiB, six times the etiquette default, and far above the captured 63 KB board', () => {
    expect(PERSONIO_MAX_RESPONSE_BYTES).toBe(32 * 1024 * 1024);
    expect(PERSONIO_MAX_RESPONSE_BYTES).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(makeEtiquettePolicy().maxResponseBytes).toBe(5 * 1024 * 1024);
    expect(fixture('real-feed.xml').length).toBeLessThan(makeEtiquettePolicy().maxResponseBytes);
  });

  test('a generated 6 MB board of 200 positions (about 30 KB each, the real size) passes (it would be body_too_large under the default 5 MiB cap)', async () => {
    const body = big(200, 30_000);
    expect(Buffer.byteLength(body)).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(Buffer.byteLength(body)).toBeLessThan(7_000_000);
    const r = rig({ routes: { [BOARD_URL]: xml(body) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings).toHaveLength(200);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 200 });
    for (const posting of parsed(result).postings) expect(posting.descriptionText.length).toBeLessThanOrEqual(100_000);
  });

  test('a generated 33 MiB board is body_too_large with the cap as its limit, class failed', async () => {
    const body = big(1_250, 28_000);
    expect(Buffer.byteLength(body)).toBeGreaterThan(33 * 1024 * 1024);
    const r = rig({ routes: { [BOARD_URL]: xml(body) } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: PERSONIO_MAX_RESPONSE_BYTES });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });
});

describe('a board of many positions is one request', () => {
  test('1,000 positions: exactly 1 request, all validate, healthy with count 1000', async () => {
    const r = rig({ routes: { [BOARD_URL]: xml(feedOf(positionsOf(1_000))) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(1);
    expect(parsed(result).postings).toHaveLength(1_000);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1_000, issues: [] });
  });

  test('the same position under a new id is a different posting (AC-P1): ids are the identity, nothing else', async () => {
    const reposted = [positionXml(1), positionXml(2, { name: 'Role 1' })];
    const r = rig({ routes: { [BOARD_URL]: xml(feedOf(reposted)) } });
    const body = parsed((await r.poll()).result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([idOf(1), idOf(2)]);
  });

  test('more positions than the guard allows is malformed, quickly', async () => {
    const body = `${XML_DECLARATION}<workzag-jobs>${'<position/>'.repeat(MAX_POSITIONS + 1)}</workzag-jobs>`;
    const r = rig({ routes: { [BOARD_URL]: xml(body) } });
    const start = performance.now();
    const { result, classification } = await r.poll();
    expect(performance.now() - start).toBeLessThan(2_000);
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'malformed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('a position nested deeper than the guard is malformed', async () => {
    const body = `${XML_DECLARATION}<workzag-jobs>${'<x>'.repeat(20)}${'</x>'.repeat(20)}</workzag-jobs>`;
    const { classification } = await rig({ routes: { [BOARD_URL]: xml(body) } }).poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('a text node over the guard is malformed', async () => {
    const body = feedOf([positionXml(1, { name: 'x'.repeat(MAX_NODE_TEXT_CHARS + 1) })]);
    const { classification } = await rig({ routes: { [BOARD_URL]: xml(body) } }).poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });
});

describe('abort, robots, hosts and transport', () => {
  const routes = { [BOARD_URL]: xml(fixture('real-feed.xml')) };

  test('a signal already aborted: aborted before any request', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = rig({ routes, signal: controller.signal });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'aborted', reason: 'aborted' });
  });

  test('an abort during the request is aborted, not a transport error', async () => {
    const controller = new AbortController();
    const r = rig({ routes: { [BOARD_URL]: { hang: true } }, signal: controller.signal });
    const pending = r.poll();
    await Promise.resolve();
    controller.abort();
    const { result } = await pending;
    expect(result).toEqual({ kind: 'aborted' });
  });

  test('robots disallows the host: robots_blocked before any request, suppressing the postings', async () => {
    const r = rig({ routes, robots: fakeRobots({ kind: 'disallowed' }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'blocked', reason: 'robots_disallowed', suppressPostings: true });
  });

  test('robots that cannot be refreshed defers the board', async () => {
    const r = rig({ routes, robots: fakeRobots({ kind: 'refresh_failed_expired' }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_refresh_failed' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'defer', reason: 'robots_refresh_failed' });
  });

  test('a robots gate is asked about the very URL requested', async () => {
    const asked: string[] = [];
    const robots: RobotsGate = { async check(url) { asked.push(url); return { kind: 'allowed' }; } };
    const r = rig({ routes, robots });
    await r.poll();
    expect(asked).toEqual([BOARD_URL]);
  });

  test('a cross-host redirect is not followed: unexpected_status, one request', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: 'https://evil.example/xml' }) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 302, definitiveNotFound: false });
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
  });

  test('a redirect to another company\'s host is not followed either (the host is the board\'s)', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: boardUrl('other') }) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 301 });
    expect(requestsOf(r)).toEqual([BOARD_URL]);
  });

  test('a redirect from the .de host to the .com host of the same company is not followed (another host)', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: boardUrl(SLUG, 'personio.com') }) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 301 });
    expect(requestsOf(r)).toEqual([BOARD_URL]);
  });

  test('a TimeoutError out of fetch is transport_error timeout', async () => {
    const r = rig({ routes: { [BOARD_URL]: { error: timeoutError() } } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'timeout' });
  });

  test('a network failure is transport_error network, and a stray AbortError out of fetch with a live signal is a network failure too', async () => {
    for (const error of [new Error('ECONNRESET'), abortError()]) {
      const r = rig({ routes: { [BOARD_URL]: { error } } });
      const { result, classification } = await r.poll();
      expect(result).toMatchObject({ kind: 'transport_error', error: 'network' });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'network_error' });
    }
  });

  test('a parked host is host_unavailable (a defer), not a failure of the board', async () => {
    const r = rig({ routes });
    const until = new Date('2026-12-22T12:00:00.000Z');
    const parkedCtx = { ...r.ctx, permits: { acquire: async () => { throw new HostParkedError(HOST, until); }, park: async () => undefined } };
    const result = await r.adapter.fetchBoard(r.board, parkedCtx);
    expect(result).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    expect(requestsOf(r)).toEqual([]);
  });

  test('a same-host https redirect is followed by guardedFetch (the adapter does nothing special)', async () => {
    const moved = `${BOARD_URL}?x=1`;
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: moved }), [moved]: xml(fixture('synthetic-empty-selfclosing.xml')) } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, moved]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });

  test('two companies are two hosts: each has its own permit key and robots question', async () => {
    const other = boardUrl('acme');
    const robots = fakeRobots();
    const r = rig({ routes: { [other]: xml(fixture('synthetic-empty-selfclosing.xml')) }, board: { slug: 'acme' }, robots });
    await r.poll();
    expect(r.permits.acquired).toEqual(['acme.jobs.personio.de']);
    expect(robots.checked).toEqual([other]);
  });
});

describe('preconditions throw (a programmer or data error, never a board failure)', () => {
  const CASES: ReadonlyArray<readonly [string, Parameters<typeof boardRef>[0], RegExp]> = [
    ['the wrong ats', { ats: 'lever' }, /ats "lever"/],
    ['an uppercase slug', { slug: 'SOCIALHUB', host: 'SOCIALHUB.jobs.personio.de' }, /slug/],
    ['a slug with a dot (it would add a label to the host)', { slug: 'a.b', host: 'a.b.jobs.personio.de' }, /slug/],
    ['a slug with a slash', { slug: 'a/b', host: 'a/b.jobs.personio.de' }, /slug/],
    ['a slug of ".."', { slug: '..', host: '...jobs.personio.de' }, /slug/],
    ['an empty slug', { slug: '', host: '.jobs.personio.de' }, /slug/],
    ['a slug with a question mark', { slug: 'a?b', host: 'a?b.jobs.personio.de' }, /slug/],
    ['a slug with an at sign (userinfo)', { slug: 'x@evil.example', host: 'x@evil.example.jobs.personio.de' }, /slug/],
    ['a slug with a space', { slug: 'a b', host: 'a b.jobs.personio.de' }, /slug/],
    ['a slug with an underscore (not a DNS label)', { slug: 'a_b', host: 'a_b.jobs.personio.de' }, /slug/],
    ['a slug starting with a hyphen', { slug: '-a', host: '-a.jobs.personio.de' }, /slug/],
    ['a slug ending with a hyphen', { slug: 'a-', host: 'a-.jobs.personio.de' }, /slug/],
    ['a slug with a percent escape', { slug: 'a%2Fb', host: 'a%2Fb.jobs.personio.de' }, /slug/],
    ['a slug of 64 characters (a DNS label is at most 63)', { slug: 'a'.repeat(64), host: `${'a'.repeat(64)}.jobs.personio.de` }, /slug/],
    ['a slug with a non-ASCII letter', { slug: 'ä', host: 'ä.jobs.personio.de' }, /slug/],
    ['a slug with a trailing newline', { slug: 'socialhub\n', host: 'socialhub\n.jobs.personio.de' }, /slug/],
    ['the host of another company', { host: 'acme.jobs.personio.de' }, /host "acme.jobs.personio.de"/],
    ['the bare domain', { host: 'personio.de' }, /host "personio.de"/],
    ['the jobs host without the company', { host: 'jobs.personio.de' }, /host/],
    ['the company host without the jobs label (socialhub.personio.de)', { host: 'socialhub.personio.de' }, /host/],
    ['a host that only ends like the board host', { host: 'evil-socialhub.jobs.personio.de' }, /host/],
    ['the board host with a port', { host: 'socialhub.jobs.personio.de:8443' }, /host/],
    ['the board host in capitals', { host: 'SOCIALHUB.JOBS.PERSONIO.DE' }, /host/],
    ['the board host with a trailing dot', { host: 'socialhub.jobs.personio.de.' }, /host/],
    ['the board host as a subdomain of another domain', { host: 'socialhub.jobs.personio.de.evil.example' }, /host/],
    ['another top-level domain (.co)', { host: 'socialhub.jobs.personio.co' }, /host/],
    ['another top-level domain (.eu)', { host: 'socialhub.jobs.personio.eu' }, /host/],
    ['an empty host', { host: '' }, /host/],
  ];

  test.each(CASES)('%s', async (_name, overrides, message) => {
    const r = rig({ routes: { [BOARD_URL]: xml(fixture('real-feed.xml')) }, board: overrides });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
    expect(r.permits.acquired).toEqual([]);
  });

  test.each(['a', 'socialhub', 'a-b', 'a1', '1a', '9', 'a'.repeat(63), 'my-company-2', 'a--b'])('the slug %s is fine', (slug) => {
    expect(SLUG_PATTERN.test(slug)).toBe(true);
  });

  test('both hosts are accepted: .jobs.personio.de and (UNVERIFIED live) .jobs.personio.com, each requested at its own host with the same path', async () => {
    expect(PERSONIO_DOMAINS).toEqual(['personio.de', 'personio.com']);
    for (const domain of PERSONIO_DOMAINS) {
      const url = boardUrl('some-board', domain);
      const r = rig({ routes: { [url]: xml(fixture('synthetic-empty-selfclosing.xml')) }, board: { slug: 'some-board', host: personioHost('some-board', domain) } });
      const { classification } = await r.poll();
      expect(requestsOf(r)).toEqual([`https://some-board.jobs.${domain}/xml`]);
      expect(r.permits.acquired).toEqual([`some-board.jobs.${domain}`]);
      expect(classification).toMatchObject({ outcome: 'healthy', count: 0 });
    }
  });

  test('the adapter says what it is', () => {
    const { adapter } = rig();
    expect(adapter.source).toBe('personio');
    expect(adapter.isDefinitiveNotFound).toBe(isDefinitiveNotFound);
    expect(personioHost(SLUG)).toBe('socialhub.jobs.personio.de');
    expect(typeof createPersonioAdapter).toBe('function');
  });
});

describe('D8a-3 through the adapter: only a 200 is a complete body (a 206 is never "the board")', () => {
  const header = { 'content-type': 'text/xml', 'content-range': 'items 0-2/4' };
  const four = feedOf(positionsOf(4));

  test.each([
    ['206 Partial Content with a Content-Range and a valid 3-position board', status(206, header, feedOf(positionsOf(3)))],
    ['206 with the whole valid board and no Content-Range', status(206, XML_HEADERS, four)],
    ['203 Non-Authoritative with a valid board', status(203, XML_HEADERS, four)],
    ['204 with no body', status(204)],
    ['205 with no body', status(205)],
  ])('%s under a stored board of 4: failed / unexpected_status, never parsed, no miss, no receipt', async (_name, route) => {
    const r = rig({ routes: { [BOARD_URL]: route }, board: { lastJobCount: 4 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', definitiveNotFound: false, retryAfterRaw: null });
    expect([203, 204, 205, 206]).toContain((result as { status: number }).status);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false, count: null, comparable: null });
    expect(requestsOf(r)).toHaveLength(1);
  });
});

describe('D8a-2, D8a-4 and D8b-1 through the whole adapter', () => {
  const polledWith = async (spec: Parameters<typeof positionXml>[1], lastJobCount = 2) => {
    const r = rig({ routes: { [BOARD_URL]: xml(feedOf([positionXml(1), positionXml(2, spec)])) }, board: { lastJobCount } });
    return r.poll();
  };

  // Lesson 8: a missing description must never reach the commit (it would erase the stored one): the whole feed is schema_changed.
  test.each([
    ['neither jobDescriptions nor jobDescriptionCombined', { sections: null, combined: null }],
    ['sections with no value element and no combined block', { sections: [{ name: 'A', value: null }], combined: null }],
  ])('%s is schema_changed, not an erased description (no miss, no receipt)', async (_name, spec) => {
    const { result, classification } = await polledWith(spec);
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringContaining('position[1].jobDescriptions and position[1].jobDescriptionCombined') } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  test.each([
    ['an explicit empty value and no combined block', { sections: [{ name: 'A', value: '' }], combined: null }],
    ['an empty combined block and no sections', { sections: null, combined: '' }],
    ['a white-space-only combined block next to an empty section', { sections: [{ name: 'A', value: '' }], combined: ' \n\t ' }],
  ])('%s is a confirmed empty description: healthy, the text is empty', async (_name, spec) => {
    const { result, classification } = await polledWith(spec);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2, issues: [] });
    expect(parsed(result).postings[1].descriptionText).toBe('');
  });

  test('an empty jobDescriptions element on a position is a confirmed empty description (row PERS1): healthy, the text is empty', async () => {
    const empty = positionXml(2)
      .replace(/  <jobDescriptions>[\s\S]*?<\/jobDescriptions>\n/, '  <jobDescriptions></jobDescriptions>\n')
      .replace(/  <jobDescriptionCombined>[\s\S]*?<\/jobDescriptionCombined>\n/, '');
    const r = rig({ routes: { [BOARD_URL]: xml(feedOf([positionXml(1), empty])) }, board: { lastJobCount: 2 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2, issues: [] });
    expect(parsed(result).postings[1].descriptionText).toBe('');
    expect(parsed(result).postings[0].descriptionText).not.toBe('');
  });

  // Lesson 12: only U+FFFD survives a valid XML body (NUL and lone surrogates cannot be written in XML at all).
  test.each([
    ['a U+FFFD-only section and no combined block', { sections: [{ name: 'A', value: '<p>\uFFFD</p>' }], combined: null }, 'jobDescriptions.jobDescription[0].value'],
    ['a U+FFFD-only combined block and no sections', { sections: null, combined: '\uFFFD\uFFFD' }, 'jobDescriptionCombined'],
  ])('%s is schema_changed naming the path (no miss, no receipt)', async (_name, spec, path) => {
    const { result, classification } = await polledWith(spec);
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: `position[1].${path} has text but none of it is usable (only markup, NUL, lone surrogates or U+FFFD)` } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  // D8d-5: a non-blank source that holds only markup is a feed fault, never an erased description (lesson 12, through the classifier).
  test.each([
    ['only <p></p> in a section', { sections: [{ name: 'A', value: '<p></p>' }], combined: null }, 'jobDescriptions.jobDescription[0].value'],
    ['only <br> in a section', { sections: [{ name: 'A', value: '<br>' }], combined: null }, 'jobDescriptions.jobDescription[0].value'],
    ['only &nbsp; in the combined block', { sections: null, combined: '<p>&nbsp;</p>' }, 'jobDescriptionCombined'],
    ['a <p> </p> combined block next to an empty section', { sections: [{ name: 'A', value: '' }], combined: '<p> </p>' }, 'jobDescriptionCombined'],
  ])('%s is schema_changed naming the path (no miss, no receipt)', async (_name, spec, path) => {
    const { result, classification } = await polledWith(spec);
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: `position[1].${path} has text but none of it is usable (only markup, NUL, lone surrogates or U+FFFD)` } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  // Year 9999 is a valid feed date (schema) but lies more than one day ahead of the observation clock: the mapping shows no date (backlog 255 e).
  test.each<[string, string, boolean, Date | null]>([
    ['the epoch', '1970-01-01T00:00:00Z', true, new Date('1970-01-01T00:00:00.000Z')],
    ['the last second of year 9999', '9999-12-31T23:59:59Z', true, null],
    ['the first second of year 10000', '10000-01-01T00:00:00Z', false, null],
    ['the first extended year by offset (9999-12-31T23:59:59-00:01)', '9999-12-31T23:59:59-00:01', false, null],
    ['before the epoch', '1969-12-31T23:59:59Z', false, null],
  ])('createdAt %s', async (_name, createdAt, healthy, posted) => {
    const r = rig({ routes: { [BOARD_URL]: xml(feedOf([positionXml(1, { createdAt })])) } });
    const { result, classification } = await r.poll();
    if (healthy) {
      expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
      expect(parsed(result).postings[0].postedAt).toEqual(posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'exact' });
    } else {
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    }
  });
});

describe('D8a-5: an unbounded title or location is never scanned', () => {
  test('a 1,000,000-character title fails the board as validation_failed / invalid_posting in well under a second, nothing healthy', async () => {
    const body = feedOf([positionXml(1), positionXml(2, { name: `A${'-'.repeat(1_000_000)}B` })]);
    const r = rig({ routes: { [BOARD_URL]: xml(body) }, board: { lastJobCount: 2 } });
    const start = performance.now();
    const { classification } = await r.poll();
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed', applyMisses: false, receiptAdvance: false });
    expect(new Set(classification.issues.map((issue) => issue.code))).toEqual(new Set(['invalid_posting']));
  });

  test('a 32,000-character title of separators and a 1,000,000-character office fail the board as validation_failed, each in well under a second', async () => {
    for (const spec of [{ name: `A${' - '.repeat(10_666)}B` }, { office: `Berlin${' '.repeat(1_000_000)}` }]) {
      const r = rig({ routes: { [BOARD_URL]: xml(feedOf([positionXml(1, spec)])) } });
      const start = performance.now();
      const { result, classification } = await r.poll();
      expect(performance.now() - start).toBeLessThan(1_000);
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'parsed' } });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
    }
  });
});

describe('D8a-7: the 32 MiB cap is exact, streamed, and an abort during the body read is an abort', () => {
  const CAP = PERSONIO_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  /**
   * A valid one-position feed of exactly `total` bytes, streamed lazily in 1 MiB chunks (nothing near 32 MiB is held at
   * once): the filler is an XML comment between the declaration and the root's last tag, so the whole body is well-formed,
   * then `trailing` more bytes in one last chunk. The trailing chunk matters for the cancel: a stream whose LAST queued chunk
   * is the one over the cap is already closed by the time the guard cancels it (a real network body is cut in the middle of
   * what the server still sends).
   */
  function streamOf(total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0): ReadableStream<Uint8Array> {
    const document = feedOf([positionXml(1)]).replace('</workzag-jobs>', '<!--@@FILL@@--></workzag-jobs>');
    const [head, tail] = document.split('@@FILL@@').map((part) => encoder.encode(part)) as [Uint8Array, Uint8Array];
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

  const streamingFetch = (total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0) => async () => new Response(streamOf(total, flags, trailing), { status: 200, headers: XML_HEADERS });

  test('a chunked body of exactly 32 MiB passes (and is read to its end, never cancelled)', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: streamingFetch(CAP, flags) });
    const { result, classification } = await r.poll();
    expect(flags).toEqual({ cancelled: false, delivered: CAP });
    expect(parsed(result).postings).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('one byte more is body_too_large and the stream is cancelled before it is read to its end', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: streamingFetch(CAP + 1, flags, CHUNK) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
    expect(flags.cancelled).toBe(true);
    expect(flags.delivered).toBeLessThanOrEqual(CAP + 1 + CHUNK);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });

  test('an abort DURING the body read is aborted, one attempt, nothing parsed', async () => {
    const controller = new AbortController();
    let attempts = 0;
    let reachedBody: () => void = () => undefined;
    const inBody = new Promise<void>((resolve) => (reachedBody = resolve));
    const slow = async (_url: string | URL, init?: RequestInit): Promise<Response> => {
      attempts += 1;
      const signal = init?.signal as AbortSignal;
      const body = new ReadableStream<Uint8Array>({
        start(stream) {
          signal.addEventListener('abort', () => stream.error(abortError()));
        },
        pull(stream) {
          stream.enqueue(encoder.encode('<?xml version="1.0"?><workzag-jobs><position>'));
          reachedBody();
          return new Promise<void>(() => undefined); // never another chunk: the read is pending until the abort
        },
      });
      return new Response(body, { status: 200, headers: XML_HEADERS });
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
});
