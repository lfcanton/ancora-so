// Row D8c: the Recruitee adapter through the REAL guardedFetch, classifyFetch, validatePostings and
// normalizePosting, with fakeFetch, a fake clock and the fake permits and robots of fakes.ts. Every
// fixture is asserted twice: the FetchResult the adapter returned AND what the classifier makes of
// it. Tables of cases in data; no timer, no network, no wall clock.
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
import { createRecruiteeAdapter, RECRUITEE_MAX_RESPONSE_BYTES, recruiteeHost, SLUG_PATTERN } from './adapter.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { BOARD_URL, boardOf, boardRef, boardUrl, HOST, idOf, json, offersOf, recruiteeOffer, rig, SLUG, text, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const realIds = (JSON.parse(fixture('real-board.json')) as { offers: { id: number }[] }).offers.map((offer) => String(offer.id));

const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });
const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' };
/** What the capture of a missing board carries (docs/briefs/row-d8c-samples/not-found.headers.txt): the type, the server and a request id (D8c-9). */
const JSON_404 = { ...JSON_TYPE, server: 'Cowboy', 'x-request-id': 'GPOmiye9_oqRx_gCQ4rE' };
const REAL_404 = status(404, JSON_404, fixture('real-board-404.json'));

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 200)}`);
  return result.body;
}

const requestsOf = (r: Rig) => r.fetcher.calls;

describe('the real offers, end to end through the real classifier', () => {
  test('6 offers: ONE request, no detail, nothing unchanged, no total, healthy with count 6', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(realIds);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 0, succeeded: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 6, receiptAdvance: true, applyMisses: true });
    for (const posting of body.postings) {
      const normalized = normalizePosting(posting);
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.descHash).not.toBeNull();
      expect(normalized.teamRaw).toBeNull();
      expect(normalized.employmentTypeRaw).not.toBeNull();
    }
  });

  test('the URL is the company host and exactly /api/offers/ (trailing slash, no query); the request carries the accept header, the User-Agent and nothing else', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) } });
    await r.poll();
    expect(requestsOf(r)).toEqual(['https://aaff.recruitee.com/api/offers/']);
    expect(new URL(requestsOf(r)[0]).search).toBe('');
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('the request went through the robots gate and the permits of the ONE company host, given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) }, robots });
    await r.poll();
    expect(robots.checked).toEqual([BOARD_URL]);
    expect(r.permits.acquired).toEqual([HOST]);
    expect(r.permits.released).toHaveLength(1);
  });

  test('a known map is ignored: there is no change stamp in use, so every poll is a full body and nothing is "unchanged"', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) }, known: Object.fromEntries(realIds.map((id) => [id, 'whatever'])) });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged).toEqual([]);
    expect(body.postings).toHaveLength(6);
    expect(requestsOf(r)).toHaveLength(1);
  });

  test('the content cases validate as one healthy board: 20 offers, 16 listed (an archived one and three with a close_at that is over or unreadable are returned but not counted)', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-content-cases.json')) } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(body.postings).toHaveLength(20);
    expect(body.postings.filter((posting) => !posting.listed).map((posting) => posting.titleRaw)).toEqual(['Role 5', 'Role 6', 'Role 8', 'Role 9']);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 16, issues: [] });
  });

  test('the salary cases validate as one healthy board (26 offers, every structured salary passes the core schema)', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-salary-cases.json')) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 26, issues: [] });
  });

  test('an unpublished offer is carried with listed false and is not part of the count the classifier sees', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1), recruiteeOffer(2, { status: 'archived' })])) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings.map((posting) => posting.listed)).toEqual([true, false]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('a board of only unlisted offers is a board of count 0 (suspect against a stored count, healthy against none)', async () => {
    const routes = { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { status: 'archived' })])) };
    expect((await rig({ routes }).poll()).classification).toMatchObject({ outcome: 'healthy', count: 0 });
    expect((await rig({ routes, board: { lastJobCount: 3 } }).poll()).classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero' });
  });

  test('an offer whose close_at passes between two polls is listed at the first and not at the second: the clock is ctx.now(), read per poll', async () => {
    const routes = { [BOARD_URL]: json(boardOf([recruiteeOffer(1), recruiteeOffer(2, { close_at: '2026-12-22 10:30:00 UTC' })])) };
    const r = rig({ routes, now: '2026-12-22T10:00:00.000Z' });
    const first = await r.poll();
    expect(parsed(first.result).postings.map((posting) => posting.listed)).toEqual([true, true]);
    expect(first.classification).toMatchObject({ outcome: 'healthy', count: 2 });
    r.clock.set(new Date('2026-12-22T10:29:59.999Z'));
    expect(parsed((await r.poll()).result).postings.map((posting) => posting.listed)).toEqual([true, true]);
    r.clock.set(new Date('2026-12-22T10:30:00.000Z'));
    const last = await r.poll();
    expect(parsed(last.result).postings.map((posting) => posting.listed)).toEqual([true, false]);
    expect(last.classification).toMatchObject({ outcome: 'healthy', count: 1 });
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
  const CASES: readonly Case[] = [
    { name: 'the real board 404 (application/json, {"error":"Not Found"}, server and request id)', route: REAL_404, result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (HTML)', route: status(404, { 'content-type': 'text/html' }, fixture('synthetic-generic-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'the text "Not Found" with a text/plain content type', route: status(404, { ...JSON_404, 'content-type': 'text/plain' }, 'Not Found'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, JSON_404, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with other JSON (an extra member)', route: status(404, JSON_404, fixture('synthetic-404-other-json.json')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with the error text of another API', route: status(404, JSON_404, '{"ok":false,"error":"Document not found"}'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 (never definitive here)', route: status(410, JSON_404, fixture('real-board-404.json')), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 403 with the real body (a switched-off API, UNVERIFIED: an ordinary unexpected status for now)', route: status(403, JSON_404, fixture('real-board-404.json')), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 403 with an empty body', route: status(403), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 502 (retried twice by guardedFetch, then reported)', route: status(502), result: { kind: 'http_error', status: 502 }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 without Retry-After (retried twice, then an ordinary server error)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 with Retry-After: 120 (not retried: the host is parked)', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120' }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120' }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: 'an HTML page served with a 200', route: text(fixture('synthetic-html-200.html'), { headers: { 'content-type': 'text/html' } }), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a truncated JSON body', route: text(fixture('synthetic-truncated.json')), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an empty 200', route: text(''), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the plain text "Not Found" under a 200', route: text('Not Found', { headers: { 'content-type': 'text/plain' } }), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    ...[
      'synthetic-schema-array-root.json',
      'synthetic-schema-offers-null.json',
      'synthetic-schema-error-object-200.json',
      'synthetic-schema-offer-without-id.json',
      'synthetic-schema-id-string.json',
      'synthetic-schema-title-blank.json',
      'synthetic-schema-duplicate-id.json',
      'synthetic-schema-published-at-iso.json',
      'synthetic-schema-published-at-invalid-date.json',
      'synthetic-schema-description-absent.json',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: text(fixture(file)), result: { kind: 'ok', status: 200, body: { kind: 'schema_changed' } as never }, outcome: 'failed', reason: 'schema_changed' })),
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
    const r = rig({ routes: { [BOARD_URL]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    expect(classification.notFoundCountsTowardGone).toBe(gone === true);
    expect(requestsOf(r)).toHaveLength(requests ?? 1);
  });

  test('the schema message names a path and no value', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-schema-id-string.json')) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'offers[0].id is not a non-negative integer' } });
  });

  test('an empty board is healthy with count 0 when nothing was stored', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-empty.json')) } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0, receiptAdvance: true });
  });

  test('an empty board is suspect against a stored count (1 to 0 and 5 to 0 alike)', async () => {
    for (const stored of [1, 5]) {
      const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-empty.json')) }, board: { lastJobCount: stored } });
      const { classification } = await r.poll();
      expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    }
  });

  test('an offer the validator refuses (a URL that is not a URL) fails the whole board, as D2 decided', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { careers_url: 'not a url' })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a department of 501 characters fails validation (the column is 500), it is never silently cut', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { department: 'd'.repeat(501) })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('more than 100 places on one offer fails validation (the core cap on locations), the whole board with it', async () => {
    const locations = Array.from({ length: 101 }, (_, i) => ({ id: i, name: `Place ${i}` }));
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { locations })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });
});

describe('the 404 is definitive only for the board URL, a complete body and the origin headers (the Greenhouse D7b-1, Lever D8a and Ashby D8b rigor)', () => {
  const realBody = fixture('real-board-404.json');

  test('a same-host redirect to ANOTHER path and its 404 is not definitive (the answer is not for the URL we asked)', async () => {
    const other = `https://${HOST}/api/other/`;
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: other }), [other]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, other]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a redirect to a query of the same board URL is not definitive either', async () => {
    const moved = `${BOARD_URL}?x=1`;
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
    ['the error object and then 3,000 more characters of text', `${realBody}${' '.repeat(10)}${'x'.repeat(3_000)}`],
    ['the error object padded with white space past the 2,000-character cap', `${realBody}${' '.repeat(3_000)}`],
    ['the error object followed by trailing text inside the cap', `${realBody} trailing`],
    ['the error object twice', `${realBody}${realBody}`],
    ['a 6,000-character body that starts with the object', `${realBody}${'y'.repeat(6_000)}`],
  ])('a 404 whose body is %s is NOT definitive', async (_name, body) => {
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a body of exactly the probe cap (the object and white space up to 2,000 characters) is still definitive (the boundary)', async () => {
    const body = realBody.padEnd(2_000, ' ');
    expect(body).toHaveLength(2_000);
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  test('one character past the probe cap is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, realBody.padEnd(2_001, ' ')) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  // D8c-9: the body is not enough; the headers of the capture say the API answered (a proxy's 404 does not carry them).
  test.each([
    ['no origin headers (a proxy answering the exact URL with the same JSON)', JSON_TYPE],
    ['the request id but another server', { ...JSON_TYPE, server: 'nginx', 'x-request-id': 'abc' }],
    ['the server but no request id', { ...JSON_TYPE, server: 'Cowboy' }],
    ['the server and an empty request id', { ...JSON_TYPE, server: 'Cowboy', 'x-request-id': '' }],
    ['another vendor\'s request id header', { ...JSON_TYPE, server: 'Cowboy', 'x-ashby-request-id': 'abc' }],
  ])('a 404 with the real type and body but %s is NOT definitive (it never counts toward gone)', async (_name, headers) => {
    const r = rig({ routes: { [BOARD_URL]: status(404, headers, realBody) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('the captured 404 headers (type, server and request id) with the real body are definitive: the evidence is the headers plus the body', async () => {
    const r = rig({ routes: { [BOARD_URL]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  // Backlog 206: `Response.text()` strips a leading UTF-8 BOM, so the body is decoded from the raw bytes.
  test('a body with a leading BOM is NOT definitive even with every header right (the raw bytes are checked, not Response.text())', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, `\uFEFF${realBody}`) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('the adapter\'s exported isDefinitiveNotFound without headers answers false: nothing proves who answered', () => {
    expect(isDefinitiveNotFound({ status: 404, contentType: 'application/json; charset=utf-8', bodyText: realBody })).toBe(false);
  });

  test('a 410 with the real body is never definitive, even from the board URL; neither is a 403', async () => {
    for (const code of [410, 403]) {
      const r = rig({ routes: { [BOARD_URL]: status(code, JSON_404, realBody) } });
      expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: code, definitiveNotFound: false });
    }
  });

  test('the media type is compared as a token: text/html with an application/json profile parameter is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, { ...JSON_404, 'content-type': 'text/html; profile=application/json' }, realBody) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('D8c-2: a comma-separated list of media types is not application/json, so the 404 is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, { ...JSON_404, 'content-type': 'application/json; charset=utf-8, text/html' }, realBody) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('a duplicate member in the body is not definitive (checked on the raw text, not on parsed JSON)', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, '{"error":"Gone","error":"Not Found"}') } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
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

describe('the response cap (decision 5): a 6 MB board is read, a 33 MiB one is a failure', () => {
  /** A board of `count` real-shaped offers with an HTML description of `chars` characters each. */
  const big = (count: number, chars: number): string => JSON.stringify(boardOf(offersOf(count, (n) => ({ description: `<p>${`${n} `.padEnd(chars, 'x')}</p>` }))));

  test('the cap is 32 MiB, six times the etiquette default, and far above the captured 4.7 MB board (4,738,311 bytes)', () => {
    expect(RECRUITEE_MAX_RESPONSE_BYTES).toBe(32 * 1024 * 1024);
    expect(RECRUITEE_MAX_RESPONSE_BYTES).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(makeEtiquettePolicy().maxResponseBytes).toBe(5 * 1024 * 1024);
    expect(4_738_311).toBeLessThan(makeEtiquettePolicy().maxResponseBytes);
  });

  test('a generated 6 MB board of 400 offers passes (it would be body_too_large under the default 5 MiB cap)', async () => {
    const body = big(400, 14_000);
    expect(Buffer.byteLength(body)).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(Buffer.byteLength(body)).toBeLessThan(7_000_000);
    const r = rig({ routes: { [BOARD_URL]: text(body) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings).toHaveLength(400);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 400 });
    for (const posting of parsed(result).postings) expect(posting.descriptionText.length).toBeLessThanOrEqual(100_000);
  });

  test('a generated 33 MiB board is body_too_large with the cap as its limit, class failed', async () => {
    const body = big(1_250, 28_000);
    expect(Buffer.byteLength(body)).toBeGreaterThan(33 * 1024 * 1024);
    const r = rig({ routes: { [BOARD_URL]: text(body) } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: RECRUITEE_MAX_RESPONSE_BYTES });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });

  test('a 404 body of 6 MB is not read as a probe', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, `{"error":"Not Found"}${' '.repeat(6_000_000)}`) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });
});

describe('a board of many offers is one request', () => {
  test('1,000 offers: exactly 1 request, all validate, healthy with count 1000', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf(offersOf(1_000))) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(1);
    expect(parsed(result).postings).toHaveLength(1_000);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1_000, issues: [] });
  });

  test('the same offer under a new id is a different posting (AC-P1): ids are the identity, nothing else', async () => {
    const reposted = [recruiteeOffer(1), recruiteeOffer(2, { title: 'Role 1' })];
    const r = rig({ routes: { [BOARD_URL]: json(boardOf(reposted)) } });
    const body = parsed((await r.poll()).result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([String(idOf(1)), String(idOf(2))]);
  });

  test('the external id is the numeric id as a string, with no padding or sign', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { id: 0 }), recruiteeOffer(2, { id: 2_885_896 })])) } });
    expect(parsed((await r.poll()).result).postings.map((posting) => posting.externalId)).toEqual(['0', '2885896']);
  });

  test('307 real titles and places (the captured board) validate as one healthy board', async () => {
    const titles = JSON.parse(fixture('real-titles.json')) as { title: string; location: string; city: string }[];
    expect(titles).toHaveLength(307);
    const offers = titles.map((row, i) => recruiteeOffer(i + 1, { title: row.title, location: row.location, city: row.city }));
    const r = rig({ routes: { [BOARD_URL]: json(boardOf(offers)) } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 307, issues: [] });
    expect(validatePostings(parsed(result).postings, { source: 'recruitee' }, []).ok).toBe(true);
  });
});

