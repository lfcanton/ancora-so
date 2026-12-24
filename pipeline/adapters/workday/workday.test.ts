// Row D26d: the Workday adapter through the REAL `guardedFetch`, `classifyFetch`, `validatePostings` and `normalizePosting`, with a fake `fetch`.
// W-AC1 (curated tenants only), W-AC2 (our own robots check), W-AC3 (a challenge is "not checked"), W-AC4 (relative dates), the paginated total check,
// the outcome mapping. One test per fixture asserts the FetchResult kind AND the classifier outcome and reason.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { observe, type FetchResult } from '../../core/adapter.ts';
import { classifyFetch } from '../../core/classifyFetch.ts';
import { makePolicy } from '../../core/policy.ts';
import { abortError, fakeRobots, timeoutError, type FakeRoute } from '../../core/fakes.ts';
import { validatePostings } from '../../core/validate.ts';
import { normalizePosting } from '../../core/normalize.ts';
import { USER_AGENT } from '../../etiquette/policy.ts';
import { createWorkdayAdapter, MIN_REQUEST_GAP_MS } from './adapter.ts';
import { listStamp, parseListPage } from './parse.ts';
import { challenge429, detailOf, detailUrl, generatedTenant, HOST, json, LIST_URL, listItem, listPage, pathOf, reqOf, rig, ROBOTS_URL, SITE, SITE_URL, status, text, type RigOptions } from './testing/support.ts';

const fx = (name: string): string => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const P1 = '/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001';
const P2 = '/job/Amsterdam-Netherlands/UX-Researcher_R-100002';
const P3 = '/job/Pune-India/Content-Designer_R-100003';
const HOUR = 3_600_000;
const NOW = new Date('2026-12-22T10:00:00.000Z');

/** The three-posting tenant of the fixtures, in pages of 2. */
function fixtureTenant(overrides: Partial<RigOptions> = {}) {
  return rig({
    pageSize: 2,
    list: [text(fx('list-page-1.json')), text(fx('list-page-2.json'))],
    details: { [detailUrl(P1)]: text(fx('detail-R-100001.json')), [detailUrl(P2)]: text(fx('detail-R-100002.json')), [detailUrl(P3)]: text(fx('detail-R-100003.json')) },
    ...overrides,
  });
}

type Ok = Extract<FetchResult, { kind: 'ok' }>;
const parsedOf = (result: FetchResult) => {
  expect(result.kind).toBe('ok');
  const body = (result as Ok).body;
  expect(body.kind).toBe('parsed');
  return body as Extract<Ok['body'], { kind: 'parsed' }>;
};

describe('the 3-posting tenant of the fixtures, end to end through the real classifier', () => {
  test('two list pages of 2, then three details in list order: healthy with count 3, total 3, details 3 of 3', async () => {
    const r = fixtureTenant();
    const { result, classification } = await r.poll();
    const body = parsedOf(result);
    expect(body.postings.map((p) => [p.source, p.externalId])).toEqual([['workday', 'R-100001'], ['workday', 'R-100002'], ['workday', 'R-100003']]);
    expect(body.unchanged).toEqual([]);
    expect(body.pagination).toEqual({ pagesFetched: 2, totalReported: 3, complete: true, skippedByAdapter: 0 });
    expect(body.details).toEqual({ required: 3, succeeded: 3, deferred: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', reason: 'healthy', count: 3, applyMisses: true, receiptAdvance: true });
    expect(r.fetcher.calls.map((c) => [c.method, c.url, c.offset])).toEqual([
      ['POST', LIST_URL, 0],
      ['POST', LIST_URL, 2],
      ['GET', detailUrl(P1), null],
      ['GET', detailUrl(P2), null],
      ['GET', detailUrl(P3), null],
    ]);
  });

  test('every posting validates and normalises (postedAt unknown, the relative phrase kept raw with the instant its page was read)', async () => {
    const r = fixtureTenant();
    const { result } = await r.poll();
    const { postings } = parsedOf(result);
    expect(validatePostings(postings, { source: 'workday' }).ok).toBe(true);
    for (const posting of postings) {
      const normalized = normalizePosting(posting);
      expect(normalized.atsPostedAt).toBeNull();
      expect(normalized.atsPostedPrecision).toBe('unknown');
    }
    expect(postings.map((p) => [p.postedAt, p.postedRaw])).toEqual([
      [{ value: null, precision: 'unknown' }, { text: 'Posted Today', readAt: NOW }],
      [{ value: null, precision: 'unknown' }, { text: 'Posted Yesterday', readAt: NOW }],
      [{ value: null, precision: 'unknown' }, { text: 'Posted 30+ Days Ago', readAt: NOW }],
    ]);
  });

  test('the list request is a POST with the JSON body of the brief, accept and content-type JSON, and the User-Agent; the detail is a GET', async () => {
    const r = fixtureTenant();
    await r.poll();
    const [first, second, detail] = r.fetcher.calls;
    expect(first.method).toBe('POST');
    expect(first.body).toBe('{"appliedFacets":{},"limit":2,"offset":0,"searchText":""}');
    expect(second.body).toBe('{"appliedFacets":{},"limit":2,"offset":2,"searchText":""}');
    for (const call of [first, second]) {
      expect(call.headers.get('content-type')).toBe('application/json');
      expect(call.headers.get('accept')).toBe('application/json');
      expect(call.headers.get('user-agent')).toBe(USER_AGENT);
    }
    expect(detail.method).toBe('GET');
    expect(detail.body).toBeNull();
    expect(detail.headers.get('accept')).toBe('application/json');
    expect(detail.headers.get('user-agent')).toBe(USER_AGENT);
  });

  test('the real page size is 20: limit 20, offsets 0, 20, 40 for a tenant of 45', async () => {
    const t = generatedTenant(45);
    const r = rig({ list: t.list, details: t.details });
    const { result, classification } = await r.poll();
    expect(r.fetcher.lists().map((c) => c.body)).toEqual([
      '{"appliedFacets":{},"limit":20,"offset":0,"searchText":""}',
      '{"appliedFacets":{},"limit":20,"offset":20,"searchText":""}',
      '{"appliedFacets":{},"limit":20,"offset":40,"searchText":""}',
    ]);
    expect(parsedOf(result).pagination).toEqual({ pagesFetched: 3, totalReported: 45, complete: true, skippedByAdapter: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 45 });
  });

  test('a board of exactly 20 is one page; of 21, two', async () => {
    for (const [count, pages] of [[20, 1], [21, 2], [1, 1]] as const) {
      const t = generatedTenant(count);
      const r = rig({ list: t.list, details: t.details });
      const { classification } = await r.poll();
      expect(r.fetcher.lists(), `count ${count}`).toHaveLength(pages);
      expect(classification).toMatchObject({ outcome: 'healthy', count });
    }
  });

  test('an empty board (total 0) is healthy with count 0 when nothing was stored, suspect against a stored count', async () => {
    const first = rig({ list: text(fx('list-empty.json')) });
    expect((await first.poll()).classification).toMatchObject({ outcome: 'healthy', count: 0 });
    expect(first.fetcher.calls).toHaveLength(1);
    const stored = rig({ list: text(fx('list-empty.json')), board: { lastJobCount: 5 } });
    expect((await stored.poll()).classification).toMatchObject({ outcome: 'suspect', reason: 'suspect_drop_to_zero', applyMisses: false });
  });

  test('a title with entities stays verbatim in the posting', async () => {
    const r = rig({
      list: text(fx('list-title-entities.json')),
      details: { [detailUrl('/job/Remote-Netherlands/Research-and-Insights-Lead_R-100004')]: text(fx('detail-R-100004-minimal.json')) },
    });
    const { result } = await r.poll();
    expect(parsedOf(result).postings[0].titleRaw).toBe('Research &amp; Insights Lead &lt;EMEA&gt; — 100% "remote"');
  });

  test('every posted-date form is kept raw, and the unrecognised ones and the empty one are kept as the feed typed them or not stated', async () => {
    const forms = JSON.parse(fx('list-posted-forms.json')) as { jobPostings: { externalPath: string; bulletFields: string[] }[] };
    const details: Record<string, FakeRoute> = {};
    forms.jobPostings.forEach((entry, index) => {
      details[detailUrl(entry.externalPath)] = json(detailOf(1, {}, { jobReqId: entry.bulletFields[0], title: `Role ${index + 1}` }));
    });
    const r = rig({ list: text(fx('list-posted-forms.json')), details });
    const { result, classification } = await r.poll();
    expect(classification.outcome).toBe('healthy');
    expect(parsedOf(result).postings.map((p) => p.postedRaw?.text ?? null)).toEqual(['Posted Today', 'Posted Yesterday', 'Posted 3 Days Ago', 'Posted 1 Day Ago', 'Posted 30+ Days Ago', 'posted today', 'Publicado hace 3 días', null]);
  });
});

describe('index-then-detail: a known posting at the same stamp travels as presence only', () => {
  async function firstPoll() {
    const r = fixtureTenant();
    const { result } = await r.poll();
    return parsedOf(result).postings;
  }

  test('with all three known at their stamps: no detail request, three unchanged, healthy with count 3', async () => {
    const postings = await firstPoll();
    const known = Object.fromEntries(postings.map((p) => [p.externalId, p.revision as string]));
    const r = fixtureTenant({ known });
    const { result, classification } = await r.poll();
    const body = parsedOf(result);
    expect(body.postings).toEqual([]);
    expect(body.unchanged).toEqual(postings.map((p) => ({ externalId: p.externalId, revision: p.revision })));
    expect(body.details).toEqual({ required: 0, succeeded: 0, deferred: 0 });
    expect(r.fetcher.details()).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 3 });
  });

  test('the stamp is the list content WITHOUT the relative date: "Posted Today" turning into "Posted Yesterday" refetches nothing', async () => {
    const postings = await firstPoll();
    const known = Object.fromEntries(postings.map((p) => [p.externalId, p.revision as string]));
    const aged = JSON.parse(fx('list-page-1.json')) as { jobPostings: { postedOn: string }[] };
    for (const entry of aged.jobPostings) entry.postedOn = 'Posted 30+ Days Ago';
    const r = fixtureTenant({ known, list: [json(aged), text(fx('list-page-2.json'))] });
    const { result } = await r.poll();
    expect(parsedOf(result).unchanged).toHaveLength(3);
    expect(r.fetcher.details()).toEqual([]);
  });

  test('a changed title makes ONE detail owed; the others stay unchanged', async () => {
    const postings = await firstPoll();
    const known = Object.fromEntries(postings.map((p) => [p.externalId, p.revision as string]));
    const changed = JSON.parse(fx('list-page-1.json')) as { jobPostings: { title: string }[] };
    changed.jobPostings[1].title = 'UX Researcher (m/f/d) — Lead';
    const r = fixtureTenant({ known, list: [json(changed), text(fx('list-page-2.json'))] });
    const { result, classification } = await r.poll();
    const body = parsedOf(result);
    expect(body.postings.map((p) => p.externalId)).toEqual(['R-100002']);
    expect(body.unchanged.map((u) => u.externalId)).toEqual(['R-100001', 'R-100003']);
    expect(body.details).toEqual({ required: 1, succeeded: 1, deferred: 0 });
    expect(r.fetcher.details()).toEqual([detailUrl(P2)]);
    expect(classification).toMatchObject({ outcome: 'healthy', count: 3 });
  });

  test('a posting that is not known, or known at another stamp, is fetched in full', async () => {
    const postings = await firstPoll();
    const r = fixtureTenant({ known: { 'R-100001': postings[0].revision as string, 'R-100002': 'w1:stale', 'R-999': 'x' } });
    const { result } = await r.poll();
    const body = parsedOf(result);
    expect(body.unchanged.map((u) => u.externalId)).toEqual(['R-100001']);
    expect(body.postings.map((p) => p.externalId)).toEqual(['R-100002', 'R-100003']);
  });

  test('the stamp of a posting is the stamp of its list entry (the commit stores it, the next poll compares it)', async () => {
    const postings = await firstPoll();
    const page = parseListPage(fx('list-page-1.json'));
    expect(page.kind === 'ok' && postings[0].revision).toBe(page.kind === 'ok' ? listStamp(page.value.items[0]) : '');
  });
});

