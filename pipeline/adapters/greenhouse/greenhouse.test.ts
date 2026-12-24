// Row D7b: the Greenhouse adapter through the REAL guardedFetch, classifyFetch, validatePostings and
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
import { USER_AGENT } from '../../etiquette/policy.ts';
import { HostParkedError } from '../../etiquette/errors.ts';
import { GREENHOUSE_HOST, SLUG_PATTERN } from './adapter.ts';
import { isDefinitiveNotFound } from './notFound.ts';
import { INDEX_URL, boardRef, detailJob, detailUrl, generatedBoard, indexJob, indexOf, json, rig, STAMP, text, type Rig } from './testing/support.ts';

const fixture = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');

const REAL_IDS = [6231027004, 6247174004, 6203089004, 6180005004, 6283245004, 6235282004, 6251950004] as const;
const realIndex = JSON.parse(fixture('real-index.json')) as { jobs: { id: number; updated_at: string }[] };
/** The stored revisions of a board that has seen the real feed already. */
const REAL_KNOWN: Record<string, string> = Object.fromEntries(realIndex.jobs.map((job) => [String(job.id), job.updated_at]));

function realRoutes(): Record<string, FakeRoute> {
  const routes: Record<string, FakeRoute> = { [INDEX_URL]: text(fixture('real-index.json')) };
  for (const id of REAL_IDS) routes[detailUrl(id)] = text(fixture(`real-detail-${id}.json`));
  return routes;
}

const status = (code: number, headers: Record<string, string> = {}, body = ''): FakeRoute => ({ status: code, headers, body });

function parsed(result: FetchResult) {
  if (result.kind !== 'ok' || result.body.kind !== 'parsed') throw new Error(`expected an ok parsed result, got ${JSON.stringify(result).slice(0, 200)}`);
  return result.body;
}

const requestsOf = (r: Rig) => r.fetcher.calls;

describe('the real board, end to end through the real classifier', () => {
  test('7 listed jobs, none known: 1 index request and 7 detail requests, in index order, one at a time', async () => {
    const r = rig({ routes: realRoutes() });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([INDEX_URL, ...realIndex.jobs.map((job) => detailUrl(job.id))]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual(realIndex.jobs.map((job) => String(job.id)));
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 1, totalReported: 7, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 7, succeeded: 7 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 7, receiptAdvance: true, applyMisses: true });
    // Every posting survives normalisation with its revision, department and a description hash.
    for (const posting of body.postings) {
      const normalized = normalizePosting(posting);
      expect(normalized.atsRevision).toBe(posting.revision);
      expect(normalized.descHash).not.toBeNull();
      expect(normalized.departmentRaw).not.toBeNull();
    }
  });

  test('every request carries the accept header, the User-Agent and nothing else, and never follows a redirect itself', async () => {
    const r = rig({ routes: realRoutes() });
    await r.poll();
    expect(r.fetcher.inits).toHaveLength(8);
    for (const init of r.fetcher.inits) {
      expect([...new Headers(init?.headers).entries()].sort()).toEqual([['accept', 'application/json'], ['user-agent', USER_AGENT]]);
      expect(init?.redirect).toBe('manual');
      expect(init?.method ?? 'GET').toBe('GET');
    }
  });

  test('every request went through the robots gate and the permits of the one Greenhouse host, all given back', async () => {
    const robots = fakeRobots();
    const r = rig({ routes: realRoutes(), robots });
    await r.poll();
    expect(robots.checked).toEqual(requestsOf(r));
    expect(r.permits.acquired).toEqual(Array(8).fill(GREENHOUSE_HOST));
    expect(r.permits.released).toHaveLength(8);
  });

  test('the revision of a posting is the DETAIL\'s updated_at: a job edited between index and detail is stored with its newer stamp', async () => {
    const jobs = [indexJob(1)];
    const r = rig({ routes: { [INDEX_URL]: json(indexOf(jobs)), [detailUrl(jobs[0].id as number)]: json(detailJob(jobs[0], { updated_at: '2026-11-02T08:00:00-04:00', title: 'Role 1 (edited)' })) } });
    const body = parsed((await r.poll()).result);
    expect(body.postings[0]).toMatchObject({ titleRaw: 'Role 1 (edited)', revision: '2026-11-02T08:00:00-04:00' });
  });

  test('a detail whose stamp is OLDER than the index\'s is stored as it is: the next poll sees a difference and refetches', async () => {
    const jobs = [indexJob(1)];
    const r = rig({ routes: { [INDEX_URL]: json(indexOf(jobs)), [detailUrl(jobs[0].id as number)]: json(detailJob(jobs[0], { updated_at: '2026-10-30T08:00:00-04:00' })) } });
    expect(parsed((await r.poll()).result).postings[0].revision).toBe('2026-10-30T08:00:00-04:00');
  });
});