describe('abort, robots, hosts and transport', () => {
  const routes = { [BOARD_URL]: text(fixture('real-board.json')) };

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
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: 'https://evil.example/api/offers/' }) } });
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
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: moved }), [moved]: text(fixture('synthetic-empty.json')) } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, moved]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });

  test('two companies are two hosts: each has its own permit key and robots question', async () => {
    const other = boardUrl('acme');
    const robots = fakeRobots();
    const r = rig({ routes: { [other]: text(fixture('synthetic-empty.json')) }, board: { slug: 'acme' }, robots });
    await r.poll();
    expect(r.permits.acquired).toEqual(['acme.recruitee.com']);
    expect(robots.checked).toEqual([other]);
  });
});

describe('preconditions throw (a programmer or data error, never a board failure)', () => {
  const CASES: ReadonlyArray<readonly [string, Parameters<typeof boardRef>[0], RegExp]> = [
    ['the wrong ats', { ats: 'lever' }, /ats "lever"/],
    ['an uppercase slug', { slug: 'AAFF', host: 'aaff.recruitee.com' }, /slug/],
    ['a slug with a dot (it would add a label to the host)', { slug: 'a.b', host: 'a.b.recruitee.com' }, /slug/],
    ['a slug with a slash', { slug: 'a/b', host: 'a/b.recruitee.com' }, /slug/],
    ['a slug of ".."', { slug: '..', host: '...recruitee.com' }, /slug/],
    ['an empty slug', { slug: '', host: '.recruitee.com' }, /slug/],
    ['a slug with a question mark', { slug: 'a?b', host: 'a?b.recruitee.com' }, /slug/],
    ['a slug with an at sign (userinfo)', { slug: 'x@evil.example', host: 'x@evil.example.recruitee.com' }, /slug/],
    ['a slug with a space', { slug: 'a b', host: 'a b.recruitee.com' }, /slug/],
    ['a slug with an underscore (not a DNS label)', { slug: 'a_b', host: 'a_b.recruitee.com' }, /slug/],
    ['a slug starting with a hyphen', { slug: '-a', host: '-a.recruitee.com' }, /slug/],
    ['a slug ending with a hyphen', { slug: 'a-', host: 'a-.recruitee.com' }, /slug/],
    ['a slug with a percent escape', { slug: 'a%2Fb', host: 'a%2Fb.recruitee.com' }, /slug/],
    ['a slug of 64 characters (a DNS label is at most 63)', { slug: 'a'.repeat(64), host: `${'a'.repeat(64)}.recruitee.com` }, /slug/],
    ['a slug with a non-ASCII letter', { slug: 'ä', host: 'ä.recruitee.com' }, /slug/],
    ['a slug with a trailing newline', { slug: 'aaff\n', host: 'aaff\n.recruitee.com' }, /slug/],
    ['the host of another company', { host: 'acme.recruitee.com' }, /host "acme.recruitee.com"/],
    ['the bare domain', { host: 'recruitee.com' }, /host "recruitee.com"/],
    ['the careers site (jobs.recruitee.com)', { host: 'jobs.recruitee.com' }, /host/],
    ['a host that only ends like the board host', { host: 'evil-aaff.recruitee.com' }, /host/],
    ['the board host with a port', { host: 'aaff.recruitee.com:8443' }, /host/],
    ['the board host in capitals', { host: 'AAFF.RECRUITEE.COM' }, /host/],
    ['the board host with a trailing dot', { host: 'aaff.recruitee.com.' }, /host/],
    ['the board host as a subdomain of another domain', { host: 'aaff.recruitee.com.evil.example' }, /host/],
    ['another top-level domain', { host: 'aaff.recruitee.co' }, /host/],
    ['an empty host', { host: '' }, /host/],
  ];

  test.each(CASES)('%s', async (_name, overrides, message) => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) }, board: overrides });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
    expect(r.permits.acquired).toEqual([]);
  });

  test.each(['a', 'aaff', 'a-b', 'a1', '1a', '9', 'a'.repeat(63), 'my-company-2', 'a--b'])('the slug %s is fine', (slug) => {
    expect(SLUG_PATTERN.test(slug)).toBe(true);
  });

  test('another slug goes into the host and nowhere else', async () => {
    const url = boardUrl('some-board');
    const r = rig({ routes: { [url]: text(fixture('synthetic-empty.json')) }, board: { slug: 'some-board' } });
    await r.poll();
    expect(requestsOf(r)).toEqual(['https://some-board.recruitee.com/api/offers/']);
  });

  test('the adapter says what it is', () => {
    const { adapter } = rig();
    expect(adapter.source).toBe('recruitee');
    expect(adapter.isDefinitiveNotFound).toBe(isDefinitiveNotFound);
    expect(recruiteeHost(SLUG)).toBe('aaff.recruitee.com');
    expect(typeof createRecruiteeAdapter).toBe('function');
  });
});

