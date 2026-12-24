// Row S241 (backlog 241): a backend killed while `runShard` has a connection checked out, on a REAL local PostgreSQL (npm run test:db). Before the shared checkout helper, a backend
// killed between two statements of a board's commit (or of its post-commit phase, or of a drain) was an uncaught exception that crashed the whole Node process: every board in flight
// was lost and the leases stayed until they expired. Now the board whose connection died is a failed board (or a phase issue, or a failed repair), the shard finishes the others, the
// summary identity `claimed = committed + alreadyApplied + staleLease + skipped + failed + dropped` still holds, and the pool is usable afterwards. The backend is killed by a SECOND
// connection (`pg_terminate_backend`, own database only). Not proven here: Neon's own proxy and pooler.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { killOnStatement, probeUncaught } from '../../db/testing/killBackend.ts';
import { connectionErrorStats, resetConnectionErrorStats } from '../core/checkout.ts';
import { DESIGN_TITLES, leverBoards } from './testing/lever.ts';
import { createRig, LABEL, type Rig } from './testing/rig.ts';
import type { RunSummary } from './types.ts';

let rig: Rig;
beforeAll(async () => {
  rig = await createRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  resetConnectionErrorStats();
  await rig.reset();
});
afterEach(() => {
  // every connection the runner took went back to the pool or was destroyed: none is left checked out
  expect(rig.pool.waitingCount).toBe(0);
  expect(rig.pool.idleCount).toBe(rig.pool.totalCount);
});

const wait = () => new Promise((resolve) => setTimeout(resolve, 100));
const identity = (summary: RunSummary): number => summary.committed + summary.alreadyApplied + summary.staleLease + summary.skipped.length + summary.failed.length + summary.dropped.length;
const heldLeases = async (): Promise<number[]> => (await rig.rows(`SELECT id::int AS id FROM boards WHERE lease_token IS NOT NULL ORDER BY id`)).map((row) => Number(row.id));

describe('runShard: a backend killed under a connection of the shard', () => {
  test('mid-commit of one board: that board is a failed board, the others commit, the identity holds, the leases are accounted for and the pool works afterwards', async () => {
    await leverBoards(rig, 3, DESIGN_TITLES);
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(rig.pool, rig.session, (text) => /^INSERT INTO fetches/.test(text));
      const summary = await rig.shard({}, rig.deps({ pool: killing, options: { clusterDrainLimit: 0, classificationDrainLimit: 0 } }));
      expect(killing.killed).toBe(1);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(summary.claimed).toBe(3);
      expect(summary.failed).toHaveLength(1);
      expect(summary.failed[0]).toMatchObject({ kind: 'board_threw' });
      expect(summary.committed).toBe(2);
      expect(identity(summary)).toBe(summary.claimed);
      // nothing half-committed: the dead board has no fetch row and no posting; its lease is either released by the ledger or reported as unreleased (and then it expires by itself)
      const dead = Number(summary.failed[0]?.boardId);
      expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches WHERE board_id = $1`, [dead])).toEqual([{ n: 0 }]);
      expect(await rig.rows(`SELECT count(*)::int AS n FROM postings WHERE board_id = $1`, [dead])).toEqual([{ n: 0 }]);
      expect(await heldLeases()).toEqual([...summary.leasesUnreleased].sort());
      expect(connectionErrorStats().client).toBeGreaterThanOrEqual(1);
      // the same pool runs the board on the next shard
      rig.clock.advance(60_000);
      const next = await rig.shard({ runId: 'run-2' });
      expect(next.failed).toEqual([]);
      expect(await rig.rows(`SELECT count(*)::int AS n FROM fetches`)).toEqual([{ n: 3 }]);
    } finally {
      probe.stop();
    }
  });

  test('in the post-commit phase of a board: the commit stays, the phase is a post_commit issue, the shard finishes, the identity holds', async () => {
    await leverBoards(rig, 2, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(rig.pool, rig.session, (text) => /^SET lock_timeout/.test(text));
      const summary = await rig.shard({}, rig.deps({ pool: killing, options: { clusterDrainLimit: 0, classificationDrainLimit: 0 } }));
      expect(killing.killed).toBe(1);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(summary).toMatchObject({ claimed: 2, committed: 2, failed: [] });
      expect(summary.phaseIssues.length).toBeGreaterThanOrEqual(1);
      expect(summary.phaseIssues[0]).toMatchObject({ phase: 'post_commit', kind: 'post_commit_failed' });
      expect(identity(summary)).toBe(summary.claimed);
      expect(await heldLeases()).toEqual([]);
    } finally {
      probe.stop();
    }
  });

  test('in the classification drain at the start of the shard: the repair fails, the shard still polls every board', async () => {
    await leverBoards(rig, 2, DESIGN_TITLES);
    await rig.setActive(LABEL);
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(rig.pool, rig.session, (text) => /^SET lock_timeout/.test(text));
      const summary = await rig.shard({}, rig.deps({ pool: killing, options: { clusterDrainLimit: 0 } }));
      expect(killing.killed).toBe(1);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(summary).toMatchObject({ claimed: 2, committed: 2, failed: [] });
      expect(summary.classification.failed).toBeGreaterThanOrEqual(1);
      expect(identity(summary)).toBe(summary.claimed);
    } finally {
      probe.stop();
    }
  });

  test('in the claim of the first wave: the shard throws (nothing was claimed), the process survives, no lease is held, the next shard runs', async () => {
    await leverBoards(rig, 2, DESIGN_TITLES);
    const probe = probeUncaught();
    try {
      const killing = killOnStatement(rig.pool, rig.session, (text) => /^\s*UPDATE boards/.test(text));
      await expect(rig.shard({}, rig.deps({ pool: killing, options: { clusterDrainLimit: 0, classificationDrainLimit: 0 } }))).rejects.toBeInstanceOf(Error);
      await wait();
      expect(probe.errors).toEqual([]);
      expect(await heldLeases()).toEqual([]);
      const next = await rig.shard({ runId: 'run-2' });
      expect(next).toMatchObject({ claimed: 2, committed: 2, failed: [] });
    } finally {
      probe.stop();
    }
  });
});