describe('the index failures (one fixture each): the result and the classification', () => {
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
    { name: 'the real board 404', route: status(404, { 'content-type': 'application/json' }, fixture('real-board-404.json')), result: { kind: 'http_error', status: 404, definitiveNotFound: true, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_definitive', gone: true },
    { name: 'a proxy 404 (HTML)', route: status(404, { 'content-type': 'text/html' }, fixture('synthetic-generic-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with an empty body', route: status(404, { 'content-type': 'application/json' }, ''), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 404 with other JSON', route: status(404, { 'content-type': 'application/json' }, '{"message":"nope"}'), result: { kind: 'http_error', status: 404, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 (never definitive here)', route: status(410, { 'content-type': 'application/json' }, fixture('real-board-404.json')), result: { kind: 'http_error', status: 410, definitiveNotFound: false }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 500', route: status(500), result: { kind: 'http_error', status: 500, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: 'a 502 (retried twice by guardedFetch, then reported)', route: status(502), result: { kind: 'http_error', status: 502 }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 without Retry-After (retried twice, then an ordinary server error)', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null }, outcome: 'failed', reason: 'server_error', requests: 3 },
    { name: 'a 503 with Retry-After: 120 (not retried: the host is parked)', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120' }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: 'a 429 with Retry-After: 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120' }, outcome: 'failed', reason: 'rate_limited' },
    { name: 'a 429 without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: 'a 403', route: status(403), result: { kind: 'http_error', status: 403, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    // D8a-3, inherited from guardedFetch: a 2xx other than 200 is never a complete index, even with a valid body.
    { name: 'a 206 Partial Content index with a valid body (D8a-3)', route: json(indexOf([indexJob(1)]), { status: 206, headers: { 'content-type': 'application/json', 'content-range': 'items 0-0/2' } }), result: { kind: 'http_error', status: 206, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a 204 index (D8a-3)', route: status(204), result: { kind: 'http_error', status: 204, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'an HTML page served with a 200', route: text(fixture('synthetic-html-200.html'), { headers: { 'content-type': 'text/html' } }), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a truncated JSON body', route: text(fixture('synthetic-truncated-index.json')), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'an empty 200', route: text(''), result: { kind: 'ok', status: 200, body: { kind: 'malformed' } as never }, outcome: 'failed', reason: 'body_malformed' },
    ...[
      'synthetic-schema-no-jobs.json',
      'synthetic-schema-jobs-object.json',
      'synthetic-schema-total-string.json',
      'synthetic-schema-job-without-id.json',
      'synthetic-schema-id-string.json',
      'synthetic-schema-bad-first-published.json',
      'synthetic-schema-duplicate-id.json',
    ].map((file): Case => ({ name: `the schema change ${file}`, route: text(fixture(file)), result: { kind: 'ok', status: 200, body: { kind: 'schema_changed' } as never }, outcome: 'failed', reason: 'schema_changed' })),
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, requests, gone }) => {
    const r = rig({ routes: { [INDEX_URL]: route } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason });
    expect(classification.notFoundCountsTowardGone).toBe(gone === true);
    expect(requestsOf(r)).toHaveLength(requests ?? 1);
  });

  test('the schema message of a schema change names a path and no value', async () => {
    const r = rig({ routes: { [INDEX_URL]: text(fixture('synthetic-schema-total-string.json')) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'meta.total is not a non-negative integer' } });
  });

  test('an empty board is healthy with count 0 when nothing was stored', async () => {
    const r = rig({ routes: { [INDEX_URL]: text(fixture('synthetic-empty.json')) } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([INDEX_URL]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0, receiptAdvance: true });
  });

  test('an empty board is suspect against a stored count (1 to 0 and 5 to 0 alike)', async () => {
    for (const stored of [1, 5]) {
      const r = rig({ routes: { [INDEX_URL]: text(fixture('synthetic-empty.json')) }, board: { lastJobCount: stored } });
      const { classification } = await r.poll();
      expect(classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false, receiptAdvance: false });
    }
  });

  test('meta.total that disagrees with the list is a failure, not a count', async () => {
    const jobs = [indexJob(1), indexJob(2)];
    const r = rig({ routes: { [INDEX_URL]: json(indexOf(jobs, 3)), ...Object.fromEntries(jobs.map((job) => [detailUrl(job.id as number), json(detailJob(job))])) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'pagination_total_mismatch' });
  });

  test('a posting the validator refuses (a URL that is not a URL) fails the whole board, as D2 decided', async () => {
    const job = indexJob(1, { absolute_url: 'not a url' });
    const r = rig({ routes: { [INDEX_URL]: json(indexOf([job])), [detailUrl(job.id as number)]: json(detailJob(job)) } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });
});

describe('the index 404 is definitive only for the board URL and a complete body (D7b-1)', () => {
  const realBody = fixture('real-board-404.json');
  const JSON_404 = { 'content-type': 'application/json' };

  test('a same-host redirect from the index to a job detail URL, and that detail\'s captured 404, is NOT definitive', async () => {
    const detail = detailUrl(7_000_000_001);
    const r = rig({ routes: { [INDEX_URL]: status(301, { location: detail }), [detail]: status(404, JSON_404, realBody) } });
    const { result, classification } = await r.poll();
    expect(requestsOf(r)).toEqual([INDEX_URL, detail]);
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a same-host redirect to ANOTHER board\'s index and its 404 is not definitive either (the answer is not for the URL we asked)', async () => {
    const other = `https://${GREENHOUSE_HOST}/v1/boards/other/jobs`;
    const r = rig({ routes: { [INDEX_URL]: status(302, { location: other }), [other]: status(404, JSON_404, realBody) } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
  });

  test('a redirect that comes back to the index URL itself and ends in the captured 404 is definitive (the final URL is the one we asked for)', async () => {
    const hop = `${INDEX_URL}?x=1`;
    const r = rig({ routes: { [INDEX_URL]: [status(301, { location: hop }), status(404, JSON_404, realBody)], [hop]: status(301, { location: INDEX_URL }) } });
    const { result } = await r.poll();
    expect(requestsOf(r)).toEqual([INDEX_URL, hop, INDEX_URL]);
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
    const r = rig({ routes: { [INDEX_URL]: status(404, JSON_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });

  test('a body of exactly the probe cap that is the whole JSON is still definitive (the boundary)', async () => {
    const body = padded(2_000);
    expect(body).toHaveLength(2_000);
    const r = rig({ routes: { [INDEX_URL]: status(404, JSON_404, body) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: true });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_definitive', notFoundCountsTowardGone: true });
  });

  test('a comma-separated list of media types is not application/json, so the 404 is not definitive (D8c-2)', async () => {
    const r = rig({ routes: { [INDEX_URL]: status(404, { 'content-type': 'application/json; charset=utf-8, text/html' }, realBody) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });
});

describe('429 and 503 with Retry-After: the host is parked and the board honours the header', () => {
  test('Retry-After: 120 parks the host for 120 s, and the board waits the larger of the ladder step and the header', async () => {
    const r = rig({ routes: { [INDEX_URL]: status(429, { 'retry-after': '120' }) } });
    const { classification } = await r.poll();
    expect(r.permits.parked).toEqual([{ host: GREENHOUSE_HOST, until: new Date(r.clock.now().getTime() + 120_000) }]);
    expect(classification.parkHost).toEqual({ host: GREENHOUSE_HOST, until: new Date(r.clock.now().getTime() + 120_000) });
    expect(classification.retry).toMatchObject({ kind: 'retry_after' });
    expect((classification.retry as { afterMs: number }).afterMs).toBeGreaterThanOrEqual(120_000);
  });

  test('a header longer than the ladder step is honoured in full (4 h)', async () => {
    const r = rig({ routes: { [INDEX_URL]: status(429, { 'retry-after': '14400' }) } });
    const { classification } = await r.poll();
    expect(classification.retry).toMatchObject({ kind: 'retry_after', afterMs: 14_400_000 });
    expect(r.permits.parked[0].until).toEqual(new Date(r.clock.now().getTime() + 14_400_000));
  });

  test('a 429 without a header parks the host for the floor', async () => {
    const r = rig({ routes: { [INDEX_URL]: status(429) } });
    await r.poll();
    expect(r.permits.parked).toEqual([{ host: GREENHOUSE_HOST, until: new Date(r.clock.now().getTime() + DEFAULT_POLICY.minRateLimitWaitMs) }]);
  });
});

describe('a failing detail', () => {
  const failAt = (position: number, route: FakeRoute | readonly FakeRoute[]) => rig({ routes: { ...realRoutes(), [detailUrl(REAL_IDS[position])]: route } });

  test('a detail 404 (the job vanished between index and detail) is NEVER a board not-found: details_failed, nothing counts toward gone', async () => {
    const r = failAt(2, status(404, { 'content-type': 'application/json' }, fixture('real-board-404.json')));
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(body.details).toEqual({ required: 7, succeeded: 2 });
    expect(body.postings.map((posting) => posting.externalId)).toEqual([String(REAL_IDS[0]), String(REAL_IDS[1])]);
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(REAL_IDS[0]), detailUrl(REAL_IDS[1]), detailUrl(REAL_IDS[2])]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed', notFoundCountsTowardGone: false, applyMisses: false, receiptAdvance: false });
  });

  test.each([
    ['a 500', status(500)],
    ['a 403', status(403)],
    ['a 410', status(410)],
    ['a 301 to another host (not followed)', status(301, { location: 'https://elsewhere.example/job' })],
  ] as const)('%s on the first detail stops the loop and fails the board with details_failed', async (_name, route) => {
    const r = failAt(0, route);
    const { result, classification } = await r.poll();
    expect(parsed(result).details).toEqual({ required: 7, succeeded: 0 });
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(REAL_IDS[0])]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed' });
  });

  test('a 503 without Retry-After is retried by guardedFetch (3 requests) and then stops the loop with details_failed', async () => {
    const r = failAt(1, status(503));
    const { result, classification } = await r.poll();
    expect(requestsOf(r).filter((url) => url === detailUrl(REAL_IDS[1]))).toHaveLength(3);
    expect(parsed(result).details).toEqual({ required: 7, succeeded: 1 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed' });
  });

  test('a detail 429 stops the loop AT ONCE, returns http_error with the header, and parks the host: the later details are never requested', async () => {
    const r = failAt(1, status(429, { 'retry-after': '300' }));
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'http_error', status: 429, retryAfterRaw: '300', definitiveNotFound: false });
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(REAL_IDS[0]), detailUrl(REAL_IDS[1])]);
    expect(r.permits.parked).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'rate_limited', parkHost: { host: GREENHOUSE_HOST } });
  });

  test('a detail 503 with Retry-After is the same: at once, http_error, the board waits', async () => {
    const r = failAt(0, status(503, { 'retry-after': '300' }));
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'http_error', status: 503, retryAfterRaw: '300', definitiveNotFound: false });
    expect(requestsOf(r)).toHaveLength(2);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'service_unavailable_retry_after' });
  });

  test('a detail 503 with an unusable Retry-After is still returned at once (the header is there); the classifier files it as a server error', async () => {
    const r = failAt(0, status(503, { 'retry-after': 'soon' }));
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 503, retryAfterRaw: 'soon' });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'server_error' });
  });

  test.each([
    ['invalid JSON', text(fixture('synthetic-detail-invalid.json')), 'body_malformed'],
    ['an HTML page', text(fixture('synthetic-html-200.html')), 'body_malformed'],
    ['an unrelated shape', text(fixture('synthetic-detail-unrelated.json')), 'schema_changed'],
    ['another job\'s id', text(fixture(`real-detail-${REAL_IDS[3]}.json`)), 'schema_changed'],
  ] as const)('a 200 detail that is %s fails the board with %s', async (_name, route, reason) => {
    const r = failAt(0, route);
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: reason === 'body_malformed' ? 'malformed' : 'schema_changed' } });
    expect(requestsOf(r)).toHaveLength(2);
    expect(classification).toMatchObject({ outcome: 'failed', reason });
  });

  test.each([
    ['a missing content key', (job: Record<string, unknown>) => void delete job.content],
    ['a null content', (job: Record<string, unknown>) => void (job.content = null)],
    ['a content that is a number', (job: Record<string, unknown>) => void (job.content = 5)],
  ])('a changed detail with %s fails the board with schema_changed (D7b-2): it is never an empty description', async (_name, change) => {
    const job = indexJob(1);
    const detail = detailJob(job, { updated_at: '2026-11-02T08:00:00-04:00' });
    change(detail);
    const r = rig({ routes: { [INDEX_URL]: json(indexOf([job])), [detailUrl(job.id as number)]: json(detail) }, known: { [String(job.id)]: 'an older stamp' } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'ok', status: 200, body: { kind: 'schema_changed', message: 'detail.content is not a string' } });
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(job.id as number)]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed', applyMisses: false, receiptAdvance: false });
  });

  test('an explicit empty content is a confirmed empty description: the posting is built and stored empty', async () => {
    const job = indexJob(1);
    const r = rig({ routes: { [INDEX_URL]: json(indexOf([job])), [detailUrl(job.id as number)]: json(detailJob(job, { content: '' })) } });
    const { result, classification } = await r.poll();
    expect(parsed(result).postings[0].descriptionText).toBe('');
    expect(classification).toMatchObject({ outcome: 'healthy', count: 1 });
  });

  test('a finite numeric requisition_id (342.5) is accepted and a non-finite one is schema_changed (D7b-5)', async () => {
    const ok = indexJob(1, { requisition_id: 342.5 });
    const r = rig({ routes: { [INDEX_URL]: json(indexOf([ok])), [detailUrl(ok.id as number)]: json(detailJob(ok)) } });
    expect(parsed((await r.poll()).result).postings[0].requisitionId).toBe('342.5');

    const bad = indexJob(2, { requisition_id: 'PLACEHOLDER' });
    const body = JSON.stringify(indexOf([bad])).replace('"PLACEHOLDER"', '1e999');
    const r2 = rig({ routes: { [INDEX_URL]: text(body) } });
    const { result, classification } = await r2.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed', message: 'jobs[0].requisition_id is not a string or a finite number' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  test('the unchanged postings of a failed poll are still reported as presence only', async () => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl(REAL_IDS[0])]: status(500) }, known: { [String(REAL_IDS[1])]: '2026-11-10T04:48:39-05:00' } });
    const body = parsed((await r.poll()).result);
    expect(body.unchanged).toEqual([{ externalId: String(REAL_IDS[1]), revision: '2026-11-10T04:48:39-05:00' }]);
    expect(body.details).toEqual({ required: 6, succeeded: 0 });
  });

  test('a detail response over the byte cap is body_too_large for the whole poll', async () => {
    const r = rig({ routes: realRoutes(), policy: { maxResponseBytes: 3_000 } });
    // The index (about 5 KB) is over the cap already: the poll ends there.
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: 3_000 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
    expect(requestsOf(r)).toEqual([INDEX_URL]);
  });

  test('a detail over the cap while the index fits is body_too_large too', async () => {
    const big = detailJob(indexJob(1), { content: '&lt;p&gt;' + 'x'.repeat(5_000) + '&lt;/p&gt;' });
    const job = indexJob(1);
    const r = rig({ routes: { [INDEX_URL]: json(indexOf([job])), [detailUrl(job.id as number)]: json(big) }, policy: { maxResponseBytes: 2_000 } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: 2_000 });
    expect(classification.reason).toBe('body_too_large');
  });
});

