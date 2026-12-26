// Row D28b, decision 3: the first run of a big tenant converges over several runs, as Workday's (D26d-3) and Workable's (D26a) do, with the SAME mechanism (`../workday/slice.ts`, `details.deferred`): at most MAX_DETAILS_PER_RUN
// details per run AND at most what the time left holds; a capped run saves what it fetched in `seen_only` mode (proved on Postgres for Workday in `convergence.db.test.ts`; the classifier and the mode are the shared ones), never
// advances the receipt and is never healthy; the next run finds those postings in `known`. Fake clock, fake fetch, the REAL limiter (2 s spacing) and the REAL classifier.
import { describe, expect, test } from 'vitest';
import type { FetchResult } from '../../core/adapter.ts';
import { DETAILS_DEFERRED_MARKER } from '../../core/classifyFetch.ts';
import { lifecycleMode } from '../../lifecycle/mode.ts';
import { MAX_DETAILS_PER_RUN, MIN_REQUEST_GAP_MS } from './adapter.ts';
import { generatedBoard, idOf, rig, type RigOptions } from './testing/support.ts';

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const SHARD_BUDGET_MS = 15 * MINUTE;
type Ok = Extract<FetchResult, { kind: 'ok' }>;
const parsed = (result: FetchResult) => {
  const body = (result as Ok).body;
  if (body.kind !== 'parsed') throw new Error('not parsed');
  return body;
};

interface RunReport {
  readonly reason: string;
  readonly outcome: string;
  readonly details: number;
  readonly requests: number;
  readonly elapsedMs: number;
  readonly saved: number;
  readonly unchanged: number;
  readonly mode: string;
  readonly count: number | null;
  readonly receiptAdvance: boolean;
}

/** Runs the board to its end like the runner would: every run starts with `known` as the earlier runs saved it. Each run is one board fetch on its own clock reading. */
async function converge(count: number, options: { maxRuns?: number; known?: Record<string, string>; extra?: (n: number) => Partial<RigOptions> } = {}) {
  const board = generatedBoard(count);
  const known: Record<string, string> = { ...options.known };
  const reports: RunReport[] = [];
  const asked: string[] = [];
  for (let run = 1; run <= (options.maxRuns ?? 20); run += 1) {
    const r = rig({ routes: board.routes, known, realPermits: true, robotsText: 'User-agent: *\nAllow: /\n', now: new Date(Date.UTC(2026, 11, 25, 10, (run - 1) * 20)), ...options.extra?.(run) });
    const started = r.clock.now().getTime();
    const { result, classification } = await r.poll();
    const body = parsed(result);
    for (const posting of body.postings) known[posting.externalId] = posting.revision as string;
    asked.push(...r.fetcher.calls.filter((url) => url.endsWith('/detail')));
    reports.push({
      reason: classification.reason,
      outcome: classification.outcome,
      details: r.fetcher.calls.filter((url) => url.endsWith('/detail')).length,
      requests: r.fetcher.calls.length + r.robotsFetches(),
      elapsedMs: r.clock.now().getTime() - started,
      saved: body.postings.length,
      unchanged: body.unchanged.length,
      mode: lifecycleMode(classification, false),
      count: classification.count,
      receiptAdvance: classification.receiptAdvance,
    });
    if (classification.outcome === 'healthy') break;
  }
  return { reports, known, board, asked };
}

describe('the cap is the named constant 75', () => {
  test('MAX_DETAILS_PER_RUN is 75, at the 2 s gap 150 s of details: far inside the 15-minute shard budget', () => {
    expect(MAX_DETAILS_PER_RUN).toBe(75);
    expect(MIN_REQUEST_GAP_MS).toBe(2_000);
    expect((1 + 1 + MAX_DETAILS_PER_RUN) * MIN_REQUEST_GAP_MS).toBeLessThan(SHARD_BUDGET_MS / 5);
  });
});

describe('a board that owes no more than the cap is untouched: list order, nothing deferred, healthy in one run', () => {
  test('exactly 75 postings: 75 details, nothing deferred, healthy with a receipt', async () => {
    const { reports } = await converge(MAX_DETAILS_PER_RUN);
    expect(reports).toHaveLength(1);
    expect(reports[0]).toMatchObject({ outcome: 'healthy', reason: 'healthy', details: 75, saved: 75, count: 75, mode: 'full', receiptAdvance: true });
  });
});

