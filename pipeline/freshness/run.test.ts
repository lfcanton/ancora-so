// Row D22: the runner on FAKE fetches built from the recorded samples (no network, no database: the database is a fake client that serves the two statements). It proves the etiquette of
// the sample: one request per board for a list, one per posting for a single job, no retry, no redirect followed, a robots Disallow honoured before any request, a 429 that parks the host
// and a challenge that stops it, a budget that ends the run, and the count of every request the fake saw.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { fakeFetch, timeoutError, type FakeRoute } from '../core/fakes.ts';
import { runFreshnessSample } from './run.ts';
import { summarise } from './summary.ts';
import { fakeSampleClient, JSON_TYPE, posting, recorded, timerRig } from './testing/support.ts';
import type { FreshnessResult, SampledPosting } from './types.ts';

const WORKDAY = fileURLToPath(new URL('../adapters/workday/fixtures/', import.meta.url));
const workdayFixture = (name: string): string => readFileSync(`${WORKDAY}${name}`, 'utf8');

const GH = 'https://boards-api.greenhouse.io/v1/boards/figma/jobs';
const LEVER = 'https://api.lever.co/v0/postings/palantir?mode=json';
const ASHBY = 'https://api.ashbyhq.com/posting-api/job-board/ramp?includeCompensation=true';
const RECRUITEE = 'https://aaff.recruitee.com/api/offers/';
const PERSONIO = 'https://socialhub.jobs.personio.de/xml';
const WD_PAGE = 'https://philips.wd3.myworkdayjobs.com/en-US/jobs-and-careers/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001';
const WD = 'https://philips.wd3.myworkdayjobs.com/wday/cxs/philips/jobs-and-careers/job/Eindhoven-Netherlands/Senior-Product-Designer_R-100001';

const json = (body: string): FakeRoute => ({ status: 200, headers: JSON_TYPE, body });

/** The recorded answers of every ATS at the URLs the adapters ask. */
function routes(): Record<string, FakeRoute | readonly FakeRoute[]> {
  const out: Record<string, FakeRoute | readonly FakeRoute[]> = {
    [LEVER]: json(recorded('row-d8a-samples/list.sample.json')),
    [ASHBY]: json(recorded('row-d8b-samples/list.sample.json')),
    [RECRUITEE]: json(recorded('row-d8c-samples/list.sample.json')),
    [PERSONIO]: { status: 200, headers: { 'content-type': 'text/xml' }, body: recorded('row-d8d-samples/list.sample.xml') },
    [WD]: json(workdayFixture('detail-R-100001.json')),
  };
  for (const id of ['6180005004', '6203089004', '6231027004']) out[`${GH}/${id}`] = json(recorded(`row-d7-samples/detail-${id}.sample.json`));
  return out;
}

const row = (n: number, overrides: Partial<SampledPosting>): SampledPosting => posting({ postingId: n, ...overrides });
const gh = (n: number, id: string, boardId = 1): SampledPosting => row(n, { boardId, externalId: id });
const lever = (n: number, id: string, extra: Partial<SampledPosting> = {}): SampledPosting =>
  row(n, { boardId: 2, ats: 'lever', host: 'api.lever.co', slug: 'palantir', externalId: id, applyUrl: `https://jobs.lever.co/palantir/${id}`, applyHost: 'jobs.lever.co', boardLastJobCount: 4, ...extra });
const ashby = (n: number, id: string): SampledPosting => row(n, { boardId: 3, ats: 'ashby', host: 'api.ashbyhq.com', slug: 'ramp', externalId: id, boardLastJobCount: 6 });
const recruitee = (n: number, id: string): SampledPosting => row(n, { boardId: 4, ats: 'recruitee', host: 'aaff.recruitee.com', slug: 'aaff', externalId: id, boardLastJobCount: 6 });
const personio = (n: number, id: string): SampledPosting => row(n, { boardId: 5, ats: 'personio', host: 'socialhub.jobs.personio.de', slug: 'socialhub', externalId: id, boardLastJobCount: 2 });
const workday = (n: number, id: string, applyUrl: string | null = WD_PAGE): SampledPosting =>
  row(n, { boardId: 6, ats: 'workday', host: 'philips.wd3.myworkdayjobs.com', slug: 'jobs-and-careers', externalId: id, applyUrl, boardLastJobCount: null });

const LEVER_PRESENT = '6ed76ce8-4156-4b60-b120-403538bd66cd';
const LEVER_ABSENT = '11111111-1111-4111-8111-111111111111';

