// Row D27d fix round (D27d-2 d) on a REAL local PostgreSQL (`npm run test:db`): the runner's per-board late-start check. A board admitted as a SLICE has its own minimum (a Workday tenant with a known total of 2,000 postings needs
// 222 s, not the general 180 s). When its worker gets to it later than the plan thought, and what is left of the slice is between the two, it is NOT started (`slice_ended`): replacing the check with the general minimum starts it.
//
// The world (2 workers, a 10-minute shard, costs given to the planner as a seam): board 1 is a Greenhouse board the planner believes takes 300 s, board 2 a Lever board it believes takes 60 s, board 3 a never-fetched Workday
// tenant with `last_job_count` 2000. The plan puts board 3 on the second worker after board 2 (at 60 s) and gives it the slice up to the end of the wave, 300 s: 240 s, above its 222 s. In fact board 1 takes 100 s of fake time (its
// first request advances the clock), board 2 waits for it, and board 3 gets a worker at 100 s with 200 s of its slice left: more than 180 s, less than 222 s.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import type { FetchLike } from '../core/adapter.ts';
import { detailJob, indexJob, indexOf, json as greenhouseJson } from '../adapters/greenhouse/testing/support.ts';
import { fakeWorkday, generatedTenant, HOST as WORKDAY_HOST, SITE as WORKDAY_SITE } from '../adapters/workday/testing/support.ts';
import { DEFAULT_COST_TABLE } from './cost/constants.ts';
import { DEFAULT_COSTS } from './cost/estimate.ts';
import { JSON_OK, leverBody, leverUrl } from './testing/lever.ts';
import { createRig, HOUR, LABEL, MINUTE, T0, type Rig } from './testing/rig.ts';

let rig: Rig;
beforeAll(async () => {
  rig = await createRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});
afterEach(() => {
  expect(rig.pool.waitingCount).toBe(0);
  expect(rig.pool.idleCount).toBe(rig.pool.totalCount);
});

const GH_HOST = 'boards-api.greenhouse.io';
const TITLE = 'Senior Product Designer (m/f/d)';
const iso = (ms: number): string => new Date(ms).toISOString();

describe('the runner starts a sliced board only when its OWN minimum is left', () => {
  test('200 s of the slice left, 222 s needed: board 3 is not started (`slice_ended`); the general 180 s would have started it', async () => {
    const costs = {
      ...DEFAULT_COSTS,
      table: { ...DEFAULT_COST_TABLE, greenhouse: { ...(DEFAULT_COST_TABLE.greenhouse as NonNullable<typeof DEFAULT_COST_TABLE.greenhouse>), repeatPollMs: 300_000 }, lever: { ...(DEFAULT_COST_TABLE.lever as NonNullable<typeof DEFAULT_COST_TABLE.lever>), repeatPollMs: 60_000 } },
    };
    const active = { next_due_at: iso(T0.getTime() - 30 * MINUTE), last_fetch_at: iso(T0.getTime() - 150 * MINUTE), last_healthy_fetch_at: iso(T0.getTime() - 150 * MINUTE), last_in_scope_seen_at: iso(T0.getTime() - HOUR), last_job_count: 1 };
    const job = indexJob(1, { title: TITLE });
    rig.routes[`https://${GH_HOST}/v1/boards/g1/jobs`] = greenhouseJson(indexOf([job]));
    rig.routes[`https://${GH_HOST}/v1/boards/g1/jobs/${job.id as number}`] = greenhouseJson(detailJob(job));
    await rig.addCompany(1);
    await rig.addBoard({ id: 1, feed: { ats: 'greenhouse', slug: 'g1', host: GH_HOST }, tier: 'active', extra: active });
    await rig.addCompany(2);
    await rig.addBoard({ id: 2, feed: { ats: 'lever', slug: 'lv2', host: 'api.lever.co' }, tier: 'active', extra: active });
    rig.routes[leverUrl('lv2')] = { status: 200, headers: JSON_OK, body: leverBody('lv2', [TITLE]) };
    await rig.addCompany(3);
    await rig.addBoard({ id: 3, feed: { ats: 'workday', slug: WORKDAY_SITE, host: WORKDAY_HOST }, tier: 'candidate', extra: { created_at: '2026-12-01T00:00:00Z', last_job_count: 2_000 } });
    await rig.setActive(LABEL);
    const tenant = generatedTenant(40, 20, () => ({ title: TITLE }));
    const workday = fakeWorkday({ list: tenant.list, details: tenant.details, now: rig.clock.now });

    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    let advanced = false;
    const gated: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes('myworkdayjobs')) return workday.fetch(input, init);
      if (url.includes('greenhouse')) {
        if (!advanced) {
          advanced = true;
          rig.clock.advance(100_000); // board 1 takes 100 s of the run; the planner believed 300 s for it and 60 s for board 2
          open();
        }
      } else await gate; // board 2 (Lever) is not done before board 1 has used its time: so board 3 gets its worker at 100 s
      return rig.fetcher(input, init);
    };
    const summary = await rig.shard({ runId: 'run-1' }, rig.deps({ costs, fetch: gated, options: { workers: 2, shardBudgetMs: 10 * MINUTE } }));
    expect(summary.claimed).toBe(3); // board 3 WAS admitted, as a slice
    expect(summary.dropped).toContainEqual({ boardId: 3, reason: 'slice_ended' });
    expect(workday.lists()).toHaveLength(0); // and never started
    expect(summary.convergence.neverFits).toEqual([]);
  });
});