describe('a board over the cap converges over runs, each inside the shard budget', () => {
  test('76 postings: run 1 saves the first 75 in list order and DEFERS one (failed / details_deferred, seen_only, no receipt); run 2 fetches that one and is healthy', async () => {
    const { reports, asked, board } = await converge(MAX_DETAILS_PER_RUN + 1);
    expect(reports.map((run) => [run.outcome, run.reason, run.mode, run.receiptAdvance, run.details, run.saved, run.unchanged])).toEqual([
      ['failed', 'details_deferred', 'seen_only', false, 75, 75, 0],
      ['healthy', 'healthy', 'full', true, 1, 1, 75],
    ]);
    expect(asked.slice(0, 75)).toEqual(Array.from({ length: 75 }, (_, i) => `https://avolution.bamboohr.com/careers/${idOf(i + 1)}/detail`)); // the first slice is the first 75 of the list
    expect(asked[75]).toBe(`https://avolution.bamboohr.com/careers/${idOf(76)}/detail`);
    expect(reports[1].count).toBe(76);
    expect(board.items).toHaveLength(76);
  });

  test.each([
    { count: 150, runs: 2 },
    { count: 300, runs: 4 },
    { count: 1_000, runs: 14 },
  ])('a board of $count converges in $runs runs: every posting is fetched ONCE, the last run alone is healthy', async ({ count, runs }) => {
    const { reports, asked, known } = await converge(count);
    expect(reports).toHaveLength(runs);
    expect(reports.slice(0, -1).every((run) => run.outcome === 'failed' && run.reason === 'details_deferred' && run.mode === 'seen_only' && !run.receiptAdvance)).toBe(true);
    expect(reports.at(-1)).toMatchObject({ outcome: 'healthy', reason: 'healthy', mode: 'full', receiptAdvance: true, count });
    expect(asked).toHaveLength(count);
    expect(new Set(asked).size).toBe(count); // never the same detail twice: the stamps in `known` make progress certain
    expect(Object.keys(known)).toHaveLength(count);
    for (const run of reports) expect(run.elapsedMs).toBeLessThan(SHARD_BUDGET_MS);
  });

  test('each run asks the list once and at most 75 details; the note of a deferred run counts what was added and what is owed', async () => {
    const { reports } = await converge(300, { maxRuns: 1 });
    expect(reports[0]).toMatchObject({ requests: 1 + 75 + 1, details: 75 }); // list + 75 details + the robots.txt read
    const r = rig({ routes: generatedBoard(300).routes });
    const { classification } = await r.poll();
    expect(classification.detail.startsWith(`${DETAILS_DEFERRED_MARKER} added=75 owed=225 stored=0`)).toBe(true);
  });

  test('a posting whose list stamp changed after a capped run is fetched again, and the ones saved are not', async () => {
    const first = await converge(100, { maxRuns: 1 });
    expect(first.reports[0]).toMatchObject({ saved: 75, outcome: 'failed' });
    const next = await converge(100, { known: first.known, maxRuns: 1 });
    expect(next.reports[0]).toMatchObject({ saved: 25, unchanged: 75, outcome: 'healthy', count: 100 });
  });
});

