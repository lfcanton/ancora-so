// Row D27b: the run summary counter of the fleet guard, through the REAL runner, claim, Lever adapter and commit over a fake `fetch` (no network): four of six Lever boards answer the recorded
// "no such board" twice, 25 h apart. The second run HOLDS them (none becomes `gone`), and its summary names the source: `fleetHeld: { total, sources }`. A run with no hold says zero.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { LEVER_NOT_FOUND } from './testing/feeds.ts';
import { DESIGN_TITLES, JSON_OK, leverBody, leverUrl } from './testing/lever.ts';
import { createRig, HOUR, T0, type Rig } from './testing/rig.ts';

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

async function world(): Promise<void> {
  for (let id = 1; id <= 6; id += 1) {
    await rig.addCompany(id);
    await rig.addBoard({
      id,
      feed: { ats: 'lever', slug: `lv${id}`, host: 'api.lever.co' },
      tier: 'active',
      extra: { next_due_at: new Date(T0.getTime() - HOUR).toISOString(), last_fetch_at: new Date(T0.getTime() - 3 * HOUR).toISOString(), last_healthy_fetch_at: new Date(T0.getTime() - 3 * HOUR).toISOString(), last_in_scope_seen_at: new Date(T0.getTime() - HOUR).toISOString(), last_job_count: 4 },
    });
    rig.routes[leverUrl(`lv${id}`)] = id <= 4 ? LEVER_NOT_FOUND : { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, DESIGN_TITLES) };
  }
}

describe('the run summary of a fleet that answers not-found', () => {
  test('run 1: the first not-found of four boards starts their counts, fleetHeld is zero; run 2, 25 h later: all four are held, none is gone, and the summary names the source', async () => {
    await world();
    const first = await rig.shard({ runId: 'run-1' });
    expect(first).toMatchObject({ claimed: 6, committed: 6, fleetHeld: { total: 0, sources: {} } });
    expect(await rig.rows(`SELECT id, tier, not_found_count FROM boards WHERE ats = 'lever' AND id <= 4 ORDER BY id`)).toEqual([1, 2, 3, 4].map((id) => ({ id: String(id), tier: 'active', not_found_count: 1 })));

    rig.clock.advance(25 * HOUR);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second).toMatchObject({ claimed: 6, committed: 6, fleetHeld: { total: 4, sources: { lever: 4 } } });
    expect(JSON.stringify(second)).toContain('"fleetHeld":{"total":4,"sources":{"lever":4}}');
    expect(await rig.rows(`SELECT tier, not_found_count FROM boards WHERE id <= 4 ORDER BY id`)).toEqual([1, 2, 3, 4].map(() => ({ tier: 'active', not_found_count: 1 })));
    expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches WHERE error LIKE 'fleet_guard_hold:%'`)).toEqual([{ n: 4 }]);
  });

  test('a lone board of the source answering not-found twice goes gone and the counter stays zero', async () => {
    await world();
    for (const id of [2, 3, 4]) rig.routes[leverUrl(`lv${id}`)] = { status: 200, headers: JSON_OK, body: leverBody(`lv${id}`, DESIGN_TITLES) };
    await rig.shard({ runId: 'run-1' });
    rig.clock.advance(25 * HOUR);
    const second = await rig.shard({ runId: 'run-2' });
    expect(second.fleetHeld).toEqual({ total: 0, sources: {} });
    expect(await rig.rows(`SELECT tier FROM boards WHERE id = 1`)).toEqual([{ tier: 'gone' }]);
  });
});
