// Row D26a: the Workable adapter through the REAL guardedFetch, classifyFetch, validatePostings and normalizePosting, with fakeFetch, a fake clock and the fake permits and
// robots of fakes.ts. Every fixture is asserted twice: the FetchResult the adapter returned AND what the classifier makes of it. Tables of cases in data; no timer, no
// network, no wall clock.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { BoardRef, FetchResult, RobotsGate } from '../../core/adapter.ts';
import type { FetchClassification } from '../../core/classifyFetch.ts';
import { abortError, fakeRobots, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { USER_AGENT } from '../../etiquette/policy.ts';
import { ASSUMED_DETAIL_REQUEST_MS, MAX_DETAILS_PER_RUN, SLUG_PATTERN, WORKABLE_HOST, WORKABLE_MAX_RESPONSE_BYTES, workableBoardUrl, workableJobUrl } from './adapter.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { detailOf, generatedBoard, jobUrl, json, LIST_URL, listOf, listRow, ORIGIN_HEADERS, PLAIN_404_HEADERS, rig, shortcodeOf, stampsOf, status, text, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const REAL_LIST = fixture('real-list.json');
const SHORTCODE_ONE = '42280F3F66';
const SHORTCODE_TWO = '7522F59670';

/** The second real job has no captured detail: this one is SYNTHETIC (the real shape, the real list's title). */
const syntheticDetailTwo = (): FakeRoute => json(detailOf({ shortcode: SHORTCODE_TWO, title: 'Future opportunities at AirHelp', published_on: '2026-05-12' }, { department: [], workplace: null, type: null }));

function realRoutes(): Record<string, FakeRoute> {
  return { [LIST_URL]: text(REAL_LIST), [jobUrl(SHORTCODE_ONE)]: text(fixture('real-detail.json')), [jobUrl(SHORTCODE_TWO)]: syntheticDetailTwo() };
}

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 300)}`);
  return result.body;
}

const requestsOf = (r: Rig) => r.fetcher.calls;
const real404 = (name: 'list' | 'detail'): FakeRoute => ({ status: 404, headers: PLAIN_404_HEADERS, body: fixture(`real-${name}-404.txt`) });

describe('a published_on in the future (row D27c): no date, no failure', () => {
  test('a board whose jobs carry 9999-12-31 stays healthy and its postings read "Not stated" (a null posted date); a day within the allowance keeps its date', async () => {
    const future = generatedBoard(2, () => ({}), { published_on: '9999-12-31' });
    const a = rig({ routes: future.routes });
    const { result, classification } = await a.poll();
    const body = parsed(result);
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 2 });
    expect(body.postings.map((posting) => posting.postedAt)).toEqual([{ value: null, precision: 'unknown' }, { value: null, precision: 'unknown' }]);
    expect(validatePostings(body.postings, { source: 'workable' }, body.unchanged).ok).toBe(true);
    expect(normalizePosting(body.postings[0]).atsPostedAt).toBeNull();

    // the rig's clock is read through `ctx.now()`: a day after it is inside the allowance
    const b = rig({ routes: generatedBoard(1, () => ({}), { published_on: '2026-12-27' }).routes, now: '2026-12-26T10:00:00.000Z' });
    expect(parsed((await b.poll()).result).postings[0].postedAt).toEqual({ value: new Date('2026-12-27T00:00:00.000Z'), precision: 'day' });
    const c = rig({ routes: generatedBoard(1, () => ({}), { published_on: '2026-12-28' }).routes, now: '2026-12-26T10:00:00.000Z' });
    expect(parsed((await c.poll()).result).postings[0].postedAt).toEqual({ value: null, precision: 'unknown' });
  });
});

describe('the real board (6 rows, 2 jobs), end to end through the real classifier', () => {
  test('2 distinct jobs, none known: 1 list request and 2 detail requests, in list order, one at a time; 6 rows are 2 postings', async () => {
    const r = rig({ routes: realRoutes() });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(SHORTCODE_ONE), jobUrl(SHORTCODE_TWO)]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([SHORTCODE_ONE, SHORTCODE_TWO]);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: null, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 2, succeeded: 2, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 2, receiptAdvance: true, applyMisses: true });
    expect(body.postings[1].locationsRaw).toHaveLength(5);
  });

  test('every posting validates and survives normalisation with its revision, department and a description hash', async () => {
    const r = rig({ routes: realRoutes() });
    const body = parsed((await r.poll()).result);
    expect(validatePostings(body.postings, { source: 'workable' }, body.unchanged).ok).toBe(true);
    const first = normalizePosting(body.postings[0]);
    expect(first.atsRevision).toBe(body.postings[0].revision);
    expect(first.atsRevision).toMatch(/^k1:/);
    expect(first.departmentRaw).toBe('Management');
    expect(first.descHash).not.toBeNull();
    expect(first.atsPostedAt).toEqual(new Date('2026-09-29T00:00:00.000Z'));
  });

  test('every request carries the accept header, the User-Agent and NOTHING else (no cookie), and never follows a redirect itself', async () => {
    const r = rig({ routes: realRoutes() });
    await r.poll();
    expect(r.fetcher.inits).toHaveLength(3);
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual'); // the guard follows nothing for Workable (redirect: none)
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('the detail answer sets cookies: they are not stored and not sent on the next request', async () => {
    const routes = realRoutes();
    routes[jobUrl(SHORTCODE_ONE)] = text(fixture('real-detail.json'), { headers: { 'content-type': 'application/json; charset=utf-8', 'set-cookie': '__cf_bm=abc; Path=/; HttpOnly; Secure; SameSite=None, _wk=1; Path=/', ...ORIGIN_HEADERS } });
    const r = rig({ routes });
    await r.poll();
    await r.poll();
    for (const init of r.fetcher.inits) expect(new Headers(init?.headers).has('cookie')).toBe(false);
  });

  test('every request went through the robots gate and the permits of the one Workable host, all given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: realRoutes(), robots });
    await r.poll();
    expect(robots.checked).toEqual(requestsOf(r));
    expect(r.permits.acquired).toEqual(Array(3).fill(WORKABLE_HOST));
    expect(r.permits.released).toHaveLength(3);
  });

  test('the URLs are exact: the list has no query and the documented www.workable.com URL is never used', async () => {
    const r = rig({ routes: realRoutes() });
    await r.poll();
    expect(LIST_URL).toBe('https://apply.workable.com/api/v1/widget/accounts/airhelp');
    expect(workableBoardUrl('airhelp')).toBe(LIST_URL);
    expect(workableJobUrl('airhelp', SHORTCODE_ONE)).toBe('https://apply.workable.com/api/v2/accounts/airhelp/jobs/42280F3F66');
    for (const url of requestsOf(r)) {
      expect(new URL(url).hostname).toBe('apply.workable.com');
      expect(url).not.toContain('?');
    }
  });

  test('the slug and the shortcode are path segments through encodeURIComponent', () => {
    expect(workableJobUrl('a_b-c', 'A/B?C')).toBe('https://apply.workable.com/api/v2/accounts/a_b-c/jobs/A%2FB%3FC');
    expect(workableBoardUrl('a%b')).toBe('https://apply.workable.com/api/v1/widget/accounts/a%25b');
  });
});

describe('what is known is presence only (AC-P1): no detail for a job whose list stamp is the stored one (D26a-2)', () => {
  const realRows = (JSON.parse(REAL_LIST) as { jobs: Record<string, unknown>[] }).jobs;
  const KNOWN = stampsOf(realRows);

  /** The real list with `change` applied to every row of `shortcode`. */
  const listWithChange = (shortcode: string, change: (row: Record<string, unknown>) => Record<string, unknown>): FakeRoute =>
    json(listOf(realRows.map((row) => (row.shortcode === shortcode ? change(row) : row))));

  test('both known at their stamp: ONE request, both unchanged with the stamp as revision, no description sent, healthy with count 2', async () => {
    const r = rig({ routes: realRoutes(), known: KNOWN });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(body.postings).toEqual([]);
    expect(body.unchanged).toEqual([{ externalId: SHORTCODE_ONE, revision: KNOWN[SHORTCODE_ONE] }, { externalId: SHORTCODE_TWO, revision: KNOWN[SHORTCODE_TWO] }]);
    expect(body.details).toEqual({ required: 0, succeeded: 0, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });

  test('one known and one new: exactly one detail, and it is the new one', async () => {
    const r = rig({ routes: realRoutes(), known: { [SHORTCODE_ONE]: KNOWN[SHORTCODE_ONE] } });
    const body = parsed((await r.poll()).result);
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(SHORTCODE_TWO)]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([SHORTCODE_TWO]);
    expect(body.unchanged.map((entry) => entry.externalId)).toEqual([SHORTCODE_ONE]);
  });

  const LIST_CHANGES: [string, (row: Record<string, unknown>) => Record<string, unknown>][] = [
    ['a title change with the SAME published_on', (row) => ({ ...row, title: 'Chief of Staff (renamed)' })],
    ['a changed published_on (a republish)', (row) => ({ ...row, published_on: '2026-12-01' })],
    ['a place changed', (row) => ({ ...row, locations: [{ country: 'Spain', countryCode: 'ES', city: 'Madrid', region: 'Madrid', hidden: false }] })],
    ['a place added', (row) => ({ ...row, locations: [...(row.locations as unknown[]), { country: 'France', countryCode: 'FR', city: 'Paris', region: 'IDF', hidden: false }] })],
    ['a department change', (row) => ({ ...row, department: 'Operations' })],
    ['an employment type change', (row) => ({ ...row, employment_type: 'Part-time' })],
    ['a code change', (row) => ({ ...row, code: 'REQ-9' })],
    ['an apply link change', (row) => ({ ...row, application_url: `${String(row.application_url)}?x=1` })],
  ];
  test.each(LIST_CHANGES)('%s: that one detail is fetched again and the posting carries the NEW stamp', async (_name, change) => {
    const r = rig({ routes: { ...realRoutes(), [LIST_URL]: listWithChange(SHORTCODE_ONE, change) }, known: KNOWN });
    const body = parsed((await r.poll()).result);
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(SHORTCODE_ONE)]);
    expect(body.postings).toHaveLength(1);
    expect(body.postings[0].revision).not.toBe(KNOWN[SHORTCODE_ONE]);
    expect(body.unchanged.map((entry) => entry.externalId)).toEqual([SHORTCODE_TWO]);
  });

  test('a change in ONE row of the five-city job (a sixth place) refetches that job and not the other', async () => {
    const extra = { ...realRows[5], locations: [{ country: 'Italy', countryCode: 'IT', city: 'Rome', region: 'Lazio', hidden: false }] };
    const r = rig({ routes: { ...realRoutes(), [LIST_URL]: json(listOf([...realRows, extra])) }, known: KNOWN });
    const body = parsed((await r.poll()).result);
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(SHORTCODE_TWO)]);
    expect(body.postings[0].locationsRaw).toHaveLength(6);
  });

  test('an edit the list does not show (the detail alone) is NOT seen: known limit, backlog 244a', async () => {
    const routes = { ...realRoutes(), [jobUrl(SHORTCODE_ONE)]: json(detailOf(realRows[0], { description: '<p>Rewritten.</p>' })) };
    const r = rig({ routes, known: KNOWN });
    await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
  });

  test('the same rows in another order are the same stamp: nothing is fetched', async () => {
    const r = rig({ routes: { ...realRoutes(), [LIST_URL]: json(listOf([...realRows].reverse())) }, known: KNOWN });
    await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
  });

  test('the stamp is compared exactly: another spelling is not the same stamp', async () => {
    const r = rig({ routes: realRoutes(), known: { [SHORTCODE_ONE]: `${KNOWN[SHORTCODE_ONE]} `, [SHORTCODE_TWO]: KNOWN[SHORTCODE_TWO].toUpperCase() } });
    await r.poll();
    expect(requestsOf(r)).toHaveLength(3);
  });

  test('an old-style stored revision (a bare day) never equals a stamp: the job is fetched once and carries the stamp from then on', async () => {
    const r = rig({ routes: realRoutes(), known: { [SHORTCODE_ONE]: '2026-09-29', [SHORTCODE_TWO]: '2026-05-12' } });
    await r.poll();
    expect(requestsOf(r)).toHaveLength(3);
  });

  test('a job with NO published_on still has a stamp: known by it, nothing is fetched', async () => {
    const rows = [listRow(1, { published_on: null })];
    const known = stampsOf(rows);
    expect(known[shortcodeOf(1)]).toMatch(/^k1:/);
    const r = rig({ routes: { [LIST_URL]: json(listOf(rows)), [jobUrl(shortcodeOf(1))]: json(detailOf(rows[0])) }, known });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(parsed(result).unchanged).toEqual([{ externalId: shortcodeOf(1), revision: known[shortcodeOf(1)] }]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('5 rows of one job are ONE detail request and ONE posting', async () => {
    const routes = { [LIST_URL]: text(fixture('synthetic-list-group-of-five.json')), [jobUrl('S0000G0005')]: json(detailOf({ shortcode: 'S0000G0005', title: 'Product Lead', published_on: '2026-11-03' })), [jobUrl('S0000S0001')]: json(detailOf({ shortcode: 'S0000S0001', title: 'Support Agent', published_on: '2026-11-03' })) };
    const r = rig({ routes });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl('S0000G0005'), jobUrl('S0000S0001')]);
    expect(parsed(result).postings).toHaveLength(2);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });
});

describe('the list failures (one fixture each): the result and the classification', () => {
  interface Case {
    readonly name: string;
    readonly route: FakeRoute | readonly FakeRoute[];
    readonly result: Partial<FetchResult> & { kind: FetchResult['kind'] };
    readonly outcome: FetchClassification['outcome'];
    readonly reason: FetchClassification['reason'];
    readonly requests?: number;
    readonly gone?: boolean;
  }
  const HTML_HEADERS = { 'content-type': 'text/html; charset=utf-8', ...ORIGIN_HEADERS };
  const malformed = (name: string, route: FakeRoute): Case => ({ name, route, result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' });
  const CASES: readonly Case[] = [
    { name: 'the real unknown-slug 404 (Not Found, text/plain, the origin headers)', route: real404('list'), result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (HTML)', route: status(404, HTML_HEADERS, fixture('synthetic-404-generic.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with the right body and NO x-sv (a generic server)', route: status(404, { 'content-type': 'text/plain; charset=utf-8', 'x-kb': 'false', 'x-ts': '0', server: 'cloudflare' }, 'Not Found'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with the right body and a malformed x-sv', route: status(404, { ...PLAIN_404_HEADERS, 'x-sv': 'not-hex' }, 'Not Found'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with the right body and headers but the wrong media type (JSON)', route: status(404, { ...PLAIN_404_HEADERS, 'content-type': 'application/json' }, 'Not Found'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with the right body and headers but HTML as the media type', route: status(404, { ...PLAIN_404_HEADERS, 'content-type': 'text/html' }, 'Not Found'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with the DETAIL sentence on the list URL', route: real404('detail'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, PLAIN_404_HEADERS, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with other plain text', route: status(404, PLAIN_404_HEADERS, 'nothing here'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with a BOM before the sentence (raw bytes are read, the BOM stays)', route: status(404, PLAIN_404_HEADERS, '﻿Not Found'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with a trailing newline', route: status(404, PLAIN_404_HEADERS, 'Not Found\n'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 whose body is 6 MB of spaces after the sentence (not read as a probe)', route: status(404, PLAIN_404_HEADERS, `Not Found${' '.repeat(6_000_000)}`), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 with the capture (never definitive)', route: status(410, PLAIN_404_HEADERS, 'Not Found'), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 403 (unverified: a switched-off board may answer so, and we have never seen one)', route: status(403, PLAIN_404_HEADERS, 'Forbidden'), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 502 (retried twice by guardedFetch, then reported)', route: status(502), result: { kind: 'http_error', status: 502 }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 without Retry-After (retried twice, then an ordinary server error)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 with Retry-After: 120 (not retried: the host is parked)', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120' }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120' }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    // D8a-3, inherited from guardedFetch: a 2xx other than 200 is never a complete list, even with a valid body.
    { name: 'a 206 Partial Content list with a valid body (D8a-3)', route: json(listOf([listRow(1)]), { status: 206 }), result: { kind: 'http_error', status: 206, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 204 list (D8a-3)', route: status(204), result: { kind: 'http_error', status: 204, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    malformed('an HTML page served with a 200', text(fixture('synthetic-html-200.html'), { headers: HTML_HEADERS })),
    malformed('a bot-challenge-like page served with a 200 (unverified: never seen; read as a damaged body, not as a challenge)', text(fixture('synthetic-challenge-200.html'), { headers: HTML_HEADERS })),
    malformed('a truncated JSON body', text(fixture('synthetic-truncated.json'))),
    malformed('an empty 200', text('')),
    malformed('the sentence Not Found under a 200', text('Not Found')),
    ...[
      'synthetic-schema-array-root.json',
      'synthetic-schema-jobs-null.json',
      'synthetic-schema-row-without-shortcode.json',
      'synthetic-schema-locations-null.json',
      'synthetic-schema-published-on-invalid.json',
      'synthetic-schema-published-on-iso.json',
      'synthetic-list-title-disagrees.json',
      'synthetic-list-published-on-disagrees.json',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: text(fixture(file)), result: { kind: 'ok', status: 200, body: { kind: 'schema_changed' } as never }, outcome: 'failed', reason: 'schema_changed' })),
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
    const r = rig({ routes: { [LIST_URL]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    expect(classification.notFoundCountsTowardGone).toBe(gone === true);
    expect(requestsOf(r)).toHaveLength(requests ?? 1);
  });

  test('the schema message of a title disagreement names the shortcode and no title', async () => {
    const r = rig({ routes: { [LIST_URL]: text(fixture('synthetic-list-title-disagrees.json')) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringContaining('S0000D0002') } });
    expect(JSON.stringify(result)).not.toContain('Senior Product Lead');
  });

  test('an empty board is healthy with count 0 when nothing was stored, and asks for no detail', async () => {
    const r = rig({ routes: { [LIST_URL]: text(fixture('synthetic-list-empty.json')) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(parsed(result).details).toEqual({ required: 0, succeeded: 0, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0, receiptAdvance: true });
  });

  test('an empty board is suspect against a stored count (1 to 0 and 5 to 0 alike): the classifier\'s own rule, not the adapter\'s', async () => {
    for (const stored of [1, 5]) {
      const r = rig({ routes: { [LIST_URL]: text(fixture('synthetic-list-empty.json')) }, board: { lastJobCount: stored } });
      const { classification } = await r.poll();
      expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    }
  });

  test('a posting the validator refuses (a URL that is not a URL) fails the whole board', async () => {
    const row = listRow(1, { url: 'not a url' });
    const r = rig({ routes: { [LIST_URL]: json(listOf([row])), [jobUrl(shortcodeOf(1))]: json(detailOf(row)) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('a title of 1 MB is refused by the validator without a long scan: the board fails with validation_failed', async () => {
    const row = listRow(1, { title: `Role ${'x'.repeat(1_000_000)}` });
    const r = rig({ routes: { [LIST_URL]: json(listOf([row])), [jobUrl(shortcodeOf(1))]: json(detailOf(row)) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });
});

describe('D26a-1: no redirect is ever followed (redirect: none, as Workday\'s D26d-2)', () => {
  const OTHER_ACCOUNT = `https://${WORKABLE_HOST}/api/v1/widget/accounts/someoneelse`;
  const ANOTHER_BOARD_LIST = json(listOf([listRow(7)]));

  const LIST_REDIRECTS: [string, FakeRoute, string][] = [
    ['a 301 to /airhelp/', status(301, { location: `https://${WORKABLE_HOST}/airhelp/` }), `https://${WORKABLE_HOST}/airhelp/`],
    ['a 302 to another account\'s list (which would be a healthy list of someone else\'s jobs)', status(302, { location: OTHER_ACCOUNT }), OTHER_ACCOUNT],
    ['a 307 to the list URL with a query', status(307, { location: `${LIST_URL}?x=1` }), `${LIST_URL}?x=1`],
    ['a 308 to the documented www.workable.com URL', status(308, { location: 'https://www.workable.com/api/accounts/airhelp' }), 'https://www.workable.com/api/accounts/airhelp'],
    ['a 303 to a path of the same host', status(303, { location: '/j/42280F3F66' }), `https://${WORKABLE_HOST}/j/42280F3F66`],
  ];
  test.each(LIST_REDIRECTS)('%s: exactly ONE request, an http_error that is not definitive, classified failed / unexpected_status, nothing parsed', async (_name, route, target) => {
    const r = rig({ routes: { [LIST_URL]: route, [target]: ANOTHER_BOARD_LIST, [OTHER_ACCOUNT]: ANOTHER_BOARD_LIST } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(result).toMatchObject({ kind: 'http_error', definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: false });
    expect(r.fetcher.inits.every((init) => init?.redirect === 'manual')).toBe(true);
  });

  test('a redirect to another account\'s 404 is not a definitive not-found either (the final URL is the one asked for, and it is the redirect itself)', async () => {
    const r = rig({ routes: { [LIST_URL]: status(302, { location: OTHER_ACCOUNT }), [OTHER_ACCOUNT]: real404('list') } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(result).toMatchObject({ kind: 'http_error', status: 302, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', notFoundCountsTowardGone: false });
  });

  test('a redirect whose body is the captured 404 sentence is still not definitive', async () => {
    const r = rig({ routes: { [LIST_URL]: status(301, PLAIN_404_HEADERS, 'Not Found') } });
    expect((await r.poll()).result).toMatchObject({ kind: 'http_error', status: 301, definitiveNotFound: false });
  });

  const DETAIL_REDIRECTS: [string, FakeRoute][] = [
    ['a 307 to another job\'s detail', status(307, { location: jobUrl(shortcodeOf(2)) })],
    ['a 301 to another account\'s job', status(301, { location: `https://${WORKABLE_HOST}/api/v2/accounts/someoneelse/jobs/${shortcodeOf(1)}` })],
    ['a 302 to another host', status(302, { location: 'https://elsewhere.example/job' })],
  ];
  test.each(DETAIL_REDIRECTS)('%s on the first detail: the request is not followed, the run is an http_error / unexpected_status and nothing is built', async (_name, route) => {
    const board = generatedBoard(3);
    const r = rig({ routes: { ...board.routes, [jobUrl(shortcodeOf(1))]: route } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(shortcodeOf(1))]);
    expect(result).toMatchObject({ kind: 'http_error', definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false });
  });

  test('every request of a poll is asked with redirect handling by the guard only: no URL outside the two documented routes is ever requested', async () => {
    const r = rig({ routes: realRoutes() });
    await r.poll();
    for (const url of requestsOf(r)) expect(url).toMatch(/^https:\/\/apply\.workable\.com\/api\/v[12]\/(widget\/)?accounts\/airhelp(\/jobs\/[0-9A-F]{10})?$/);
  });

  test('a body of exactly the sentence at the probe boundary: only the sentence counts; padded to 2,000 characters it does not', async () => {
    const r = rig({ routes: { [LIST_URL]: status(404, PLAIN_404_HEADERS, `Not Found${' '.repeat(1_991)}`) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('the adapter\'s predicate is the one in notFound.ts', () => {
    expect(rig().adapter.isDefinitiveNotFound).toBe(isDefinitiveNotFound);
    expect(rig().adapter.source).toBe('workable');
  });
});

describe('429 and 503 with Retry-After on the list: the host is parked and the board honours the header', () => {
  test('Retry-After: 120 parks the host for 120 s, and the board waits the larger of the ladder step and the header', async () => {
    const r = rig({ routes: { [LIST_URL]: status(429, { 'retry-after': '120' }) } });
    const { classification } = await r.poll();
    expect(r.permits.parked).toEqual([{ host: WORKABLE_HOST, until: new Date(r.clock.now().getTime() + 120_000) }]);
    expect(classification.parkHost).toEqual({ host: WORKABLE_HOST, until: new Date(r.clock.now().getTime() + 120_000) });
    expect((classification.retry as { afterMs: number }).afterMs).toBeGreaterThanOrEqual(120_000);
  });
});

describe('a failing detail', () => {
  const REAL_SIX = (): { routes: Record<string, FakeRoute>; codes: string[] } => {
    const rows = Array.from({ length: 6 }, (_, i) => listRow(i + 1));
    const routes: Record<string, FakeRoute> = { [LIST_URL]: json(listOf(rows)) };
    for (const row of rows) routes[jobUrl(row.shortcode as string)] = json(detailOf(row));
    return { routes, codes: rows.map((row) => row.shortcode as string) };
  };
  const failAt = (position: number, route: FakeRoute | readonly FakeRoute[]) => {
    const { routes, codes } = REAL_SIX();
    return { r: rig({ routes: { ...routes, [jobUrl(codes[position])]: route } }), codes };
  };

  test('the real 404 of a job that vanished between list and detail (Job not found) is WEAK evidence: details_failed, never a board not-found, nothing counts toward gone', async () => {
    const { r, codes } = failAt(2, real404('detail'));
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(body.details).toEqual({ required: 6, succeeded: 2, deferred: 0 });
    expect(body.postings.map((posting) => posting.externalId)).toEqual([codes[0], codes[1]]);
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(codes[0]), jobUrl(codes[1]), jobUrl(codes[2])]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed', notFoundCountsTowardGone: false, applyMisses: false, receiptAdvance: false });
  });

  test.each([
    ['a 500', status(500)],
    ['a 403', status(403)],
    ['a 410', status(410)],
    ['a 404 with the LIST sentence', status(404, PLAIN_404_HEADERS, 'Not Found')],
  ] as const)('%s on the first detail stops the loop and fails the board with details_failed', async (_name, route) => {
    const { r, codes } = failAt(0, route);
    const { result, classification } = await r.poll();
    expect(parsed(result).details).toEqual({ required: 6, succeeded: 0, deferred: 0 });
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(codes[0])]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed' });
  });

  test('a 503 without Retry-After is retried by guardedFetch (3 requests) and then stops the loop with details_failed', async () => {
    const { r, codes } = failAt(1, status(503));
    const { result, classification } = await r.poll();
    expect(requestsOf(r).filter((url) => url === jobUrl(codes[1]))).toHaveLength(3);
    expect(parsed(result).details).toEqual({ required: 6, succeeded: 1, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed' });
  });

  test('a detail 429 stops the loop AT ONCE, returns http_error with the header, and parks the host: the later details are never requested', async () => {
    const { r, codes } = failAt(1, status(429, { 'retry-after': '300' }));
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'http_error', status: 429, retryAfterRaw: '300', definitiveNotFound: false });
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(codes[0]), jobUrl(codes[1])]);
    expect(r.permits.parked).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'rate_limited', parkHost: { host: WORKABLE_HOST } });
  });

  test('a detail 503 with Retry-After is the same: at once, http_error, the board waits', async () => {
    const { r } = failAt(0, status(503, { 'retry-after': '300' }));
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'http_error', status: 503, retryAfterRaw: '300', definitiveNotFound: false });
    expect(requestsOf(r)).toHaveLength(2);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'service_unavailable_retry_after' });
  });

  test('a 206 detail with a valid body is an http_error at the shared guard (D8a-3): the run fails, the body is never read as a posting', async () => {
    const { r, codes } = failAt(0, json(detailOf(listRow(1)), { status: 206 }));
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 206, definitiveNotFound: false });
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(codes[0])]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
  });

  test.each([
    ['invalid JSON', text(fixture('synthetic-truncated.json')), 'malformed'],
    ['an HTML page', text(fixture('synthetic-html-200.html')), 'malformed'],
    ['the sentence Job not found under a 200', text('Job not found'), 'malformed'],
    ['another job\'s detail (shortcode mismatch)', text(fixture('synthetic-detail-shortcode-mismatch.json')), 'schema_changed'],
    ['no description part at all', text(fixture('synthetic-detail-all-parts-absent.json').replace(SHORTCODE_ONE, shortcodeOf(1))), 'schema_changed'],
    ['a blank title', text(fixture('synthetic-detail-title-blank.json').replace(SHORTCODE_ONE, shortcodeOf(1))), 'schema_changed'],
  ] as const)('a 200 detail that is %s fails the board (%s) and commits no posting', async (_name, route, kind) => {
    const { r } = failAt(0, route);
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: kind === 'malformed' ? 'body_malformed' : 'schema_changed' });
  });

  test('a challenge page under a 200 detail is a damaged body, not a posting', async () => {
    const { r } = failAt(0, text(fixture('synthetic-challenge-200.html'), { headers: { 'content-type': 'text/html' } }));
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'malformed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('the board with a job in the middle that fails its detail: the first two are built, the rest are never asked for, and the run is failed', async () => {
    const { r, codes } = failAt(2, status(500));
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL, jobUrl(codes[0]), jobUrl(codes[1]), jobUrl(codes[2])]);
    expect(parsed(result).postings).toHaveLength(2);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed' });
  });
});