/** One posting per source, and one closed Greenhouse posting (the recorded not-found answer). */
function allSources(): SampledPosting[] {
  return [gh(1, '6180005004'), gh(2, '6203089004'), gh(3, '6231027004'), lever(4, LEVER_PRESENT), lever(5, LEVER_ABSENT), ashby(6, 'a6f959cb-1076-40d5-bfd1-7293cc77826b'), recruitee(7, '2548951'), personio(8, '2924629'), workday(9, 'R-100001')];
}

interface Scenario {
  readonly rows?: readonly SampledPosting[];
  readonly routes?: Record<string, FakeRoute | readonly FakeRoute[]>;
  readonly size?: number;
  readonly budgetMs?: number;
  readonly signal?: AbortSignal;
  readonly wrap?: (inner: ReturnType<typeof fakeFetch>, rig: ReturnType<typeof timerRig>) => ReturnType<typeof fakeFetch>;
}

async function run(scenario: Scenario = {}) {
  const rig = timerRig();
  const client = fakeSampleClient(scenario.rows ?? allSources());
  const inner = fakeFetch({ ...routes(), ...scenario.routes });
  const fetchImpl = scenario.wrap ? scenario.wrap(inner, rig) : inner;
  const out = await runFreshnessSample({
    client,
    fetchImpl,
    now: rig.clock.now,
    timers: rig.timers,
    seed: 'test-seed',
    ...(scenario.size === undefined ? {} : { size: scenario.size }),
    ...(scenario.budgetMs === undefined ? {} : { budgetMs: scenario.budgetMs }),
    ...(scenario.signal === undefined ? {} : { signal: scenario.signal }),
  });
  return { ...out, calls: inner.calls, rig, client };
}

const byId = (result: FreshnessResult) => Object.fromEntries(result.postings.map((p) => [p.postingId, p.verdict === 'unverifiable' ? `unverifiable:${p.reason}` : p.verdict]));
const robotsCalls = (calls: readonly string[]): string[] => calls.filter((url) => url.endsWith('/robots.txt'));
const checkCalls = (calls: readonly string[]): string[] => calls.filter((url) => !url.endsWith('/robots.txt'));
const count = (calls: readonly string[], url: string): number => calls.filter((call) => call === url).length;

describe('a run over every source, on the recorded answers', () => {
  const GONE: Record<string, FakeRoute> = { [`${GH}/6231027004`]: { status: 404, headers: JSON_TYPE, body: recorded('row-d7-samples/not-found.sample.json') } };

  test('each posting gets its verdict, with the method of its source (one Greenhouse job answers the recorded 404)', async () => {
    const { result } = await run({ routes: GONE });
    expect(byId(result)).toEqual({ 1: 'open', 2: 'open', 3: 'closed', 4: 'open', 5: 'closed', 6: 'open', 7: 'open', 8: 'open', 9: 'open' });
    expect(result.postings.map((p) => [p.postingId, p.method])).toEqual([[1, 'single_job'], [2, 'single_job'], [3, 'single_job'], [4, 'board_list'], [5, 'board_list'], [6, 'board_list'], [7, 'board_list'], [8, 'board_list'], [9, 'single_job']]);
    expect(result).toMatchObject({ schema: 1, week: '2026-W52', seed: 'test-seed', sampleSize: 50, visibleCount: 9, sampledAll: true, budgetExhausted: false });
  });

  test('the posting 6231027004 is closed because the API\'s own 404 said so (the recorded not-found body), and open when the API serves it', async () => {
    expect(byId((await run({ routes: GONE })).result)[3]).toBe('closed');
    expect(byId((await run()).result)[3]).toBe('open');
  });

  test('requests: one per single_job posting, ONE per board for a list (two Lever postings share it), and one robots.txt per host', async () => {
    const { result, calls } = await run({ routes: GONE });
    // boards run in a fixed order (source, host, slug): ashby, greenhouse, lever, personio, recruitee, workday
    expect(checkCalls(calls)).toEqual([ASHBY, `${GH}/6180005004`, `${GH}/6203089004`, `${GH}/6231027004`, LEVER, PERSONIO, RECRUITEE, WD]);
    expect(count(calls, LEVER)).toBe(1);
    expect(robotsCalls(calls).sort()).toEqual(
      ['api.ashbyhq.com', 'api.lever.co', 'aaff.recruitee.com', 'boards-api.greenhouse.io', 'philips.wd3.myworkdayjobs.com', 'socialhub.jobs.personio.de'].sort().map((host) => `https://${host}/robots.txt`),
    );
    expect(result.checkRequests).toBe(8);
    expect(result.networkRequests).toBe(14);
    expect(result.networkRequests).toBe(calls.length);
  });

  test('the same run twice gives the same result and the same calls in the same order (nothing depends on chance)', async () => {
    const a = await run();
    const b = await run();
    expect(b.result).toEqual(a.result);
    expect(b.calls).toEqual(a.calls);
  });

  test('every request carries the project\'s User-Agent and asks for no redirect following', async () => {
    const rig = timerRig();
    const inner = fakeFetch(routes());
    await runFreshnessSample({ client: fakeSampleClient(allSources()), fetchImpl: inner, now: rig.clock.now, timers: rig.timers });
    expect(inner.inits.length).toBeGreaterThan(0);
    for (const init of inner.inits) {
      expect(new Headers(init?.headers).get('user-agent')).toMatch(/^ancora\//);
      expect(init?.redirect).toBe('manual');
      expect(init?.method).toBe('GET');
    }
  });

  test('the database is only read: BEGIN READ ONLY, two SELECTs, ROLLBACK, and nothing else', async () => {
    const { client } = await run();
    expect(client.statements).toHaveLength(4);
    expect(client.statements[0]).toMatch(/^BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY; SET LOCAL TIME ZONE 'UTC'; .*SET LOCAL jb\.as_of = '2026-12-22T10:30:00\.000Z'$/);
    expect(client.statements[1]).toMatch(/^SELECT .* FROM visible_postings /);
    expect(client.statements[2]).toMatch(/^\s*SELECT /);
    expect(client.statements[3]).toBe('ROLLBACK');
    for (const statement of client.statements) expect(statement).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE)\b/i);
  });
});

