// Row BK3 (backlog 276 f), on a REAL local PostgreSQL (`npm run test:db`): pin what the freshness board_list method does when a board's `last_job_count`
// comes from a capped run (BK2, backlog 257 a). The capped run stores the whole list total (completed postings plus the details still owed), above what the
// detail pass completed. CURRENT BEHAVIOUR ONLY: this test pins it and does not change `methods.ts`.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { fakeFetch } from '../core/fakes.ts';
import { runFreshnessSample } from './run.ts';
import { populate, type Populated } from './testing/db.ts';
import { timerRig } from './testing/support.ts';

let fx: Populated;
beforeAll(async () => {
  fx = await populate();
}, 240_000);
afterAll(async () => {
  await fx?.rig.close();
});

describe('the freshness board_list method with a last_job_count stored by a capped run', () => {
  test('CURRENT behaviour: a capped total above the completed postings makes a valid recorded Lever list suspect_list, so every Lever posting is unverifiable', async () => {
    // The recorded Lever list holds 4 postings, and the completed run stored that count.
    const before = (await fx.rig.rows(`SELECT id, last_job_count FROM boards WHERE ats = 'lever'`))[0] as { id: number; last_job_count: number | null };
    expect(before.last_job_count).toBe(4);

    // No board_list adapter caps today, so set the value a capped run stores: the whole list total (4 completed + 6 owed details = 10), above the 4
    // postings the detail pass completed. The freshness sample then reads this `last_job_count` through `sampling.ts` (boardLastJobCount).
    await fx.rig.session.query(`UPDATE boards SET last_job_count = 10 WHERE id = $1`, [before.id]);
    try {
      const rig = timerRig(fx.now);
      const fetchImpl = fakeFetch({ ...fx.rig.routes });
      const { result } = await runFreshnessSample({ client: fx.rig.session, fetchImpl, now: rig.clock.now, timers: rig.timers });
      const lever = result.postings.filter((posting) => posting.ats === 'lever');
      expect(lever.length).toBeGreaterThan(0);
      expect(new Set(lever.map((posting) => `${posting.verdict}:${posting.reason}`))).toEqual(new Set(['unverifiable:suspect_list']));
      // The other four sources are unaffected: their recorded answers are still open.
      expect(result.postings.filter((posting) => posting.ats !== 'lever').every((posting) => posting.verdict === 'open')).toBe(true);
    } finally {
      await fx.rig.session.query(`UPDATE boards SET last_job_count = $2 WHERE id = $1`, [before.id, before.last_job_count]);
    }
  });
});