describe('D8a-3 through the adapter: only a 200 is a complete body (a 206 is never "the board")', () => {
  const header = { 'content-type': 'application/json; charset=utf-8', 'content-range': 'items 0-2/4' };
  const four = JSON.stringify(boardOf(offersOf(4)));

  test.each([
    ['206 Partial Content with a Content-Range and a valid 3-offer board', status(206, header, JSON.stringify(boardOf(offersOf(3))))],
    ['206 with the whole valid board and no Content-Range', status(206, { 'content-type': 'application/json' }, four)],
    ['203 Non-Authoritative with a valid board', status(203, { 'content-type': 'application/json' }, four)],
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
  test.each([
    ['a null member of locations', { locations: [null] }],
    ['locations: a string', { locations: 'Eindhoven' }],
    ['salary: a string', { salary: '5000' }],
    ['salary.min: a boolean', { salary: { min: true, max: '1', period: 'month', currency: 'EUR' } }],
  ])('%s is schema_changed (never an erased value)', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, override)])) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false });
  });

  // Decision 2 allows `locations: null` (it means no places and erases no text): the board stays healthy.
  test('locations: null is a healthy board with no places listed (decision 2)', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { locations: null }), recruiteeOffer(2)])) }, board: { lastJobCount: 2 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2, issues: [] });
    expect(parsed(result).postings[0].locationsRaw).toEqual([]);
  });

  // D8b-1 and D8c-8: an omitted description must never reach the commit (it would erase the stored one): the whole feed is schema_changed.
  test.each([
    ['both description sources absent', { description: undefined, requirements: undefined }],
    ['both description sources null', { description: null, requirements: null }],
    ['description absent and requirements null', { description: undefined, requirements: null }],
  ])('%s is schema_changed, not an erased description (no miss, no receipt)', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1), recruiteeOffer(2, override)])) }, board: { lastJobCount: 2 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringContaining('offers[1].description and offers[1].requirements') } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  test.each([
    ['description an empty string and no requirements key', { description: '', requirements: undefined }],
    ['description an empty string and requirements null', { description: '', requirements: null }],
    ['no description key and an empty requirements string', { description: undefined, requirements: '' }],
    ['both empty strings', { description: '', requirements: '' }],
  ])('%s is a confirmed empty description: healthy, the text is empty', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, override)])) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
    expect(parsed(result).postings[0].descriptionText).toBe('');
  });

  // D8c-3: text that is only NUL, lone surrogates or U+FFFD with nothing usable beside it is a feed fault, never an
  // erased description and never a stored U+FFFD.
  test.each([
    ['a surrogate-only description and requirements null', { description: '\ud800', requirements: null }],
    ['a NUL-only description and no requirements key', { description: '\u0000', requirements: undefined }],
    ['a U+FFFD-only description and an empty requirements string', { description: '<p>\uFFFD</p>', requirements: '' }],
    ['a blank description and surrogate-only requirements', { description: '<p> </p>', requirements: '\ud83d' }],
  ])('%s is schema_changed naming the path (no miss, no receipt)', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1), recruiteeOffer(2, override)])) }, board: { lastJobCount: 2 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringMatching(/^offers\[1\]\.(description|requirements) has text but none of it is usable/) } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  test.each([
    ['a surrogate-only description beside valid requirements: the requirements only', { description: '\ud800', requirements: '<p>R</p>' }, 'R'],
    ['identical description and requirements: once', { description: '<p>Same.</p>', requirements: '<p>Same.</p>' }, 'Same.'],
  ])('%s', async (_name, override, expected) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, override)])) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
    expect(parsed(result).postings[0].descriptionText).toBe(expected);
  });

  // D8c-4: a salary bound that is present but not a faithful number drops the WHOLE salary, and the board stays healthy.
  const TINY_SIX = `0.${'0'.repeat(323)}6`;
  const TINY_FOUR = `0.${'0'.repeat(323)}4`;
  test.each([
    ['min 9007199254740993 (past the safe integers)', { min: '9007199254740993', max: '9007199254740994' }],
    ['min a 16-digit string', { min: '1234567890123456', max: '5' }],
    ['min an exponent', { min: '1e5', max: '5000' }],
    ['max a decimal that underflows to 0', { min: '1', max: `0.${'0'.repeat(400)}1` }],
    ['min 6e-324 and max 4e-324 (both round to the same denormal, inverted)', { min: TINY_SIX, max: TINY_FOUR }],
    ['min 6e-324 with a valid max', { min: TINY_SIX, max: '5' }],
    ['max 6e-324 with a valid min', { min: '1', max: TINY_SIX }],
    ['min 4e-324 with a valid max', { min: TINY_FOUR, max: '5' }],
    ['max 4e-324 with a valid min', { min: '1', max: TINY_FOUR }],
    ['min a 400-zero decimal ending in 6', { min: `0.${'0'.repeat(400)}6`, max: '5' }],
    ['max a 400-zero decimal ending in 4', { min: '1', max: `0.${'0'.repeat(400)}4` }],
    ['min 0.001', { min: '0.001', max: '5' }],
    ['max 0.001', { min: '1', max: '0.001' }],
  ])('a salary with %s is null, not a half range (healthy)', async (_name, bounds) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { salary: { ...bounds, period: 'month', currency: 'EUR' } })])) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
    expect(parsed(result).postings[0].salary).toBeNull();
  });

  test.each([
    ['min 0.01', { min: '0.01', max: '5' }, { min: 0.01, max: 5 }],
    ['max 0.01', { min: '0.01', max: '0.01' }, { min: 0.01, max: 0.01 }],
    ['zero to zero', { min: 0, max: 0 }, { min: 0, max: 0 }],
    ['string zero', { min: '0', max: '0' }, { min: 0, max: 0 }],
  ])('a salary with %s stays a structured salary (healthy)', async (_name, bounds, expected) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { salary: { ...bounds, period: 'month', currency: 'EUR' } })])) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
    expect(parsed(result).postings[0].salary).toEqual({ ...expected, currency: 'EUR', period: 'month' });
  });

  test.each([
    ['min', '"min":"2655"', '"min":1e309'],
    ['max', '"max":"4140"', '"max":1e309'],
  ])('a raw body with JSON number 1e309 as salary %s parses to Infinity, makes salary null and keeps the board healthy', async (_bound, from, to) => {
    const raw = JSON.stringify(boardOf([recruiteeOffer(1)])).replace(from, to);
    expect(raw).toContain(to);
    const r = rig({ routes: { [BOARD_URL]: text(raw) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
    expect(parsed(result).postings[0].salary).toBeNull();
  });

  // Year 9999 is a valid feed date (schema) but lies more than one day ahead of the observation clock: the mapping shows no date (backlog 255 e).
  test.each<[string, string, boolean, Date | null]>([
    ['the epoch', '1970-01-01 00:00:00 UTC', true, new Date('1970-01-01T00:00:00.000Z')],
    ['the last second of year 9999', '9999-12-31 23:59:59 UTC', true, null],
    ['the first second of year 10000', '10000-01-01 00:00:00 UTC', false, null],
    ['before the epoch', '1969-12-31 23:59:59 UTC', false, null],
  ])('published_at %s', async (_name, publishedAt, healthy, posted) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { published_at: publishedAt })])) } });
    const { result, classification } = await r.poll();
    if (healthy) {
      expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
      expect(parsed(result).postings[0].postedAt).toEqual(posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'exact' });
    } else {
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    }
  });

  test.each([
    ['year 10000', '10000-01-01 00:00:00 UTC'],
    ['before the epoch', '1969-12-31 23:59:59 UTC'],
    ['an impossible date', '2027-02-30 09:00:00 UTC'],
    ['ISO form', '2027-01-31T09:00:00Z'],
  ])('close_at %s is NOT a schema failure: the board stays healthy and the offer is hidden (listed false, never counted)', async (_name, closeAt) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1), recruiteeOffer(2, { close_at: closeAt })])) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings.map((posting) => posting.listed)).toEqual([true, false]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
  });

  test('close_at in year 9999 is listed; it is a date, not an error', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([recruiteeOffer(1, { close_at: '9999-12-31 23:59:59 UTC' })])) } });
    const { result } = await r.poll();
    expect(parsed(result).postings[0].listed).toBe(true);
  });
});