describe('the detail slice is sized by the time left (D15b): a late or slow run saves a smaller slice instead of being aborted', () => {
  /** A run with `leftMs` to its deadline on a board of `count` postings whose every detail takes `detailMs` of fake time (the wait for the 2 s gap included). */
  function run(count: number, leftMs: number, detailMs: number) {
    const board = generatedBoard(count);
    const probe = rig({ routes: board.routes });
    const start = probe.clock.now().getTime();
    let detailsAsked = 0;
    const r = rig({ routes: board.routes, timeLeftMs: (clock) => Math.max(0, start + leftMs - clock.now().getTime()) });
    const inner = r.ctx.fetch;
    (r.ctx as { fetch: typeof inner }).fetch = async (input, init) => {
      if (String(input).endsWith('/detail')) {
        detailsAsked += 1;
        r.clock.advance(detailMs);
      }
      return inner(input, init);
    };
    return { r, asked: () => detailsAsked, elapsed: () => r.clock.now().getTime() - start };
  }

  // [detail takes, time left, details saved]: with the assumed 2 s the slice would hold (left - 20) / 2 details; a stated Crawl-delay or a slow host holds far fewer, and the loop stops BEFORE the request that would not fit.
  const TABLE: readonly { readonly detailMs: number; readonly leftMs: number; readonly saved: number }[] = [
    { detailMs: 2 * SECOND, leftMs: 60 * SECOND, saved: 20 }, // the assumed gap: (60 - 20) / 2
    { detailMs: 5 * SECOND, leftMs: 60 * SECOND, saved: 8 }, // Crawl-delay 5: the first detail shows it; the 8th starts with 25 s left (the margin and one gap), the 9th would not
    { detailMs: 25 * SECOND, leftMs: 60 * SECOND, saved: 1 }, // a slow host: one detail, then 35 s left < 20 s + 25 s: stop
    { detailMs: 30 * SECOND, leftMs: 50 * SECOND, saved: 1 }, // the first detail is asked (nothing says it will be slow), it takes 30 s, the next does not fit
    { detailMs: 5 * SECOND, leftMs: 20 * SECOND, saved: 0 }, // under the margin and the assumed gap: not one request is sent, ZERO details
    { detailMs: 5 * SECOND, leftMs: 0, saved: 0 }, // no time at all (the end of a slice): a STOP, not "the deadline will abort it"
    { detailMs: 2 * SECOND, leftMs: 900 * SECOND, saved: MAX_DETAILS_PER_RUN }, // the cap is reached first
  ];

  test.each(TABLE.map((row) => [`a detail takes ${row.detailMs / SECOND} s, ${row.leftMs / SECOND} s left`, row] as const))('%s', async (_name, row) => {
    const { r, asked, elapsed } = run(150, row.leftMs, row.detailMs);
    const { result, classification } = await r.poll();
    expect(result.kind).toBe('ok'); // a polite stop, never `aborted`
    expect(parsed(result).details).toEqual({ required: row.saved, succeeded: row.saved, deferred: 150 - row.saved });
    expect(asked()).toBe(row.saved);
    expect(elapsed()).toBeLessThanOrEqual(Math.max(row.leftMs, 0)); // never past the time it was given
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', receiptAdvance: false });
    expect(classification.detail.startsWith(`${DETAILS_DEFERRED_MARKER} added=${row.saved} owed=${150 - row.saved} `)).toBe(true);
    if (row.saved === 0) expect(classification.detail).toContain('0 added this run: no progress');
  });

  test('a run with no time left asks for the list only and defers every posting; it is never healthy and never closes anything', async () => {
    const board = generatedBoard(10);
    const r = rig({ routes: board.routes, timeLeftMs: () => 0 });
    const { result, classification } = await r.poll();
    expect(r.fetcher.calls).toHaveLength(1);
    expect(parsed(result).details).toEqual({ required: 0, succeeded: 0, deferred: 10 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', applyMisses: false, receiptAdvance: false });
    expect(lifecycleMode(classification, false)).toBe('seen_only');
  });

  test('a request in flight at the end of the time (it times out, the clock is past the deadline) is a polite stop with what was fetched, not a failure', async () => {
    const board = generatedBoard(5);
    const start = rig().clock.now().getTime();
    const r = rig({ routes: board.routes, timeLeftMs: (clock) => Math.max(0, start + 60 * SECOND - clock.now().getTime()), autoTimeout: [] });
    const inner = r.ctx.fetch;
    (r.ctx as { fetch: typeof inner }).fetch = async (input, init) => {
      if (String(input).endsWith('/102/detail')) {
        r.clock.advance(61 * SECOND); // the deadline passes while the request is in flight
        throw new DOMException('The operation timed out', 'TimeoutError');
      }
      return inner(input, init);
    };
    const { result, classification } = await r.poll();
    expect(result.kind).toBe('ok');
    expect(parsed(result).postings.map((posting) => posting.externalId)).toEqual(['101']);
    expect(parsed(result).details).toEqual({ required: 1, succeeded: 1, deferred: 4 });
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
  });

  test('a stated Crawl-delay the list could not show widens the gap from the first detail on (the REAL limiter, a 10 s delay): the loop stops before the deadline, never aborted', async () => {
    const board = generatedBoard(60);
    const probe = rig({ routes: board.routes });
    const start = probe.clock.now().getTime();
    const r = rig({
      routes: board.routes,
      realPermits: true,
      robotsText: 'User-agent: *\nAllow: /\nCrawl-delay: 10\n',
      timeLeftMs: (clock) => Math.max(0, start + 100 * SECOND - clock.now().getTime()),
    });
    const { result, classification } = await r.poll();
    const body = parsed(result);
    expect(result.kind).toBe('ok');
    expect(body.postings.length).toBeGreaterThan(0);
    expect(body.postings.length).toBeLessThan(10); // 10 s apart inside 100 s with a 20 s margin
    expect(r.starts.at(-1)! - start).toBeLessThanOrEqual(80 * SECOND);
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred' });
  });
});