describe('unchanged or owed: the stored revision decides (backlog 185)', () => {
  test('every job at its stored revision: exactly ONE request, presence only, healthy with the full count', async () => {
    const r = rig({ routes: realRoutes(), known: REAL_KNOWN });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toEqual([INDEX_URL]);
    expect(body.postings).toEqual([]);
    expect(body.unchanged).toEqual(realIndex.jobs.map((job) => ({ externalId: String(job.id), revision: job.updated_at })));
    expect(body.details).toEqual({ required: 0, succeeded: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 7 });
  });

  test('3 owed details: exactly 4 requests, 4 unchanged', async () => {
    const known = { ...REAL_KNOWN };
    for (const id of [REAL_IDS[0], REAL_IDS[2], REAL_IDS[4]]) known[String(id)] = 'an older stamp';
    const r = rig({ routes: realRoutes(), known });
    const body = parsed((await r.poll()).result);
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(REAL_IDS[0]), detailUrl(REAL_IDS[2]), detailUrl(REAL_IDS[4])]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([REAL_IDS[0], REAL_IDS[2], REAL_IDS[4]].map(String));
    expect(body.unchanged).toHaveLength(4);
    expect(body.details).toEqual({ required: 3, succeeded: 3 });
  });

  test('a job absent from known (new, closed earlier, or stored without a stamp) always gets its detail', async () => {
    const known = { ...REAL_KNOWN };
    delete known[String(REAL_IDS[5])];
    const r = rig({ routes: realRoutes(), known });
    const body = parsed((await r.poll()).result);
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(REAL_IDS[5])]);
    expect(body.postings.map((posting) => posting.externalId)).toEqual([String(REAL_IDS[5])]);
  });

  test('the comparison is exact: a stamp that differs only in format is a change', async () => {
    const known = { ...REAL_KNOWN, [String(REAL_IDS[0])]: '2026-10-29T13:58:28Z' }; // the same instant, spelled differently
    const r = rig({ routes: realRoutes(), known });
    await r.poll();
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(REAL_IDS[0])]);
  });

  test('known ids that are no longer listed are ignored', async () => {
    const r = rig({ routes: realRoutes(), known: { ...REAL_KNOWN, '999': 'x' } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([INDEX_URL]);
    expect(classification.count).toBe(7);
  });

  test('a 732-job board with 20 changed postings makes exactly 21 requests', async () => {
    const { routes, jobs } = generatedBoard(732);
    const known = Object.fromEntries(jobs.map((job, i) => [String(job.id), i < 20 ? 'an older stamp' : STAMP]));
    const r = rig({ routes, known });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(requestsOf(r)).toHaveLength(21);
    expect(body.postings).toHaveLength(20);
    expect(body.unchanged).toHaveLength(712);
    expect(body.pagination.totalReported).toBe(732);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 732 });
  });

  test('the same 732-job board with nothing known is 733 requests (the first poll of a board)', async () => {
    const { routes } = generatedBoard(732);
    const r = rig({ routes });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toHaveLength(733);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 732 });
  });

  test('152 real titles and locations (the captured board) validate as one healthy board', async () => {
    const titles = JSON.parse(fixture('real-titles.json')) as { title: string; location: string }[];
    const { routes } = generatedBoard(152);
    const jobs = titles.map((row, i) => indexJob(i + 1, { title: row.title, location: { name: row.location } }));
    routes[INDEX_URL] = json(indexOf(jobs));
    jobs.forEach((job) => void (routes[detailUrl(job.id as number)] = json(detailJob(job))));
    const r = rig({ routes });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 152, issues: [] });
  });
});

