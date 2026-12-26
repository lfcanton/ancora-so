// Row D28b: the BambooHR adapter through the REAL guardedFetch, classifyFetch, validatePostings and normalizePosting, with fakeFetch, a fake clock and the fake permits and robots of fakes.ts. Decisions 1, 3, 5, 6 and 7.
// Every fixture is asserted twice: the FetchResult the adapter returned AND what the classifier makes of it. Tables of cases in data; no timer, no network, no wall clock. The robots gate, the challenge, the pace
// and the first-run convergence are in `etiquette.test.ts` and `convergence.test.ts`.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import type { FetchClassification } from '../../core/classifyFetch.ts';
import { abortError, fakeRobots, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { validatePostings } from '../../core/validate.ts';
import { USER_AGENT } from '../../etiquette/policy.ts';
import { BAMBOOHR_MAX_RESPONSE_BYTES, bamboohrDetailUrl, bamboohrListUrl, MAX_DETAILS_PER_RUN, MIN_REQUEST_GAP_MS } from './adapter.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { MAX_POSTINGS } from './parse.ts';
import { captured, challenge429, detailOf, detailUrl, generatedBoard, HOST, json, LIST_URL, listItem, listOf, rig, status, stampsOf, text, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const REAL_LIST = fixture('real-list.json');
const REAL_ITEMS = (JSON.parse(REAL_LIST) as { result: Record<string, unknown>[] }).result;

/** The real board: the list and the two details, each with the headers it was recorded with. */
function realRoutes(): Record<string, FakeRoute> {
  return {
    [LIST_URL]: captured(200, fixture('real-list.headers.txt'), REAL_LIST),
    [detailUrl('56')]: captured(200, fixture('real-detail-56.headers.txt'), fixture('real-detail-56.json')),
    [detailUrl('59')]: captured(200, fixture('real-detail-59.headers.txt'), fixture('real-detail-59.json')),
  };
}

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 300)}`);
  return result.body;
}

const requestsOf = (r: Rig) => r.fetcher.calls;
const JSON_TYPE = { 'content-type': 'application/json' } as const;
const HTML = { 'content-type': 'text/html; charset=UTF-8' } as const;

describe('the real board (2 postings), end to end through the real classifier', () => {
  test('2 postings, none known: 1 list request and 2 detail requests, in list order, one at a time, at the EXACT URLs', async () => {
    const r = rig({ routes: realRoutes() });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual(['https://avolution.bamboohr.com/careers/list', 'https://avolution.bamboohr.com/careers/56/detail', 'https://avolution.bamboohr.com/careers/59/detail']);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['56', '59']);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: 2, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 2, succeeded: 2, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 2, receiptAdvance: true, applyMisses: true });
  });

  test('the postings carry the place, the department, the day and the description of the real details', async () => {
    const r = rig({ routes: realRoutes() });
    const body = parsed((await r.poll()).result);
    expect(body.postings.map((posting) => [posting.locationRaw, posting.departmentRaw, posting.employmentTypeRaw, posting.postedAt.value?.toISOString()])).toEqual([
      ['McLean, United States', 'Customer Success', 'Full Time', '2026-10-22T00:00:00.000Z'],
      ['London, United Kingdom', 'Finance', 'Full Time', '2026-12-18T00:00:00.000Z'],
    ]);
    expect(body.postings[0].descriptionText).toContain('Avolution builds ABACUS');
    expect(body.postings.map((posting) => posting.url)).toEqual(['https://avolution.bamboohr.com/careers/56', 'https://avolution.bamboohr.com/careers/59']);
  });

  test('every posting validates and survives normalisation with its revision, department and a description hash', async () => {
    const r = rig({ routes: realRoutes() });
    const body = parsed((await r.poll()).result);
    expect(validatePostings(body.postings, { source: 'bamboohr' }, body.unchanged).ok).toBe(true);
    const first = normalizePosting(body.postings[0]);
    expect(first.atsRevision).toBe(body.postings[0].revision);
    expect(first.atsRevision).toMatch(/^b1:/);
    expect(first.departmentRaw).toBe('Customer Success');
    expect(first.descHash).not.toBeNull();
    expect(first.atsPostedAt).toEqual(new Date('2026-10-22T00:00:00.000Z'));
  });

  test('the application form of the real details reaches nothing: not the postings, not the result as a whole', async () => {
    const r = rig({ routes: realRoutes() });
    const { result } = await r.poll();
    const text = JSON.stringify(result);
    for (const word of ['formFields', 'isRequired', 'First Name', 'streetAddress']) expect(text, word).not.toContain(word);
  });

  test('a detail carrying canaries in its form, its experience and a filled compensation leaves none of them in the result', async () => {
    const routes = { ...realRoutes(), [detailUrl('56')]: text(fixture('synthetic-detail-form-canary.json')) };
    const r = rig({ routes });
    const { result, classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
    for (const word of ['CANARY-FORM-FIELD-7f3a', 'CANARY-FORM-VALUE-91c2', 'CANARY-MIN-EXPERIENCE-5d8e']) expect(JSON.stringify(result), word).not.toContain(word);
  });

  test('every request carries the accept header, the User-Agent and NOTHING else (no cookie), and never follows a redirect itself', async () => {
    const r = rig({ routes: realRoutes() });
    await r.poll();
    expect(r.fetcher.inits).toHaveLength(3);
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual'); // the guard follows nothing for BambooHR (redirect: none)
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('an answer that sets cookies: they are not stored and not sent on the next request', async () => {
    const routes = realRoutes();
    routes[detailUrl('56')] = { ...routes[detailUrl('56')], headers: { ...routes[detailUrl('56')].headers, 'set-cookie': '__cf_bm=abc; Path=/; HttpOnly; Secure, PHPSESSID=1; Path=/' } };
    const r = rig({ routes });
    await r.poll();
    await r.poll();
    for (const init of r.fetcher.inits) expect(new Headers(init?.headers).has('cookie')).toBe(false);
  });

  test('every request went through the robots gate and the permits of the tenant host, all given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: realRoutes(), robots });
    await r.poll();
    expect(robots.checked).toEqual(requestsOf(r));
    expect(r.permits.acquired).toEqual(Array(3).fill(HOST));
    expect(r.permits.released).toHaveLength(3);
  });

  test('the URLs are exact, built from the validated slug and the id alone; the id is a path segment through encodeURIComponent', () => {
    expect(bamboohrListUrl('avolution')).toBe(LIST_URL);
    expect(LIST_URL).toBe('https://avolution.bamboohr.com/careers/list');
    expect(bamboohrDetailUrl('avolution', '56')).toBe('https://avolution.bamboohr.com/careers/56/detail');
    expect(bamboohrDetailUrl('avolution', '../x?y#z')).toBe('https://avolution.bamboohr.com/careers/..%2Fx%3Fy%23z/detail');
  });

  test('a list id that is not [A-Za-z0-9_-]+ is schema_changed and no detail is requested (backlog 272 d): `..` cannot normalise the path to /detail', async () => {
    for (const id of ['..', '.', '../../x?y', 'a/b']) {
      const odd = listItem(1, { id });
      const r = rig({ routes: { [LIST_URL]: json(listOf([odd])) } });
      const { result, classification } = await r.poll();
      expect(requestsOf(r), id).toEqual([LIST_URL]);
      expect(result, id).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: expect.stringContaining('result[0].id') } });
      expect(classification, id).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    }
  });
});

describe('what is known is presence only (AC-P1): no detail for a posting whose list stamp is the stored one (decision 4)', () => {
  const KNOWN = stampsOf(REAL_ITEMS);

  /** The real list with `change` applied to the item of `id`. */
  const listWithChange = (id: string, change: Record<string, unknown>): FakeRoute => json(listOf(REAL_ITEMS.map((item) => (item.id === id ? { ...item, ...change } : item))));

  test('both known at their stamp: ONE request, both unchanged with the stamp as revision, no content sent, healthy with count 2', async () => {
    const r = rig({ routes: realRoutes(), known: KNOWN });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(body.postings).toEqual([]);
    expect(body.unchanged).toEqual([{ externalId: '56', revision: KNOWN['56'] }, { externalId: '59', revision: KNOWN['59'] }]);
    expect(body.details).toEqual({ required: 0, succeeded: 0, deferred: 0 });
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: 2, complete: true, skippedByAdapter: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });

  test('the stored stamp of one differs: ONLY that detail is asked for; the other is presence only', async () => {
    const r = rig({ routes: realRoutes(), known: { ...KNOWN, '56': 'b1:old:0000000000000000' } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([LIST_URL, detailUrl('56')]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['56']);
    expect(body.unchanged).toEqual([{ externalId: '59', revision: KNOWN['59'] }]);
    expect(body.details).toEqual({ required: 1, succeeded: 1, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });

  test.each([
    { field: 'jobOpeningName', change: { jobOpeningName: 'Enterprise Customer Success Lead' } },
    { field: 'departmentLabel', change: { departmentLabel: 'Sales' } },
    { field: 'employmentStatusLabel', change: { employmentStatusLabel: 'Part Time' } },
    { field: 'atsLocation.city', change: { atsLocation: { country: 'United States', state: 'Virginia', province: null, city: 'Reston' } } },
    { field: 'isRemote', change: { isRemote: true } },
  ])('a change in $field in the list moves the stamp: the detail is fetched again', async ({ change }) => {
    const r = rig({ routes: { ...realRoutes(), [LIST_URL]: listWithChange('56', change) }, known: KNOWN });
    const { result } = await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL, detailUrl('56')]);
    expect(parsed(result).postings.map((posting) => posting.externalId)).toEqual(['56']);
  });

  test('a stored posting that is no longer listed is simply absent from both lists (the lifecycle counts the miss; the adapter reports what it saw)', async () => {
    const r = rig({ routes: realRoutes(), known: { ...KNOWN, '77': 'b1:x:0000000000000000' } });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged.map((item) => item.externalId)).toEqual(['56', '59']);
    expect(requestsOf(r)).toEqual([LIST_URL]);
  });

  test('a posting known at the same stamp is never asked for, even when its detail would say Closed', async () => {
    const routes = { ...realRoutes(), [detailUrl('56')]: text(fixture('synthetic-detail-closed.json')) };
    const r = rig({ routes, known: KNOWN });
    await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// One test per fixture: the FetchResult kind AND the classifier outcome and reason
// ---------------------------------------------------------------------------------------------------------------------------------
describe('the list: every answer, the FetchResult and what the classifier makes of it (decisions 5 and 6)', () => {
  interface Case {
    readonly name: string;
    readonly route: FakeRoute | readonly FakeRoute[];
    readonly result: Partial<FetchResult> & { readonly kind: FetchResult['kind'] };
    readonly outcome: FetchClassification['outcome'];
    readonly reason: FetchClassification['reason'];
    /** Set for a fetch that ends at the first answer: the number of requests it made (a retried status makes more). */
    readonly requests?: number;
    readonly board?: { readonly lastJobCount: number | null };
  }

  const REAL_302 = captured(302, fixture('real-tenant-302.headers.txt'), fixture('real-tenant-302.txt'));

  const CASES: readonly Case[] = [
    // ---- a list that is a board ----
    { name: 'an empty board (totalCount 0, result []): ok, a valid empty board; the classifier judges it (nothing known before: healthy, 0)', route: text(fixture('synthetic-list-empty.json')), result: { kind: 'ok' }, outcome: 'healthy', reason: 'healthy', requests: 1 },
    { name: 'the same board that held 12 postings: the classifier\'s suspect rule, never a silent close', route: text(fixture('synthetic-list-empty.json')), result: { kind: 'ok' }, outcome: 'suspect', reason: 'suspect_drop_to_zero', requests: 1, board: { lastJobCount: 12 } },
    // ---- the count that does not agree is an incomplete run ----
    { name: 'totalCount 2 with one item: INCOMPLETE, never healthy', route: text(fixture('synthetic-list-total-too-high.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'pagination_incomplete', requests: 1 },
    { name: 'totalCount 1 with two items: INCOMPLETE too', route: text(fixture('synthetic-list-total-too-low.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'pagination_incomplete', requests: 1 },
    // ---- a 200 that is not our document ----
    { name: 'an HTML page under 200 and an HTML type: a challenge (the shared D26d sign "HTML where JSON was expected"), never zero jobs', route: { status: 200, headers: HTML, body: fixture('synthetic-list-html-200.html') }, result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged', requests: 1 },
    { name: 'an HTML page under 200 and the JSON type: a challenge too', route: text(fixture('synthetic-list-html-200.html')), result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged', requests: 1 },
    { name: 'an XML document under 200 and an XML type: malformed', route: { status: 200, headers: { 'content-type': 'application/xml' }, body: fixture('synthetic-list-xml-200.xml') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 1 },
    { name: 'an XML document under 200 and the JSON type: markup where JSON was asked for, the shared challenge sign (never zero jobs)', route: text(fixture('synthetic-list-xml-200.xml')), result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged', requests: 1 },
    { name: 'a bare array: schema_changed, never zero jobs', route: text(fixture('synthetic-list-bare-array.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 1 },
    { name: 'truncated JSON', route: text(fixture('synthetic-list-truncated.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 1 },
    { name: 'an empty body under 200', route: text(''), result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 1 },
    { name: 'a wrong content type: valid JSON as text/plain', route: { status: 200, headers: { 'content-type': 'text/plain' }, body: fixture('real-list.json') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 1 },
    { name: 'a wrong content type: application/problem+json', route: { status: 200, headers: { 'content-type': 'application/problem+json' }, body: fixture('real-list.json') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 1 },
    { name: 'a wrong content type: another charset', route: { status: 200, headers: { 'content-type': 'application/json; charset=iso-8859-1' }, body: fixture('real-list.json') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 1 },
    { name: 'a wrong content type: a list of types', route: { status: 200, headers: { 'content-type': 'application/json, text/html' }, body: fixture('real-list.json') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 1 },
    { name: 'the charset utf-8 is accepted (the real answer has none)', route: { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: fixture('synthetic-list-empty.json') }, result: { kind: 'ok' }, outcome: 'healthy', reason: 'healthy', requests: 1 },
    { name: 'no totalCount', route: text(fixture('synthetic-list-no-meta.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 1 },
    { name: 'a repeated id', route: text(fixture('synthetic-list-duplicate-id.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 1 },
    { name: 'an item with no id', route: text(fixture('synthetic-list-missing-id.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 1 },
    { name: 'an item with no name', route: text(fixture('synthetic-list-missing-name.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 1 },
    // ---- the tenant that does not answer a list: a redirect is "not checked", never zero jobs and never a not-found ----
    { name: 'the real 302 to https://www.bamboohr.com (an unknown tenant OR a switched-off careers page): http_error 302, unexpected_status, one request, NOT followed', route: REAL_302, result: { kind: 'http_error', status: 302, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status', requests: 1 },
    { name: 'a 301', route: status(301, { location: 'https://www.bamboohr.com' }), result: { kind: 'http_error', status: 301, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status', requests: 1 },
    { name: 'a 307 and a 308 are the same', route: status(307, { location: 'https://avolution.bamboohr.com/careers/list' }), result: { kind: 'http_error', status: 307, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status', requests: 1 },
    { name: 'a redirect to the very same URL is not followed either', route: status(302, { location: LIST_URL }), result: { kind: 'http_error', status: 302, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status', requests: 1 },
    // ---- a list 404 is never definitive ----
    { name: 'a 404 with the vendor\'s own not_found body (a LIST 404 is NOT definitive: it was never seen)', route: { status: 404, headers: JSON_TYPE, body: fixture('real-detail-404.json') }, result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed', requests: 1 },
    { name: 'a 404 with a generic HTML page', route: { status: 404, headers: HTML, body: fixture('synthetic-404-generic.html') }, result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed', requests: 1 },
    { name: 'a 410', route: status(410), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed', requests: 1 },
    // ---- a challenge and a refusal ----
    { name: 'a 403 (the shared D26d sign): challenged', route: status(403), result: { kind: 'challenged', status: 403 }, outcome: 'failed', reason: 'host_challenged', requests: 1 },
    { name: 'the Cloudflare challenge: 429 + cf-mitigated + an HTML page (SYNTHETIC: never seen on BambooHR)', route: challenge429(fixture('synthetic-challenge-429.html')), result: { kind: 'challenged', status: 429 }, outcome: 'failed', reason: 'host_challenged', requests: 1 },
    { name: 'a 503 carrying cf-mitigated', route: { status: 503, headers: { ...HTML, 'cf-mitigated': 'challenge' }, body: fixture('synthetic-challenge-429.html') }, result: { kind: 'challenged', status: 503 }, outcome: 'failed', reason: 'host_challenged', requests: 1 },
    // ---- rate limits and server errors that are not a challenge ----
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120', definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited', requests: 1 },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited_no_retry_after', requests: 1 },
    { name: 'a 503 with Retry-After', route: status(503, { 'retry-after': '90' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '90', definitiveNotFound: false }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 503 without Retry-After (the guard retries it)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 500 (the guard retries it)', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 206 partial content is not a body', route: status(206, JSON_TYPE, fixture('real-list.json')), result: { kind: 'http_error', status: 206, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status', requests: 1 },
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, board }) => {
    const r = rig({ routes: { [LIST_URL]: route }, ...(board === undefined ? {} : { board }) });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    if (requests !== undefined) expect(requestsOf(r)).toHaveLength(requests);
    // nothing is ever stored from a list that is not a board: no postings, no presence, no healthy receipt
    if (outcome === 'failed' || outcome === 'not_found') expect(classification).toMatchObject({ receiptAdvance: false, applyMisses: false });
    if (result.kind === 'ok' && result.body.kind === 'parsed' && reason === 'pagination_incomplete') {
      expect(result.body.postings).toEqual([]);
      expect(result.body.unchanged).toEqual([]);
      expect(result.body.pagination.complete).toBe(false);
    }
  });

  test('a redirect is never followed: no request to www.bamboohr.com or to any other URL than the list', async () => {
    const r = rig({ routes: { [LIST_URL]: captured(302, fixture('real-tenant-302.headers.txt'), '') } });
    await r.poll();
    expect(requestsOf(r)).toEqual([LIST_URL]);
  });

  test('a 3xx on the list reads "not checked": failed, on the ladder, nothing counted toward gone, nothing suppressed', async () => {
    const r = rig({ routes: { [LIST_URL]: captured(302, fixture('real-tenant-302.headers.txt'), '') }, board: { lastJobCount: 40, consecutiveFailures: 1 } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', notFoundCountsTowardGone: false, suppressPostings: false, applyMisses: false, receiptAdvance: false });
    expect(classification.detail).toBe('unexpected status 302');
  });

  test('the list 404 body is never even read: the not_found shape of the vendor never reaches definitiveNotFound', async () => {
    const r = rig({ routes: { [LIST_URL]: { status: 404, headers: JSON_TYPE, body: fixture('real-detail-404.json') } } });
    const { result } = await r.poll();
    expect(result).toEqual({ kind: 'http_error', status: 404, retryAfterRaw: null, definitiveNotFound: false });
    expect(isDefinitiveNotFound({ status: 404, contentType: 'application/json', bodyText: fixture('real-detail-404.json') })).toBe(false);
  });

  test('invalid UTF-8 in a 200 is malformed, never text with replacement characters', async () => {
    const bytes = new Uint8Array([...new TextEncoder().encode('{"meta":{"totalCount":1},"result":[{"id":"1","jobOpeningName":"Caf'), 0xff, 0xfe, ...new TextEncoder().encode('"}]}')]);
    const r = rig({ fetch: async () => new Response(bytes as BodyInit, { status: 200, headers: JSON_TYPE }) });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'malformed', message: 'the body is not valid UTF-8' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('a leading byte order mark is not part of the JSON', async () => {
    const r = rig({ routes: { [LIST_URL]: text(`﻿${fixture('synthetic-list-empty.json')}`) } });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });
});

describe('the detail: every answer, the FetchResult and what the classifier makes of it (decisions 5, 6 and 7)', () => {
  interface Case {
    readonly name: string;
    /** The answer for the detail of id 56 (the first one asked for). */
    readonly route: FakeRoute | readonly FakeRoute[];
    readonly result: Partial<FetchResult> & { readonly kind: FetchResult['kind'] };
    readonly outcome: FetchClassification['outcome'];
    readonly reason: FetchClassification['reason'];
    /** The requests the run made when it ended at that detail (the list, the first detail and what followed): omitted for a status the guard retries. */
    readonly requests?: number;
  }

  const REAL_302 = captured(302, fixture('real-tenant-302.headers.txt'), fixture('real-tenant-302.txt'));
  const gone = (body = fixture('real-detail-404.json')): FakeRoute => ({ status: 404, headers: JSON_TYPE, body });

  const CASES: readonly Case[] = [
    // ---- a detail that is not what was asked for ----
    { name: 'HTML under 200 and an HTML type: a challenge', route: { status: 200, headers: HTML, body: fixture('synthetic-list-html-200.html') }, result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged', requests: 2 },
    { name: 'XML under an XML type: malformed', route: { status: 200, headers: { 'content-type': 'application/xml' }, body: fixture('synthetic-list-xml-200.xml') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 2 },
    { name: 'a wrong content type', route: { status: 200, headers: { 'content-type': 'text/plain' }, body: fixture('real-detail-56.json') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 2 },
    { name: 'truncated JSON', route: text(fixture('real-detail-56.json').slice(0, 1_000)), result: { kind: 'ok' }, outcome: 'failed', reason: 'body_malformed', requests: 2 },
    { name: 'a bare array', route: text(fixture('synthetic-detail-bare-array.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 2 },
    { name: 'no result', route: text(fixture('synthetic-detail-no-result.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 2 },
    { name: 'no jobOpening', route: text(fixture('synthetic-detail-no-job-opening.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 2 },
    { name: 'no status', route: text(fixture('synthetic-detail-status-missing.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 2 },
    { name: 'no description', route: text(fixture('synthetic-detail-description-null.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 2 },
    { name: 'a description that is only NUL and U+FFFD', route: text(fixture('synthetic-detail-description-unusable.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 2 },
    { name: 'the vendor\'s 404 body under a 200 is not a detail', route: text(fixture('real-detail-404.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'schema_changed', requests: 2 },
    // ---- redirects: the real 302 on a detail ----
    { name: 'the real 302 on a detail: http_error 302, unexpected_status, the loop ends, no second detail, NOT followed', route: REAL_302, result: { kind: 'http_error', status: 302, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status', requests: 2 },
    { name: 'a 301 on a detail', route: status(301, { location: 'https://www.bamboohr.com' }), result: { kind: 'http_error', status: 301, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status', requests: 2 },
    // ---- rate limits, a challenge and a refusal on a detail ----
    { name: 'a 403', route: status(403), result: { kind: 'challenged', status: 403 }, outcome: 'failed', reason: 'host_challenged', requests: 2 },
    { name: '429 + cf-mitigated', route: challenge429(fixture('synthetic-challenge-429.html')), result: { kind: 'challenged', status: 429 }, outcome: 'failed', reason: 'host_challenged', requests: 2 },
    { name: 'a 429 with Retry-After', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120', definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited', requests: 2 },
    { name: 'a 429 without Retry-After (the host waits too: the loop does not go on)', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited_no_retry_after', requests: 2 },
    { name: 'a 503 with Retry-After', route: status(503, { 'retry-after': '90' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '90', definitiveNotFound: false }, outcome: 'failed', reason: 'service_unavailable_retry_after', requests: 2 },
    // ---- any other failure: stop politely, report what we have (Greenhouse's rule): details_failed ----
    { name: 'a 410', route: status(410), result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed', requests: 2 },
    { name: 'a 500 (retried by the guard, then the loop stops)', route: status(500), result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed' },
    { name: 'a 503 without Retry-After (retried by the guard, then the loop stops)', route: status(503), result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed' },
    { name: 'a 404 that is a generic HTML page', route: { status: 404, headers: HTML, body: fixture('synthetic-404-generic.html') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed', requests: 2 },
    { name: 'a 404 that is JSON but not the vendor\'s shape', route: gone(fixture('synthetic-detail-404-other-shape.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed', requests: 2 },
    { name: 'a 404 whose type is another word', route: gone(fixture('synthetic-detail-404-type-other.json')), result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed', requests: 2 },
    { name: 'a 404 with the vendor\'s body under another media type', route: { status: 404, headers: { 'content-type': 'text/plain' }, body: fixture('real-detail-404.json') }, result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed', requests: 2 },
    { name: 'a 404 with the vendor\'s body but too long to be judged', route: gone(`{"type":"not_found","pad":"${'x'.repeat(2_100)}"}`), result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed', requests: 2 },
    { name: 'a 404 with an empty body', route: status(404, JSON_TYPE, ''), result: { kind: 'ok' }, outcome: 'failed', reason: 'details_failed', requests: 2 },
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests }) => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason, receiptAdvance: false, applyMisses: false });
    if (requests !== undefined) expect(requestsOf(r)).toHaveLength(requests);
    expect(requestsOf(r)).not.toContain(detailUrl('59')); // a failed detail ends the loop: the next one is never asked for
    if (reason === 'details_failed' && result.kind === 'ok' && result.body.kind === 'parsed') {
      expect(result.body.postings).toEqual([]);
      expect(result.body.details).toMatchObject({ required: 2, succeeded: 0 });
    }
  });

  test('the vendor\'s own "no such id" 404 on a detail: that posting is NOT built and is counted as skipped, the loop goes on, the run is healthy (not a board failure)', async () => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: { status: 404, headers: captured(404, fixture('real-detail-404.headers.txt'), '').headers, body: fixture('real-detail-404.json') } } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([LIST_URL, detailUrl('56'), detailUrl('59')]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['59']);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: 2, complete: true, skippedByAdapter: 1 });
    expect(body.details).toEqual({ required: 2, succeeded: 2, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 1 });
  });

  test('the 404 is the board\'s only when it answers the very URL asked for: the guard never follows a redirect, so a redirect to a "no such id" page is a redirect', async () => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: status(302, { location: detailUrl('59'), 'content-type': 'application/json' }, fixture('real-detail-404.json')) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 302 });
    expect(requestsOf(r)).toEqual([LIST_URL, detailUrl('56')]);
  });

  test('a detail that fails for ONE id among five: details_failed, the loop stopped there, the postings built so far are not a board', async () => {
    const board = generatedBoard(5);
    const third = detailUrl('103');
    const r = rig({ routes: { ...board.routes, [third]: status(410) } });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([LIST_URL, detailUrl('101'), detailUrl('102'), third]); // 104 and 105 are never asked for
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['101', '102']);
    expect(body.details).toEqual({ required: 5, succeeded: 2, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed', receiptAdvance: false, applyMisses: false });
  });

  test('a detail that is not open is NOT built (principle 1), counted as skipped, and the run goes on: healthy with the other posting', async () => {
    for (const file of ['synthetic-detail-closed.json', 'synthetic-detail-closed-minimal.json']) {
      const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(fixture(file)) } });
      const { result, classification } = await r.poll();
      const body = parsed(result);
      expect(requestsOf(r), file).toEqual([LIST_URL, detailUrl('56'), detailUrl('59')]);
      expect(body.postings.map((posting) => posting.externalId), file).toEqual(['59']);
      expect(body.pagination.skippedByAdapter, file).toBe(1);
      expect(body.details, file).toEqual({ required: 2, succeeded: 2, deferred: 0 });
      expect(classification, file).toMatchObject({ outcome: 'healthy', count: 1 });
    }
  });

  test.each(['Draft', 'Filled', 'Archived', 'Reopen', 'Not open'])('the status %s is not open either', async (jobOpeningStatus) => {
    const board = generatedBoard(2, (_item, n) => (n === 1 ? { jobOpeningStatus } : {}));
    const r = rig({ routes: board.routes });
    const body = parsed((await r.poll()).result);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(['102']);
    expect(body.pagination.skippedByAdapter).toBe(1);
  });

  test('a status in another case is open', async () => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(fixture('synthetic-detail-status-upper-case.json')) } });
    expect(parsed((await r.poll()).result).postings.map((posting) => posting.externalId)).toEqual(['56', '59']);
  });

  test('a posting only closed in this run is still listed in the list: it is never "present" (a stored one that closes becomes a miss by the normal rule)', async () => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(fixture('synthetic-detail-closed.json')) }, known: { '59': stampsOf(REAL_ITEMS)['59'] } });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged.map((item) => item.externalId)).toEqual(['59']);
    expect(body.postings).toEqual([]);
  });
});

describe('the fields of the posting through the adapter: isRemote, the place and the date', () => {
  const oneBoard = (itemChange: Record<string, unknown>, openingChange: Record<string, unknown> = {}) => {
    const item = listItem(1, itemChange);
    return rig({ routes: { [LIST_URL]: json(listOf([item])), [detailUrl('101')]: json(detailOf(item, openingChange)) } });
  };

  test.each([
    { value: true, expected: 'remote' },
    { value: false, expected: null },
    { value: null, expected: null },
    { value: 'true', expected: null },
    { value: 1, expected: null },
  ])('isRemote $value in the list is workplaceRaw $expected, and the run is healthy', async ({ value, expected }) => {
    const r = oneBoard({ isRemote: value });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings[0].workplaceRaw).toBe(expected);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test.each([
    { file: 'synthetic-detail-date-future.json', day: null },
    { file: 'synthetic-detail-date-blank.json', day: null },
    { file: 'synthetic-detail-date-malformed.json', day: null },
    { file: 'synthetic-detail-date-day-after-tomorrow.json', day: null },
    { file: 'synthetic-detail-date-tomorrow.json', day: '2026-12-26' },
  ])('$file: the posted date is $day and the board stays healthy', async ({ file, day }) => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(fixture(file)) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings[0].postedAt).toEqual(day === null ? { value: null, precision: 'unknown' } : { value: new Date(`${day}T00:00:00.000Z`), precision: 'day' });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });

  test('a detail with a country only, with a city only and with neither place builds a posting with what it has', async () => {
    for (const [file, place] of [['synthetic-detail-place-country-only.json', 'United States'], ['synthetic-detail-place-city-only.json', 'McLean'], ['synthetic-detail-place-neither.json', null]] as const) {
      const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(fixture(file)) } });
      const { result, classification } = await r.poll();
      expect(parsed(result).postings[0].locationRaw, file).toBe(place);
      expect(classification, file).toMatchObject({ outcome: 'healthy', count: 2 });
    }
  });

  test('a markup-only description is the empty text and a 300 KB description is cut: both healthy', async () => {
    const markup = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(fixture('synthetic-detail-description-markup-only.json')) } });
    expect(parsed((await markup.poll()).result).postings[0].descriptionText).toBe('');
    const big = rig({ routes: { ...realRoutes(), [detailUrl('56')]: json(detailOf(REAL_ITEMS[0], { description: `<p>${'word '.repeat(60_000)}</p>` })) } });
    const { result, classification } = await big.poll();
    expect(parsed(result).postings[0].descriptionText.length).toBeLessThanOrEqual(100_000);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });

  test('a share URL that points elsewhere is never stored or followed: the posting links to its own page', async () => {
    for (const file of ['synthetic-detail-share-other-tenant.json', 'synthetic-detail-share-other-host.json', 'synthetic-detail-share-other-id.json']) {
      const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(fixture(file)) } });
      const { result } = await r.poll();
      expect(parsed(result).postings[0].url, file).toBe('https://avolution.bamboohr.com/careers/56');
      expect(requestsOf(r), file).toEqual([LIST_URL, detailUrl('56'), detailUrl('59')]);
    }
  });
});

describe('a board of unique ids: a duplicate in the list is a schema change (the external id is the key), and the cap', () => {
  test('MAX_POSTINGS is 1,000: a list of 1,001 is schema_changed after ONE request, never healthy and never stored', async () => {
    const items = Array.from({ length: MAX_POSTINGS + 1 }, (_, i) => listItem(i + 1));
    const r = rig({ routes: { [LIST_URL]: json(listOf(items)) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(requestsOf(r)).toEqual([LIST_URL]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', receiptAdvance: false, applyMisses: false });
  });

  test('a list of exactly MAX_POSTINGS is read in full (and, with no time left for details, is DEFERRED: never healthy before every detail is stored)', async () => {
    const items = Array.from({ length: MAX_POSTINGS }, (_, i) => listItem(i + 1));
    const r = rig({ routes: { [LIST_URL]: json(listOf(items)) }, timeLeftMs: () => 0 });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: MAX_POSTINGS, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 0, succeeded: 0, deferred: MAX_POSTINGS });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false, applyMisses: false });
  });
});

describe('a precondition fault THROWS: it is a data or programmer error, not a board failure (decision 1)', () => {
  test.each([
    { name: 'a board of another ats', board: { ats: 'greenhouse' }, message: 'the BambooHR adapter was given a board of ats "greenhouse"' },
    { name: 'a tenant that is NOT in tenants.json (storyofams redirected on 2026-12-25)', board: { slug: 'storyofams' }, message: 'tenants.json' },
    { name: 'a slug nobody listed', board: { slug: 'ancoranosuchtenant98765' }, message: 'tenants.json' },
    { name: 'a vendor label as the slug', board: { slug: 'www' }, message: 'one of the vendor\'s own labels' },
    { name: 'the api label', board: { slug: 'api' }, message: 'one of the vendor\'s own labels' },
    { name: 'an upper-case slug', board: { slug: 'Avolution' }, message: 'lower-case DNS label' },
    { name: 'a slug with a dot (it would change the host)', board: { slug: 'avolution.evil' }, message: 'lower-case DNS label' },
    { name: 'a slug with a slash', board: { slug: 'avolution/x' }, message: 'lower-case DNS label' },
    { name: 'an empty slug', board: { slug: '' }, message: 'lower-case DNS label' },
    { name: 'a host that is not {slug}.bamboohr.com', board: { host: 'avolution.example.com' }, message: 'not avolution.bamboohr.com' },
    { name: 'the bare vendor host', board: { host: 'www.bamboohr.com' }, message: 'not avolution.bamboohr.com' },
    { name: 'the host of another tenant', board: { host: 'other.bamboohr.com' }, message: 'not avolution.bamboohr.com' },
    { name: 'the host with a port', board: { host: 'avolution.bamboohr.com:443' }, message: 'not avolution.bamboohr.com' },
  ])('$name', async ({ board, message }) => {
    const robots = fakeRobots();
    const r = rig({ routes: realRoutes(), robots, board });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(TypeError);
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    // nothing was asked: no robots question, no permit, no request
    expect(robots.checked).toEqual([]);
    expect(r.permits.acquired).toEqual([]);
    expect(requestsOf(r)).toEqual([]);
  });

  test('the curated tenant itself is fetched', async () => {
    const r = rig({ routes: realRoutes() });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).resolves.toMatchObject({ kind: 'ok' });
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
      if (String(input) === detailUrl('56')) controller.abort();
      return response;
    };
    const r = rig({ routes: realRoutes(), fetch: abortAfterFirstDetail, signal: controller.signal });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(fetcher.calls).toEqual([LIST_URL, detailUrl('56')]); // the second detail is never asked for
    expect(classification).toMatchObject({ outcome: 'aborted', reason: 'aborted' });
  });

  test('an abort while the detail request hangs is aborted', async () => {
    const controller = new AbortController();
    const routes = { ...realRoutes(), [detailUrl('56')]: { hang: true } as FakeRoute };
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
          stream.enqueue(encoder.encode('{"meta":{"totalCount":2},"result":['));
          reachedBody();
          return new Promise<void>(() => undefined); // never another chunk: the read is pending until the abort
        },
      });
      return new Response(body, { status: 200, headers: JSON_TYPE });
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
    const { result, classification } = await timeout.poll();
    expect(result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'timeout' });
  });

  test('a network failure of a detail is a transport error: the loop ends with it, never a healthy run', async () => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: { error: new TypeError('fetch failed') } } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'transport_error', error: 'network' });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'network_error' });
  });
});

describe('the byte cap is exact, streamed, and applies to the list and to a detail', () => {
  const CAP = BAMBOOHR_MAX_RESPONSE_BYTES;

  test('the cap is 2 MiB: 80 times a captured detail, 5 times the list at MAX_POSTINGS', () => {
    expect(CAP).toBe(2 * 1024 * 1024);
    expect(25_480 * 80).toBeLessThanOrEqual(CAP);
    expect(MAX_POSTINGS * 420).toBeLessThan(CAP / 4); // about 0.4 KB an item
  });

  test('a list of exactly the cap is read; one byte more is body_too_large (a failure, never a truncated read)', async () => {
    const base = fixture('synthetic-list-empty.json');
    const exact = base + ' '.repeat(CAP - base.length);
    const ok = rig({ routes: { [LIST_URL]: text(exact) } });
    expect((await ok.poll()).classification).toMatchObject({ outcome: 'healthy', count: 0 });
    const over = rig({ routes: { [LIST_URL]: text(`${exact} `) } });
    const { result, classification } = await over.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
  });

  test('a detail over the cap is body_too_large too, and ends the run', async () => {
    const huge = `${fixture('real-detail-56.json')}${' '.repeat(CAP)}`;
    const r = rig({ routes: { ...realRoutes(), [detailUrl('56')]: text(huge) } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
  });

  test('the cap of the etiquette policy is not the adapter\'s: a policy with a tiny cap is overridden by the adapter\'s own', async () => {
    const r = rig({ routes: realRoutes(), policy: { maxResponseBytes: 500 } });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });
});

describe('the adapter object', () => {
  test('its source is bamboohr and it never reports a definitive not-found for a board', () => {
    const r = rig();
    expect(r.adapter.source).toBe('bamboohr');
    expect(r.adapter.isDefinitiveNotFound({ status: 404, contentType: 'application/json', bodyText: fixture('real-detail-404.json') })).toBe(false);
  });

  test('the constants the brief names', () => {
    expect(MIN_REQUEST_GAP_MS).toBe(2_000);
    expect(MAX_DETAILS_PER_RUN).toBe(75);
  });
});
