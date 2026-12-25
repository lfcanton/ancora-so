// Row D22, part C: the whole sample on a REAL local PostgreSQL (`npm run test:db`): the five recorded feeds run through the real runner, then the freshness sample runs over the visible
// postings with a FAKE fetch serving the recorded answers (no network, no key). It proves the sample writes nothing (not a row of any table, `robots_cache` and `host_permits` included), that
// a closed fake lowers the headline, the CLI end to end (dry refusal, `--live` on the fake, the files), and the weekly report fed with the file. Set FRESHNESS_SAMPLE_DIR=<dir> to write the
// JSON, the Markdown and the checklist of the recorded run there.
import { mkdirSync, writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { freshness } from '../../scripts/freshness.ts';
import { report as runReport } from '../../scripts/report.ts';
import { fakeFetch, type FakeRoute } from '../core/fakes.ts';
import { digestEverything } from '../report/testing/db.ts';
import { renderChecklist } from './checklist.ts';
import { renderFreshnessMarkdown } from './render.ts';
import { runFreshnessSample } from './run.ts';
import { summarise } from './summary.ts';
import { populate, type Populated } from './testing/db.ts';
import { JSON_TYPE, recorded, timerRig } from './testing/support.ts';
import { FRESHNESS_SCHEMA } from './types.ts';
import { parseFreshnessResult } from './validate.ts';

let fx: Populated;
beforeAll(async () => {
  fx = await populate();
}, 240_000);
afterAll(async () => {
  await fx?.rig.close();
});

const LEVER = 'https://api.lever.co/v0/postings/palantir?mode=json';
const GH_DETAIL = 'https://boards-api.greenhouse.io/v1/boards/figma/jobs';

/** The recorded answers of the five feeds (the very routes the runner tests serve). */
const feedRoutes = (): Record<string, FakeRoute | readonly FakeRoute[]> => ({ ...fx.rig.routes });

async function sample(routes: Record<string, FakeRoute | readonly FakeRoute[]> = feedRoutes()) {
  const rig = timerRig(fx.now);
  const fetchImpl = fakeFetch(routes);
  const run = await runFreshnessSample({ client: fx.rig.session, fetchImpl, now: rig.clock.now, timers: rig.timers });
  return { ...run, calls: fetchImpl.calls, rig };
}

describe('the sample over the recorded feeds', () => {
  test('every visible posting of the five sources is checked against its own recorded feed and is open, and the headline is 100 %', async () => {
    const { result, calls } = await sample();
    const visible = Number((await fx.rig.rows(`SELECT count(*)::int AS n FROM visible_postings`))[0]?.n);
    expect(visible).toBeGreaterThanOrEqual(15);
    expect(result).toMatchObject({ schema: FRESHNESS_SCHEMA, week: '2026-W52', seed: '2026-W52', visibleCount: visible, sampledAll: true, budgetExhausted: false });
    expect(result.postings).toHaveLength(visible);
    expect(new Set(result.postings.map((p) => p.verdict))).toEqual(new Set(['open']));
    expect(new Set(result.postings.map((p) => p.ats))).toEqual(new Set(['greenhouse', 'lever', 'ashby', 'recruitee', 'personio']));
    expect(summarise(result).headline).toMatchObject({ state: 'ok', openPercent: 100, met: true });
    // one request per board for the four list sources, one per Greenhouse posting, one robots.txt per host
    const checks = calls.filter((url) => !url.endsWith('/robots.txt'));
    expect(checks.filter((url) => url === LEVER)).toHaveLength(1);
    expect(checks.filter((url) => url.startsWith(GH_DETAIL))).toHaveLength(result.postings.filter((p) => p.ats === 'greenhouse').length);
    expect(result.checkRequests).toBe(checks.length);
    expect(result.networkRequests).toBe(calls.length);
    expect(calls.filter((url) => url.endsWith('/robots.txt'))).toHaveLength(5);
  });

  test('NOTHING is written: not a row of any table (host_permits and robots_cache included), not a sequence', async () => {
    const before = await digestEverything(fx.rig.session);
    await sample();
    expect(await digestEverything(fx.rig.session)).toEqual(before);
  });

  test('a posting the feed no longer lists, and a job the API answers 404, are closed; the headline falls below what it was', async () => {
    const baseline = summarise((await sample()).result).headline;
    const leverIds = (await fx.rig.rows(`SELECT p.external_id FROM visible_postings v JOIN postings p ON p.id = v.posting_id WHERE v.source = 'lever' ORDER BY 1`)).map((row) => String(row.external_id));
    const ghIds = (await fx.rig.rows(`SELECT p.external_id FROM visible_postings v JOIN postings p ON p.id = v.posting_id WHERE v.source = 'greenhouse' ORDER BY 1`)).map((row) => String(row.external_id));
    const feed = JSON.parse(recorded('row-d8a-samples/list.sample.json')) as { id: string }[];
    const routes = feedRoutes();
    routes[LEVER] = { status: 200, headers: JSON_TYPE, body: JSON.stringify(feed.filter((posting) => posting.id !== leverIds[0])) };
    routes[`${GH_DETAIL}/${ghIds[0]}`] = { status: 404, headers: JSON_TYPE, body: recorded('row-d7-samples/not-found.sample.json') };
    const { result } = await sample(routes);
    const summary = summarise(result);
    expect(summary.closed).toBe(2);
    expect(result.postings.filter((p) => p.verdict === 'closed').map((p) => [p.ats, p.externalId, p.method]).sort()).toEqual([['greenhouse', ghIds[0], 'single_job'], ['lever', leverIds[0], 'board_list']].sort());
    expect(baseline.state === 'ok' && summary.headline.state === 'ok' && summary.headline.openPercent < baseline.openPercent).toBe(true);
    expect(summary.closedFindings).toHaveLength(2);
    for (const finding of summary.closedFindings) expect(finding.boardHealthyAgeSeconds).toBe(30 * 60); // the boards were healthy 30 minutes before the sample
  });

  test('a feed that answers 200 with an empty list does not close anything: every posting of that board is unverifiable', async () => {
    const routes = feedRoutes();
    routes[LEVER] = { status: 200, headers: JSON_TYPE, body: '[]' };
    const { result } = await sample(routes);
    const lever = result.postings.filter((p) => p.ats === 'lever');
    expect(lever.length).toBeGreaterThan(0);
    expect(new Set(lever.map((p) => `${p.verdict}:${p.reason}`))).toEqual(new Set(['unverifiable:empty_list']));
    expect(result.postings.filter((p) => p.verdict === 'closed')).toEqual([]);
  });

  test('the Markdown, the JSON and the checklist of the recorded run (written to FRESHNESS_SAMPLE_DIR when it is set)', async () => {
    const { result, sample: drawn } = await sample();
    const markdown = renderFreshnessMarkdown(result);
    const checklist = renderChecklist({ sample: drawn, seed: result.seed, week: result.week, generatedAt: result.generatedAt });
    expect(markdown).toContain('Target 98 %: met.');
    expect(checklist.split('\n').filter((line) => line.startsWith('- [ ] '))).toHaveLength(10);
    expect(parseFreshnessResult(JSON.parse(JSON.stringify(result))).ok).toBe(true);
    const dir = process.env.FRESHNESS_SAMPLE_DIR;
    if (dir !== undefined) {
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${dir}/freshness.json`, `${JSON.stringify(result)}\n`);
      writeFileSync(`${dir}/freshness.md`, markdown);
      writeFileSync(`${dir}/freshness-checklist.md`, checklist);
    }
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The CLI
// ---------------------------------------------------------------------------------------------------------------------------------------

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

describe('npm run freshness on this database', () => {
  const env = () => ({ DATABASE_URL: fx.rig.db.url, FRESHNESS_NOW: fx.now.toISOString() });

  test('WITHOUT --live it refuses: the message, the plan only, exit code 2, no request, no file', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('the dry mode must never reach the network');
    });
    try {
      const stdout = sink();
      const stderr = sink();
      const written: string[] = [];
      const fetch = fakeFetch(feedRoutes());
      const result = await freshness(env(), [], { stdout, stderr, fetch, writeFile: async (file) => void written.push(file) });
      expect(result).toEqual({ code: 2, run: null });
      expect(stderr.chunks.join('')).toBe('dry mode: pass --live (workflow only)\n');
      const plan = stdout.chunks.join('');
      expect(plan).toMatch(/requests would be made/);
      expect(plan).toMatch(/single_job: one request to the ATS for this posting/);
      expect(plan).toMatch(/board_list: one request for the board's public list, shared by \d+ sampled posting/);
      expect(plan).not.toMatch(/https?:\/\//);
      expect(fetch.calls).toEqual([]);
      expect(globalFetch).not.toHaveBeenCalled();
      expect(written).toEqual([]);
    } finally {
      globalFetch.mockRestore();
    }
  });

  test('--live on the fake network: the result is one JSON line on stdout, the checklist is written, and nothing but the fake was asked', async () => {
    const globalFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
      throw new Error('the global fetch must not be used when a fetch is injected');
    });
    try {
      const stdout = sink();
      const stderr = sink();
      const written = new Map<string, string>();
      const fetch = fakeFetch(feedRoutes());
      const result = await freshness(env(), ['--live'], { stdout, stderr, fetch, writeFile: async (file, text) => void written.set(file, text) });
      expect(result.code).toBe(0);
      expect(stderr.chunks).toEqual([]);
      expect(stdout.chunks).toHaveLength(1);
      const parsed = parseFreshnessResult(JSON.parse(stdout.chunks[0] as string));
      expect(parsed.ok).toBe(true);
      expect(parsed.ok && parsed.value).toEqual(result.run?.result);
      expect([...written.keys()]).toEqual(['freshness-checklist.md']);
      expect(written.get('freshness-checklist.md')).toBe(renderChecklist({ sample: result.run!.sample, seed: result.run!.result.seed, week: result.run!.result.week, generatedAt: result.run!.result.generatedAt }));
      expect(fetch.calls.length).toBe(result.run?.result.networkRequests);
      expect(globalFetch).not.toHaveBeenCalled();
    } finally {
      globalFetch.mockRestore();
    }
  });

  test('--out, --markdown and --checklist write their files and print nothing on stdout; FRESHNESS_SEED is honoured', async () => {
    const stdout = sink();
    const written = new Map<string, string>();
    const result = await freshness({ ...env(), FRESHNESS_SEED: 'mine' }, ['--live', '--out', 'r.json', '--markdown', 'r.md', '--checklist', 'c.md'], { stdout, stderr: sink(), fetch: fakeFetch(feedRoutes()), writeFile: async (file, text) => void written.set(file, text) });
    expect(result.code).toBe(0);
    expect(stdout.chunks).toEqual([]);
    expect([...written.keys()].sort()).toEqual(['c.md', 'r.json', 'r.md']);
    expect(JSON.parse(written.get('r.json') as string)).toMatchObject({ seed: 'mine', schema: 1 });
    expect(written.get('r.md')).toBe(renderFreshnessMarkdown(result.run!.result));
    expect(written.get('c.md')).toContain('Seed "mine"');
  });

  test('a failing write is exit code 1 with one line on stderr, never a crash', async () => {
    const stderr = sink();
    const result = await freshness(env(), ['--live', '--out', 'r.json'], { stdout: sink(), stderr, fetch: fakeFetch(feedRoutes()), writeFile: async () => Promise.reject(new Error('disk full')) });
    expect(result.code).toBe(1);
    expect(stderr.chunks.join('')).toMatch(/freshness could not start: disk full/);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The weekly report fed with the file
// ---------------------------------------------------------------------------------------------------------------------------------------

describe('npm run report -- --freshness <file>', () => {
  const REPORT_NOW = '2026-12-23T06:00:00.000Z';
  const reportWith = async (readFile: ((file: string) => Promise<string>) | null) => {
    const stdout = sink();
    const result = await runReport({ DATABASE_URL: fx.rig.db.url, REPORT_NOW }, readFile === null ? [] : ['--freshness', 'freshness.json'], { stdout, stderr: sink(), ...(readFile === null ? {} : { readFile }) });
    return { code: result.code, text: stdout.chunks.join(''), report: result.report };
  };

  test('with this week\'s file: a freshness section with the headline and the closed list; without it: not available, as before', async () => {
    const { result } = await sample();
    const withFile = await reportWith(async (file) => {
      expect(file).toBe('freshness.json');
      return JSON.stringify(result);
    });
    expect(withFile.code).toBe(0);
    expect(withFile.text).toContain('## Freshness sample (AC-F5)');
    expect(withFile.text).toContain('Target 98 %: met.');
    expect(withFile.report?.freshness.state).toBe('ok');
    const without = await reportWith(null);
    expect(without.text).not.toContain('## Freshness sample');
    expect(without.text).toContain('Automated freshness sample (AC-F5):** unavailable (the sampler is row D22)');
    expect(without.report?.freshness).toEqual({ state: 'unavailable', reason: 'the sampler is row D22' });
  });

  test.each([
    ['a stale file (a week old)', async () => JSON.stringify({ ...(await sample()).result, generatedAt: '2026-12-10T10:30:00.000Z', finishedAt: '2026-12-10T10:34:00.000Z', week: '2026-W50' }), 'stale sample'],
    ['a file that is not JSON', async () => '{ "schema": 1, ', 'freshness file could not be read'],
    ['a file that is JSON of another shape', async () => '{"hello":"world"}', 'malformed freshness file'],
    ['a file that cannot be read', async () => Promise.reject(new Error('ENOENT')), 'freshness file could not be read'],
    ['a file that is far too big', async () => 'x'.repeat(2_000_000), 'freshness file could not be read'],
  ])('%s: the report is still built (exit 0), the slot reads "unavailable: %s" and no figure appears', async (_name, read, reason) => {
    const text = await read().catch((error: unknown) => error);
    const out = await reportWith(async () => (text instanceof Error ? Promise.reject(text) : (text as string)));
    expect(out.code).toBe(0);
    expect(out.report?.freshness).toEqual({ state: 'unavailable', reason });
    expect(out.text).not.toContain('## Freshness sample');
    expect(out.text).not.toContain('% open');
    expect(out.text).toContain(`unavailable (${reason})`);
  });
});