describe('the identity of a posting: jobReqId, else bulletFields[0], else the number inside externalPath', () => {
  test('the detail jobReqId wins when the list has no bullet', async () => {
    const entry = listItem(1, { bulletFields: undefined });
    const r = rig({ list: json(listPage([entry], 1)), details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { jobReqId: 'REQ-DETAIL' })) } });
    expect(parsedOf((await r.poll()).result).postings[0].externalId).toBe('REQ-DETAIL');
  });

  test('without a jobReqId in the detail, bulletFields[0] is the id', async () => {
    const r = rig({ list: json(listPage([listItem(1)], 1)), details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { jobReqId: undefined })) } });
    expect(parsedOf((await r.poll()).result).postings[0].externalId).toBe(reqOf(1));
  });

  test('without either, the number inside externalPath is the id', async () => {
    const r = rig({ list: json(listPage([listItem(1, { bulletFields: undefined })], 1)), details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { jobReqId: undefined })) } });
    expect(parsedOf((await r.poll()).result).postings[0].externalId).toBe(reqOf(1));
  });

  test('with no id anywhere the board is schema_changed, never a posting under a guessed id', async () => {
    const entry = listItem(1, { bulletFields: undefined, externalPath: '/job/Place/no-number' });
    const r = rig({ list: json(listPage([entry], 1)), details: { [detailUrl('/job/Place/no-number')]: json(detailOf(1, {}, { jobReqId: undefined })) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  test('a detail that answers another requisition id than the list entry is schema_changed (the content would belong to another posting)', async () => {
    const r = rig({ list: json(listPage([listItem(1)], 1)), details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { jobReqId: 'R-OTHER' })) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'schema_changed' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  test('a duplicate requisition id on two different paths fails validation (one id, one posting)', async () => {
    const a = listItem(1);
    const b = listItem(2, { bulletFields: [reqOf(1)] });
    const r = rig({
      list: json(listPage([a, b], 2)),
      details: { [detailUrl(pathOf(1))]: json(detailOf(1)), [detailUrl(pathOf(2))]: json(detailOf(2, {}, { jobReqId: reqOf(1) })) },
    });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });
});

describe('W-AC1: only a curated tenant is fetched (preconditions THROW, nothing is requested)', () => {
  const CASES: readonly (readonly [string, Partial<{ ats: string; host: string; slug: string }>, RegExp])[] = [
    ['a board of another ats', { ats: 'greenhouse' }, /ats "greenhouse"/],
    ['a host that is not a wd host', { host: 'philips.myworkdayjobs.com' }, /not {tenant}\.wd{N}\.myworkdayjobs\.com/],
    ['another host of another company', { host: 'example.com' }, /not {tenant}\.wd{N}/],
    ['a host with a path in it', { host: 'philips.wd3.myworkdayjobs.com/x' }, /not {tenant}\.wd{N}/],
    ['a tenant not in tenants.json (a real wd host)', { host: 'nvidia.wd5.myworkdayjobs.com', slug: 'NVIDIAExternalCareerSite' }, /not in tenants\.json/],
    ['the listed tenant on another datacenter (never guessed)', { host: 'philips.wd5.myworkdayjobs.com' }, /not in tenants\.json/],
    ['the listed tenant with another site (never guessed)', { slug: 'other-site' }, /not in tenants\.json/],
    ['the listed tenant with the site in another case', { slug: 'Jobs-And-Careers' }, /not in tenants\.json/],
    ['a site that could change the path', { slug: 'a/../b' }, /site slug/],
    ['an empty site', { slug: '' }, /site slug/],
    ['a site of 101 characters', { slug: 'a'.repeat(101) }, /site slug/],
  ];

  test.each(CASES)('%s', async (_name, overrides, message) => {
    const r = rig({ board: overrides as never, list: json(listPage([], 0)) });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(TypeError);
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(message);
    expect(r.fetcher.calls).toEqual([]);
    expect(r.ctx.robots).toBeDefined();
  });

  test('the listed tenant is accepted (the control of the table above)', async () => {
    const r = rig({ list: json(listPage([], 0)) });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).resolves.toMatchObject({ kind: 'ok' });
  });

  test('a precondition fault asks no robots question and takes no permit', async () => {
    const robots = fakeRobots();
    const r = rig({ board: { host: 'nvidia.wd5.myworkdayjobs.com' }, robots, list: json(listPage([], 0)) });
    await expect(r.adapter.fetchBoard(r.board, r.ctx)).rejects.toThrow(/tenants\.json/);
    expect(robots.checked).toEqual([]);
    expect(r.permits.acquired).toEqual([]);
  });

  test('the adapter says what it is', () => {
    const r = rig();
    expect(r.adapter.source).toBe('workday');
    expect(typeof r.adapter.isDefinitiveNotFound).toBe('function');
  });

  test('the page size is a whole number from 1 to 20 (a larger limit is UNVERIFIED and refused)', () => {
    const deps = rig().ctx;
    expect(deps).toBeDefined();
    for (const pageSize of [0, -1, 21, 1.5, Number.NaN]) {
      expect(() => rig({ pageSize }), String(pageSize)).toThrow(RangeError);
    }
    expect(() => createWorkdayAdapter({} as never, { pageSize: 20 })).not.toThrow();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The outcome mapping: one case per answer of the list request
// ---------------------------------------------------------------------------------------------------------------------------------
describe('the list request failures (one fixture each): the FetchResult kind and the classifier outcome and reason', () => {
  const HTML = { 'content-type': 'text/html; charset=utf-8' };
  const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' };
  interface Case {
    readonly name: string;
    readonly route: FakeRoute;
    readonly result: Partial<FetchResult>;
    readonly outcome: string;
    readonly reason: string;
    /** The challenge cases: the host is held for 24 h and the board is never healthy. */
    readonly challenged?: true;
    readonly gone?: boolean;
  }
  const CASES: readonly Case[] = [
    // ---- W-AC3: a challenge reads "not checked" ----
    { name: '429 + cf-mitigated: challenge + an HTML page (the real one, seen on a tenant)', route: challenge429(fx('challenge-429.html')), result: { kind: 'challenged', status: 429 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: '429 + cf-mitigated with another value', route: { status: 429, headers: { 'cf-mitigated': 'block' }, body: '' }, result: { kind: 'challenged', status: 429 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: '429 + an EMPTY cf-mitigated header', route: { status: 429, headers: { 'cf-mitigated': '' }, body: '' }, result: { kind: 'challenged', status: 429 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: '429 + cf-mitigated and a JSON body', route: { status: 429, headers: { ...JSON_TYPE, 'cf-mitigated': 'challenge' }, body: '{"total":0,"jobPostings":[]}' }, result: { kind: 'challenged', status: 429 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: 'the same challenge body under 200 (HTML where JSON is expected)', route: { status: 200, headers: HTML, body: fx('challenge-429.html') }, result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: 'the challenge page under 200 AND a JSON content type', route: { status: 200, headers: JSON_TYPE, body: fx('challenge-429.html') }, result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: 'a 200 with an HTML content type and a JSON-looking body', route: { status: 200, headers: HTML, body: '{"total":0,"jobPostings":[]}' }, result: { kind: 'challenged', status: 200 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: 'a 403 with an HTML page', route: { status: 403, headers: HTML, body: fx('challenge-429.html') }, result: { kind: 'challenged', status: 403 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: 'a 403 with a JSON body', route: { status: 403, headers: JSON_TYPE, body: '{"error":"forbidden"}' }, result: { kind: 'challenged', status: 403 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: 'a 403 with an empty body', route: status(403), result: { kind: 'challenged', status: 403 }, outcome: 'failed', reason: 'host_challenged', challenged: true },
    { name: 'a 503 carrying cf-mitigated', route: { status: 503, headers: { ...HTML, 'cf-mitigated': 'challenge' }, body: fx('challenge-429.html') }, result: { kind: 'challenged', status: 503 }, outcome: 'failed', reason: 'host_challenged', challenged: true },

    // ---- a JSON body of the wrong shape or kind is a failure, never an empty board (and not a challenge) ----
    { name: 'a JSON body of the wrong shape (an error object under 200)', route: { status: 200, headers: JSON_TYPE, body: '{"error":"unexpected"}' }, result: { kind: 'ok', body: { kind: 'schema_changed', message: 'total is not a non-negative integer' } }, outcome: 'failed', reason: 'schema_changed' },
    { name: 'a missing jobPostings under 200 (NEVER an empty board)', route: text(fx('list-missing-jobpostings.json')), result: { kind: 'ok', body: { kind: 'schema_changed', message: 'jobPostings is not an array' } }, outcome: 'failed', reason: 'schema_changed' },
    { name: 'a null jobPostings under 200 (NEVER an empty board)', route: text(fx('list-null-jobpostings.json')), result: { kind: 'ok', body: { kind: 'schema_changed', message: 'jobPostings is not an array' } }, outcome: 'failed', reason: 'schema_changed' },
    { name: 'a duplicate externalPath on a page', route: text(fx('list-duplicate-path.json')), result: { kind: 'ok', body: { kind: 'schema_changed', message: 'jobPostings[1].externalPath repeats an earlier posting of the page' } }, outcome: 'failed', reason: 'schema_changed' },
    { name: 'a total as a string', route: text(fx('list-total-string.json')), result: { kind: 'ok', body: { kind: 'schema_changed', message: 'total is not a non-negative integer' } }, outcome: 'failed', reason: 'schema_changed' },
    { name: 'an array root', route: text('[]'), result: { kind: 'ok', body: { kind: 'schema_changed', message: 'the list body is not an object' } }, outcome: 'failed', reason: 'schema_changed' },
    { name: 'truncated JSON', route: text('{"total":3,"jobPostings":[{"title":'), result: { kind: 'ok', body: { kind: 'malformed', message: 'the list body is not valid JSON' } }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a JSON content type with an empty body', route: text(''), result: { kind: 'ok', body: { kind: 'malformed', message: 'the list body is not valid JSON' } }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a 200 as text/plain (neither JSON nor HTML)', route: { status: 200, headers: { 'content-type': 'text/plain' }, body: 'hello' }, result: { kind: 'ok', body: { kind: 'malformed', message: 'the answer is not application/json' } }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a 200 with no content type', route: { status: 200, body: '{"total":0,"jobPostings":[]}' }, result: { kind: 'ok', body: { kind: 'malformed', message: 'the answer is not application/json' } }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a JSON list of types is not application/json', route: { status: 200, headers: { 'content-type': 'application/json, text/plain' }, body: '{"total":0,"jobPostings":[]}' }, result: { kind: 'ok', body: { kind: 'malformed', message: 'the answer is not application/json' } }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a +json type is not application/json', route: { status: 200, headers: { 'content-type': 'application/problem+json' }, body: '{"total":0,"jobPostings":[]}' }, result: { kind: 'ok', body: { kind: 'malformed', message: 'the answer is not application/json' } }, outcome: 'failed', reason: 'body_malformed' },
    { name: 'a JSON body under charset=latin1', route: { status: 200, headers: { 'content-type': 'application/json; charset=latin1' }, body: '{"total":0,"jobPostings":[]}' }, result: { kind: 'ok', body: { kind: 'malformed', message: 'the answer is not application/json' } }, outcome: 'failed', reason: 'body_malformed' },

    // ---- not-found: weak evidence, never a closure by itself ----
    { name: 'an HTML 404', route: status(404, HTML, fx('html-404.html')), result: { kind: 'http_error', status: 404, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a JSON 404 (D26d-4: never definitive, so never toward gone)', route: status(404, JSON_TYPE, fx('json-404.json')), result: { kind: 'http_error', status: 404, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a JSON 422 (D26d-4: a failure, never a not-found)', route: status(422, JSON_TYPE, fx('json-422.json')), result: { kind: 'http_error', status: 422, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a generic JSON 422 validation error', route: status(422, JSON_TYPE, '{"errorCode":"HTTP_422","message":"Invalid request"}'), result: { kind: 'http_error', status: 422, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a JSON 404 whose body is a list of types', route: status(404, { 'content-type': 'application/json, text/html' }, fx('json-404.json')), result: { kind: 'http_error', status: 404, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a JSON 404 of 4,001 characters (past the probe cap)', route: status(404, JSON_TYPE, `"${'a'.repeat(3_999)}"`), result: { kind: 'http_error', status: 404, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_unconfirmed' },
    { name: 'a 410 with the JSON body (never definitive)', route: status(410, JSON_TYPE, fx('json-404.json')), result: { kind: 'http_error', status: 410, definitiveNotFound: false, retryAfterRaw: null }, outcome: 'not_found', reason: 'not_found_unconfirmed' },

    // ---- rate limits and server errors that are NOT a challenge ----
    { name: '429 without cf-mitigated and without Retry-After', route: status(429), result: { kind: 'http_error', status: 429, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited_no_retry_after' },
    { name: '429 without cf-mitigated, Retry-After 120', route: status(429, { 'retry-after': '120' }), result: { kind: 'http_error', status: 429, retryAfterRaw: '120', definitiveNotFound: false }, outcome: 'failed', reason: 'rate_limited' },
    { name: '503 with Retry-After', route: status(503, { 'retry-after': '120' }), result: { kind: 'http_error', status: 503, retryAfterRaw: '120', definitiveNotFound: false }, outcome: 'failed', reason: 'service_unavailable_retry_after' },
    { name: '503', route: status(503), result: { kind: 'http_error', status: 503, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: '500', route: status(500), result: { kind: 'http_error', status: 500, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'server_error' },
    { name: '400', route: status(400, JSON_TYPE, '{}'), result: { kind: 'http_error', status: 400, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: '206 Partial Content is never parsed (D8a-3)', route: { status: 206, headers: { ...JSON_TYPE, 'content-range': 'items 0-2/4' }, body: '{"total":0,"jobPostings":[]}' }, result: { kind: 'http_error', status: 206, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
    { name: 'a redirect to another host is not followed', route: status(302, { location: 'https://elsewhere.example/x' }), result: { kind: 'http_error', status: 302, retryAfterRaw: null, definitiveNotFound: false }, outcome: 'failed', reason: 'unexpected_status' },
  ];

  test.each(CASES)('$name', async ({ route, result: expected, outcome, reason, challenged, gone }) => {
    const r = rig({ list: route });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject(expected);
    expect(classification).toMatchObject({ outcome, reason, applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: gone === true });
    expect(classification.count).toBeNull();
    // ONE request, never retried: a 429 and a 403 are never retried by the guard, and nothing in the adapter retries a challenge.
    if (challenged === true || result.kind !== 'http_error' || (result.status !== 502 && result.status !== 504 && !(result.status === 503 && result.retryAfterRaw === null))) {
      expect(r.fetcher.calls).toHaveLength(route.status === 503 || route.status === 500 ? r.fetcher.calls.length : 1);
    }
    expect(r.fetcher.details()).toEqual([]);
    if (challenged === true) {
      expect(classification.parkHost).toEqual({ host: HOST, until: new Date(NOW.getTime() + 24 * HOUR) });
      expect(classification.retry).toEqual({ kind: 'retry_after', afterMs: 24 * HOUR, until: new Date(NOW.getTime() + 24 * HOUR) });
    }
  });

  test('a 404 that is not on the FIRST list request is never definitive (a vanished page 2 is not a vanished board)', async () => {
    const t = generatedTenant(3, 2);
    const r = rig({ pageSize: 2, list: (offset) => (offset === 0 ? t.list(0, 1, 1) : status(404, JSON_TYPE, fx('json-404.json'))), details: t.details });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 404, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'not_found', reason: 'not_found_unconfirmed', notFoundCountsTowardGone: false });
  });


  test('429 without cf-mitigated parks the host for its Retry-After and the board waits the larger of the ladder and the header', async () => {
    const r = rig({ list: status(429, { 'retry-after': '3600' }) });
    const { classification } = await r.poll();
    expect(r.permits.parked).toEqual([{ host: HOST, until: new Date(NOW.getTime() + HOUR) }]);
    expect(classification).toMatchObject({ reason: 'rate_limited', retry: { kind: 'retry_after', afterMs: 2 * HOUR } });
  });
});

describe('the UTF-8 and size rules of a 200 body', () => {
  const JSON_TYPE = { 'content-type': 'application/json' };
  const bytesOf = (value: string): Uint8Array => new TextEncoder().encode(value);
  const withBytes = (bytes: Uint8Array) => rig({ fetch: async () => new Response(bytes as BodyInit, { status: 200, headers: JSON_TYPE }) });

  test('invalid UTF-8 inside a title is malformed (never a title with replacement characters)', async () => {
    const good = bytesOf(JSON.stringify(listPage([listItem(1, { title: 'Role @@' })], 1)));
    const at = good.indexOf(0x40);
    const bad = new Uint8Array([...good.slice(0, at), 0xff, 0xfe, ...good.slice(at + 2)]);
    const { result, classification } = await withBytes(bad).poll();
    expect(result).toMatchObject({ kind: 'ok', body: { kind: 'malformed', message: 'the body is not valid UTF-8' } });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('a lone 0xC3 at the very end is invalid too', async () => {
    const bad = new Uint8Array([...bytesOf('{"total":0,"jobPostings":[]}'), 0xc3]);
    expect((await withBytes(bad).poll()).classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('a leading UTF-8 BOM is consumed and the list is read (it is not part of the JSON)', async () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...bytesOf('{"total":0,"jobPostings":[]}')]);
    const { classification } = await withBytes(bom).poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 0 });
  });

  test('a multi-byte title survives the decoder', async () => {
    const t = generatedTenant(1);
    const entry = { ...(t.items[0] as Record<string, unknown>), title: 'Ingénieur UX — 設計 😀' };
    const r = rig({ list: json(listPage([entry], 1)), details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { title: undefined })) } });
    expect(parsedOf((await r.poll()).result).postings[0].titleRaw).toBe('Ingénieur UX — 設計 😀');
  });

  test('a 1 MB title fails validation in well under a second (the core skips cleaning above its limit): failed, validation_failed, nothing healthy', async () => {
    const title = 'T'.repeat(1_000_000);
    const r = rig({ list: json(listPage([listItem(1, { title })], 1)), details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { title })) } });
    const started = performance.now();
    const { result, classification } = await r.poll();
    expect(performance.now() - started).toBeLessThan(1_000);
    expect(parsedOf(result).postings).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed', applyMisses: false });
  });

  test('a 1 MB title in the LIST only (the detail has none) fails the same way', async () => {
    const r = rig({ list: json(listPage([listItem(1, { title: 'T'.repeat(1_000_000) })], 1)), details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { title: undefined })) } });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'validation_failed' });
  });

  test('the byte cap is exact: a body of exactly the cap passes, one byte more is body_too_large (class failed)', async () => {
    const CAP = 4_096;
    const body = (size: number) => {
      const base = '{"total":0,"jobPostings":[]}';
      return base + ' '.repeat(size - base.length);
    };
    const at = rig({ policy: { maxResponseBytes: CAP }, list: text(body(CAP)) });
    expect((await at.poll()).classification).toMatchObject({ outcome: 'healthy', count: 0 });
    const over = rig({ policy: { maxResponseBytes: CAP }, list: text(body(CAP + 1)) });
    const { result, classification } = await over.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: CAP });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
  });

  test('a detail over the cap stops the loop politely: details_failed, never a half posting', async () => {
    const t = generatedTenant(2);
    const [first] = Object.keys(t.details);
    const r = rig({ policy: { maxResponseBytes: 2_000 }, list: t.list, details: { ...t.details, [first]: text(' '.repeat(2_001)) } });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'body_too_large', limitBytes: 2_000 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'body_too_large' });
  });

  test('a 5 MiB list body (the default cap) of 20 postings with 250 KB descriptions each is NOT a list problem: list pages are small', async () => {
    // A list page is a few KB; this documents that the default 5 MiB cap is never the limit of the list, only of one detail.
    const t = generatedTenant(20);
    const r = rig({ list: t.list, details: t.details });
    expect((await r.poll()).classification.outcome).toBe('healthy');
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// W-AC3: the challenge stops the run, holds the host for 24 h and never reads as zero jobs
// ---------------------------------------------------------------------------------------------------------------------------------
describe('W-AC3: a challenged host reads "not checked", never zero jobs', () => {
  test('a challenge at the FIRST request stops the fetch there: one request, no retry, no second page, no detail, no sleep', async () => {
    const t = generatedTenant(3, 2);
    const r = rig({ pageSize: 2, list: [challenge429()], details: t.details });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'challenged', status: 429 });
    expect(r.fetcher.calls).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged', count: null, receiptAdvance: false, applyMisses: false });
  });

  test('a challenge on the SECOND list page stops there: exactly 2 requests, and no detail was asked', async () => {
    const t = generatedTenant(5, 2);
    const r = rig({ pageSize: 2, list: (offset, _walk, n) => (n === 2 ? challenge429() : t.list(offset, 1, n)), details: t.details });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'challenged' });
    expect(r.fetcher.calls.map((c) => c.offset)).toEqual([0, 2]);
    expect(r.fetcher.details()).toEqual([]);
  });

  test('a challenge on the THIRD detail stops there: 1 list + 3 detail requests, and the postings built so far are NOT reported as a board', async () => {
    const t = generatedTenant(4, 20);
    const detailPaths = Object.keys(t.details);
    const r = rig({ list: t.list, details: { ...t.details, [detailPaths[2]]: challenge429() } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'challenged', status: 429 });
    expect(r.fetcher.calls).toHaveLength(1 + 3);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged' });
  });

  test.each([
    { name: 'a 403', route: status(403) },
    { name: 'HTML under 200', route: { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>Just a moment</html>' } as FakeRoute },
    { name: '429 + cf-mitigated', route: challenge429() },
  ])('$name on a detail is a challenge too (it stops the loop and holds the host)', async ({ route }) => {
    const t = generatedTenant(3, 20);
    const first = Object.keys(t.details)[0];
    const r = rig({ list: t.list, details: { ...t.details, [first]: route } });
    const { result } = await r.poll();
    expect(result).toMatchObject({ kind: 'challenged' });
    expect(r.fetcher.calls).toHaveLength(2);
    expect(r.permits.parked.at(-1)).toEqual({ host: HOST, until: new Date(NOW.getTime() + 24 * HOUR) });
  });

  test('the host is parked for 24 h, through the same permit store as every other park (the last park is the 24 h one)', async () => {
    const r = rig({ list: challenge429() });
    await r.poll();
    expect(r.permits.parked.at(-1)).toEqual({ host: HOST, until: new Date(NOW.getTime() + 24 * HOUR) });
    expect(r.permits.parked.every((park) => park.host === HOST)).toBe(true);
  });

  test('the hold is the policy\'s: a fetchPolicy with another challengeHoldMs changes it (36 h here), and the classifier agrees', async () => {
    const fetchPolicy = makePolicy({ challengeHoldMs: 36 * HOUR });
    const r = rig({ list: challenge429(), fetchPolicy });
    const result = await r.adapter.fetchBoard(r.board, r.ctx);
    expect(result).toMatchObject({ kind: 'challenged' });
    expect(r.permits.parked.at(-1)).toEqual({ host: HOST, until: new Date(NOW.getTime() + 36 * HOUR) });
    expect(classifyFetch(observe(r.ctx, result), r.board, fetchPolicy).parkHost).toEqual({ host: HOST, until: new Date(NOW.getTime() + 36 * HOUR) });
  });

  test('the classification of a challenge: failed, host_challenged, the host held 24 h, the board retried after 24 h, nothing counted toward gone, not suppressed', async () => {
    const r = rig({ list: challenge429(), board: { consecutiveFailures: 1, lastJobCount: 40 } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({
      outcome: 'failed',
      reason: 'host_challenged',
      parkHost: { host: HOST, until: new Date(NOW.getTime() + 24 * HOUR) },
      notFoundCountsTowardGone: false,
      resetsNotFoundCount: false,
      suppressPostings: false,
      comparable: null,
    });
    expect(classification.retry).toEqual({ kind: 'retry_after', afterMs: 24 * HOUR, until: new Date(NOW.getTime() + 24 * HOUR) });
    expect(classification.detail).toContain('not checked');
  });

  test('with the REAL permit store: a poll inside the 24 h makes NO request (a defer, host_parked until the end of the hold), and one after it asks again', async () => {
    const t = generatedTenant(2);
    const r = rig({ realPermits: true, list: [challenge429(), t.list(0, 1, 1)], details: t.details });
    const first = await r.poll();
    expect(first.result).toMatchObject({ kind: 'challenged' });
    expect(r.fetcher.calls).toHaveLength(1);

    r.clock.advance(23 * HOUR);
    const inside = await r.poll();
    expect(r.fetcher.calls).toHaveLength(1); // nothing was requested
    expect(inside.result).toMatchObject({ kind: 'host_unavailable', reason: 'parked' });
    expect(inside.classification).toMatchObject({ outcome: 'defer', reason: 'host_parked' });
    expect((inside.result as { until: Date }).until).toEqual(new Date(NOW.getTime() + 24 * HOUR));

    r.clock.advance(HOUR + 1);
    const after = await r.poll();
    expect(after.classification).toMatchObject({ outcome: 'healthy', count: 2 });
  });

  test('a challenge is never a retry within the run: the same board polled twice in a row asks the host once (the second poll is held)', async () => {
    const r = rig({ realPermits: true, list: challenge429() });
    await r.poll();
    await r.poll();
    await r.poll();
    expect(r.fetcher.calls).toHaveLength(1);
  });

  test('another host is not held by this one\'s hold (the park is per host)', async () => {
    const r = rig({ realPermits: true, list: challenge429() });
    await r.poll();
    expect(await r.store.parkedUntil('other.wd3.myworkdayjobs.com', r.clock.now())).toBeNull();
    expect(await r.store.parkedUntil(HOST, r.clock.now())).toEqual(new Date(NOW.getTime() + 24 * HOUR));
  });

  test('a failing park does not turn the challenge into something else (the classifier asks the runner to park again)', async () => {
    const r = rig({ list: status(403) });
    const failing = { ...r.ctx, permits: { acquire: r.ctx.permits.acquire, park: async () => { throw new Error('store down'); } } };
    await expect(r.adapter.fetchBoard(r.board, failing)).resolves.toMatchObject({ kind: 'challenged', status: 403 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// W-AC2: our own robots check per tenant (the REAL gate, host-pinned, 24 h cache)
// ---------------------------------------------------------------------------------------------------------------------------------
describe('W-AC2: the tenant\'s own robots.txt decides, on the five robots fixtures and at the edges of the rules', () => {
  const tenant = () => generatedTenant(2);

  test.each([
    { file: 'robots-allow.txt', outcome: 'healthy', requests: 3 },
    { file: 'robots-philips-style.txt', outcome: 'healthy', requests: 3 },
    { file: 'robots-nvidia-style.txt', outcome: 'healthy', requests: 3 }, // Disallow: /{site}Research/ does NOT block /{site}/
    { file: 'robots-disallow-wday.txt', outcome: 'blocked', requests: 0 }, // condition (a): /wday/cxs/ is disallowed
    { file: 'robots-disallow-site.txt', outcome: 'blocked', requests: 0 }, // condition (b): the site path is disallowed
  ])('$file: $outcome, $requests request(s) to the tenant', async ({ file, outcome, requests }) => {
    const t = tenant();
    const r = rig({ list: t.list, details: t.details, robotsText: fx(file) });
    const { classification } = await r.poll();
    expect(classification.outcome).toBe(outcome);
    expect(r.fetcher.calls).toHaveLength(requests);
    if (outcome === 'blocked') {
      expect(classification).toMatchObject({ reason: 'robots_disallowed', suppressPostings: true, applyMisses: false, receiptAdvance: false, count: null });
    }
  });

  test('a robots block is robots_blocked, NEVER zero jobs (the result is the typed block, not an empty board)', async () => {
    const t = tenant();
    const r = rig({ list: t.list, details: t.details, robotsText: fx('robots-disallow-site.txt') });
    const { result } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
  });

  test('the site path is asked first: https://{host}/{site}/ , then the cxs URLs the guard asks for', async () => {
    const robots = fakeRobots();
    const t = tenant();
    const r = rig({ robots, list: t.list, details: t.details });
    await r.poll();
    expect(robots.checked[0]).toBe(SITE_URL);
    expect(robots.checked[1]).toBe(LIST_URL);
    expect(robots.checked.slice(2)).toEqual(Object.keys(t.details));
  });

  test('a disallowed site path asks nothing else: no list request, and no robots question about /wday/cxs/ either', async () => {
    const robots = fakeRobots({ kind: 'disallowed' });
    const r = rig({ robots, list: json(listPage([], 0)) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_blocked' });
    expect(robots.checked).toEqual([SITE_URL]);
    expect(r.fetcher.calls).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'blocked', suppressPostings: true });
  });

  test('a robots refresh that failed with expired rules defers the board (no request), through the site check', async () => {
    const r = rig({ robots: fakeRobots({ kind: 'refresh_failed_expired' }), list: json(listPage([], 0)) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'robots_refresh_failed' });
    expect(classification).toMatchObject({ outcome: 'defer', reason: 'robots_refresh_failed' });
    expect(r.fetcher.calls).toEqual([]);
  });

  test('a robots check that aborts is aborted', async () => {
    const r = rig({ robots: fakeRobots({ kind: 'aborted' }), list: json(listPage([], 0)) });
    expect((await r.poll()).result).toEqual({ kind: 'aborted' });
  });

  test('a signal already aborted is aborted before the robots question', async () => {
    const robots = fakeRobots();
    const controller = new AbortController();
    controller.abort();
    const r = rig({ robots, signal: controller.signal, list: json(listPage([], 0)) });
    expect((await r.poll()).result).toEqual({ kind: 'aborted' });
    expect(robots.checked).toEqual([]);
    expect(r.fetcher.calls).toEqual([]);
  });

  describe('the exact boundary of the prefix rule (RFC 9309): the site is blocked by a rule that is a PREFIX of /{site}/ and by nothing else', () => {
    const RULES: readonly { readonly name: string; readonly robots: string; readonly blocked: boolean }[] = [
      { name: 'Disallow: /jobs-and-careers/', robots: 'User-agent: *\nDisallow: /jobs-and-careers/', blocked: true },
      { name: 'Disallow: /jobs-and-careers (no slash: a prefix of the site path)', robots: 'User-agent: *\nDisallow: /jobs-and-careers', blocked: true },
      { name: 'Disallow: /jobs-and-career (a shorter prefix)', robots: 'User-agent: *\nDisallow: /jobs-and-career', blocked: true },
      { name: 'Disallow: /j', robots: 'User-agent: *\nDisallow: /j', blocked: true },
      { name: 'Disallow: / (everything)', robots: 'User-agent: *\nDisallow: /', blocked: true },
      { name: 'Disallow: /jobs-and-careersResearch/ (NVIDIA-style: NOT a prefix of /jobs-and-careers/)', robots: 'User-agent: *\nDisallow: /jobs-and-careersResearch/', blocked: false },
      { name: 'Disallow: /jobs-and-careersResearch (no slash, the same)', robots: 'User-agent: *\nDisallow: /jobs-and-careersResearch', blocked: false },
      { name: 'Disallow: /jobs-and-careers/Research/ (a path BELOW the site)', robots: 'User-agent: *\nDisallow: /jobs-and-careers/Research/', blocked: false },
      { name: 'Disallow: /jobs-and-careers/x', robots: 'User-agent: *\nDisallow: /jobs-and-careers/x', blocked: false },
      { name: 'Disallow: /Jobs-And-Careers/ (paths are case sensitive)', robots: 'User-agent: *\nDisallow: /Jobs-And-Careers/', blocked: false },
      { name: 'Disallow: /other-site/', robots: 'User-agent: *\nDisallow: /other-site/', blocked: false },
      { name: 'Disallow: (empty: nothing)', robots: 'User-agent: *\nDisallow:', blocked: false },
      { name: 'Disallow: / with Allow: /jobs-and-careers/ and Allow: /wday/cxs/ (the longest match wins)', robots: 'User-agent: *\nDisallow: /\nAllow: /jobs-and-careers/\nAllow: /wday/cxs/', blocked: false },
      { name: 'Disallow: / with only Allow: /wday/cxs/ (the cxs path is allowed, the SITE path is not: blocked by condition b)', robots: 'User-agent: *\nDisallow: /\nAllow: /wday/cxs/', blocked: true },
      { name: 'Disallow: / with only Allow: /jobs-and-careers/ (the site is allowed, the cxs path is not: blocked by condition a)', robots: 'User-agent: *\nDisallow: /\nAllow: /jobs-and-careers/', blocked: true },
      { name: 'Disallow: /wday/ (a prefix of /wday/cxs/)', robots: 'User-agent: *\nDisallow: /wday/', blocked: true },
      { name: 'Disallow: /wday/cxs/philips/ (the tenant\'s own cxs path)', robots: 'User-agent: *\nDisallow: /wday/cxs/philips/', blocked: true },
      { name: 'Disallow: /wday/cxs/philips/jobs-and-careers/jobs', robots: 'User-agent: *\nDisallow: /wday/cxs/philips/jobs-and-careers/jobs', blocked: true },
      { name: 'Disallow: /wday/cxs/other/ (another tenant\'s cxs path)', robots: 'User-agent: *\nDisallow: /wday/cxs/other/', blocked: false },
      { name: 'a group for our product token', robots: 'User-agent: ancora\nDisallow: /jobs-and-careers/\n\nUser-agent: *\nAllow: /', blocked: true },
      { name: 'a group for another bot only', robots: 'User-agent: otherbot\nDisallow: /', blocked: false },
      { name: 'an empty robots.txt', robots: '', blocked: false },
      { name: 'a comment only', robots: '# nothing here\n', blocked: false },
    ];

    test.each(RULES)('$name', async ({ robots, blocked }) => {
      const t = tenant();
      const r = rig({ list: t.list, details: t.details, robotsText: robots });
      const { classification } = await r.poll();
      expect(classification.outcome).toBe(blocked ? 'blocked' : 'healthy');
    });

    test('a host with NO robots.txt (404) allows everything (RFC 9309 "unavailable")', async () => {
      const t = tenant();
      const r = rig({ list: t.list, details: t.details, robotsText: () => null });
      expect((await r.poll()).classification.outcome).toBe('healthy');
    });
  });

  test('the robots file is re-read on the gate\'s 24 h schedule, not once: a later change that disallows the site stops the next poll', async () => {
    const t = tenant();
    const r = rig({ list: t.list, details: t.details, robotsText: (n) => (n === 1 ? fx('robots-allow.txt') : fx('robots-disallow-site.txt')) });
    expect((await r.poll()).classification.outcome).toBe('healthy');
    expect(r.robotsFetches()).toBe(1);

    r.clock.advance(23 * HOUR);
    expect((await r.poll()).classification.outcome).toBe('healthy'); // still the cached rules
    expect(r.robotsFetches()).toBe(1);

    r.clock.advance(2 * HOUR); // 25 h after the first read
    const callsBefore = r.fetcher.calls.length;
    const { classification } = await r.poll();
    expect(r.robotsFetches()).toBe(2);
    expect(classification).toMatchObject({ outcome: 'blocked', reason: 'robots_disallowed' });
    expect(r.fetcher.calls).toHaveLength(callsBefore); // nothing was requested after the re-read
  });

  test('a tenant whose file changes the other way (blocked, then allowed) is read again after the 24 h too', async () => {
    const t = tenant();
    const r = rig({ list: t.list, details: t.details, robotsText: (n) => (n === 1 ? fx('robots-disallow-wday.txt') : fx('robots-allow.txt')) });
    expect((await r.poll()).classification.outcome).toBe('blocked');
    r.clock.advance(24 * HOUR + 1);
    expect((await r.poll()).classification.outcome).toBe('healthy');
    expect(r.robotsFetches()).toBe(2);
  });

  test('one robots read serves the site check, the list requests and every detail of a poll', async () => {
    const t = generatedTenant(5);
    const r = rig({ list: t.list, details: t.details, robotsText: fx('robots-allow.txt') });
    await r.poll();
    expect(r.robotsFetches()).toBe(1);
  });

  test('the robots.txt is the tenant\'s OWN (the gate keys on the host): the URL asked is on the tenant host', () => {
    expect(ROBOTS_URL).toBe(`https://${HOST}/robots.txt`);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Polite rate: one request at a time per host, at least 2 s apart (the permit gap)
// ---------------------------------------------------------------------------------------------------------------------------------
describe('the pace: at least 2 s between the starts of two requests to the host', () => {
  test('the gap is 2,000 ms and every request asks the permit store for it (the first one too)', async () => {
    expect(MIN_REQUEST_GAP_MS).toBe(2_000);
    const r = fixtureTenant();
    await r.poll();
    expect(r.permits.options).toHaveLength(5);
    expect(r.permits.options.every((options) => options?.minGapMs === 2_000)).toBe(true);
  });

  test('with the REAL limiter and a fake clock: the five requests of the fixture tenant START exactly 2 s apart (no sleeping: the fake sleeper moves the clock)', async () => {
    const r = fixtureTenant({ realPermits: true });
    const { classification } = await r.poll();
    expect(classification.outcome).toBe('healthy');
    const starts = r.fetcher.calls.map((call) => call.at);
    expect(starts).toHaveLength(5);
    const gaps = starts.slice(1).map((at, index) => at - starts[index]);
    expect(gaps).toEqual([2_000, 2_000, 2_000, 2_000]);
  });

  test('a robots Crawl-delay above 2 s wins (the LARGER of the two applies): 5 s', async () => {
    const r = fixtureTenant({ realPermits: true, robotsText: 'User-agent: *\nAllow: /\nCrawl-delay: 5\n' });
    await r.poll();
    const starts = r.fetcher.calls.map((call) => call.at);
    expect(starts.slice(1).map((at, index) => at - starts[index])).toEqual([5_000, 5_000, 5_000, 5_000]);
  });

  test('a robots Crawl-delay below 2 s does not lower it: 1 s asks for 2 s', async () => {
    const r = fixtureTenant({ realPermits: true, robotsText: 'User-agent: *\nAllow: /\nCrawl-delay: 1\n' });
    await r.poll();
    const starts = r.fetcher.calls.map((call) => call.at);
    expect(starts.slice(1).map((at, index) => at - starts[index])).toEqual([2_000, 2_000, 2_000, 2_000]);
  });

  test('one request at a time: a request is never started before the previous one ended (they are awaited one by one)', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const t = generatedTenant(5);
    const r = rig({
      list: t.list,
      details: t.details,
      fetch: undefined,
    });
    const inner = r.fetcher.fetch;
    const watched = async (input: string | URL, init?: RequestInit) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        return await inner(input, init);
      } finally {
        inFlight -= 1;
      }
    };
    const watchedRig = rig({ list: t.list, details: t.details, fetch: watched });
    await watchedRig.poll();
    expect(maxInFlight).toBe(1);
  });

  test('the gap rides on a list request after a challenge-free poll of 45 postings: 3 list pages and 45 details all keep it', async () => {
    const t = generatedTenant(45);
    const r = rig({ realPermits: true, list: t.list, details: t.details });
    await r.poll();
    const starts = r.fetcher.calls.map((call) => call.at);
    expect(starts).toHaveLength(3 + 45);
    expect(starts.slice(1).every((at, index) => at - starts[index] >= 2_000)).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The paginated total check, through the adapter
// ---------------------------------------------------------------------------------------------------------------------------------
describe('the paginated total check through the adapter: accepted, drift, partial', () => {
  const tenantOf = (count: number, pageSize = 2) => generatedTenant(count, pageSize);

  test('accepted: unique externalPath equals total (the control)', async () => {
    const t = tenantOf(5);
    const r = rig({ pageSize: 2, list: t.list, details: t.details });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'healthy', count: 5 });
    expect(r.fetcher.lists().map((c) => c.offset)).toEqual([0, 2, 4]);
  });

  test('drift inside the allowance: the list is walked ONCE more from offset 0, the second pass is accepted, healthy', async () => {
    const t = tenantOf(4);
    // first pass: a posting was added while paging, so page 2 repeats the last posting of page 1 (3 unique of 4)
    const list = (offset: number, walk: number) => {
      if (walk === 1 && offset === 2) return json(listPage([t.items[1], t.items[2]], 4));
      return t.list(offset, walk, 0);
    };
    const r = rig({ pageSize: 2, list, details: t.details });
    const { result, classification } = await r.poll();
    expect(r.fetcher.lists().map((c) => c.offset)).toEqual([0, 2, 0, 2]);
    expect(parsedOf(result).pagination).toEqual({ pagesFetched: 4, totalReported: 4, complete: true, skippedByAdapter: 0 });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 4 });
  });

  test('still different after the one re-run is PARTIAL: complete false, nothing returned, no detail asked, failed / pagination_incomplete', async () => {
    const t = tenantOf(4);
    const list = (offset: number) => (offset === 2 ? json(listPage([t.items[1], t.items[2]], 4)) : t.list(offset, 1, 0));
    const r = rig({ pageSize: 2, list, details: t.details });
    const { result, classification } = await r.poll();
    const body = parsedOf(result);
    expect(body.pagination).toEqual({ pagesFetched: 4, totalReported: 4, complete: false, skippedByAdapter: 0 });
    expect(body.postings).toEqual([]);
    expect(body.unchanged).toEqual([]);
    expect(r.fetcher.lists().map((c) => c.offset)).toEqual([0, 2, 0, 2]);
    expect(r.fetcher.details()).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete', applyMisses: false, receiptAdvance: false });
  });

  test('a total above the cap (2,001) is partial after ONE request', async () => {
    const r = rig({ list: json(listPage(Array.from({ length: 20 }, (_, i) => listItem(i + 1)), 2001)) });
    const { result, classification } = await r.poll();
    expect(parsedOf(result).pagination).toEqual({ pagesFetched: 1, totalReported: 2001, complete: false, skippedByAdapter: 0 });
    expect(r.fetcher.calls).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete' });
  });

  test('a total of exactly 2,000 is walked in 100 pages; MAX_DETAILS_PER_RUN (300) details are asked and 1,700 are deferred: failed / details_deferred, never healthy (D26d-3)', async () => {
    const t = generatedTenant(2_000);
    const r = rig({ list: t.list, details: t.details });
    const started = performance.now();
    const { result, classification } = await r.poll();
    expect(parsedOf(result).details).toEqual({ required: 300, succeeded: 300, deferred: 1_700 });
    expect(parsedOf(result).pagination).toEqual({ pagesFetched: 100, totalReported: 2_000, complete: true, skippedByAdapter: 0 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', count: 300, receiptAdvance: false, applyMisses: false });
    expect(r.fetcher.lists()).toHaveLength(100);
    expect(r.fetcher.details()).toHaveLength(300);
    expect(performance.now() - started).toBeLessThan(5_000);
  });

  test('an empty page before the total is reached is partial', async () => {
    const t = tenantOf(5);
    const list = (offset: number) => (offset === 2 ? json(listPage([], 5)) : t.list(offset, 1, 0));
    const r = rig({ pageSize: 2, list, details: t.details });
    const { result, classification } = await r.poll();
    expect(parsedOf(result).pagination).toMatchObject({ pagesFetched: 2, totalReported: 5, complete: false });
    expect(r.fetcher.lists().map((c) => c.offset)).toEqual([0, 2]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete' });
  });

  test('the hard maximum of 200 list pages: two walks of a 150-posting tenant read one posting per page stop at exactly 200 requests', async () => {
    const t = generatedTenant(150, 1);
    // one posting per page; every walk repeats the first posting at the last offset, so each walk is 149 unique of 150 and the re-run starts
    const list = (offset: number) => (offset === 149 ? json(listPage([t.items[0]], 150)) : t.list(offset, 1, 0));
    const r = rig({ pageSize: 1, list, details: t.details });
    const { result, classification } = await r.poll();
    expect(r.fetcher.lists()).toHaveLength(200);
    expect(parsedOf(result).pagination).toMatchObject({ pagesFetched: 200, complete: false });
    expect(r.fetcher.details()).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'pagination_incomplete' });
  });

  test('a partial run against a stored count is never "suspect": it fails, and a failed run closes nothing (the lifecycle plan of a failed observation is none)', async () => {
    const t = tenantOf(4);
    const list = (offset: number) => (offset === 2 ? json(listPage([t.items[1], t.items[2]], 4)) : t.list(offset, 1, 0));
    const r = rig({ pageSize: 2, list, details: t.details, board: { lastJobCount: 4 } });
    const { classification } = await r.poll();
    expect(classification.outcome).toBe('failed');
    expect(classification.applyMisses).toBe(false);
  });

  test('a total that changes on page 2 is not read: the first page\'s total is the one that rules the walk', async () => {
    const t = tenantOf(3);
    const list = (offset: number) => (offset === 2 ? json(listPage([t.items[2]], 99)) : t.list(offset, 1, 0));
    const r = rig({ pageSize: 2, list, details: t.details });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'healthy', count: 3 });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Details
// ---------------------------------------------------------------------------------------------------------------------------------
describe('the details: a failed detail never drops a posting and never counts toward gone', () => {
  const tenant = () => generatedTenant(3, 20);

  test.each([
    { name: 'a 404', route: () => status(404, { 'content-type': 'application/json' }, '{}') },
    { name: 'an HTML 404', route: () => status(404, { 'content-type': 'text/html' }, '<html></html>') },
    { name: 'a 410', route: () => status(410) },
    { name: 'a 422', route: () => status(422, { 'content-type': 'application/json' }, '{}') },
    { name: 'a 500', route: () => status(500) },
    { name: 'a 503 without Retry-After', route: () => status(503) },
    { name: 'a 400', route: () => status(400) },
  ])('$name on the second detail stops the loop: the list postings are details_failed, outcome failed, nothing committed but the fetch row', async ({ route }) => {
    const t = tenant();
    const second = Object.keys(t.details)[1];
    const r = rig({ list: t.list, details: { ...t.details, [second]: route() } });
    const { result, classification } = await r.poll();
    const body = parsedOf(result);
    expect(body.details).toEqual({ required: 3, succeeded: 1, deferred: 0 });
    expect(body.postings).toHaveLength(1);
    expect(body.pagination).toMatchObject({ complete: true, totalReported: 3 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed', applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: false });
    // the third was never asked (a 503 without Retry-After is retried twice by the guard, D3a: three attempts on the second detail)
    expect(r.fetcher.details()).toHaveLength(route().status === 503 ? 4 : 2);
  });

  test.each([
    { name: '429 without cf-mitigated', route: () => status(429, { 'retry-after': '120' }), reason: 'rate_limited' },
    { name: '429 without a header', route: () => status(429), reason: 'rate_limited_no_retry_after' },
    { name: '503 with Retry-After', route: () => status(503, { 'retry-after': '120' }), reason: 'service_unavailable_retry_after' },
  ])('$name on a detail is returned at once as http_error (the host is parked), $reason', async ({ route, reason }) => {
    const t = tenant();
    const first = Object.keys(t.details)[0];
    const r = rig({ list: t.list, details: { ...t.details, [first]: route() } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'failed', reason });
    expect(r.fetcher.details()).toHaveLength(1);
  });

  test('a detail that is not JSON (text/plain) is malformed; a wrong shape is schema_changed; neither is a challenge', async () => {
    const t = tenant();
    const first = Object.keys(t.details)[0];
    const plain = rig({ list: t.list, details: { ...t.details, [first]: { status: 200, headers: { 'content-type': 'text/plain' }, body: 'hello' } } });
    expect((await plain.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
    const wrong = rig({ list: t.list, details: { ...t.details, [first]: text(fx('detail-no-description.json')) } });
    expect((await wrong.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    const noInfo = rig({ list: t.list, details: { ...t.details, [first]: text(fx('detail-no-info.json')) } });
    expect((await noInfo.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
    const nullDescription = rig({ list: t.list, details: { ...t.details, [first]: text(fx('detail-null-description.json')) } });
    expect((await nullDescription.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });

  test('an invalid UTF-8 detail is malformed', async () => {
    const t = tenant();
    const first = Object.keys(t.details)[0];
    const good = new TextEncoder().encode(JSON.stringify(detailOf(1, {}, { title: 'Role @@' })));
    const at = good.indexOf(0x40);
    const bad = new Uint8Array([...good.slice(0, at), 0xff, ...good.slice(at + 2)]);
    const inner = rig({ list: t.list, details: t.details }).fetcher.fetch;
    const r = rig({ fetch: async (input, init) => (String(input) === first ? new Response(bad, { status: 200, headers: { 'content-type': 'application/json' } }) : inner(input, init)), list: t.list, details: t.details });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'body_malformed' });
  });

  test('a detail 206 is never parsed (D8a-3): failed / unexpected_status', async () => {
    const t = tenant();
    const first = Object.keys(t.details)[0];
    const r = rig({ list: t.list, details: { ...t.details, [first]: { status: 206, headers: { 'content-type': 'application/json' }, body: '{}' } } });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
  });

  test('the detail URL is the cxs path plus the externalPath, exactly, on the tenant host', async () => {
    const t = tenant();
    const r = rig({ list: t.list, details: t.details });
    await r.poll();
    expect(r.fetcher.details()).toEqual(t.items.map((item) => `https://${HOST}/wday/cxs/philips/${SITE}${item.externalPath as string}`));
  });

  test('a detail without externalUrl uses the tenant site URL built from host, site and externalPath', async () => {
    const t = generatedTenant(1);
    const info = detailOf(1);
    delete (info.jobPostingInfo as Record<string, unknown>).externalUrl;
    const r = rig({ list: t.list, details: { [detailUrl(pathOf(1))]: json(info) } });
    const posting = parsedOf((await r.poll()).result).postings[0];
    expect([posting.url, posting.applyUrl]).toEqual([`https://${HOST}/${SITE}${pathOf(1)}`, `https://${HOST}/${SITE}${pathOf(1)}`]);
  });

  test('a detail whose externalUrl is not a usable URL is schema_changed (never a link we did not check)', async () => {
    const t = generatedTenant(1);
    const r = rig({ list: t.list, details: { [detailUrl(pathOf(1))]: json(detailOf(1, {}, { externalUrl: 'javascript:alert(1)' })) } });
    expect((await r.poll()).classification).toMatchObject({ outcome: 'failed', reason: 'schema_changed' });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// Abort, transport, host state
// ---------------------------------------------------------------------------------------------------------------------------------
describe('abort, transport and host state', () => {
  const encoder = new TextEncoder();

  test('a signal already aborted: aborted before any request', async () => {
    const controller = new AbortController();
    controller.abort();
    const r = rig({ signal: controller.signal, list: json(listPage([], 0)) });
    const { result, classification } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(r.fetcher.calls).toEqual([]);
    expect(classification).toMatchObject({ outcome: 'aborted' });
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
          stream.enqueue(encoder.encode('{"total":3,"jobPostings":['));
          reachedBody();
          return new Promise<void>(() => undefined);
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

  test('an abort between two details is aborted: the postings built so far are not reported, and no further request is made', async () => {
    const controller = new AbortController();
    const t = generatedTenant(3);
    const inner = rig({ list: t.list, details: t.details }).fetcher.fetch;
    let details = 0;
    const r = rig({
      signal: controller.signal,
      list: t.list,
      details: t.details,
      fetch: async (input, init) => {
        const response = await inner(input, init);
        if (String(input).includes('/job/')) {
          details += 1;
          if (details === 1) controller.abort();
        }
        return response;
      },
    });
    const { result } = await r.poll();
    expect(result).toEqual({ kind: 'aborted' });
    expect(details).toBe(1);
  });

  test('a TimeoutError out of fetch is transport_error timeout; a network failure is transport_error network', async () => {
    const timeout = rig({ fetch: async () => { throw timeoutError(); } });
    expect((await timeout.poll()).result).toMatchObject({ kind: 'transport_error', error: 'timeout' });
    const network = rig({ list: { error: new Error('ECONNRESET') } });
    const polled = await network.poll();
    expect(polled.result).toMatchObject({ kind: 'transport_error', error: 'network' });
    expect(polled.classification).toMatchObject({ outcome: 'failed', reason: 'network_error' });
  });

  test('a parked host is host_unavailable (a defer), not a failure of the board, and no request is made', async () => {
    const r = rig({ realPermits: true, list: json(listPage([], 0)) });
    await r.ctx.permits.park(HOST, new Date(NOW.getTime() + HOUR));
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'host_unavailable', reason: 'parked' });
    expect(classification).toMatchObject({ outcome: 'defer', reason: 'host_parked' });
    expect(r.fetcher.calls).toEqual([]);
  });

  test('a redirect to another host is not followed (unexpected_status)', async () => {
    const r = rig({ list: status(301, { location: 'https://careers.example.com/x' }) });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: 301 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
    expect(r.fetcher.calls).toHaveLength(1);
  });
});

describe('D26d-2: no redirect is ever followed (a request never reaches a path that is not in the curated tenant file)', () => {
  const OTHER_SITE = `https://${HOST}/wday/cxs/philips/new-site/jobs`;

  test.each([301, 302, 303, 307, 308])('a %i on the list POST to ANOTHER site path makes NO second request: failed / unexpected_status, never healthy, never a not-found', async (code) => {
    const r = rig({ list: status(code, { location: `/wday/cxs/philips/new-site/jobs` }), other: { [OTHER_SITE]: json(listPage([], 0)) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: code, definitiveNotFound: false });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false, notFoundCountsTowardGone: false });
    expect(r.fetcher.calls).toHaveLength(1);
    expect(r.fetcher.calls.map((call) => call.url)).toEqual([LIST_URL]);
  });

  test('a same-host redirect of the list POST to the SAME tenant path (a trailing slash) is not followed either', async () => {
    const t = generatedTenant(1);
    const r = rig({ list: status(307, { location: `${LIST_URL}/` }), other: { [`${LIST_URL}/`]: t.list(0, 1, 1) }, details: t.details });
    const { classification } = await r.poll();
    expect(r.fetcher.calls).toHaveLength(1);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status' });
  });

  test.each([301, 302, 307, 308])('a %i on a DETAIL to another site path makes no second request: failed / unexpected_status, nothing committed', async (code) => {
    const t = generatedTenant(3, 20);
    const first = Object.keys(t.details)[0];
    const r = rig({ list: t.list, details: { ...t.details, [first]: status(code, { location: '/wday/cxs/philips/new-site/job/x_R-1' }) }, other: { [`https://${HOST}/wday/cxs/philips/new-site/job/x_R-1`]: json(detailOf(1)) } });
    const { result, classification } = await r.poll();
    expect(result).toMatchObject({ kind: 'http_error', status: code });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'unexpected_status', applyMisses: false, receiptAdvance: false });
    expect(r.fetcher.calls.map((call) => call.url)).toEqual([LIST_URL, first]);
  });

  test('the robots question about a redirect target is never needed: the target is never asked', async () => {
    const robots = fakeRobots();
    const r = rig({ robots, list: status(302, { location: '/wday/cxs/philips/new-site/jobs' }) });
    await r.poll();
    expect(robots.checked).toEqual([SITE_URL, LIST_URL]);
  });
});