describe('D8a-5: an unbounded title or location is never scanned', () => {
  test('a 1,000,000-character title fails the board as validation_failed / invalid_posting in well under a second, nothing healthy', async () => {
    const body = JSON.stringify(boardOf([recruiteeOffer(1), recruiteeOffer(2, { title: `A${'-'.repeat(1_000_000)}B` })]));
    const r = rig({ routes: { [BOARD_URL]: text(body) }, board: { lastJobCount: 2 } });
    const start = performance.now();
    const { classification } = await r.poll();
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed', applyMisses: false, receiptAdvance: false });
    expect(new Set(classification.issues.map((issue) => issue.code))).toEqual(new Set(['invalid_posting']));
  });

  test('a 32,000-character title of separators and 1,000,000-character primary and listed locations fail the board as validation_failed, each in well under a second', async () => {
    for (const override of [
      { title: `A${' - '.repeat(10_666)}B` },
      { location: `Berlin${' '.repeat(1_000_000)}` },
      { locations: [{ name: `Berlin${' '.repeat(1_000_000)}` }, { name: 'Breda' }] },
    ]) {
      const r = rig({ routes: { [BOARD_URL]: text(JSON.stringify(boardOf([recruiteeOffer(1, override)]))) } });
      const start = performance.now();
      const { result, classification } = await r.poll();
      expect(performance.now() - start).toBeLessThan(1_000);
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'parsed' } });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
    }
  });
});

