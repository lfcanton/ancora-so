// Row D22: every verdict of every method, on the RECORDED answers of `docs/briefs/` (real captures of 2026-12-22) and on the adapters' fixtures, plus hand-made faults. Pure: no network, no
// database. The rules under test: `open` when the ATS names the posting, `closed` only on the adapter's own definitive evidence (a single-job not-found, or a COMPLETE usable list without the
// id), and everything else `unverifiable` with a reason, never `open` and never `closed`.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { METHOD_BY_ATS, commonReason, judgeBoardList, judgeSingle, methodOf, planOne, verdictFromList, workdayExternalPath, type Answer, type BoardListEntry, type SingleJobEntry } from './methods.ts';
import { answer, JSON_TYPE, NOW, posting, recorded } from './testing/support.ts';

const single = (ats: string): SingleJobEntry => METHOD_BY_ATS[ats] as SingleJobEntry;
const list = (ats: string): BoardListEntry => METHOD_BY_ATS[ats] as BoardListEntry;
const unverifiable = (reason: string) => ({ kind: 'unverifiable', reason });

// ---------------------------------------------------------------------------------------------------------------------------------------
// The table
// ---------------------------------------------------------------------------------------------------------------------------------------

describe('METHOD_BY_ATS', () => {
  test('one entry per source the adapters cover: Greenhouse and Workday by single posting, the four others by the board list', () => {
    expect(Object.fromEntries(Object.entries(METHOD_BY_ATS).map(([ats, entry]) => [ats, entry.method]))).toEqual({
      greenhouse: 'single_job',
      workday: 'single_job',
      lever: 'board_list',
      ashby: 'board_list',
      recruitee: 'board_list',
      personio: 'board_list',
    });
    expect(methodOf('workable')).toBeNull();
    expect(methodOf('constructor')).toBeNull(); // not a key of the table, whatever Object.prototype has
  });

  test('every entry says why it is used and where its URL shape comes from', () => {
    for (const entry of Object.values(METHOD_BY_ATS)) expect(entry.why.length).toBeGreaterThan(40);
  });

  test('the URLs are the ADAPTERS\' own: the recorded routes of the runner tests', () => {
    expect(single('greenhouse').url(posting())).toBe('https://boards-api.greenhouse.io/v1/boards/figma/jobs/6180005004');
    expect(list('lever').url({ host: 'api.lever.co', slug: 'palantir', lastJobCount: null })).toBe('https://api.lever.co/v0/postings/palantir?mode=json');
    expect(list('lever').url({ host: 'api.eu.lever.co', slug: 'palantir', lastJobCount: null })).toBe('https://api.eu.lever.co/v0/postings/palantir?mode=json');
    expect(list('ashby').url({ host: 'api.ashbyhq.com', slug: 'ramp', lastJobCount: null })).toBe('https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true');
    expect(list('recruitee').url({ host: 'aaff.recruitee.com', slug: 'aaff', lastJobCount: null })).toBe('https://aaff.recruitee.com/api/offers/');
    expect(list('personio').url({ host: 'socialhub.jobs.personio.de', slug: 'socialhub', lastJobCount: null })).toBe('https://socialhub.jobs.personio.de/xml');
    expect(list('personio').url({ host: 'socialhub.jobs.personio.com', slug: 'socialhub', lastJobCount: null })).toBe('https://socialhub.jobs.personio.com/xml');
  });

  test('a host or slug the adapter itself would refuse has no URL (never a request to a host we did not mean)', () => {
    expect(single('greenhouse').url(posting({ host: 'evil.example' }))).toBeNull();
    expect(single('greenhouse').url(posting({ slug: 'a/b' }))).toBeNull();
    expect(single('greenhouse').url(posting({ externalId: '12a' }))).toBeNull();
    expect(list('lever').url({ host: 'evil.example', slug: 'x', lastJobCount: null })).toBeNull();
    expect(list('lever').url({ host: 'api.lever.co', slug: 'a?b', lastJobCount: null })).toBeNull();
    expect(list('ashby').url({ host: 'api.lever.co', slug: 'ramp', lastJobCount: null })).toBeNull();
    expect(list('recruitee').url({ host: 'other.recruitee.com', slug: 'aaff', lastJobCount: null })).toBeNull();
    expect(list('recruitee').url({ host: 'aaff.recruitee.com', slug: 'AAFF', lastJobCount: null })).toBeNull();
    expect(list('personio').url({ host: 'socialhub.jobs.example.com', slug: 'socialhub', lastJobCount: null })).toBeNull();
  });

  test('planOne: the method, the URL or why there is none, and no request', () => {
    expect(planOne({ ...posting(), boardLastJobCount: null })).toMatchObject({ method: 'single_job', reason: null, url: 'https://boards-api.greenhouse.io/v1/boards/figma/jobs/6180005004' });
    expect(planOne({ ...posting({ ats: 'workable' }), boardLastJobCount: null })).toMatchObject({ method: 'none', reason: 'no_method', url: null });
    expect(planOne({ ...posting({ host: 'evil.example' }), boardLastJobCount: null })).toMatchObject({ method: 'single_job', reason: 'no_check_url', url: null });
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// What every ATS shares
// ---------------------------------------------------------------------------------------------------------------------------------------

describe('commonReason', () => {
  const url = 'https://example.test/a';
  const make = (status: number, headers: Record<string, string> = {}, finalUrl = url): Answer => answer(status, '', headers, finalUrl);
  test.each([
    ['a 301', make(301), 'redirect'],
    ['a 302', make(302, { location: '/elsewhere' }), 'redirect'],
    ['a 308', make(308), 'redirect'],
    ['an answer whose final URL is not the one asked', make(200, {}, 'https://example.test/other'), 'redirect'],
    ['a 429', make(429, { 'retry-after': '120' }), 'rate_limited'],
    ['a 500', make(500), 'server_error'],
    ['a 503', make(503), 'server_error'],
    ['a 200 that carries cf-mitigated (a bot challenge)', make(200, { 'cf-mitigated': 'challenge' }), 'challenge'],
    ['a 429 that carries cf-mitigated is a challenge, not a rate limit', make(429, { 'cf-mitigated': 'challenge' }), 'challenge'],
  ])('%s is %s', (_name, input, reason) => {
    expect(commonReason(input, url)).toBe(reason);
  });
  test.each([200, 404, 410, 403, 401, 422])('a %s is left to the method', (status) => {
    expect(commonReason(make(status), url)).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Greenhouse: single_job
// ---------------------------------------------------------------------------------------------------------------------------------------

describe('greenhouse (single_job)', () => {
  const entry = single('greenhouse');
  const id = '6180005004';
  const target = posting({ externalId: id });
  const url = 'https://boards-api.greenhouse.io/v1/boards/figma/jobs/6180005004';
  const judge = (input: Answer) => judgeSingle(entry, input, target, url);
  const detail = recorded('row-d7-samples/detail-6180005004.sample.json');
  const notFound = recorded('row-d7-samples/not-found.sample.json');

  test('open: the recorded detail of the posting', () => {
    expect(judge(answer(200, detail, JSON_TYPE, url))).toEqual({ kind: 'open' });
  });

  test('open needs the detail to be THIS posting: another job id is unverifiable (wrong_posting), never open', () => {
    expect(judge(answer(200, recorded('row-d7-samples/detail-6203089004.sample.json'), JSON_TYPE, url))).toEqual(unverifiable('wrong_posting'));
  });

  test.each([
    ['not JSON', '<html>maintenance</html>', JSON_TYPE, 'malformed'],
    ['a truncated JSON', detail.slice(0, 400), JSON_TYPE, 'malformed'],
    ['JSON that is a list', '[1,2]', JSON_TYPE, 'malformed'],
    ['an object with no id', '{"title":"x"}', JSON_TYPE, 'malformed'],
    ['an object whose id is a string', '{"id":"6180005004"}', JSON_TYPE, 'malformed'],
    ['an empty body', '', JSON_TYPE, 'malformed'],
    ['HTML under a 200', detail, { 'content-type': 'text/html; charset=utf-8' }, 'content_type'],
    ['no content type', detail, {}, 'content_type'],
    ['a JSON type in a list', detail, { 'content-type': 'application/json, text/html' }, 'content_type'],
  ])('a 200 with %s is unverifiable (%s)', (_name, body, headers, reason) => {
    expect(judge(answer(200, body, headers, url))).toEqual(unverifiable(reason));
  });

  test('closed: the recorded 404 the API sends for a job that does not exist (the adapter\'s own evidence)', () => {
    expect(judge(answer(404, notFound, JSON_TYPE, url))).toEqual({ kind: 'closed' });
    expect(judge(answer(404, `${notFound}\n`, { 'content-type': 'application/json' }, url))).toEqual({ kind: 'closed' });
  });

  test.each([
    ['a generic HTML 404 (a proxy or a wrong path)', '<html>Not Found</html>', { 'content-type': 'text/html' }],
    ['a JSON 404 of another shape', '{"error":"nope"}', JSON_TYPE],
    ['the right JSON under another media type', notFound, { 'content-type': 'text/plain' }],
    ['an empty 404', '', JSON_TYPE],
    ['the right JSON padded past the probe limit', `${notFound.trimEnd().slice(0, -1)}, "pad": "${'x'.repeat(2500)}"}`, JSON_TYPE],
  ])('a 404 that is %s is NOT a closure: unverifiable (not_found_unconfirmed)', (_name, body, headers) => {
    expect(judge(answer(404, body, headers, url))).toEqual(unverifiable('not_found_unconfirmed'));
  });

  test('a 410 is never definitive here (the API has not been seen to send one), and any other status is unexpected', () => {
    expect(judge(answer(410, notFound, JSON_TYPE, url))).toEqual(unverifiable('not_found_unconfirmed'));
    for (const status of [400, 401, 403, 405, 422, 204, 206]) expect(judge(answer(status, '', {}, url))).toEqual(unverifiable('unexpected_status'));
  });

  test('a 429, a 5xx, a redirect and a challenge are unverifiable with their own reasons', () => {
    expect(judge(answer(429, '', { 'retry-after': '60' }, url))).toEqual(unverifiable('rate_limited'));
    expect(judge(answer(502, '', {}, url))).toEqual(unverifiable('server_error'));
    expect(judge(answer(301, '', { location: 'https://boards-api.greenhouse.io/v1/boards/figma/jobs/1' }, url))).toEqual(unverifiable('redirect'));
    expect(judge(answer(200, detail, { ...JSON_TYPE, 'cf-mitigated': 'challenge' }, url))).toEqual(unverifiable('challenge'));
    expect(judge(answer(200, detail, JSON_TYPE, 'https://boards-api.greenhouse.io/v1/boards/figma/jobs/1'))).toEqual(unverifiable('redirect'));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Workday: single_job, never closed
// ---------------------------------------------------------------------------------------------------------------------------------------

const WORKDAY = fileURLToPath(new URL('../adapters/workday/fixtures/', import.meta.url));
const fixture = (name: string): string => readFileSync(`${WORKDAY}${name}`, 'utf8');

describe('workday (single_job): the path, the open test, and why it can never say closed', () => {
  const entry = single('workday');
  const host = 'philips.wd3.myworkdayjobs.com';
  const site = 'jobs-and-careers';
  const page = `https://${host}/en-US/${site}/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001`;
  const target = posting({ ats: 'workday', host, slug: site, externalId: 'R-100001', applyUrl: page });
  const url = `https://${host}/wday/cxs/philips/${site}/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001`;
  const judge = (input: Answer) => judgeSingle(entry, input, target, url);

  test('the detail URL is the adapter\'s, with the externalPath read back from the public posting URL', () => {
    expect(entry.url(target)).toBe(url);
    expect(entry.minGapMs).toBe(2000);
    expect(workdayExternalPath(`https://${host}/${site}/job/A/B_R-1`, host, site)).toBe('/job/A/B_R-1'); // no locale segment
  });

  test.each([
    ['no URL', null],
    ['another host', `https://other.wd3.myworkdayjobs.com/en-US/${site}/job/A/B_R-1`],
    ['a path with no /job/ after the site', `https://${host}/en-US/${site}/search?q=design`],
    ['another site', `https://${host}/en-US/other-site/job/A/B_R-1`],
    ['a dot segment', `https://${host}/en-US/${site}/job/../B_R-1`],
    ['an encoded slash', `https://${host}/en-US/${site}/job/A%2FB_R-1`],
    ['not a URL', 'jobs-and-careers/job/x'],
  ])('%s: there is no path to ask, so no URL (no_check_url), never a guess', (_name, applyUrl) => {
    expect(entry.url({ ...target, applyUrl })).toBeNull();
  });

  test('a tenant that is not in the curated file is never requested', () => {
    expect(entry.url({ ...target, host: 'other.wd3.myworkdayjobs.com', applyUrl: `https://other.wd3.myworkdayjobs.com/en-US/${site}/job/A/B_R-1` })).toBeNull();
  });

  test('open: a detail with every field of the recorded shape and this requisition id', () => {
    expect(judge(answer(200, fixture('detail-R-100001.json'), JSON_TYPE, url))).toEqual({ kind: 'open' });
  });

  test('another requisition is wrong_posting; a body the adapter\'s parser refuses is malformed; a bad type is content_type', () => {
    expect(judge(answer(200, fixture('detail-R-100002.json'), JSON_TYPE, url))).toEqual(unverifiable('wrong_posting'));
    expect(judge(answer(200, fixture('detail-no-info.json'), JSON_TYPE, url))).toEqual(unverifiable('malformed'));
    expect(judge(answer(200, '{"jobPostingInfo": ', JSON_TYPE, url))).toEqual(unverifiable('malformed'));
    expect(judge(answer(200, new Uint8Array([0x7b, 0xff, 0x7d]), JSON_TYPE, url))).toEqual(unverifiable('malformed')); // invalid UTF-8
    expect(judge(answer(200, fixture('detail-R-100001.json'), { 'content-type': 'text/plain' }, url))).toEqual(unverifiable('content_type'));
  });

  test('a challenge page (HTML under a 200, a 403, a cf-mitigated 429) is `challenge`, never open and never closed', () => {
    expect(judge(answer(200, fixture('challenge-429.html'), { 'content-type': 'text/html' }, url))).toEqual(unverifiable('challenge'));
    expect(judge(answer(403, '', {}, url))).toEqual(unverifiable('challenge'));
    expect(judge(answer(429, fixture('challenge-429.html'), { 'cf-mitigated': 'challenge', 'content-type': 'text/html' }, url))).toEqual(unverifiable('challenge'));
  });

  test('NO answer is a closure: the adapter never reports a definitive not-found for Workday (D26d-4), so a 404 or a 410 is not_found_unconfirmed whatever its body', () => {
    for (const status of [404, 410]) {
      for (const body of [fixture('json-404.json'), fixture('html-404.html'), '']) expect(judge(answer(status, body, JSON_TYPE, url))).toEqual(unverifiable('not_found_unconfirmed'));
    }
    expect(judge(answer(422, fixture('json-422.json'), JSON_TYPE, url))).toEqual(unverifiable('unexpected_status'));
  });

  test('a 3xx is never followed: it is a redirect', () => {
    expect(judge(answer(302, '', { location: 'https://elsewhere.example/' }, url))).toEqual(unverifiable('redirect'));
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The four board_list ATS
// ---------------------------------------------------------------------------------------------------------------------------------------

interface ListCase {
  readonly ats: string;
  readonly host: string;
  readonly slug: string;
  readonly url: string;
  /** The recorded feed. */
  readonly feed: string;
  readonly type: Record<string, string>;
  /** An id the feed lists, and one it does not. */
  readonly present: string;
  readonly absent: string;
  readonly count: number;
  readonly empty: string;
  /** A feed with its second half cut off. */
  readonly truncated: string;
  /** The recorded (or hand-made) "no such board" answer. */
  readonly gone: { readonly status: number; readonly body: string; readonly headers: Record<string, string> };
  /** The same without the evidence only the ATS itself sends. */
  readonly goneNoEvidence: { readonly status: number; readonly body: string; readonly headers: Record<string, string> };
}

const personioFeed = recorded('row-d8d-samples/list.sample.xml');
const CASES: readonly ListCase[] = [
  {
    ats: 'lever',
    host: 'api.lever.co',
    slug: 'palantir',
    url: 'https://api.lever.co/v0/postings/palantir?mode=json',
    feed: recorded('row-d8a-samples/list.sample.json'),
    type: JSON_TYPE,
    present: '6ed76ce8-4156-4b60-b120-403538bd66cd',
    absent: '00000000-0000-4000-8000-000000000000',
    count: 4,
    empty: '[]',
    truncated: recorded('row-d8a-samples/list.sample.json').slice(0, 9000),
    gone: { status: 404, body: recorded('row-d8a-samples/not-found.sample.json'), headers: JSON_TYPE },
    goneNoEvidence: { status: 404, body: '<html>nope</html>', headers: { 'content-type': 'text/html' } },
  },
  {
    ats: 'ashby',
    host: 'api.ashbyhq.com',
    slug: 'ramp',
    url: 'https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true',
    feed: recorded('row-d8b-samples/list.sample.json'),
    type: JSON_TYPE,
    present: 'a6f959cb-1076-40d5-bfd1-7293cc77826b',
    absent: '00000000-0000-4000-8000-000000000000',
    count: 6,
    empty: '{"apiVersion":"1","jobs":[]}',
    truncated: recorded('row-d8b-samples/list.sample.json').slice(0, 20000),
    gone: { status: 404, body: recorded('row-d8b-samples/not-found.sample.json'), headers: { 'content-type': 'text/plain; charset=utf-8', 'x-ashby-request-id': '01MAFFT62Q1HM72QGB3W9YF1VG' } },
    goneNoEvidence: { status: 404, body: 'Not Found', headers: { 'content-type': 'text/plain; charset=utf-8' } },
  },
  {
    ats: 'recruitee',
    host: 'aaff.recruitee.com',
    slug: 'aaff',
    url: 'https://aaff.recruitee.com/api/offers/',
    feed: recorded('row-d8c-samples/list.sample.json'),
    type: JSON_TYPE,
    present: '2548951',
    absent: '999',
    count: 6,
    empty: '{"offers":[]}',
    truncated: recorded('row-d8c-samples/list.sample.json').slice(0, 30000),
    gone: { status: 404, body: recorded('row-d8c-samples/not-found.sample.json'), headers: { 'content-type': 'application/json; charset=utf-8', server: 'Cowboy', 'x-request-id': 'GPOmiye9_oqRx_gCQ4rE' } },
    goneNoEvidence: { status: 404, body: recorded('row-d8c-samples/not-found.sample.json'), headers: { 'content-type': 'application/json; charset=utf-8' } },
  },
  {
    ats: 'personio',
    host: 'socialhub.jobs.personio.de',
    slug: 'socialhub',
    url: 'https://socialhub.jobs.personio.de/xml',
    feed: personioFeed,
    type: { 'content-type': 'text/xml' },
    present: '2924629',
    absent: '1',
    count: 2,
    empty: '<?xml version="1.0" encoding="UTF-8"?><workzag-jobs></workzag-jobs>',
    truncated: personioFeed.slice(0, 20000),
    gone: {
      status: 404,
      body: recorded('row-d8d-samples/not-found.sample.html'),
      headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'self' https://*.personio.de https://*.personio.com" },
    },
    goneNoEvidence: { status: 404, body: recorded('row-d8d-samples/not-found.sample.html'), headers: { 'content-type': 'text/html; charset=utf-8' } },
  },
];

describe.each(CASES)('$ats (board_list)', (c) => {
  const entry = list(c.ats);
  const board = { host: c.host, slug: c.slug, lastJobCount: c.count };
  const judge = (input: Answer, lastJobCount: number | null = c.count) => judgeBoardList(entry, input, { ...board, lastJobCount }, c.url, NOW);
  const ok = (body: string = c.feed, headers: Record<string, string> = c.type) => answer(200, body, headers, c.url);

  test('the recorded list is a usable list of the right size', () => {
    const verdict = judge(ok());
    expect(verdict.kind).toBe('listed');
    expect(verdict.kind === 'listed' ? verdict.ids.size : 0).toBe(c.count);
  });

  test('a posting the complete list names is open; one it does not name is closed', () => {
    const verdict = judge(ok());
    expect(verdictFromList(verdict, c.present)).toEqual({ kind: 'open' });
    expect(verdictFromList(verdict, c.absent)).toEqual({ kind: 'closed' });
  });

  test('a first look at a board (no last count) trusts a non-empty list', () => {
    expect(verdictFromList(judge(ok(), null), c.absent)).toEqual({ kind: 'closed' });
  });

  test('a 200 with an EMPTY list is unverifiable for every posting of the board: an outage must not read as a closure', () => {
    const verdict = judge(ok(c.empty), null);
    expect(verdict).toEqual(unverifiable('empty_list'));
    for (const id of [c.present, c.absent]) expect(verdictFromList(verdict, id)).toEqual(unverifiable('empty_list'));
    expect(judge(ok(c.empty), c.count)).toEqual(unverifiable('empty_list'));
  });

  test('a list far smaller than the board\'s last accepted count is suspect (the classifier\'s own rule): unverifiable, never closed', () => {
    const verdict = judge(ok(), 100);
    expect(verdict).toEqual(unverifiable('suspect_list'));
    expect(verdictFromList(verdict, c.absent)).toEqual(unverifiable('suspect_list'));
    expect(judge(ok(), c.count * 2 + 1)).toEqual(unverifiable('suspect_list')); // more than a 50 % drop (the minimum previous count is 4)
  });

  test('a list at least half of the last count is not suspect (exactly 50 % is healthy)', () => {
    expect(judge(ok(), c.count * 2).kind).toBe('listed');
  });

  test('a TRUNCATED body (the connection cut mid-list) is malformed: unverifiable, never a list without the id', () => {
    const verdict = judge(ok(c.truncated));
    expect(verdict).toEqual(unverifiable('malformed'));
    expect(verdictFromList(verdict, c.absent)).toEqual(unverifiable('malformed'));
  });

  test('a body that is not the feed (HTML, an empty body, the wrong type) is not a list', () => {
    expect(judge(ok('<html>maintenance</html>'))).toEqual(unverifiable('malformed'));
    expect(judge(ok(''))).toEqual(unverifiable('malformed'));
    expect(judge(ok(c.feed, { 'content-type': 'text/html; charset=utf-8' }))).toEqual(unverifiable('content_type'));
    expect(judge(ok(c.feed, {}))).toEqual(unverifiable('content_type'));
  });

  test('a board that is gone: the ATS\'s own 404 is board_gone, the same status without its evidence is only unconfirmed', () => {
    expect(judge(answer(c.gone.status, c.gone.body, c.gone.headers, c.url))).toEqual(unverifiable('board_gone'));
    expect(judge(answer(c.goneNoEvidence.status, c.goneNoEvidence.body, c.goneNoEvidence.headers, c.url))).toEqual(unverifiable('not_found_unconfirmed'));
  });

  test('a 429, a 5xx, a redirect, a challenge, a 403 and a 204 are unverifiable with their reasons', () => {
    expect(judge(answer(429, '', { 'retry-after': '60' }, c.url))).toEqual(unverifiable('rate_limited'));
    expect(judge(answer(503, '', {}, c.url))).toEqual(unverifiable('server_error'));
    expect(judge(answer(302, '', { location: '/x' }, c.url))).toEqual(unverifiable('redirect'));
    expect(judge(answer(200, c.feed, { ...c.type, 'cf-mitigated': 'challenge' }, c.url))).toEqual(unverifiable('challenge'));
    expect(judge(answer(200, c.feed, c.type, `${c.url}#elsewhere`))).toEqual(unverifiable('redirect'));
    expect(judge(answer(403, '', {}, c.url))).toEqual(unverifiable('unexpected_status'));
    expect(judge(answer(204, '', {}, c.url))).toEqual(unverifiable('unexpected_status'));
    expect(judge(answer(410, '', {}, c.url))).toEqual(unverifiable('not_found_unconfirmed'));
  });
});

describe('what a list does not show as listed counts as not there', () => {
  test('ashby: a job with isListed false is closed (the adapter treats it as absent)', () => {
    const feed = JSON.parse(recorded('row-d8b-samples/list.sample.json')) as { jobs: { id: string; isListed: boolean }[] };
    const hidden = feed.jobs[0] as { id: string; isListed: boolean };
    hidden.isListed = false;
    const url = 'https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true';
    const verdict = judgeBoardList(list('ashby'), answer(200, JSON.stringify(feed), JSON_TYPE, url), { host: 'api.ashbyhq.com', slug: 'ramp', lastJobCount: 6 }, url, NOW);
    expect(verdictFromList(verdict, hidden.id)).toEqual({ kind: 'closed' });
    expect(verdictFromList(verdict, (feed.jobs[1] as { id: string }).id)).toEqual({ kind: 'open' });
  });

  test('recruitee: an offer that is not published, or past its close time at the poll\'s clock, is closed', () => {
    const feed = JSON.parse(recorded('row-d8c-samples/list.sample.json')) as { offers: Record<string, unknown>[] };
    feed.offers[0] = { ...feed.offers[0], status: 'draft' };
    feed.offers[1] = { ...feed.offers[1], close_at: '2026-12-21 10:00:00 UTC' };
    feed.offers[2] = { ...feed.offers[2], close_at: '2026-12-31 10:00:00 UTC' };
    const url = 'https://aaff.recruitee.com/api/offers/';
    const verdict = judgeBoardList(list('recruitee'), answer(200, JSON.stringify(feed), JSON_TYPE, url), { host: 'aaff.recruitee.com', slug: 'aaff', lastJobCount: 6 }, url, NOW);
    expect(verdictFromList(verdict, String(feed.offers[0]?.id))).toEqual({ kind: 'closed' });
    expect(verdictFromList(verdict, String(feed.offers[1]?.id))).toEqual({ kind: 'closed' });
    expect(verdictFromList(verdict, String(feed.offers[2]?.id))).toEqual({ kind: 'open' });
  });

  test('personio: XML served as JSON, or JSON served as XML, is a content_type problem and nothing is read', () => {
    const url = 'https://socialhub.jobs.personio.de/xml';
    const verdict = judgeBoardList(list('personio'), answer(200, personioFeed, JSON_TYPE, url), { host: 'socialhub.jobs.personio.de', slug: 'socialhub', lastJobCount: 2 }, url, NOW);
    expect(verdict).toEqual(unverifiable('content_type'));
  });
});
