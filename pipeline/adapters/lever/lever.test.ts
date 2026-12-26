// Row D8a: the Lever adapter through the REAL guardedFetch, classifyFetch, validatePostings and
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
import { createLeverAdapter, LEVER_EU_HOST, LEVER_HOST, LEVER_HOSTS, LEVER_MAX_RESPONSE_BYTES, SLUG_PATTERN } from './adapter.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { BOARD_URL, boardOf, boardRef, boardUrl, EU_BOARD_URL, idOf, json, leverPosting, rig, text, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const realIds = (JSON.parse(fixture('real-postings.json')) as { id: string }[]).map((posting) => posting.id);

const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });
const JSON_404 = { 'content-type': 'application/json' };

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 200)}`);
  return result.body;
}

const requestsOf = (r: Rig) => r.fetcher.calls;

describe('the real postings, end to end through the real classifier', () => {
  test('4 postings: ONE request, no detail, nothing unchanged, no total, healthy with count 4', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-postings.json')) } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(realIds);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 0, succeeded: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 4, receiptAdvance: true, applyMisses: true });
    for (const posting of body.postings) {
      const normalized = normalizePosting(posting);
      expect(normalized.atsRevision).toBeNull();
      expect(normalized.descHash).not.toBeNull();
      expect(normalized.teamRaw).not.toBeNull();
    }
  });

  test('the URL is the host, the slug and exactly `mode=json`; the request carries the accept header, the User-Agent and nothing else; no redirect is followed by fetch', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-postings.json')) } });
    await r.poll();
    expect(requestsOf(r)).toEqual(['https://api.lever.co/v0/postings/palantir?mode=json']);
    expect(new URL(requestsOf(r)[0]).search).toBe('?mode=json');
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('the request went through the robots gate and the permits of the one Lever host, given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-postings.json')) }, robots });
    await r.poll();
    expect(robots.checked).toEqual([BOARD_URL]);
    expect(r.permits.acquired).toEqual([LEVER_HOST]);
    expect(r.permits.released).toHaveLength(1);
  });

  test('a known map is ignored: Lever has no change stamp, so every poll is a full body and nothing is "unchanged"', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-postings.json')) }, known: Object.fromEntries(realIds.map((id) => [id, 'whatever'])) });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged).toEqual([]);
    expect(body.postings).toHaveLength(4);
    expect(requestsOf(r)).toHaveLength(1);
  });

  test('the EU host: the same shape, the same one request, the URL on api.eu.lever.co', async () => {
    const r = rig({ routes: { [EU_BOARD_URL]: text(fixture('real-postings.json')) }, board: { host: LEVER_EU_HOST } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual(['https://api.eu.lever.co/v0/postings/palantir?mode=json']);
    expect(parsed(result).postings).toHaveLength(4);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 4 });
    expect(r.permits.acquired).toEqual([LEVER_EU_HOST]);
  });

  test('the content cases validate as one healthy board (9 postings, every text rule)', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-content-cases.json')) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 9, issues: [] });
  });
});

describe('the board failures (one fixture each): the result and the classification, on both hosts', () => {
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
    { name: 'the real board 404', route: status(404, { 'content-type': 'application/json; charset=utf-8' }, fixture('real-board-404.json')), result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (HTML)', route: status(404, { 'content-type': 'text/html' }, fixture('synthetic-generic-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, JSON_404, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with other JSON', route: status(404, JSON_404, '{"message":"nope"}'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 (never definitive here)', route: status(410, JSON_404, fixture('real-board-404.json')), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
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
    ...[
      'synthetic-schema-object-root.json',
      'synthetic-schema-ok-false-200.json',
      'synthetic-schema-posting-without-id.json',
      'synthetic-schema-created-at-string.json',
      'synthetic-schema-created-at-float.json',
      'synthetic-schema-duplicate-id.json',
      'synthetic-schema-lists-not-array.json',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: text(fixture(file)), result: { kind: 'ok', status: 200, body: { kind: 'schema_changed' } as never }, outcome: 'failed', reason: 'schema_changed' })),
  ];

  const HOSTS = [
    ['api.lever.co', BOARD_URL],
    ['api.eu.lever.co', EU_BOARD_URL],
  ] as const;

  describe.each(HOSTS)('on %s', (host, url) => {
    test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
      const r = rig({ routes: { [url]: route }, board: { host } });
      const { result, classification } = await r.poll();
      expect(result).toMatchObject(expected);
      expect(classification).toMatchObject({ outcome, reason });
      expect(classification.notFoundCountsTowardGone).toBe(gone === true);
      expect(requestsOf(r)).toHaveLength(requests ?? 1);
    });
  });

  test('the schema message names a path and no value', async () => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('synthetic-schema-created-at-string.json')) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'postings[0].createdAt is not a non-negative integer' } });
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

  test('a posting the validator refuses (a URL that is not a URL) fails the whole board, as D2 decided', async () => {
    const r = rig({ routes: { [BOARD_URL]: json([leverPosting(1, { hostedUrl: 'not a url' })]) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a team of 501 characters fails validation (the column is 500), it is never silently cut', async () => {
    const r = rig({ routes: { [BOARD_URL]: json([leverPosting(1, { categories: { team: 't'.repeat(501), location: 'Berlin' } })]) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });
});

describe('the 404 is definitive only for the board URL and a complete body (the Greenhouse D7b-1 rigor)', () => {
  const realBody = fixture('real-board-404.json');

  test('a same-host redirect to ANOTHER board\'s URL and its 404 is not definitive (the answer is not for the URL we asked)', async () => {
    const other = boardUrl(LEVER_HOST, 'other');
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: other }), [other]: status(404, JSON_404, realBody) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, other]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a redirect to another path of the same board URL (a different query) is not definitive either', async () => {
    const moved = `${BOARD_URL}&x=1`;
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: moved }), [moved]: status(404, JSON_404, realBody) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('a redirect that comes back to the board URL itself and ends in the captured 404 is definitive (the final URL is the one we asked for)', async () => {
    const hop = `${BOARD_URL}&x=1`;
    const r = rig({ routes: { [BOARD_URL]: [status(301, { location: hop }), status(404, JSON_404, realBody)], [hop]: status(301, { location: BOARD_URL }) } });
    const { result } = await r.poll();
    expect(requestsOf(r)).toEqual([BOARD_URL, hop, BOARD_URL]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
  });

  /** The captured JSON padded with spaces to exactly `length` characters. */
  const padded = (length: number): string => realBody.trimEnd() + ' '.repeat(length - realBody.trimEnd().length);

  test.each([
    ['the captured JSON, then white space past the 2,000-character probe cap and trailing text', padded(2_000) + '\n'.repeat(100) + 'trailing text'],
    ['the captured JSON padded so that it is longer than the cap (valid JSON, but not read whole)', padded(2_001)],
    ['the captured JSON followed by 3,000 characters of white space', padded(3_000)],
    ['the captured JSON, a space, and trailing text inside the cap', realBody.trimEnd() + ' trailing text'],
    ['the captured JSON twice', realBody.trimEnd() + realBody.trimEnd()],
  ])('a 404 whose body is %s is NOT definitive', async (_name, body) => {
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a body of exactly the probe cap that is the whole JSON is still definitive (the boundary)', async () => {
    const body = padded(2_000);
    expect(body).toHaveLength(2_000);
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  test('a 410 with the real body is never definitive, even from the board URL', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(410, JSON_404, realBody) } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 410, definitiveNotFound: false });
  });
});

describe('429 and 503 with Retry-After: the host is parked and the board honours the header', () => {
  test('Retry-After: 120 parks the host for 120 s, and the board waits the larger of the ladder step and the header', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(429, { 'retry-after': '120' }) } });
    const { classification } = await r.poll();
    expect(r.permits.parked).toEqual([{ host: LEVER_HOST, until: new Date(r.clock.now().getTime() + 120_000) }]);
    expect(classification.parkHost).toEqual({ host: LEVER_HOST, until: new Date(r.clock.now().getTime() + 120_000) });
    expect(classification.retry).toMatchObject({ kind: 'retry_after' });
    expect((classification.retry as { afterMs: number }).afterMs).toBeGreaterThanOrEqual(120_000);
  });

  test('a 429 without a header parks the host for the floor', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(429) } });
    await r.poll();
    expect(r.permits.parked).toEqual([{ host: LEVER_HOST, until: new Date(r.clock.now().getTime() + DEFAULT_POLICY.minRateLimitWaitMs) }]);
  });

  test('the EU host parks the EU host, not the global one', async () => {
    const r = rig({ routes: { [EU_BOARD_URL]: status(429, { 'retry-after': '60' }) }, board: { host: LEVER_EU_HOST } });
    await r.poll();
    expect(r.permits.parked.map((park) => park.host)).toEqual([LEVER_EU_HOST]);
  });
});

describe('the response cap (decision 5): a 6.2 MB board is read, a 33 MiB one is a failure', () => {
  /** A bare array of `count` real-shaped postings whose plain description is `chars` characters. */
  const big = (count: number, chars: number): string => JSON.stringify(boardOf(count, (n) => ({ descriptionPlain: `${n} `.padEnd(chars, 'x'), description: '' })));

  test('the cap is 32 MiB, six times the etiquette default, and above the captured 6.2 MB board', () => {
    expect(LEVER_MAX_RESPONSE_BYTES).toBe(32 * 1024 * 1024);
    expect(LEVER_MAX_RESPONSE_BYTES).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    expect(makeEtiquettePolicy().maxResponseBytes).toBe(5 * 1024 * 1024);
  });

  test('a generated 6.2 MB board of 315 postings passes (it would be body_too_large under the default 5 MiB cap)', async () => {
    const body = big(315, 19_400);
    expect(Buffer.byteLength(body)).toBeGreaterThan(6_000_000);
    expect(Buffer.byteLength(body)).toBeLessThan(6_600_000);
    expect(Buffer.byteLength(body)).toBeGreaterThan(makeEtiquettePolicy().maxResponseBytes);
    const r = rig({ routes: { [BOARD_URL]: text(body) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings).toHaveLength(315);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 315 });
    // The description is cut for memory, never for validity.
    for (const posting of parsed(result).postings) expect(posting.descriptionText.length).toBeLessThanOrEqual(100_000);
  });

  test('a generated 33 MiB board is body_too_large with the cap as its limit, class failed', async () => {
    const body = big(1_700, 20_500);
    expect(Buffer.byteLength(body)).toBeGreaterThan(33 * 1024 * 1024);
    const r = rig({ routes: { [BOARD_URL]: text(body) } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: LEVER_MAX_RESPONSE_BYTES });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });

  test('the raised cap applies to the request only because the adapter passes it: a 404 body of 6 MB is not read as a probe', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(404, JSON_404, `{"ok":false,"error":"Document not found"}${' '.repeat(6_000_000)}`) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });
});

describe('a board of many postings is one request', () => {
  test('1,000 postings: exactly 1 request, all validate, healthy with count 1000', async () => {
    const r = rig({ routes: { [BOARD_URL]: json(boardOf(1_000)) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(1);
    expect(parsed(result).postings).toHaveLength(1_000);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1_000, issues: [] });
  });

  test('the same posting under a new id is a different posting (AC-P1): ids are the identity, nothing else', async () => {
    const reposted = [leverPosting(1), leverPosting(2, { text: 'Role 1' })];
    const r = rig({ routes: { [BOARD_URL]: json(reposted) } });
    const body = parsed((await r.poll()).result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([idOf(1), idOf(2)]);
  });

  test('315 real titles and locations (the captured board) validate as one healthy board', async () => {
    const titles = JSON.parse(fixture('real-titles.json')) as { text: string; location: string; all: string[] }[];
    expect(titles).toHaveLength(315);
    const postings = titles.map((row, i) => leverPosting(i + 1, { text: row.text, categories: { location: row.location, team: 'T', commitment: 'Full-time', allLocations: row.all } }));
    const r = rig({ routes: { [BOARD_URL]: json(postings) } });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 315, issues: [] });
    expect(validatePostings(parsed(result).postings, { source: 'lever' }, []).ok).toBe(true);
  });
});

describe('abort, robots, hosts and transport', () => {
  const routes = { [BOARD_URL]: text(fixture('real-postings.json')) };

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
    const r = rig({ routes: { [BOARD_URL]: status(302, { location: 'https://evil.example/v0/postings/palantir?mode=json' }) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 302, definitiveNotFound: false });
    expect(requestsOf(r)).toEqual([BOARD_URL]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
  });

  test('a redirect from the global host to the EU host is a cross-host redirect: not followed', async () => {
    const r = rig({ routes: { [BOARD_URL]: status(301, { location: EU_BOARD_URL }), [EU_BOARD_URL]: text(fixture('real-postings.json')) } });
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
    const parkedCtx = { ...r.ctx, permits: { acquire: async () => { throw new HostParkedError(LEVER_HOST, until); }, park: async () => undefined } };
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
    ['the wrong ats', { ats: 'greenhouse' }, /ats "greenhouse"/],
    ['the job-site host (jobs.lever.co), which is not the API', { host: 'jobs.lever.co' }, /host "jobs.lever.co"/],
    ['a host that only ends like the API host', { host: 'evil-api.lever.co' }, /host/],
    ['the EU host with a port', { host: 'api.eu.lever.co:8443' }, /host/],
    ['an uppercase host', { host: 'API.LEVER.CO' }, /host/],
    ['a slug with a slash', { slug: 'a/b' }, /slug/],
    ['a slug of ".."', { slug: '..' }, /slug/],
    ['an empty slug', { slug: '' }, /slug/],
    ['a slug with a question mark', { slug: 'a?b' }, /slug/],
    ['a slug with a query smuggled in', { slug: 'a&mode=x' }, /slug/],
    ['a slug with a space', { slug: 'a b' }, /slug/],
    ['a slug with a percent escape', { slug: 'a%2Fb' }, /slug/],
    ['a slug with a dot', { slug: 'a.b' }, /slug/],
    ['a slug of 101 characters', { slug: 'a'.repeat(101) }, /slug/],
  ];

  test.each(CASES)('%s', async (_name, overrides, message) => {
    const r = rig({ routes: { [BOARD_URL]: text(fixture('real-postings.json')) }, board: overrides });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
  });

  test.each(['a', 'A-b_9', 'a'.repeat(100), 'palantir'])('the slug %s is fine', (slug) => {
    expect(SLUG_PATTERN.test(slug)).toBe(true);
  });

  test('the two hosts are exactly the global and the EU API', () => {
    expect([...LEVER_HOSTS]).toEqual(['api.lever.co', 'api.eu.lever.co']);
  });

  test('the adapter says what it is', () => {
    const { adapter } = rig();
    expect(adapter.source).toBe('lever');
    expect(adapter.isDefinitiveNotFound).toBe(isDefinitiveNotFound);
    expect(typeof createLeverAdapter).toBe('function');
  });
});

describe('D8a-3: only a 200 is a complete body (a 206 is never "the board")', () => {
  const header = { 'content-type': 'application/json; charset=utf-8', 'content-range': 'items 0-2/4' };

  test.each([
    ['206 Partial Content with a Content-Range and a valid 3-posting array', status(206, header, JSON.stringify(boardOf(3)))],
    ['206 with the whole valid array and no Content-Range', status(206, { 'content-type': 'application/json' }, JSON.stringify(boardOf(4)))],
    ['203 Non-Authoritative with a valid array', status(203, { 'content-type': 'application/json' }, JSON.stringify(boardOf(4)))],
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
    ['lists: null', { lists: null }],
    ['allLocations: null', { categories: { location: 'Berlin', allLocations: null } }],
    ['a null list text', { lists: [{ text: null, content: '<li>a</li>' }] }],
  ])('%s is schema_changed (never an erased description)', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json([leverPosting(1, override)]) }, board: { lastJobCount: 1 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false });
  });

  // D8b-1: Lever always sends the description parts; a posting with none of them as a string and no list is a feed fault (the
  // commit would overwrite the stored description with ''), never an erased description.
  const NO_TEXT = { description: undefined, descriptionPlain: undefined, opening: undefined, openingPlain: undefined, additional: undefined, additionalPlain: undefined, descriptionBody: undefined, descriptionBodyPlain: undefined };
  test.each([
    ['no description part and no lists', { ...NO_TEXT, lists: undefined }],
    ['every description part null and empty lists', { ...NO_TEXT, description: null, descriptionPlain: null, additional: null, additionalPlain: null, lists: [] }],
    ['no description part and a list with neither text nor content', { ...NO_TEXT, lists: [{}] }],
  ])('%s is schema_changed, not an erased description (no miss, no receipt)', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json([leverPosting(1), leverPosting(2, override)]) }, board: { lastJobCount: 2 } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringContaining('postings[1] has no description') } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  test.each([
    ['every part an explicit empty string and no lists', { ...NO_TEXT, description: '', descriptionPlain: '', additional: '', additionalPlain: '', lists: [] }],
    ['no part but a list heading', { ...NO_TEXT, lists: [{ text: 'Requirements' }] }],
  ])('%s is a confirmed description: healthy', async (_name, override) => {
    const r = rig({ routes: { [BOARD_URL]: json([leverPosting(1, override)]) }, board: { lastJobCount: 1 } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1, issues: [] });
  });

  // Year 9999 is a valid feed date (schema) but lies more than one day ahead of the observation clock: the mapping shows no date (backlog 255 e).
  test.each<[string, number, boolean, Date | null]>([
    ['epoch 0', 0, true, new Date(0)],
    ['the last millisecond of year 9999', 253_402_300_799_999, true, null],
    ['the first millisecond of year 10000', 253_402_300_800_000, false, null],
    ['the largest JavaScript date', 8_640_000_000_000_000, false, null],
  ])('createdAt %s', async (_name, createdAt, healthy, posted) => {
    const r = rig({ routes: { [BOARD_URL]: json([leverPosting(1, { createdAt })]) } });
    const { result, classification } = await r.poll();
    if (healthy) {
      expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
      expect(parsed(result).postings[0].postedAt).toEqual(posted === null ? { value: null, precision: 'unknown' } : { value: posted, precision: 'exact' });
    } else {
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'postings[0].createdAt is not a date up to the end of year 9999' } });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    }
  });
});

describe('D8a-5: an unbounded title or location is never scanned', () => {
  test('a 1,000,000-character title fails the board as validation_failed / invalid_posting in well under a second, nothing healthy', async () => {
    const body = JSON.stringify([leverPosting(1), leverPosting(2, { text: `A${'-'.repeat(1_000_000)}B` })]);
    const r = rig({ routes: { [BOARD_URL]: text(body) }, board: { lastJobCount: 2 } });
    const start = performance.now();
    const { classification } = await r.poll();
    expect(performance.now() - start).toBeLessThan(1_000);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed', applyMisses: false, receiptAdvance: false });
    expect(new Set(classification.issues.map((issue) => issue.code))).toEqual(new Set(['invalid_posting']));
  });

  test('a 32,000-character title of separators and a 1,000,000-character location fail the board as validation_failed, each in well under a second', async () => {
    for (const override of [{ text: `A${' - '.repeat(10_666)}B` }, { categories: { location: `Berlin${' '.repeat(1_000_000)}` } }]) {
      const r = rig({ routes: { [BOARD_URL]: text(JSON.stringify([leverPosting(1, override)])) } });
      const result = await r.adapter.fetchBoard(r.board, r.ctx);
      const start = performance.now();
      const { classification } = await r.poll();
      expect(performance.now() - start).toBeLessThan(1_000);
      expect(result).toMatchObject({ kind: 'ok', body: { kind: 'parsed' } });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
    }
  });
});

describe('D8a-7: the 32 MiB cap is exact, streamed, and an abort during the body read is an abort', () => {
  const CAP = LEVER_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  /**
   * A valid one-posting JSON array of exactly `total` bytes, streamed lazily in 1 MiB chunks (nothing near 32 MiB is
   * held at once), then `trailing` more bytes in one last chunk. The trailing chunk matters for the cancel: a stream
   * whose LAST queued chunk is the one over the cap is already closed by the time the guard cancels it (a real
   * network body is cut in the middle of what the server still sends).
   */
  function streamOf(total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0): ReadableStream<Uint8Array> {
    const posting = JSON.stringify(leverPosting(1, { descriptionPlain: '@@FILL@@' }));
    const [head, tail] = posting.split('@@FILL@@').map((part) => encoder.encode(part)) as [Uint8Array, Uint8Array];
    const fill = total - head.byteLength - tail.byteLength - 2; // the [ and the ]
    expect(fill).toBeGreaterThan(0);
    let step = 0;
    let sent = 0;
    return new ReadableStream<Uint8Array>({
      pull(controller) {
        if (step === 0) {
          controller.enqueue(new Uint8Array([0x5b, ...head]));
          flags.delivered += 1 + head.byteLength;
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
          controller.enqueue(new Uint8Array([...tail, 0x5d]));
          flags.delivered += tail.byteLength + 1;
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
          stream.enqueue(encoder.encode('[{"id":'));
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
