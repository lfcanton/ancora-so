// Row D26d-3: the first run of a big tenant must converge under the 15-minute shard budget. A 727-posting board (the size of the seeded tenant) is fetched in
// slices of MAX_DETAILS_PER_RUN details; a capped run saves what it fetched (the commit stores it in `seen_only` mode, proved on Postgres in
// `convergence.db.test.ts`), never advances the receipt and is never healthy; the next run finds those postings in `known` and fetches the next slice; the run
// with nothing left to defer is a normal complete run. Fake clock, fake fetch, the REAL limiter (2 s spacing) and the REAL classifier.
import { describe, expect, test } from 'vitest';
import { lifecycleMode } from '../../lifecycle/mode.ts';
import { MAX_DETAILS_PER_RUN } from './adapter.ts';
import { detailOf, detailUrl, generatedTenant, json, listItem, listPage, pathOf, rig, type RigOptions } from './testing/support.ts';
import type { FetchResult } from '../../core/adapter.ts';

const MINUTE = 60_000;
const SHARD_BUDGET_MS = 15 * MINUTE;
type Ok = Extract<FetchResult, { kind: 'ok' }>;

interface RunReport {
  readonly reason: string;
  readonly outcome: string;
  readonly listPages: number;
  readonly details: number;
  readonly robotsRequests: number;
  readonly requests: number;
  readonly elapsedMs: number;
  readonly saved: number;
  readonly unchanged: number;
  readonly mode: string;
  readonly count: number | null;
  readonly receiptAdvance: boolean;
}

/** Runs the tenant to its end like the runner would: every run starts with `known` as the earlier runs saved it. Each run is one board fetch on its own clock reading. */
async function converge(count: number, options: { maxRuns?: number; known?: Record<string, string>; extra?: (n: number) => Partial<RigOptions> } = {}) {
  const t = generatedTenant(count);
  const known: Record<string, string> = { ...options.known };
  const reports: RunReport[] = [];
  let robotsFetchesBefore = 0;
  for (let run = 1; run <= (options.maxRuns ?? 10); run += 1) {
    const r = rig({ list: t.list, details: t.details, known, realPermits: true, robotsText: 'User-agent: *\nAllow: /\n', now: new Date(Date.UTC(2026, 11, 22, 10, (run - 1) * 20)), ...options.extra?.(run) });
    const started = r.clock.now().getTime();
    const { result, classification } = await r.poll();
    const body = (result as Ok).body as Extract<Ok['body'], { kind: 'parsed' }>;
    for (const posting of body.postings) known[posting.externalId] = posting.revision as string;
    const robotsRequests = r.robotsFetches() - robotsFetchesBefore;
    robotsFetchesBefore = 0; // each run has its own rig, so its own gate and cache: its first robots read is a real request
    reports.push({
      reason: classification.reason,
      outcome: classification.outcome,
      listPages: r.fetcher.lists().length,
      details: r.fetcher.details().length,
      robotsRequests,
      requests: r.fetcher.calls.length + robotsRequests,
      elapsedMs: r.clock.now().getTime() - started,
      saved: body.postings.length,
      unchanged: body.unchanged.length,
      mode: lifecycleMode(classification, false),
      count: classification.count,
      receiptAdvance: classification.receiptAdvance,
    });
    if (classification.outcome === 'healthy') break;
  }
  return { reports, known, t };
}

const savedOf = (result: FetchResult): { externalId: string; revision: string }[] => {
  const body = (result as Ok).body;
  if (body.kind !== 'parsed') throw new Error('not a parsed body');
  return body.postings.map((posting) => ({ externalId: posting.externalId, revision: posting.revision as string }));
};