describe('what ends a posting as unverifiable, and never as open or closed', () => {
  test('a robots.txt that disallows the path: robots_blocked, and the board URL is NEVER requested', async () => {
    const { result, calls } = await run({ routes: { 'https://api.lever.co/robots.txt': { status: 200, headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /\n' } } });
    expect(byId(result)).toMatchObject({ 4: 'unverifiable:robots_blocked', 5: 'unverifiable:robots_blocked', 1: 'open' });
    expect(count(calls, LEVER)).toBe(0);
  });

  test('a robots.txt that cannot be fetched and is not cached: the board waits (robots_unavailable), no request to it', async () => {
    const { result, calls } = await run({ routes: { 'https://api.lever.co/robots.txt': { status: 503, body: 'down' } } });
    expect(byId(result)).toMatchObject({ 4: 'unverifiable:robots_unavailable', 5: 'unverifiable:robots_unavailable' });
    expect(count(calls, LEVER)).toBe(0);
  });

  test('a 429 with Retry-After: that posting is rate_limited, the host is parked, and the rest of its postings are host_unavailable WITHOUT a request (no retry storm)', async () => {
    const { result, calls } = await run({ routes: { [`${GH}/6180005004`]: { status: 429, headers: { 'retry-after': '120' }, body: 'slow down' } } });
    expect(byId(result)).toMatchObject({ 1: 'unverifiable:rate_limited', 2: 'unverifiable:host_unavailable', 3: 'unverifiable:host_unavailable' });
    expect(count(calls, `${GH}/6180005004`)).toBe(1);
    expect(count(calls, `${GH}/6203089004`)).toBe(0);
    expect(count(calls, `${GH}/6231027004`)).toBe(0);
    expect(byId(result)[4]).toBe('open'); // another host is not affected
  });

  test('a 429 without Retry-After parks the host too', async () => {
    const { result, calls } = await run({ routes: { [`${GH}/6180005004`]: { status: 429, body: '' } } });
    expect(byId(result)).toMatchObject({ 1: 'unverifiable:rate_limited', 2: 'unverifiable:host_unavailable' });
    expect(checkCalls(calls).filter((url) => url.startsWith(GH))).toHaveLength(1);
  });

  test('a bot challenge (cf-mitigated) is `challenge`, asked ONCE, never retried', async () => {
    const { result, calls } = await run({ routes: { [LEVER]: { status: 200, headers: { ...JSON_TYPE, 'cf-mitigated': 'challenge' }, body: '<html>Just a moment</html>' } } });
    expect(byId(result)).toMatchObject({ 4: 'unverifiable:challenge', 5: 'unverifiable:challenge' });
    expect(count(calls, LEVER)).toBe(1);
  });

  test('a Workday 403 is a challenge as well', async () => {
    const { result } = await run({ routes: { [WD]: { status: 403, body: 'denied' } } });
    expect(byId(result)[9]).toBe('unverifiable:challenge');
  });

  test('a redirect is NOT followed: redirect, the target never requested, one call', async () => {
    const { result, calls } = await run({ routes: { [ASHBY]: { status: 302, headers: { location: 'https://api.ashbyhq.com/posting-api/job-board/other' }, body: '' } } });
    expect(byId(result)[6]).toBe('unverifiable:redirect');
    expect(count(calls, ASHBY)).toBe(1);
    expect(calls.some((url) => url.endsWith('/job-board/other'))).toBe(false);
  });

  test('a timeout and a network error are reported as they are and NOT retried (one call each)', async () => {
    const { result, calls } = await run({ routes: { [RECRUITEE]: { error: timeoutError() }, [PERSONIO]: { error: new TypeError('fetch failed') } } });
    expect(byId(result)).toMatchObject({ 7: 'unverifiable:timeout', 8: 'unverifiable:network' });
    expect(count(calls, RECRUITEE)).toBe(1);
    expect(count(calls, PERSONIO)).toBe(1);
  });

  test('a 502 and a 503 are not retried either (the default etiquette would): server_error, one call', async () => {
    const { result, calls } = await run({ routes: { [`${GH}/6180005004`]: { status: 502, body: '' }, [`${GH}/6203089004`]: { status: 503, body: '' } } });
    expect(byId(result)).toMatchObject({ 1: 'unverifiable:server_error', 2: 'unverifiable:server_error' });
    expect(count(calls, `${GH}/6180005004`)).toBe(1);
    expect(count(calls, `${GH}/6203089004`)).toBe(1);
  });

  test('a 200 empty list: every posting of the board is unverifiable (empty_list), the two Lever ones included, one request', async () => {
    const { result, calls } = await run({ routes: { [LEVER]: json('[]') } });
    expect(byId(result)).toMatchObject({ 4: 'unverifiable:empty_list', 5: 'unverifiable:empty_list' });
    expect(count(calls, LEVER)).toBe(1);
  });

  test('a truncated list is malformed for every posting of the board, never "closed"', async () => {
    const { result } = await run({ routes: { [LEVER]: json(recorded('row-d8a-samples/list.sample.json').slice(0, 5000)) } });
    expect(byId(result)).toMatchObject({ 4: 'unverifiable:malformed', 5: 'unverifiable:malformed' });
  });

  test('a body over the byte cap is too_large', async () => {
    const big = 'x'.repeat(6 * 1024 * 1024);
    const { result } = await run({ routes: { [`${GH}/6180005004`]: { status: 200, headers: JSON_TYPE, body: big } } });
    expect(byId(result)[1]).toBe('unverifiable:too_large');
  });

  test('an unknown source (no method) and a Workday posting with no path (no URL) make NO request', async () => {
    const { result, calls } = await run({ rows: [row(1, { ats: 'workable', host: 'apply.workable.com', slug: 'x', boardId: 9 }), workday(2, 'R-100001', null)] });
    expect(byId(result)).toEqual({ 1: 'unverifiable:no_method', 2: 'unverifiable:no_check_url' });
    expect(result.postings[0]?.method).toBe('none');
    expect(checkCalls(calls)).toEqual([]);
  });

  test('a posting the ATS answers with another id (a 200 for another job) is wrong_posting', async () => {
    const { result } = await run({ routes: { [`${GH}/6180005004`]: json(recorded('row-d7-samples/detail-6203089004.sample.json')) } });
    expect(byId(result)[1]).toBe('unverifiable:wrong_posting');
  });
});

describe('the budget and an external stop', () => {
  test('after the budget the rest are unverifiable (budget) and NO further request starts', async () => {
    const { result, calls } = await run({
      budgetMs: 60_000,
      wrap: (inner, rig) =>
        Object.assign(
          async (input: string | URL, init?: RequestInit) => {
            if (String(input) === `${GH}/6203089004`) rig.clock.advance(61_000); // the second request takes a minute
            return inner(input, init);
          },
          { calls: inner.calls, inits: inner.inits },
        ),
    });
    expect(byId(result)).toMatchObject({ 6: 'open', 1: 'open', 2: 'open', 3: 'unverifiable:budget', 4: 'unverifiable:budget', 5: 'unverifiable:budget', 7: 'unverifiable:budget', 8: 'unverifiable:budget', 9: 'unverifiable:budget' });
    expect(result.budgetExhausted).toBe(true);
    expect(checkCalls(calls)).toEqual([ASHBY, `${GH}/6180005004`, `${GH}/6203089004`]);
    expect(Math.round((Date.parse(result.finishedAt) - Date.parse(result.generatedAt)) / 1000)).toBeGreaterThanOrEqual(61);
  });

  test('the budget is also a signal: when it fires, the request in flight is aborted and counted as budget', async () => {
    const rig = timerRig();
    const inner = fakeFetch({ ...routes(), [`${GH}/6180005004`]: { hang: true } });
    const pending = runFreshnessSample({ client: fakeSampleClient(allSources()), fetchImpl: inner, now: rig.clock.now, timers: rig.timers, seed: 's' });
    for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
    rig.timeouts.fire(1); // the first signal asked for is the budget's
    const { result } = await pending;
    expect(byId(result)).toMatchObject({ 1: 'unverifiable:budget', 2: 'unverifiable:budget', 9: 'unverifiable:budget' });
    expect(result.budgetExhausted).toBe(true);
  });

  test('an external abort before the first request: every posting is aborted, no check request is made', async () => {
    const controller = new AbortController();
    controller.abort();
    const { result, calls } = await run({ signal: controller.signal });
    expect(new Set(result.postings.map((p) => p.reason))).toEqual(new Set(['aborted']));
    expect(checkCalls(calls)).toEqual([]);
    expect(result.budgetExhausted).toBe(false);
  });

  test('a budget that is not a positive whole number is refused', async () => {
    for (const budgetMs of [0, -1, 1.5, Number.NaN]) await expect(run({ budgetMs })).rejects.toThrow(/budgetMs/);
  });
});

describe('the size of the sample', () => {
  test('never more than 50 postings, and 50 requests at most (80 visible Greenhouse postings, a request each)', async () => {
    const many = Array.from({ length: 80 }, (_, i) => gh(i + 1, String(6_000_000 + i)));
    const { result, calls } = await run({ rows: many });
    expect(result.postings).toHaveLength(50);
    expect(result).toMatchObject({ visibleCount: 80, sampledAll: false, sampleSize: 50 });
    expect(checkCalls(calls)).toHaveLength(50);
    expect(result.checkRequests).toBe(50);
  });

  test('a smaller size asked for is honoured, and a larger one is capped at 50', async () => {
    const many = Array.from({ length: 80 }, (_, i) => gh(i + 1, String(6_000_000 + i)));
    expect((await run({ rows: many, size: 7 })).result.postings).toHaveLength(7);
    expect((await run({ rows: many, size: 500 })).result.postings).toHaveLength(50);
  });

  test('no visible posting: an empty result, no request at all, and a headline that is unavailable', async () => {
    const { result, calls } = await run({ rows: [] });
    expect(result).toMatchObject({ visibleCount: 0, sampledAll: true, postings: [], networkRequests: 0 });
    expect(calls).toEqual([]);
    expect(summarise(result).headline).toMatchObject({ state: 'unavailable' });
  });

  test('every source of a mixed population is in the sample at least once', async () => {
    const mixedRows = [
      ...Array.from({ length: 60 }, (_, i) => gh(i + 1, String(7_000_000 + i))),
      lever(100, LEVER_PRESENT),
      ashby(101, 'a6f959cb-1076-40d5-bfd1-7293cc77826b'),
      recruitee(102, '2548951'),
      personio(103, '2924629'),
      workday(104, 'R-100001'),
    ];
    const { result } = await run({ rows: mixedRows });
    expect(new Set(result.postings.map((p) => p.ats))).toEqual(new Set(['greenhouse', 'lever', 'ashby', 'recruitee', 'personio', 'workday']));
    expect(result.postings).toHaveLength(50);
  });
});

describe('a test that proves the sample can fail: a closed posting LOWERS the headline', () => {
  test('the same sample with one more posting that the ATS has closed reads lower, and an all-open one reads 100 %', async () => {
    const rows = [gh(1, '6180005004'), gh(2, '6203089004'), lever(3, LEVER_PRESENT), ashby(4, 'a6f959cb-1076-40d5-bfd1-7293cc77826b'), recruitee(5, '2548951'), personio(6, '2924629')];
    const open = summarise((await run({ rows })).result);
    const closedRows = [...rows, lever(7, LEVER_ABSENT)];
    const withClosed = summarise((await run({ rows: closedRows })).result);
    expect(open.headline).toMatchObject({ state: 'ok', openPercent: 100, met: true });
    expect(withClosed.headline).toMatchObject({ state: 'ok', open: 6, closed: 1 });
    expect(withClosed.headline.state === 'ok' && withClosed.headline.met).toBe(false);
    expect(withClosed.closedFindings).toHaveLength(1);
    expect(withClosed.closedFindings[0]).toMatchObject({ ats: 'lever', method: 'board_list', externalId: LEVER_ABSENT });
  });
});