describe('D8a-7: the 32 MiB cap is exact, streamed, and an abort during the body read is an abort', () => {
  const CAP = RECRUITEE_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  /**
   * A valid one-offer board of exactly `total` bytes, streamed lazily in 1 MiB chunks (nothing near 32 MiB is held at
   * once), then `trailing` more bytes in one last chunk. The trailing chunk matters for the cancel: a stream whose LAST
   * queued chunk is the one over the cap is already closed by the time the guard cancels it (a real network body is
   * cut in the middle of what the server still sends).
   */
  function streamOf(total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0): ReadableStream<Uint8Array> {
    const board = JSON.stringify(boardOf([recruiteeOffer(1, { description: '@@FILL@@' })]));
    const [head, tail] = board.split('@@FILL@@').map((part) => encoder.encode(part)) as [Uint8Array, Uint8Array];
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

  const streamingFetch = (total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0) => async () => new Response(streamOf(total, flags, trailing), { status: 200, headers: { 'content-type': 'application/json' } });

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
          stream.enqueue(encoder.encode('{"offers":[{"id":'));
          reachedBody();
          return new Promise<void>(() => undefined); // never another chunk: the read is pending until the abort
        },
      });
      return new Response(body, { status: 200, headers: { 'content-type': 'application/json' } });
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