describe('D26d-3: a 727-posting board converges in 3 runs, each inside the 15-minute shard budget', () => {
  test('the cap is the named constant 300', () => {
    expect(MAX_DETAILS_PER_RUN).toBe(300);
  });

  test('runs 1 and 2 are CAPPED (failed / details_deferred, seen_only, no receipt); run 3 is a normal complete run (healthy, receipt, full)', async () => {
    const { reports } = await converge(727);
    expect(reports.map((run) => [run.outcome, run.reason, run.mode, run.receiptAdvance])).toEqual([
      ['failed', 'details_deferred', 'seen_only', false],
      ['failed', 'details_deferred', 'seen_only', false],
      ['healthy', 'healthy', 'full', true],
    ]);
  });

  test('each run asks for at most 37 list pages and 300 details, and the first one reads robots.txt once: the request counts', async () => {
    const { reports } = await converge(727);
    expect(reports.map((run) => [run.listPages, run.details, run.robotsRequests])).toEqual([
      [37, 300, 1],
      [37, 300, 1],
      [37, 127, 1],
    ]);
    for (const run of reports) {
      expect(run.listPages).toBeLessThanOrEqual(37);
      expect(run.details).toBeLessThanOrEqual(300);
      expect(run.requests).toBeLessThanOrEqual(37 + 300 + 1);
    }
  });

  test('every run fits the 15-minute budget at 2 s spacing: 337 requests are 672 s, about 11 minutes', async () => {
    const { reports } = await converge(727);
    expect(reports.map((run) => run.elapsedMs)).toEqual([(37 + 300 - 1) * 2_000, (37 + 300 - 1) * 2_000, (37 + 127 - 1) * 2_000]);
    for (const run of reports) expect(run.elapsedMs).toBeLessThan(SHARD_BUDGET_MS);
    expect((37 + 300 - 1) * 2_000).toBeLessThan(12 * MINUTE);
  });

  test('each run saves its slice and finds the earlier ones as known (presence only): 300 / 0, 300 / 300, 127 / 600; the count of a capped run is what it saw', async () => {
    const { reports, known } = await converge(727);
    expect(reports.map((run) => [run.saved, run.unchanged, run.count])).toEqual([[300, 0, 300], [300, 300, 600], [127, 600, 727]]);
    expect(Object.keys(known)).toHaveLength(727);
  });

  test('the slices are stable and disjoint, in order of externalPath: run 1 saves the 300 smallest paths, run 2 the next 300', async () => {
    const t = generatedTenant(727);
    const sortedIds = (t.items as { externalPath: string; bulletFields: string[] }[]).slice().sort((a, b) => (a.externalPath < b.externalPath ? -1 : 1)).map((item) => item.bulletFields[0]);
    const first = rig({ list: t.list, details: t.details });
    const one = await first.poll();
    const savedOne = savedOf(one.result);
    expect(savedOne.map((p) => p.externalId)).toEqual(sortedIds.slice(0, 300));
    const second = rig({ list: t.list, details: t.details, known: Object.fromEntries(savedOne.map((p) => [p.externalId, p.revision])) });
    const two = await second.poll();
    expect(savedOf(two.result).map((p) => p.externalId)).toEqual(sortedIds.slice(300, 600));
  });

  test('a board of exactly 300 (or fewer) owed details is a normal complete run: nothing deferred, healthy at once, in list order', async () => {
    for (const count of [1, 299, 300]) {
      const { reports } = await converge(count);
      expect(reports.map((run) => [run.outcome, run.details])).toEqual([['healthy', count]]);
    }
  });

  test('301 owed is the first capped run: 300 now, 1 next run', async () => {
    const { reports } = await converge(301);
    expect(reports.map((run) => [run.outcome, run.details])).toEqual([['failed', 300], ['healthy', 1]]);
  });

  test('a later run with 5 new postings fetches 5 details (and nothing else): healthy, the other 727 presence-only', async () => {
    const { known } = await converge(727);
    const t = generatedTenant(732);
    const r = rig({ list: t.list, details: t.details, known });
    const { result, classification } = await r.poll();
    expect(r.fetcher.details()).toHaveLength(5);
    expect(r.fetcher.lists()).toHaveLength(37);
    expect((result as Ok).body).toMatchObject({ kind: 'parsed', details: { required: 5, succeeded: 5, deferred: 0 } });
    expect(classification).toMatchObject({ outcome: 'healthy', count: 732, receiptAdvance: true });
  });

  test('a 2,000-posting tenant (the largest walked) converges in 7 runs of at most 300 details', async () => {
    const { reports } = await converge(2_000);
    expect(reports.map((run) => run.details)).toEqual([300, 300, 300, 300, 300, 300, 200]);
    expect(reports.map((run) => run.outcome)).toEqual(['failed', 'failed', 'failed', 'failed', 'failed', 'failed', 'healthy']);
    for (const run of reports) expect(run.elapsedMs).toBeLessThan(SHARD_BUDGET_MS);
  });

  test('without `known` (a registry row that forgets indexThenDetail) the first slice is fetched again for ever: the failure the registry row prevents', async () => {
    const t = generatedTenant(727);
    const counts: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      const r = rig({ list: t.list, details: t.details });
      await r.poll();
      counts.push(r.fetcher.details().length);
    }
    expect(counts).toEqual([300, 300, 300]);
  });

  test('a capped run followed by a challenge: the challenge is a failure of its own, it saves nothing and the next slice waits for the hold', async () => {
    const t = generatedTenant(727);
    const first = rig({ list: t.list, details: t.details });
    const one = await first.poll();
    expect(one.classification.reason).toBe('details_deferred');
    const second = rig({ list: () => ({ status: 429, headers: { 'cf-mitigated': 'challenge' }, body: '' }), details: t.details });
    const two = await second.poll();
    expect(two.result).toMatchObject({ kind: 'challenged' });
    expect(two.classification).toMatchObject({ outcome: 'failed', reason: 'host_challenged', receiptAdvance: false, count: null });
    expect(lifecycleMode(two.classification, false)).toBe('none');
  });

  test('a detail that fails inside a slice is details_failed (none), not a deferral: nothing is committed', async () => {
    const t = generatedTenant(727);
    const sorted = (t.items as { externalPath: string }[]).slice().sort((a, b) => (a.externalPath < b.externalPath ? -1 : 1));
    const broken = detailUrl(sorted[10].externalPath);
    const r = rig({ list: t.list, details: { ...t.details, [broken]: { status: 500 } } });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_failed' });
    expect(lifecycleMode(classification, false)).toBe('none');
  });

  test('a posting that disappears between runs is simply not listed: the capped run is unaffected (it never misses)', async () => {
    const { known } = await converge(727, { maxRuns: 1 });
    const t = generatedTenant(726);
    const r = rig({ list: t.list, details: t.details, known });
    const { classification } = await r.poll();
    expect(classification).toMatchObject({ outcome: 'failed', reason: 'details_deferred', applyMisses: false });
  });

  test('new postings under unrelated ids do not break the arithmetic (list and details agree with the total)', async () => {
    const items = Array.from({ length: 5 }, (_, i) => listItem(i + 1));
    const r = rig({ list: json(listPage(items, 5)), details: Object.fromEntries(items.map((_, i) => [detailUrl(pathOf(i + 1)), json(detailOf(i + 1))])) });
    expect((await r.poll()).classification.outcome).toBe('healthy');
  });
});
