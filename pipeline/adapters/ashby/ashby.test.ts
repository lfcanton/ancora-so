// Row D8b: the Ashby adapter through the REAL guardedFetch, classifyFetch, validatePostings and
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
import { ASHBY_HOST, ASHBY_MAX_RESPONSE_BYTES, createAshbyAdapter, SLUG_PATTERN } from './adapter.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { ashbyJob, BOARD_URL, boardOf, boardRef, boardUrl, idOf, json, jobsOf, rig, text, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const realIds = (JSON.parse(fixture('real-board.json')) as { jobs: { id: string }[] }).jobs.map((job) => job.id);

const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });
const TEXT_PLAIN = { 'content-type': 'text/plain; charset=utf-8' };
/** What the capture of a missing board carries (docs/briefs/row-d8b-samples/not-found.headers.txt): the type and Ashby's own request id (D8b-3). */
const TEXT_404 = { ...TEXT_PLAIN, 'x-ashby-request-id': '01MAFFT62Q1HM72QGB3W9YF1VG' };
const REAL_404 = status(404, TEXT_404, fixture('real-board-404.txt'));

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 200)}`);
  return result.body;
}

const requestsOf = (r: Rig) => r.fetcher.calls;

describe('the real jobs, end to end through the real classifier', () => {
  test('6 jobs: ONE request, no detail, nothing unchanged, no total, healthy with count 6', async () => {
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
      expect(normalized.teamRaw).not.toBeNull();
      expect(normalized.departmentRaw).not.toBeNull();
      expect(normalized.workplaceRaw).not.toBeNull();
    }
  });

  test('the URL is the host, the slug and exactly `includeCompensation=true`; the request carries the accept header, the User-Agent and nothing else; no redirect is followed by fetch', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) } });
    await r.poll();
    expect(requestsOf(r)).toEqual(['https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true']);
    expect(new URL(requestsOf(r)[0]).search).toBe('?includeCompensation=true');
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('the request went through the robots gate and the permits of the one Ashby host, given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) }, robots });
    await r.poll();
    expect(robots.checked).toEqual([BOARD_URL]);
    expect(r.permits.acquired).toEqual([ASHBY_HOST]);
    expect(r.permits.released).toHaveLength(1);
  });

  test('a known map is ignored: Ashby has no change stamp, so every poll is a full body and nothing is "unchanged"', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) }, known: Object.fromEntries(realIds.map((id) => [id, 'whatever'])) });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged).toEqual([]);
    expect(body.postings).toHaveLength(6);
    expect(requestsOf(r)).toHaveLength(1);
  });

  test('the content cases validate as one healthy board: 13 jobs, 12 listed (one isListed false is returned but not counted)', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-content-cases.json')) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings).toHaveLength(13);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 12, issues: [] });
  });

  test('the salary cases validate as one healthy board (28 jobs, every structured salary passes the core schema)', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-salary-cases.json')) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 28, issues: [] });
  });

  test('an unlisted job is carried with listed false and is not part of the count the classifier sees', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1), ashbyJob(2, { isListed: false })])) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings.map((posting) => posting.listed)).toEqual([true, false]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('a board of only unlisted jobs is a board of count 0 (suspect against a stored count, healthy against none)', async () => {
    const routes = { [BOARD_URL]: json(boardOf([ashbyJob(1, { isListed: false })])) };
    expect((await rig({ routes }).poll()).classification).toMatchObject({ outcome: 'healthy', count: 0 });
    expect((await rig({ routes, board: { lastJobCount: 3 } }).poll()).classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero' });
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
    { name: 'the real board 404 (text/plain, "Not Found")', route: REAL_404, result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (HTML)', route: status(404, { 'content-type': 'text/html' }, fixture('synthetic-generic-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'the text "Not Found" with a JSON content type', route: status(404, { 'content-type': 'application/json' }, 'Not Found'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, TEXT_404, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with other text', route: status(404, TEXT_404, 'Nothing here'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with JSON', route: status(404, { 'content-type': 'application/json' }, '{"message":"nope"}'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 (never definitive here)', route: status(410, TEXT_404, 'Not Found'), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 502 (retried twice by guardedFetch, then reported)', route: status(502), result: { kind: 'http_error', status: 502 }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 without Retry-After (retried twice, then an ordinary server error)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 with Retry-After: 120 (not retried: the host is parked)', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120' }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120' }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: 'a 403', route: status(403), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'an HTML page served with a 200', route: text(fixture('synthetic-html-200.html'), { headers: { 'content-type': 'text/html' } }), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a truncated JSON body', route: text(fixture('synthetic-truncated.json')), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an empty 200', route: text(''), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'the plain text "Not Found" under a 200', route: text('Not Found', { headers: { 'content-type': 'text/plain' } }), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    ...[
      'synthetic-schema-array-root.json',
      'synthetic-schema-jobs-null.json',
      'synthetic-schema-error-object-200.json',
      'synthetic-schema-job-without-id.json',
      'synthetic-schema-published-at-no-offset.json',
      'synthetic-schema-published-at-invalid-date.json',
      'synthetic-schema-is-listed-string.json',
      'synthetic-schema-duplicate-id.json',
      'synthetic-schema-summary-components-not-array.json',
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
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-schema-is-listed-string.json')) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'jobs[0].isListed is not a boolean' } });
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

  test('a job the validator refuses (a URL that is not a URL) fails the whole board, as D2 decided', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, { jobUrl: 'not a url' })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a team of 501 characters fails validation (the column is 500), it is never silently cut', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, { team: 't'.repeat(501) })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a salary summary of 501 characters fails validation too (the feed text is never cut)', async () => {
    const compensation = { scrapeableCompensationSalarySummary: 's'.repeat(501), summaryComponents: [] };
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, { compensation })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('more than 100 places on one job fails validation (the core cap on locations), the whole board with it', async () => {
    const secondaryLocations = Array.from({ length: 101 }, (_, i) => ({ location: `Place ${i}` }));
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, { secondaryLocations })])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });
});

describe('the 404 is definitive only for the board URL and a complete body (the Greenhouse D7b-1 and Lever D8a rigor, on a weaker proof)', () => {
  const realBody = fixture('real-board-404.txt');

  test('a same-host redirect to ANOTHER board\'s URL and its 404 is not definitive (the answer is not for the URL we asked)', async () => {
    const other = boardUrl('other');
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: other }), [other]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, other]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a redirect to another query of the same board URL is not definitive either', async () => {
    const moved = `${BOARD_URL}&x=1`;
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: moved }), [moved]: REAL_404 } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('a redirect that comes back to the board URL itself and ends in the captured 404 is definitive (the final URL is the one we asked for)', async () => {
    const hop = `${BOARD_URL}&x=1`;
    const r = rig({ routes: { [BOARD_URL]: [status(301, { location: hop }), REAL_404], [hop]: status(301, { location: BOARD_URL }) } });
    const { result } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, hop, BOARD_URL]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
  });

  test.each([
    ['"Not Found" and then 300 more characters of text', `${realBody}${' '.repeat(10)}${'x'.repeat(300)}`],
    ['"Not Found" padded with white space past the 200-character cap', `${realBody}${' '.repeat(300)}`],
    ['"Not Found" followed by a space and trailing text inside the cap', `${realBody} trailing`],
    ['"Not Found" twice', `${realBody}${realBody}`],
    ['a 2,000-character body that starts with the text', `${realBody}${'y'.repeat(2_000)}`],
  ])('a 404 whose body is %s is NOT definitive', async (_name, body) => {
    const r = rig({ routes: { [BOARD_URL]: status(404, TEXT_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a body of exactly the probe cap (the text and white space up to 200 characters) is still definitive (the boundary)', async () => {
    const body = realBody.padEnd(200, ' ');
    expect(body).toHaveLength(200);
    const r = rig({ routes: { [BOARD_URL]: status(404, TEXT_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  test('one character past the probe cap is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, TEXT_404, realBody.padEnd(201, ' ')) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  // D8b-3: the body is not enough; Ashby's own `x-ashby-request-id` says Ashby answered (a proxy's 404 does not carry it).
  test.each([
    ['no origin header (a proxy answering the exact URL with the same text)', TEXT_PLAIN],
    ['an empty origin header', { ...TEXT_PLAIN, 'x-ashby-request-id': '' }],
    ['another vendor\'s request id header', { ...TEXT_PLAIN, 'x-request-id': 'abc', server: 'cloudflare' }],
  ])('a 404 with the real type and body but %s is NOT definitive (it never counts toward gone)', async (_name, headers) => {
    const r = rig({ routes: { [BOARD_URL]: status(404, headers, realBody) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('the captured 404 headers (type and request id) with the real body are definitive: the evidence is the header plus the body', async () => {
    const r = rig({ routes: { [BOARD_URL]: REAL_404 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  // Backlog 206 for Ashby: `Response.text()` strips a leading UTF-8 BOM, so the body is decoded from the raw bytes.
  test('a body with a leading BOM is NOT definitive even with every header right (the raw bytes are checked, not Response.text())', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, TEXT_404, `\uFEFF${realBody}`) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('the adapter\'s exported isDefinitiveNotFound without headers answers false: nothing proves who answered', () => {
    expect(isDefinitiveNotFound({ status: 404, contentType: 'text/plain; charset=utf-8', bodyText: realBody })).toBe(false);
  });

  test('a 410 with the real body is never definitive, even from the board URL', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(410, TEXT_404, realBody) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 410, definitiveNotFound: false });
  });

  test('the media type is compared as a token: text/html with a text/plain profile parameter is not definitive', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, { 'content-type': 'text/html; profile=text/plain' }, realBody) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });
});

describe('429 and 503 with Retry-After: the host is parked and the board honours the header', () => {
  test('Retry-After: 120 parks the host for 120 s, and the board waits the larger of the ladder step and the header', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(429, { 'retry-after': '120' }) } });
    const { classification } = await r.poll();
    expect(r.permits.parked).toEqual([{ host: ASHBY_HOST, until: new Date(r.clock.now().getTime() + 120_000) }]);
    expect(classification.parkHost).toEqual({ host: ASHBY_HOST, until: new Date(r.clock.now().getTime() + 120_000) });
    expect(classification.retry).toMatchObject({ kind: 'retry_after' });
    expect((classification.retry as { afterMs: number }).afterMs).toBeGreaterThanOrEqual(120_000);
  });

  test('a 429 without a header parks the host for the floor', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(429) } });
    await r.poll();
    expect(r.permits.parked).toEqual([{ host: ASHBY_HOST, until: new Date(r.clock.now().getTime() + DEFAULT_POLICY.minRateLimitWaitMs) }]);
  });
});

describe('the response cap (decision 5): a 5 to 6 MB board is read, a 33 MiB one is a failure', () => {
  /** A board of `count` real-shaped jobs with a plain description of `chars` characters and an HTML twin of half that. */
  const big = (count: number, chars: number): string => JSON.stringify(boardOf(jobsOf(count, (n) => ({ descriptionPlain: `${n} `.padEnd(chars, 'x'), descriptionHtml: `<p>${'h'.repeat(Math.floor(chars / 2))}</p>` }))));

  test('the cap is 32 MiB, six times the etiquette default, and far above the captured 3.3 MB board', () => {
    expect(ASHBY_MAX_RESPONSE_BYTES).toBe(32 * 1024 * 1024);
    expect(ASHBY_MAX_RESPONSE_BYTES).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(makeEtiquettePolicy().maxResponseBytes).toBe(5 * 1024 * 1024);
  });

  test('a generated 5.6 MB board of 300 jobs passes (it would be body_too_large under the default 5 MiB cap)', async () => {
    const body = big(300, 12_000);
    expect(Buffer.byteLength(body)).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(Buffer.byteLength(body)).toBeLessThan(6_000_000);
    const r = rig({ routes: { [BOARD_URL]: text(body) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings).toHaveLength(300);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 300 });
    // The description is cut for memory, never for validity.
    for (const posting of parsed(result).postings) expect(posting.descriptionText.length).toBeLessThanOrEqual(100_000);
  });

  test('a generated 33 MiB board is body_too_large with the cap as its limit, class failed', async () => {
    const body = big(1_150, 20_500);
    expect(Buffer.byteLength(body)).toBeGreaterThan(33 * 1024 * 1024);
    const r = rig({ routes: { [BOARD_URL]: text(body) } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: ASHBY_MAX_RESPONSE_BYTES });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });

  test('the raised cap applies to the request only because the adapter passes it: a 404 body of 6 MB is not read as a probe', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, TEXT_404, `Not Found${' '.repeat(6_000_000)}`) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });
});

describe('a board of many jobs is one request', () => {
  test('1,000 jobs: exactly 1 request, all validate, healthy with count 1000', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf(jobsOf(1_000))) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(1);
    expect(parsed(result).postings).toHaveLength(1_000);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1_000, issues: [] });
  });

  test('the same job under a new id is a different posting (AC-P1): ids are the identity, nothing else', async () => {
    const reposted = [ashbyJob(1), ashbyJob(2, { title: 'Role 1' })];
    const r = rig({ routes: { [BOARD_URL]: json(boardOf(reposted)) } });
    const body = parsed((await r.poll()).result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([idOf(1), idOf(2)]);
  });

  test('180 real titles and places (the captured board) validate as one healthy board', async () => {
    const titles = JSON.parse(fixture('real-titles.json')) as { title: string; location: string; secondary: string[] }[];
    expect(titles).toHaveLength(180);
    const jobs = titles.map((row, i) => ashbyJob(i + 1, { title: row.title, location: row.location, secondaryLocations: row.secondary.map((location) => ({ location })) }));
    const r = rig({ routes: { [BOARD_URL]: json(boardOf(jobs)) } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 180, issues: [] });
    expect(validatePostings(parsed(result).postings, { source: 'ashby' }, []).ok).toBe(true);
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

  test('a robots gate is asked about the very URL requested, query included', async () => {
    const asked: string[] = [];
    const robots: RobotsGate = { async check(url) { asked.push(url); return { kind: 'allowed' }; } };
    const r = rig({ routes, robots });
    await r.poll();
    expect(asked).toEqual([BOARD_URL]);
  });

  test('a cross-host redirect is not followed: unexpected_status, one request', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: 'https://evil.example/posting-api/job-board/ramp?includeCompensation=true' }) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 302, definitiveNotFound: false });
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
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
    const parkedCtx = { ...r.ctx, permits: { acquire: async () => { throw new HostParkedError(ASHBY_HOST, until); }, park: async () => undefined } };
    const result = await r.adapter.fetchBoard(r.board, parkedCtx);
    expect(result).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    expect(requestsOf(r)).toEqual([]);
  });

  test('a same-host https redirect is followed by guardedFetch (the adapter does nothing special)', async () => {
    const moved = `${BOARD_URL}&x=1`;
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: moved }), [moved]: text(fixture('synthetic-empty.json')) } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, moved]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });
});

describe('preconditions throw (a programmer or data error, never a board failure)', () => {
  const CASES: ReadonlyArray<readonly [string, Parameters<typeof boardRef>[0], RegExp]> = [
    ['the wrong ats', { ats: 'lever' }, /ats "lever"/],
    ['the job-site host (jobs.ashbyhq.com), which is not the API', { host: 'jobs.ashbyhq.com' }, /host "jobs.ashbyhq.com"/],
    ['a host that only ends like the API host', { host: 'evil-api.ashbyhq.com' }, /host/],
    ['the API host with a port', { host: 'api.ashbyhq.com:8443' }, /host/],
    ['an uppercase host', { host: 'API.ASHBYHQ.COM' }, /host/],
    ['a slug with a slash', { slug: 'a/b' }, /slug/],
    ['a slug of ".."', { slug: '..' }, /slug/],
    ['an empty slug', { slug: '' }, /slug/],
    ['a slug with a question mark', { slug: 'a?b' }, /slug/],
    ['a slug with a query smuggled in', { slug: 'a&includeCompensation=false' }, /slug/],
    ['a slug with a space', { slug: 'a b' }, /slug/],
    ['a slug with a percent escape', { slug: 'a%2Fb' }, /slug/],
    ['a slug with a dot (unverified live)', { slug: 'a.b' }, /slug/],
    ['a slug of 101 characters', { slug: 'a'.repeat(101) }, /slug/],
  ];

  test.each(CASES)('%s', async (_name, overrides, message) => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-board.json')) }, board: overrides });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
  });

  test.each(['a', 'A-b_9', 'a'.repeat(100), 'ramp'])('the slug %s is fine', (slug) => {
    expect(SLUG_PATTERN.test(slug)).toBe(true);
  });

  test('another slug goes into the path and nowhere else', async () => {
    const url = boardUrl('some-board');
    const r = rig({ routes: { [url]: text(fixture('synthetic-empty.json')) }, board: { slug: 'some-board' } });
    await r.poll();
    expect(requestsOf(r)).toEqual(['https://api.ashbyhq.com/posting-api/job-board/some-board?includeCompensation=true']);
  });

  test('the adapter says what it is', () => {
    const { adapter } = rig();
    expect(adapter.source).toBe('ashby');
    expect(adapter.isDefinitiveNotFound).toBe(isDefinitiveNotFound);
    expect(ASHBY_HOST).toBe('api.ashbyhq.com');
    expect(typeof createAshbyAdapter).toBe('function');
  });
});

describe('D8a-3 through the adapter: only a 200 is a complete body (a 206 is never "the board")', () => {
  const header = { 'content-type': 'application/json; charset=utf-8', 'content-range': 'items 0-2/4' };
  const four = JSON.stringify(boardOf(jobsOf(4)));

  test.each([
    ['206 Partial Content with a Content-Range and a valid 3-job board', status(206, header, JSON.stringify(boardOf(jobsOf(3))))],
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

describe('D8a-2 and D8a-4 through the whole adapter', () => {
  test.each([
    ['a null secondary location', { secondaryLocations: [null] }],
    ['summaryComponents: null', { compensation: { scrapeableCompensationSalarySummary: '$1', summaryComponents: null } }],
    ['compensationTiers: null', { compensation: { scrapeableCompensationSalarySummary: '$1', compensationTiers: null } }],
    ['a tier that is null', { compensation: { scrapeableCompensationSalarySummary: '$1', compensationTiers: [null] } }],
  ])('%s is schema_changed (never an erased list)', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, override)])) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false });
  });

  // D8b-4: `secondaryLocations: null` only means no secondary places (the brief's decision 2); the board stays healthy.
  test('secondaryLocations: null is a healthy board with no secondary places (D8b-4)', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, { secondaryLocations: null }), ashbyJob(2)])) }, board: { lastJobCount: 2 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2, issues: [] });
    expect(parsed(result).postings[0].locationsRaw).toEqual([]);
  });

  // D8b-1: an omitted description must never reach the commit (it would erase the stored one): the whole feed is schema_changed.
  test.each([
    ['both description keys absent', { descriptionPlain: undefined, descriptionHtml: undefined }],
    ['both description keys null', { descriptionPlain: null, descriptionHtml: null }],
    ['plain absent and HTML null', { descriptionPlain: undefined, descriptionHtml: null }],
  ])('%s is schema_changed, not an erased description (no miss, no receipt)', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1), ashbyJob(2, override)])) }, board: { lastJobCount: 2 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringContaining('jobs[1].descriptionPlain and jobs[1].descriptionHtml') } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  test.each([
    ['both description keys empty strings', { descriptionPlain: '', descriptionHtml: '' }],
    ['an empty plain text and no HTML key', { descriptionPlain: '', descriptionHtml: undefined }],
    ['no plain key and an empty HTML', { descriptionPlain: undefined, descriptionHtml: '' }],
  ])('%s is a confirmed empty description: healthy, the text is empty', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, override)])) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
    expect(parsed(result).postings[0].descriptionText).toBe('');
  });

  // Year 9999 is a valid feed date (schema) but lies more than one day ahead of the observation clock: the mapping shows no date (backlog 255 e).
  test.each<[string, string, boolean, Date | null]>([
    ['the epoch', '1970-01-01T00:00:00.000+00:00', true, new Date('1970-01-01T00:00:00.000Z')],
    ['the last millisecond of year 9999', '9999-12-31T23:59:59.999+00:00', true, null],
    ['the first millisecond of year 10000', '10000-01-01T00:00:00.000+00:00', false, null],
    ['the first millisecond of year 10000 reached through an offset', '9999-12-31T23:59:59.999-00:01', false, null],
    ['before the epoch', '1969-12-31T23:59:59.999+00:00', false, null],
  ])('publishedAt %s', async (_name, publishedAt, healthy, posted) => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf([ashbyJob(1, { publishedAt })])) } });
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
    const body = JSON.stringify(boardOf([ashbyJob(1), ashbyJob(2, { title: `A${'-'.repeat(1_000_000)}B` })]));
    const r = rig({ routes: { [BOARD_URL]: text(body) }, board: { lastJobCount: 2 } });
    const start = performance.now();
    const { classification } = await r.poll();
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed', applyMisses: false, receiptAdvance: false });
    expect(new Set(classification.issues.map((issue) => issue.code))).toEqual(new Set(['invalid_posting']));
  });

  test('a 32,000-character title of separators and 1,000,000-character primary and secondary locations fail the board as validation_failed, each in well under a second', async () => {
    for (const override of [
      { title: `A${' - '.repeat(10_666)}B` },
      { location: `Berlin${' '.repeat(1_000_000)}` },
      { secondaryLocations: [{ location: `Berlin${' '.repeat(1_000_000)}` }] },
    ]) {
      const r = rig({ routes: { [BOARD_URL]: text(JSON.stringify(boardOf([ashbyJob(1, override)]))) } });
      const start = performance.now();
      const { result, classification } = await r.poll();
      expect(performance.now() - start).toBeLessThan(1_000);
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'parsed' } });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
    }
  });
});

describe('D8a-7: the 32 MiB cap is exact, streamed, and an abort during the body read is an abort', () => {
  const CAP = ASHBY_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  /**
   * A valid one-job board of exactly `total` bytes, streamed lazily in 1 MiB chunks (nothing near 32 MiB is held at
   * once), then `trailing` more bytes in one last chunk. The trailing chunk matters for the cancel: a stream whose LAST
   * queued chunk is the one over the cap is already closed by the time the guard cancels it (a real network body is
   * cut in the middle of what the server still sends).
   */
  function streamOf(total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0): ReadableStream<Uint8Array> {
    const board = JSON.stringify(boardOf([ashbyJob(1, { descriptionPlain: '@@FILL@@' })]));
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
          stream.enqueue(encoder.encode('{"jobs":[{"id":'));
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
