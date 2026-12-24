// Row S241 (backlog 241): a backend killed while `buildGeneration` holds its connection (and the read-only snapshot transaction of the cut) across the whole build, on a REAL local
// PostgreSQL (npm run test:db). Before the shared checkout helper this was an uncaught exception that crashed the process. Now the build rejects, no generation is staged
// (no candidate manifest), the dead connection is destroyed, the process survives and the same pool builds the generation afterwards. The backend is killed by a SECOND connection
// (`pg_terminate_backend`, own database only) between two batches of the cut. Not proven here: Neon's own proxy and pooler.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { backendPid, probeUncaught, terminateBackend } from '../../db/testing/killBackend.ts';
import { connectionErrorStats, resetConnectionErrorStats } from '../core/checkout.ts';
import { CANDIDATE_MANIFEST, generationPath } from './blobs.ts';
import { createMemoryStore } from './store.ts';
import { LABEL, createSnapshotRig, type SnapshotRig } from './testing/rig.ts';

let rig: SnapshotRig;
beforeAll(async () => {
  rig = await createSnapshotRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  resetConnectionErrorStats();
  await rig.reset();
  await rig.addCompany(1);
  await rig.addBoard(10, 1);
  await rig.setActive(LABEL);
  for (let id = 1; id <= 5; id += 1) await rig.addPosting({ id, boardId: 10 });
});
afterEach(() => {
  expect(rig.pool.waitingCount).toBe(0);
  expect(rig.pool.idleCount).toBe(rig.pool.totalCount); // none is left checked out
});

describe('buildGeneration: a backend killed under its connection', () => {
  test('between two batches of the cut: the build rejects, nothing is staged, the process survives, the same pool builds afterwards', async () => {
    const probe = probeUncaught();
    try {
      let pid = 0;
      const db = {
        async connect() {
          const conn = await rig.counted.connect();
          pid = await backendPid(conn);
          return conn;
        },
      };
      const store = createMemoryStore();
      let killed = 0;
      await expect(
        rig.build(
          {
            db,
            options: { batchSize: 2 },
            hooks: {
              async afterBatch() {
                if (killed === 0) {
                  killed += 1;
                  await terminateBackend(rig.session, pid);
                }
              },
            },
          },
          store,
        ),
      ).rejects.toBeInstanceOf(Error);
      expect(killed).toBe(1);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(probe.errors).toEqual([]);
      expect(await store.has(generationPath(1, CANDIDATE_MANIFEST))).toBe(false);
      expect(connectionErrorStats().client).toBeGreaterThanOrEqual(1);
      // the same pool builds the generation (the dead build may have taken a generation number; the sequence never goes back)
      const report = await rig.build();
      expect(report).toMatchObject({ postings: 5 });
    } finally {
      probe.stop();
    }
  });
});