describe('a detail that is not public (D26a-4): the posting is listed:false', () => {
  const one = (detailFile: string) => {
    const rows = [listRow(1)];
    const body = fixture(detailFile).replace(SHORTCODE_ONE, shortcodeOf(1));
    return rig({ routes: { [LIST_URL]: json(listOf(rows)), [jobUrl(shortcodeOf(1))]: text(body) } });
  };

  test.each([
    ['a draft', 'synthetic-detail-draft.json'],
    ['an internal job', 'synthetic-detail-internal.json'],
  ])('%s is built with listed:false and is not counted', async (_name, file) => {
    const r = one(file);
    const { result, classification } = await r.poll();
    expect(parsed(result).postings).toMatchObject([{ externalId: shortcodeOf(1), listed: false }]);
    expect(parsed(result).details).toEqual({ required: 1, succeeded: 1, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });

  test('an unlisted job is never "known": the next poll asks for its detail again', async () => {
    const r = one('synthetic-detail-draft.json');
    await r.poll();
    await r.poll();
    expect(requestsOf(r).filter((url) => url === jobUrl(shortcodeOf(1)))).toHaveLength(2);
  });
});

describe('the description and the work mode of a detail', () => {
  const one = (change: Record<string, unknown>) => {
    const rows = [listRow(1)];
    return rig({ routes: { [LIST_URL]: json(listOf(rows)), [jobUrl(shortcodeOf(1))]: json(detailOf(rows[0], change)) } });
  };

  test('an explicit empty description is a confirmed empty one: the posting is built with \'\' and the board is healthy', async () => {
    const r = one({ description: '', requirements: null, benefits: null });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings[0].descriptionText).toBe('');
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test.each([['remote'], ['hybrid'], ['on_site'], ['distributed_first']])('workplace %s is stored verbatim', async (word) => {
    const { result } = await one({ workplace: word }).poll();
    expect(parsed(result).postings[0].workplaceRaw).toBe(word);
  });

  test('a 300 KB description is cut to the shared 100,000 characters and the posting still validates', async () => {
    const r = one({ description: `<p>${'word '.repeat(60_000)}</p>`, requirements: null, benefits: null });
    expect(Buffer.byteLength(JSON.stringify(detailOf(listRow(1), { description: `<p>${'word '.repeat(60_000)}</p>` })))).toBeGreaterThan(300_000);
    const { result, classification } = await r.poll();
    const posting = parsed(result).postings[0];
    expect(posting.descriptionText.length).toBe(100_000);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });
});

describe('preconditions THROW: a data error is not a board failure', () => {
  const BOARDS: [string, Partial<BoardRef>, RegExp][] = [
    ['another ats', { ats: 'greenhouse' }, /board of ats "greenhouse"/],
    ['another host', { host: 'www.workable.com' }, /host "www\.workable\.com"/],
    ['a subdomain host', { host: 'airhelp.workable.com' }, /host/],
    ['an upper-case host', { host: 'Apply.Workable.com' }, /host/],
    ['a host with a port', { host: 'apply.workable.com:443' }, /host/],
    ['a slug with a slash', { slug: 'a/b' }, /slug/],
    ['a slug with a dot', { slug: 'a.b' }, /slug/],
    ['a slug with two dots', { slug: '..' }, /slug/],
    ['a slug with a percent', { slug: 'a%2Fb' }, /slug/],
    ['a slug with a question mark', { slug: 'a?b' }, /slug/],
    ['a slug with a space', { slug: 'a b' }, /slug/],
    ['a slug with upper case', { slug: 'AirHelp' }, /slug/],
    ['an empty slug', { slug: '' }, /slug/],
    ['a slug of 65 characters', { slug: 'a'.repeat(65) }, /slug/],
    ['a slug starting with a dash', { slug: '-a' }, /slug/],
    ['a slug ending with an underscore', { slug: 'a_' }, /slug/],
    ['a slug with a newline', { slug: 'a\nb' }, /slug/],
    ['a slug with a non-ASCII letter', { slug: 'café' }, /slug/],
  ];
  test.each(BOARDS)('%s', async (_name, change, message) => {
    const r = rig({ routes: realRoutes(), board: change });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
  });

  test.each(['a', 'a1', 'a-b', 'a_b', 'abc-123_x', 'a'.repeat(64), '0', '9z', 'deelhq', 'airhelp'])('the slug %s is accepted', (slug) => {
    expect(SLUG_PATTERN.test(slug)).toBe(true);
  });

  test('the slug pattern is a conservative guess (one real slug is known)', () => {
    expect(SLUG_PATTERN.source).toBe('^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$');
  });

  test('a valid slug other than the sample asks for its own list URL', async () => {
    const r = rig({ routes: { [`https://${WORKABLE_HOST}/api/v1/widget/accounts/a_b-c`]: text('{"jobs":[]}') }, board: { slug: 'a_b-c' } });
    const { result } = await r.poll();
    expect(parsed(result).postings).toEqual([]);
    expect(requestsOf(r)).toEqual([`https://${WORKABLE_HOST}/api/v1/widget/accounts/a_b-c`]);
  });
});

describe('the robots gate is asked for every request, and its answer is final', () => {
  test('the list disallowed: robots_blocked, no request, class blocked', async () => {
    const r = rig({ routes: realRoutes(), robots: fakeRobots({ kind: 'disallowed' }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'blocked' });
  });

  test('robots.txt that cannot be refreshed and is expired: no request, the board is deferred', async () => {
    const r = rig({ routes: realRoutes(), robots: fakeRobots({ kind: 'refresh_failed_expired' }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_refresh_failed' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'defer' });
  });

  test('a path rule that allows the list and disallows the detail route: the first detail is robots_blocked, the whole run says so, nothing is built', async () => {
    const asked: string[] = [];
    const robots: RobotsGate = {
      async check(url) {
        asked.push(url);
        return new URL(url).pathname.startsWith('/api/v2/') ? { kind: 'disallowed' } : { kind: 'allowed' };
      },
    };
    const r = rig({ routes: realRoutes(), robots });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(asked).toEqual([LIST_URL, jobUrl(SHORTCODE_ONE)]);
    expect(classification).toMatchObject({ outcome: 'blocked' });
  });
});

describe('an abort at any point is aborted, never an exception', () => {
  test('an already-aborted signal: aborted, no request', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = rig({ routes: realRoutes(), signal: controller.signal });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'aborted' });
  });

  test('an abort between two details stops the loop with aborted and no more requests', async () => {
    const controller = new AbortController();
    const base = rig({ routes: realRoutes() });
    const fetcher = base.fetcher;
    const abortAfterFirstDetail = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const response = await fetcher(input, init);
      if (String(input) === jobUrl(SHORTCODE_ONE)) controller.abort();
      return response;
    };
    const r = rig({ routes: realRoutes(), fetch: abortAfterFirstDetail, signal: controller.signal });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(fetcher.calls).toEqual([LIST_URL, jobUrl(SHORTCODE_ONE)]); // the second detail is never asked for
    expect(classification).toMatchObject({ outcome: 'aborted', reason: 'aborted' });
  });

  test('an abort while the detail request hangs is aborted', async () => {
    const controller = new AbortController();
    const routes = { ...realRoutes(), [jobUrl(SHORTCODE_ONE)]: { hang: true } as FakeRoute };
    const r = rig({ routes, signal: controller.signal });
    const pending = r.poll();
    await Promise.resolve();
    await new Promise<void>((resolve) => setImmediate(resolve));
    controller.abort();
    const { result } = await pending;
    expect(result).toEqual({ kind: 'aborted' });
  });

  test('an abort DURING the body read of the list is aborted, one attempt, nothing parsed', async () => {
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
          stream.enqueue(encoder.encode('{"jobs":[{"shortcode":'));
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

  test('a network failure and a timeout of the list are transport errors (the guard retried twice)', async () => {
    const network = rig({ routes: { [LIST_URL]: { error: new TypeError('fetch failed') } } });
    expect((await network.poll()).result).toMatchObject({ kind: 'transport_error', error: 'network' });
    expect(requestsOf(network)).toHaveLength(3);
    const timeout = rig({ routes: { [LIST_URL]: { error: timeoutError() } } });
    expect((await timeout.poll()).result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
  });
});

describe('D26a-7: the 8 MiB cap is exact, streamed, and applies to the list and to a detail', () => {
  const CAP = WORKABLE_MAX_RESPONSE_BYTES;
  const encoder = new TextEncoder();
  const CHUNK = 1024 * 1024;

  test('the cap is 8 MiB, above the etiquette default and far above the captured 5,315-byte list', () => {
    expect(CAP).toBe(8 * 1024 * 1024);
    expect(CAP).toBeGreaterThan(5 * 1024 * 1024);
    expect(5_315).toBeLessThan(CAP / 1_000);
  });

  /** A valid list of exactly `total` bytes (the company text, an unknown key, is padded), streamed in 1 MiB chunks, then `trailing` more bytes in one last chunk. */
  function streamOf(body: (fill: string) => string, total: number, flags: { cancelled: boolean; delivered: number }, trailing = 0): ReadableStream<Uint8Array> {
    const [head, tail] = body('@@FILL@@').split('@@FILL@@').map((part) => encoder.encode(part)) as [Uint8Array, Uint8Array];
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

  const listBody = (fill: string): string => JSON.stringify({ name: fill, description: '', jobs: [listRow(1)] });
  const detailBody = (fill: string): string => JSON.stringify(detailOf(listRow(1), { description: `<p>${fill}</p>`, requirements: null, benefits: null }));
  const known = stampsOf([listRow(1)]);

  test('a chunked list of exactly 8 MiB passes (and is read to its end, never cancelled)', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: async () => new Response(streamOf(listBody, CAP, flags), { status: 200, headers: { 'content-type': 'application/json' } }), known });
    const { result, classification } = await r.poll();
    expect(flags).toEqual({ cancelled: false, delivered: CAP });
    expect(parsed(result).unchanged).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('one byte more is body_too_large with the cap as its limit, the stream is cancelled before its end, class failed', async () => {
    const flags = { cancelled: false, delivered: 0 };
    const r = rig({ fetch: async () => new Response(streamOf(listBody, CAP + 1, flags, CHUNK), { status: 200, headers: { 'content-type': 'application/json' } }), known });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
    expect(flags.cancelled).toBe(true);
    expect(flags.delivered).toBeLessThanOrEqual(CAP + 1 + CHUNK);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large', applyMisses: false, receiptAdvance: false });
  });

  test('a detail of exactly 8 MiB passes (its description is cut at 100,000 characters); a detail one byte over is body_too_large for the whole run', async () => {
    const list = text(JSON.stringify(listOf([listRow(1)])));
    for (const [extra, expectedKind] of [[0, 'ok'], [1, 'body_too_large']] as const) {
      const flags = { cancelled: false, delivered: 0 };
      const fetcher = async (input: string | URL): Promise<Response> =>
        String(input) === LIST_URL
          ? new Response(list.body, { status: 200, headers: { 'content-type': 'application/json' } })
          : new Response(streamOf(detailBody, CAP + extra, flags, extra === 0 ? 0 : CHUNK), { status: 200, headers: { 'content-type': 'application/json' } });
      const r = rig({ fetch: fetcher });
      const { result, classification } = await r.poll();
      expect(result.kind).toBe(expectedKind);
      if (expectedKind === 'ok') {
        expect(parsed(result).postings[0].descriptionText.length).toBe(100_000);
        expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
      } else {
        expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
        expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
      }
    }
  });

  test('a generated list of 5,000 rows (one job in 5,000 places, about 3 MB) is one request and one posting', async () => {
    const rows = Array.from({ length: 5_000 }, (_, i) => listRow(1, { locations: [{ city: `City ${i}`, region: `Region ${i}`, country: 'Country', countryCode: 'XX', hidden: false }] }));
    const body = JSON.stringify(listOf(rows));
    expect(Buffer.byteLength(body)).toBeGreaterThan(2_000_000);
    expect(Buffer.byteLength(body)).toBeLessThan(CAP);
    const r = rig({ routes: { [LIST_URL]: text(body) }, known: stampsOf(rows) });
    const { result } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(parsed(result).unchanged).toEqual([{ externalId: shortcodeOf(1), revision: stampsOf(rows)[shortcodeOf(1)] }]);
  });
});

describe('J128 d: a first run converges over several runs (the Workday mechanism), and the time left sizes the slice', () => {
  /** The stored revisions after a run that saved `postings` (what `loadKnownPostings` returns on the next run). */
  const knownAfter = (previous: Record<string, string>, result: FetchResult): Record<string, string> => ({
    ...previous,
    ...Object.fromEntries(parsed(result).postings.filter((posting) => posting.listed).map((posting) => [posting.externalId, posting.revision as string])),
  });

  test('the cap is 100 and it is the value the cost model and the planner\'s minimum slice expect', () => {
    expect(MAX_DETAILS_PER_RUN).toBe(100);
    expect(ASSUMED_DETAIL_REQUEST_MS).toBe(1_000);
  });

  test('a board of exactly 100 jobs is ONE complete run', async () => {
    const { routes } = generatedBoard(100);
    const r = rig({ routes });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(101);
    expect(parsed(result).details).toEqual({ required: 100, succeeded: 100, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 100 });
  });

  test('101 jobs: 100 details and one deferred; the classifier says details_deferred with the 100 saved as the count', async () => {
    const { routes } = generatedBoard(101);
    const r = rig({ routes });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(101);
    expect(parsed(result).details).toEqual({ required: 100, succeeded: 100, deferred: 1 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 100, applyMisses: false, receiptAdvance: false });
  });

  test('300 jobs converge in 3 runs: 100 + 100 + 100, the first two deferred and the third healthy with all 300', async () => {
    const { routes } = generatedBoard(300);
    let known: Record<string, string> = {};
    const reports: { requests: number; classification: FetchClassification; unchanged: number }[] = [];
    for (let run = 0; run < 3; run += 1) {
      const r = rig({ routes, known });
      const { result, classification } = await r.poll();
      reports.push({ requests: requestsOf(r).length, classification, unchanged: parsed(result).unchanged.length });
      known = knownAfter(known, result);
    }
    expect(reports.map((report) => report.requests)).toEqual([101, 101, 101]);
    expect(reports.map((report) => report.unchanged)).toEqual([0, 100, 200]);
    expect(reports[0].classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 100 });
    expect(reports[1].classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 200 });
    expect(reports[2].classification).toMatchObject({ outcome: 'healthy', count: 300, receiptAdvance: true });
    expect(Object.keys(known)).toHaveLength(300);
  });

  test('D26a-2: 150 jobs and EVERY row without published_on converge in 2 runs (100 + 50), then a third poll fetches nothing', async () => {
    const { routes } = generatedBoard(150, () => ({}), { published_on: null });
    let known: Record<string, string> = {};
    const requests: number[] = [];
    const classes: FetchClassification[] = [];
    for (let run = 0; run < 3; run += 1) {
      const r = rig({ routes, known });
      const { result, classification } = await r.poll();
      requests.push(requestsOf(r).length);
      classes.push(classification);
      known = knownAfter(known, result);
    }
    expect(requests).toEqual([101, 51, 1]);
    expect(classes[0]).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 100 });
    expect(classes[1]).toMatchObject({ outcome: 'healthy', count: 150, receiptAdvance: true });
    expect(classes[2]).toMatchObject({ outcome: 'healthy', count: 150 });
    expect(Object.values(known).every((stamp) => stamp.startsWith('k1:'))).toBe(true);
  });

  test('a run that owes a detail for a job in a list of 750 asks for the FIRST 100 in list order', async () => {
    const { routes, rows } = generatedBoard(750);
    const r = rig({ routes });
    await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL, ...rows.slice(0, 100).map((row) => jobUrl(row.shortcode as string))]);
  });

  test('the time left sizes the slice: 25 s left holds 5 details (25 s - 20 s margin at 1 s each); the rest are deferred, not failed', async () => {
    const { routes } = generatedBoard(30);
    const r = rig({ routes, timeLeftMs: () => 25_000 });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(6);
    expect(parsed(result).details).toEqual({ required: 5, succeeded: 5, deferred: 25 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 5 });
  });

  test('no time left at all (0): no detail is asked for and everything owed is deferred; nothing owed is still a healthy run', async () => {
    const board3 = generatedBoard(3);
    const { routes } = board3;
    const none = rig({ routes, timeLeftMs: () => 0 });
    const { result, classification } = await none.poll();
    expect(requestsOf(none)).toEqual([LIST_URL]);
    expect(parsed(result).details).toEqual({ required: 0, succeeded: 0, deferred: 3 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });

    const everythingKnown = rig({ routes, timeLeftMs: () => 0, known: stampsOf(board3.rows) });
    expect((await everythingKnown.poll()).classification).toMatchObject({ outcome: 'healthy', count: 3 });
  });

  test('the time runs out DURING the details: a polite stop before the next request, with what was fetched, deferred', async () => {
    const { routes } = generatedBoard(30);
    let clockAt = 0;
    const base = rig({ routes });
    const advancing = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const response = await base.fetcher(input, init);
      clockAt += 10_000; // every request takes 10 s of the run
      return response;
    };
    const r = rig({ routes, fetch: advancing, timeLeftMs: () => 60_000 - clockAt });
    const { result, classification } = await r.poll();
    // after the list: 50 s left, a slice of 30; details start at 50 s, 40 s, 30 s; at 20 s the next one would end inside the 20 s margin plus one request: stop
    expect(parsed(result).details).toEqual({ required: 3, succeeded: 3, deferred: 27 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 3 });
  });

  test('a request in flight at the end of the time (a timeout while no time is left) is a polite stop too, with what was fetched', async () => {
    const { routes, rows } = generatedBoard(5);
    let clockAt = 0;
    const base = rig({ routes });
    const timingOut = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      if (String(input) === jobUrl(rows[2].shortcode as string)) {
        clockAt = 60_000;
        throw timeoutError();
      }
      return base.fetcher(input, init);
    };
    const r = rig({ routes, fetch: timingOut, timeLeftMs: () => Math.max(0, 60_000 - clockAt) });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings).toHaveLength(2);
    expect(parsed(result).details).toEqual({ required: 2, succeeded: 2, deferred: 3 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
  });

  test('the same timeout with time still left is a transport error for the whole run (not a polite stop)', async () => {
    const { routes, rows } = generatedBoard(5);
    const base = rig({ routes });
    const timingOut = async (input: string | URL, init?: RequestInit): Promise<Response> => {
      if (String(input) === jobUrl(rows[2].shortcode as string)) throw timeoutError();
      return base.fetcher(input, init);
    };
    const r = rig({ routes, fetch: timingOut, timeLeftMs: () => 600_000 });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
  });
});