describe('abort, robots, hosts and transport', () => {
  test('an abort between two details returns aborted and requests nothing more', async () => {
    const controller = new AbortController();
    const base = rig({ routes: realRoutes() });
    const r = rig({
      routes: realRoutes(),
      signal: controller.signal,
      fetch: async (input, init) => {
        const response = await base.fetcher(input, init);
        if (String(input) === detailUrl(REAL_IDS[0])) controller.abort();
        return response;
      },
    });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(base.fetcher.calls).toEqual([INDEX_URL, detailUrl(REAL_IDS[0])]);
    expect(classification).toMatchObject({ outcome: 'aborted', reason: 'aborted' });
  });

  test('a signal already aborted: aborted before any request', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = rig({ routes: realRoutes(), signal: controller.signal });
    const { result } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(requestsOf(r)).toEqual([]);
  });

  test('an abort during the index request is aborted, not a transport error', async () => {
    const controller = new AbortController();
    const r = rig({ routes: { [INDEX_URL]: { hang: true } }, signal: controller.signal });
    const pending = r.poll();
    await Promise.resolve();
    controller.abort();
    const { result } = await pending;
    expect(result).toEqual({ kind: 'aborted' });
  });

  test('robots disallows the host: robots_blocked before any request, suppressing the postings', async () => {
    const r = rig({ routes: realRoutes(), robots: fakeRobots({ kind: 'disallowed' }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'blocked', reason: 'robots_disallowed', suppressPostings: true });
  });

  test('robots that cannot be refreshed defers the board', async () => {
    const r = rig({ routes: realRoutes(), robots: fakeRobots({ kind: 'refresh_failed_expired' }) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_refresh_failed' });
    expect(requestsOf(r)).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'defer', reason: 'robots_refresh_failed' });
  });

  test('robots that starts disallowing in the middle of a poll ends it with robots_blocked and no postings', async () => {
    const calls: string[] = [];
    const robots: RobotsGate = {
      async check(url) {
        calls.push(url);
        return calls.length >= 3 ? { kind: 'disallowed' } : { kind: 'allowed' };
      },
    };
    const r = rig({ routes: realRoutes(), robots });
    const { result } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(requestsOf(r)).toEqual([INDEX_URL, detailUrl(REAL_IDS[0])]);
  });

  test('a cross-host redirect is not followed: unexpected_status, one request', async () => {
    const r = rig({ routes: { [INDEX_URL]: status(302, { location: 'https://evil.example/v1/boards/figma/jobs' }) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 302, definitiveNotFound: false });
    expect(requestsOf(r)).toEqual([INDEX_URL]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
  });

  test('a same-host https redirect is followed by guardedFetch (the adapter does nothing special)', async () => {
    const moved = `https://${GREENHOUSE_HOST}/v1/boards/figma/jobs?x=1`;
    const r = rig({ routes: { [INDEX_URL]: status(301, { location: moved }), [moved]: text(fixture('synthetic-empty.json')) } });
    const { classification } = await r.poll();
    expect(requestsOf(r)).toEqual([INDEX_URL, moved]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });

  test('an index over the byte cap is body_too_large (backlog 169: the adapter relies on the cap)', async () => {
    const r = rig({ routes: { [INDEX_URL]: text(fixture('real-index.json')) }, policy: { maxResponseBytes: 1_000 } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: 1_000 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
  });

  test('a TimeoutError out of fetch is transport_error timeout (backlog 171)', async () => {
    const r = rig({ routes: { [INDEX_URL]: { error: timeoutError() } } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'timeout' });
  });

  test('a network failure is transport_error network, and a stray AbortError out of fetch with a live signal is a network failure too', async () => {
    for (const error of [new Error('ECONNRESET'), abortError()]) {
      const r = rig({ routes: { [INDEX_URL]: { error } } });
      const { result, classification } = await r.poll();
      expect(result).toMatchObject({ kind: 'transport_error', error: 'network' });
      expect(classification).toMatchObject({ outcome: 'failed', reason: 'network_error' });
    }
  });

  test('a parked host is host_unavailable (a defer), not a failure of the board', async () => {
    const r = rig({ routes: realRoutes() });
    const until = new Date('2026-12-22T12:00:00.000Z');
    const parkedCtx = { ...r.ctx, permits: { acquire: async () => { throw new HostParkedError(GREENHOUSE_HOST, until); }, park: async () => undefined } };
    const result = await r.adapter.fetchBoard(r.board, parkedCtx);
    expect(result).toEqual({ kind: 'host_unavailable', reason: 'parked', until });
    expect(requestsOf(r)).toEqual([]);
  });

  test('a TimeoutError on a detail ends the poll as the same transport timeout', async () => {
    const r = rig({ routes: { ...realRoutes(), [detailUrl(REAL_IDS[1])]: { error: timeoutError() } } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    expect(classification.reason).toBe('timeout');
  });
});

describe('preconditions throw (a programmer or data error, never a board failure)', () => {
  const CASES: ReadonlyArray<readonly [string, Parameters<typeof boardRef>[0], RegExp]> = [
    ['the wrong ats', { ats: 'lever' }, /ats "lever"/],
    ['the wrong host', { host: 'boards.greenhouse.io' }, /host "boards.greenhouse.io"/],
    ['a host with a port', { host: `${GREENHOUSE_HOST}:8443` }, /host/],
    ['a slug with a slash', { slug: 'a/b' }, /slug/],
    ['a slug of ".."', { slug: '..' }, /slug/],
    ['an empty slug', { slug: '' }, /slug/],
    ['a slug with a question mark', { slug: 'a?b' }, /slug/],
    ['a slug with a space', { slug: 'a b' }, /slug/],
    ['a slug with a percent escape', { slug: 'a%2Fb' }, /slug/],
    ['a slug with a dot', { slug: 'a.b' }, /slug/],
    ['a slug of 101 characters', { slug: 'a'.repeat(101) }, /slug/],
  ];

  test.each(CASES)('%s', async (_name, overrides, message) => {
    const r = rig({ routes: realRoutes(), board: overrides });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(requestsOf(r)).toEqual([]);
  });

  test.each(['a', 'A-b_9', 'a'.repeat(100), 'figma'])('the slug %s is fine', (slug) => {
    expect(SLUG_PATTERN.test(slug)).toBe(true);
  });

  test('the adapter says what it is', () => {
    const { adapter } = rig();
    expect(adapter.source).toBe('greenhouse');
    expect(adapter.isDefinitiveNotFound).toBe(isDefinitiveNotFound);
  });
});

describe('D15b (backlog 244e): a first poll that would outlast its time stops politely and defers the rest', () => {
  const MINUTE = 60_000;

  test('a 40-job board at 27 s a request with 5 minutes left: the details stop before the deadline, the rest is deferred, nothing is aborted', async () => {
    const { routes } = generatedBoard(40);
    let clock: { advance(ms: number): void; now(): Date } | null = null;
    const r: Rig = rig({
      routes,
      timeLeftMs: (c) => {
        clock = c;
        return Math.max(0, 5 * MINUTE - (c.now().getTime() - new Date('2026-12-22T10:00:00.000Z').getTime()));
      },
      fetch: async (input, init) => {
        clock?.advance(27_000);
        return r.fetcher(input, init);
      },
    });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    // the time left is read before each detail: 300 s, 27 s per request, 20 s margin: after the index and 9 details 30 s are left (asked), after the tenth 3 s are left (under the margin, not yet past the deadline): stop
    expect(body.postings.length).toBeGreaterThan(0);
    expect(body.postings.length).toBeLessThan(40);
    expect(body.details).toEqual({ required: body.postings.length, succeeded: body.postings.length, deferred: 40 - body.postings.length });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(r.clock.now().getTime() - new Date('2026-12-22T10:00:00.000Z').getTime()).toBeLessThanOrEqual(5 * MINUTE);
  });

  test('plenty of time, or no time known: every owed detail is fetched, exactly as before (no `deferred` key)', async () => {
    const { routes } = generatedBoard(12);
    const withTime = rig({ routes, timeLeftMs: () => 15 * MINUTE });
    expect(parsed((await withTime.poll()).result).details).toEqual({ required: 12, succeeded: 12 });
    const without = rig({ routes });
    expect(parsed((await without.poll()).result).details).toEqual({ required: 12, succeeded: 12 });
  });

  test('the next run, with the first one\'s jobs known, fetches only the rest and completes', async () => {
    const { routes, jobs } = generatedBoard(10);
    const first = rig({ routes, timeLeftMs: () => 15 * MINUTE });
    // 6 saved, 4 owed: simulate the first run's slice by telling the second what it already has
    const known = Object.fromEntries(jobs.slice(0, 6).map((job) => [String(job.id), String(job.updated_at)]));
    const second = rig({ routes, known, timeLeftMs: () => 15 * MINUTE });
    const body = parsed((await second.poll()).result);
    expect(body.postings).toHaveLength(4);
    expect(body.unchanged).toHaveLength(6);
    void first;
  });
});
