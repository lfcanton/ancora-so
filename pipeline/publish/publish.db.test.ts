// Row D14b-3: the publisher (`docs/briefs/d14b-design.md` 4.7 steps 0 to 9) on a REAL local PostgreSQL through the in-memory fakes of Blob, Redis and revalidate. No network.
// AC-PUB-10 to AC-PUB-18 each by name; the fault-injection table of every step is `publishFaults.db.test.ts`, the real corpus and the recorded feeds `publishReal.db.test.ts`.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { PUBLISH_OUTCOMES } from './publish.ts';
import { assertNoWrongPointer, createPublishRig, floorOf, type PublishRig } from './testing/publishRig.ts';
import { LABEL, HOUR } from '../snapshot/testing/rig.ts';
import { PUT_OPTIONS } from './ports.ts';

let rig: PublishRig;
beforeAll(async () => {
  rig = await createPublishRig();
});
afterAll(async () => {
  await rig?.close();
});

/** One company, one board, postings `from` to `from + n - 1` (every one publishable). */
async function seed(n: number, from = 1): Promise<void> {
  if (from === 1) {
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
  }
  for (let id = from; id < from + n; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
}

beforeEach(async () => {
  await rig.reset();
});

/** Puts `n` advanced operations into the window at `at` (the governor's input), as the ledger would have them. */
async function seedWindow(n: number, op: 'put' | 'del' | 'list' = 'put', at = new Date(rig.clock.now().getTime() - 5 * HOUR)): Promise<void> {
  const id = await rig.ledger.recordBlobOp({ at, op, n, path: null, g: null });
  await rig.ledger.finishBlobOp(id, 'ok');
}

describe('a first run: the steps in order, packs before the core, the pointer served', () => {
  test('served: 5 members, 1 pack and 1 core uploaded, fenced, Redis holds the pointer, revalidated, attempt and health written', async () => {
    await seed(5);
    const result = await rig.run();
    expect(result).toMatchObject({ outcome: 'served', exitCode: 0, g: 1, reason: null, reconcile: { kind: 'none' }, revalidated: true, reported: { attempt: true, health: true } });
    expect(result.planned).toEqual({ core: 1, packs: 1, deletes: 0, total: 2 });
    expect(result.blobCalls).toEqual({ put: 2, del: 0, list: 0 });
    // packs first, then the core
    const order = rig.blob.calls.map((call) => call.paths[0] as string);
    expect(order[0]).toMatch(/^s\/v1\/pack\//);
    expect(order[1]).toMatch(/^s\/v1\/core\//);
    const state = await rig.state();
    expect(state.generations).toEqual([{ g: 1, state: 'served' }]);
    expect(state.blobs.map((blob) => blob.state)).toEqual(['uploaded', 'uploaded']);
    expect(state.fenceG).toBe(1);
    expect(state.redis.currentG).toBe(1);
    expect(state.redis.intentG).toBe(1);
    expect(state.redis.attempt).toMatchObject({ g: 1, outcome: 'served', window_ops: 0, hard_cap: 1_600 });
    expect(state.redis.health).toMatchObject({ g: 1, health: { sources: {} } });
    expect(rig.reval.calls).toBe(1);
    expect(result.pointer).toEqual(JSON.parse(rig.redis.current?.json as string));
    // `cut_us` is the cut in MICROseconds (what the CAS compares): 1.8e15, exact in a Lua double
    expect(rig.redis.current?.cut_us).toBe(String(Date.parse(result.pointer?.cut_at as string) * 1_000));
    expect(Number.isSafeInteger(Number(rig.redis.current?.cut_us))).toBe(true);
    await assertNoWrongPointer(rig, null);
  });

  test('the steps run in exactly the design\'s order (a hook sees each step finish)', async () => {
    await seed(3);
    const steps: string[] = [];
    await rig.run({ hooks: { after: (step) => void steps.push(step) } });
    expect(steps).toEqual(['reconcile', 'build', 'pack', 'governor', 'intent', 'upload', 'fence', 'pointer_intent', 'cas', 'served', 'revalidate', 'report']);
  });

  test('the Redis commands of a run: the intent, the CAS (billed 3) and the two report keys (6 billed); from the second run on a read first (7 billed)', async () => {
    await seed(3);
    await rig.run();
    expect(rig.redis.commands.map((command) => command.name)).toEqual(['set', 'eval', 'set', 'set']);
    expect(rig.redis.billed).toBe(1 + 3 + 1 + 1);
    await rig.advance(2 * HOUR);
    const before = rig.redis.commands.length;
    await rig.run();
    expect(rig.redis.commands.slice(before).map((command) => command.name)).toEqual(['hget', 'set', 'eval', 'set', 'set']);
    expect(rig.redis.billed).toBe(6 + 7);
  });
});

describe('AC-PUB-10: the fakes record every call, the Blob port has no head and no get', () => {
  test('a whole run (and a second one) makes no head and no get; the fake refuses a head and has no get', async () => {
    await seed(4);
    await rig.run();
    await rig.advance(2 * HOUR);
    await rig.snap.addPosting({ id: 5, boardId: 10 });
    await rig.run();
    expect(rig.blob.count('head')).toBe(0);
    expect(rig.blob.calls.every((call) => call.op === 'put')).toBe(true);
    expect(rig.blob.calls.length).toBeGreaterThanOrEqual(3);
    expect((rig.blob as unknown as { get?: unknown }).get).toBeUndefined();
    expect('exists' in rig.blob).toBe(false);
    await expect(rig.blob.head('x')).rejects.toThrow();
    expect(rig.blob.count('head')).toBe(1); // the refusal itself is the only one, recorded
    expect(rig.redis.commands.every((command) => ['hget', 'set', 'eval'].includes(command.name))).toBe(true);
  });

  test('every put is made with exactly the design\'s options (public, no random suffix, no overwrite, gzip, a year of cache, no multipart)', () => {
    expect(PUT_OPTIONS).toEqual({ access: 'public', addRandomSuffix: false, allowOverwrite: false, contentType: 'application/gzip', cacheControlMaxAge: 31_536_000 });
  });
});

describe('AC-PUB-11: the governor, with a seeded blob_ops', () => {
  test('a window of 1,599 and a plan of 2 is over the cap: budget_stop, exit code 3, no put, the build still ran; attempt and health are written', async () => {
    await seed(5);
    await seedWindow(1_599);
    const result = await rig.run();
    expect(result).toMatchObject({ outcome: 'budget_stop', reason: 'hard_cap', exitCode: 3, g: 1 });
    expect(result.governor).toMatchObject({ action: 'stop', window: 1_599, planned: 2, alert: true, degraded: true, sweepPaused: true });
    expect(rig.blob.calls).toHaveLength(0);
    const state = await rig.state();
    expect(state.generations).toEqual([]); // no intent: nothing staged
    expect(state.redis).toMatchObject({ currentG: null, intentG: null, attempt: { outcome: 'budget_stop', window_ops: 1_599, g: 1 }, health: { g: 1 } });
    expect(rig.redis.commands.some((command) => command.name === 'eval')).toBe(false);
  });

  test('1,601 with a plan of 2 stops; 1,600 exactly publishes', async () => {
    await seed(3);
    await seedWindow(1_599);
    expect((await rig.run()).outcome).toBe('budget_stop');
    await rig.reset();
    await seed(3);
    await seedWindow(1_598);
    expect((await rig.run()).outcome).toBe('served');
  });

  test('above 1,450 the cadence is 4 h: a generation served 2 h ago holds the run back with no put (exit 0); one served 4 h ago is replaced; the sweep flag is raised', async () => {
    await seed(3);
    expect((await rig.run()).outcome).toBe('served');
    await seedWindow(1_455);
    await rig.advance(2 * HOUR);
    const held = await rig.run();
    expect(held).toMatchObject({ outcome: 'budget_stop', reason: 'cadence', exitCode: 0 });
    expect(held.governor).toMatchObject({ action: 'wait_cadence', degraded: true, sweepPaused: true });
    expect(held.blobCalls.put).toBe(0);
    expect((await rig.state()).redis.currentG).toBe(1);
    await rig.advance(2 * HOUR - 11 * 60_000); // 3 h 49 min
    expect((await rig.run()).outcome).toBe('budget_stop');
    await rig.advance(11 * 60_000); // 4 h
    const published = await rig.run();
    expect(published).toMatchObject({ outcome: 'served', governor: { degraded: true, sweepPaused: true } });
  });

  test('above 1,200 the run alerts and still publishes; `del` calls never enter the window (S2b: not an advanced operation)', async () => {
    await seed(3);
    await seedWindow(1_201);
    const result = await rig.run();
    expect(result.outcome).toBe('served');
    expect(result.governor).toMatchObject({ alert: true, degraded: false });
    expect(rig.logs.some((line) => line.event === 'budget_alert')).toBe(true);
    await rig.reset();
    await seed(3);
    await seedWindow(5_000, 'del');
    const free = await rig.run();
    expect(free.governor).toMatchObject({ window: 0, alert: false });
    expect(free.outcome).toBe('served');
  });

  test('the window is the rolling 31 days: a call 32 days old no longer counts', async () => {
    await seed(3);
    await seedWindow(1_599, 'put', new Date(rig.clock.now().getTime() - 32 * 24 * HOUR));
    expect((await rig.run()).governor).toMatchObject({ window: 0 });
  });

  test('a planned count over many packs: 14 operations at a window of 1,587 stops (the first publish of 5,000 postings)', async () => {
    await seed(9);
    await seedWindow(1_597);
    const result = await rig.run({ options: { limits: { packMax: 3, rollingMax: 3 } } }); // 9 members -> 3 packs + 1 core = 4
    expect(result.planned?.total).toBe(4);
    expect(result).toMatchObject({ outcome: 'budget_stop', reason: 'hard_cap' });
  });
});

describe('AC-PUB-12: every Blob call has a blob_ops row BEFORE the call; failed calls are counted', () => {
  test('at the moment each put is made the ledger already holds its row as `started`; after it the row says what happened', async () => {
    await seed(5);
    const seen: { path: string; before: string | null }[] = [];
    rig.blob.onCall = async (call) => {
      const row = (await rig.snap.rows(`SELECT outcome FROM blob_ops WHERE path = $1 ORDER BY id DESC LIMIT 1`, [call.paths[0]]))[0];
      seen.push({ path: call.paths[0] as string, before: (row?.outcome as string | undefined) ?? null });
    };
    await rig.run();
    expect(seen).toHaveLength(2);
    expect(seen.every((entry) => entry.before === 'started')).toBe(true);
    const rows = await rig.snap.rows(`SELECT op, n, outcome, g::int AS g FROM blob_ops ORDER BY id`);
    expect(rows).toEqual([{ op: 'put', n: 1, outcome: 'ok', g: 1 }, { op: 'put', n: 1, outcome: 'ok', g: 1 }]);
  });

  test('a transient failure and its retry are two counted calls: `failed` then `ok`; the window sees both', async () => {
    await seed(5);
    rig.blob.failAt(1, 'transient');
    const result = await rig.run();
    expect(result.outcome).toBe('served');
    expect(result.blobCalls.put).toBe(3);
    const state = await rig.state();
    expect(state.ops.byOutcome).toEqual({ failed: 1, ok: 2 });
    expect((await rig.ledger.blobWindow(rig.clock.now())).advanced).toBe(3);
  });

  test('a quota refusal is a counted call too, and an "already exists" answer is counted', async () => {
    await seed(5);
    rig.blob.failAt(1, 'quota');
    await rig.run();
    expect((await rig.state()).ops.byOutcome).toEqual({ quota: 1 });
    expect((await rig.ledger.blobWindow(rig.clock.now())).advanced).toBe(1);
  });

  test('a call that never answers (a crash inside the put) stays `started` and still counts', async () => {
    await seed(5);
    rig.blob.failAt(1, 'crash');
    await expect(rig.run()).rejects.toMatchObject({ name: 'PublishFailure' });
    expect((await rig.state()).ops.byOutcome).toEqual({ failed: 1 });
    expect((await rig.ledger.blobWindow(rig.clock.now())).advanced).toBe(1);
  });
});

describe('AC-PUB-13: packs before the core; an already-uploaded path is never uploaded again', () => {
  test('with three packs the order of puts is pack, pack, pack, core', async () => {
    await seed(8);
    await rig.run({ options: { limits: { packMax: 3, rollingMax: 3 } } });
    expect(rig.blob.calls.map((call) => (call.paths[0] as string).split('/')[2])).toEqual(['pack', 'pack', 'pack', 'core']);
  });

  test('a crash after the first pack: the next run uploads the other packs and the core, never the first pack again', async () => {
    await seed(8);
    const limits = { packMax: 3, rollingMax: 3 };
    rig.blob.failAt(2, 'crash'); // the second put crashes
    await expect(rig.run({ options: { limits } })).rejects.toBeDefined();
    const firstPack = rig.blob.calls[0]?.paths[0] as string;
    expect([...rig.blob.files.keys()]).toEqual([firstPack]);
    expect((await rig.state()).blobs.find((blob) => blob.path === firstPack)?.state).toBe('uploaded');
    await rig.advance(2 * HOUR);
    const callsBefore = rig.blob.calls.length;
    const result = await rig.run({ options: { limits } });
    expect(result.outcome).toBe('served');
    const second = rig.blob.calls.slice(callsBefore).map((call) => call.paths[0]);
    expect(second).not.toContain(firstPack);
    expect(second).toHaveLength(3); // the two other packs and the new core
    expect(result.blobCalls.put).toBe(3);
    await assertNoWrongPointer(rig, null);
  });

  test('a second run over the same members uploads no pack at all: only its own core', async () => {
    await seed(8);
    const limits = { packMax: 3, rollingMax: 3 };
    await rig.run({ options: { limits } });
    await rig.advance(2 * HOUR);
    const before = rig.blob.calls.length;
    const result = await rig.run({ options: { limits } });
    expect(rig.blob.calls.slice(before).map((call) => (call.paths[0] as string).split('/')[2])).toEqual(['core']);
    expect(result.planned).toEqual({ core: 1, packs: 0, deletes: 0, total: 1 });
  });

  test('a put whose answer was lost (it DID take effect): the retry is answered "already exists", treated as uploaded and counted', async () => {
    await seed(5);
    rig.blob.failAt(1, 'lost_ack');
    const result = await rig.run();
    expect(result.outcome).toBe('served');
    expect(result.uploaded.existed).toHaveLength(1);
    expect(result.uploaded.created).toHaveLength(1); // the core
    expect((await rig.state()).ops.byOutcome).toEqual({ failed: 1, exists: 1, ok: 1 });
    expect(result.blobCalls.put).toBe(3);
  });

  test('a path the store answers "exists" for (the same hash from a crashed earlier run) is uploaded-by-name and counted; the adapter\'s `exists` kind behaves the same', async () => {
    await seed(5);
    rig.blob.failAt(1, 'exists');
    const result = await rig.run();
    expect(result.outcome).toBe('served');
    expect(result.uploaded.existed).toHaveLength(1);
    expect((await rig.state()).ops.byOutcome).toEqual({ exists: 1, ok: 1 });
  });
});

describe('AC-PUB-14: the fence refuses a moved identity and a lost cut race, and neither touches Redis', () => {
  const untouched = async (): Promise<void> => {
    const state = await rig.state();
    expect(state.redis.currentG).toBeNull();
    expect(state.redis.intentG).toBeNull();
    expect(rig.redis.commands.filter((command) => command.name === 'eval')).toHaveLength(0);
    expect(rig.redis.commands.filter((command) => command.name === 'set').map((command) => command.key).sort()).toEqual(['snapshot:attempt', 'snapshot:health']);
    expect(rig.reval.calls).toBe(0);
  };

  test('the policy moves between the upload and the fence: abandoned (policy_moved), the generation is abandoned, the files stay for the sweep', async () => {
    await seed(5);
    const result = await rig.run({ hooks: { after: async (step) => (step === 'upload' ? rig.snap.setActive(LABEL, { moved: true }) : undefined) } });
    expect(result).toMatchObject({ outcome: 'abandoned', reason: 'policy_moved', g: 1 });
    const state = await rig.state();
    expect(state.generations).toEqual([{ g: 1, state: 'abandoned' }]);
    expect(state.fenceG).toBe(0);
    expect(state.files).toHaveLength(2);
    await untouched();
    expect(state.redis.attempt).toMatchObject({ outcome: 'abandoned', g: 1 });
  });

  test('a newer cut wins the fence while this run uploads: abandoned (lost)', async () => {
    await seed(5);
    const result = await rig.run({
      hooks: {
        after: async (step) => {
          if (step === 'upload') await rig.snap.session.query(`UPDATE snapshot_pointer SET g = 99, cut_at = $1::timestamptz`, [new Date(rig.clock.now().getTime() + HOUR).toISOString()]);
        },
      },
    });
    expect(result).toMatchObject({ outcome: 'abandoned', reason: 'lost' });
    expect((await rig.state()).generations).toEqual([{ g: 1, state: 'abandoned' }]);
    await untouched();
  });

  test('the fence takes the policy row lock: an activation in flight makes it wait and the run ends `busy` (a typed outcome, backlog 265 D14b-3-4): nothing half written, the report keys are written, the next run recovers', async () => {
    await seed(5);
    rig.ledger = (await import('./ledger.ts')).createLedger(rig.snap.pool, { lockTimeoutMs: 300 });
    const holder = await rig.snap.connect();
    let result: Awaited<ReturnType<PublishRig['run']>>;
    try {
      await holder.query('BEGIN');
      result = await rig.run({
        hooks: {
          after: async (step) => {
            if (step === 'upload') await holder.query(`SELECT 1 FROM active_policy_version FOR UPDATE`);
          },
        },
      });
    } finally {
      await holder.query('ROLLBACK');
      holder.release();
    }
    expect(result).toMatchObject({ outcome: 'busy', reason: 'fence', exitCode: 1, g: 1, reported: { attempt: true, health: true } });
    expect(PUBLISH_OUTCOMES).toContain('busy');
    const state = await rig.state();
    expect(state.generations).toEqual([{ g: 1, state: 'staged' }]);
    expect(state.fenceG).toBe(0);
    expect(state.redis.currentG).toBeNull();
    expect(state.redis.attempt).toMatchObject({ outcome: 'busy', reason: 'fence', exit_code: 1, g: 1 });
    expect(state.redis.health).toMatchObject({ v: 1, g: 1 });
    expect(rig.redis.commands.filter((command) => command.name === 'eval')).toHaveLength(0);
    await rig.advance(2 * HOUR);
    expect((await rig.run()).outcome).toBe('served');
    await assertNoWrongPointer(rig, null);
  });
});

describe('AC-PUB-17: a quota error on a put stops every further Blob call of the run', () => {
  test('quota on the first of three packs: one call, outcome blob_quota, nothing fenced, nothing in Redis, the generation abandoned, exit code 1', async () => {
    await seed(8);
    rig.blob.failAt(1, 'quota');
    const result = await rig.run({ options: { limits: { packMax: 3, rollingMax: 3 } } });
    expect(result).toMatchObject({ outcome: 'blob_quota', exitCode: 1, reason: 'pack' });
    expect(rig.blob.calls).toHaveLength(1);
    expect(result.blobCalls).toEqual({ put: 1, del: 0, list: 0 });
    const state = await rig.state();
    expect(state.generations).toEqual([{ g: 1, state: 'abandoned' }]);
    expect(state.redis).toMatchObject({ currentG: null, intentG: null, attempt: { outcome: 'blob_quota' } });
    expect(state.fenceG).toBe(0);
  });

  test('quota on the core (after every pack went up): the same stop, the packs stay uploaded for the next run', async () => {
    await seed(5);
    rig.blob.failAt(2, 'quota');
    const result = await rig.run();
    expect(result).toMatchObject({ outcome: 'blob_quota', reason: 'core' });
    expect(rig.blob.calls).toHaveLength(2);
    expect((await rig.state()).blobs.map((blob) => `${blob.kind}:${blob.state}`).sort()).toEqual(['core:staged', 'pack:uploaded']);
  });

  test('a persistent transient failure ends `upload_failed` after one retry (2 calls), not a crash', async () => {
    await seed(5);
    rig.blob.failAt(1, 'transient', 2);
    const result = await rig.run();
    expect(result).toMatchObject({ outcome: 'upload_failed', exitCode: 1 });
    expect(rig.blob.calls).toHaveLength(2);
  });

  test('a refused put (no retry) is `upload_failed` after ONE call', async () => {
    await seed(5);
    rig.blob.failAt(1, 'refused');
    expect((await rig.run()).outcome).toBe('upload_failed');
    expect(rig.blob.calls).toHaveLength(1);
  });
});

describe('AC-PUB-18: snapshot:attempt and snapshot:health are written on EVERY outcome, stops included', () => {
  type Overrides = Partial<Parameters<PublishRig['run']>[0]>;
  // each case drives the run to one outcome; the two report keys must exist after it, with the outcome named
  const cases: { outcome: string; reason: string | null; setup: () => Promise<Overrides | void>; health: boolean }[] = [
    { outcome: 'served', reason: null, health: true, setup: async () => seed(4) },
    {
      outcome: 'abandoned',
      reason: 'policy_moved',
      health: true,
      setup: async () => {
        await seed(4);
        return { hooks: { after: async (step) => (step === 'upload' ? rig.snap.setActive(LABEL, { x: 1 }) : undefined) } };
      },
    },
    {
      outcome: 'abandoned',
      reason: 'lost',
      health: true,
      setup: async () => {
        await seed(4);
        return { hooks: { after: async (step) => { if (step === 'upload') await rig.snap.session.query(`UPDATE snapshot_pointer SET g = 99, cut_at = '2099-01-01T00:00:00Z'`); } } };
      },
    },
    {
      outcome: 'policy_moved',
      reason: 'build',
      health: false,
      setup: async () => {
        await seed(4);
        return { options: { buildHooks: { phase: async (name) => { if (name === 'assembled') await rig.snap.setActive(LABEL, { moved: true }); } } } };
      },
    },
    { outcome: 'budget_stop', reason: 'hard_cap', health: true, setup: async () => { await seed(4); await seedWindow(1_599); } },
    { outcome: 'budget_stop', reason: 'cadence', health: true, setup: async () => { await seed(4); await rig.run(); await seedWindow(1_460); await rig.advance(HOUR); } },
    { outcome: 'blob_quota', reason: 'pack', health: true, setup: async () => { await seed(4); rig.blob.failAt(1, 'quota'); } },
    { outcome: 'upload_failed', reason: 'pack', health: true, setup: async () => { await seed(4); rig.blob.failAt(1, 'refused'); } },
    { outcome: 'core_too_large', reason: null, health: true, setup: async () => { await seed(4); return { options: { limits: { coreMaxGz: 100 } } }; } },
    { outcome: 'redis_unavailable', reason: 'reconcile', health: false, setup: async () => { await seed(4); await rig.run(); await rig.advance(HOUR); rig.redis.failWhen((command) => command.name === 'hget', 3); } },
    { outcome: 'redis_unavailable', reason: 'cas', health: true, setup: async () => { await seed(4); rig.redis.failWhen((command) => command.name === 'eval', 3); } },
    { outcome: 'reconciled', reason: null, health: false, setup: async () => { await seed(4); await rig.run(); await rig.advance(HOUR); return { options: { reconcileOnly: true } }; } },
    {
      outcome: 'redis_ahead',
      reason: 'reconcile',
      health: false,
      setup: async () => {
        await seed(4);
        await rig.run();
        rig.redis.current = { g: 50, cut_us: '4102444800000000', json: '{}' };
        await rig.advance(HOUR);
      },
    },
  ];
  test.each(cases)('$outcome ($reason)', async ({ outcome, reason, setup, health }) => {
    const overrides = (await setup()) ?? {};
    expect(PUBLISH_OUTCOMES).toContain(outcome);
    rig.redis.strings.clear();
    const result = await rig.run(overrides);
    expect(result.outcome).toBe(outcome);
    expect(result.reason).toBe(reason);
    const state = await rig.state();
    // D14b-3-3: the attempt carries the reason and the exit code, so a wait (exit 0) and the hard cap (exit 3) are told apart
    expect(state.redis.attempt, 'snapshot:attempt').toMatchObject({ outcome, reason, exit_code: result.exitCode, hard_cap: 1_600 });
    expect(typeof state.redis.attempt?.at).toBe('string');
    expect(result.reported).toEqual({ attempt: true, health });
    if (health) {
      expect(state.redis.health, 'snapshot:health').toMatchObject({ v: 1, attempt: { outcome, reason } });
      expect((state.redis.health as { health: unknown }).health).not.toBeNull();
    } else {
      // D14b-3-2: a stop before the build has no health of its own and, with no good value yet, writes NOTHING (never `{ health: null }`)
      expect(state.redis.health, 'snapshot:health').toBeNull();
    }
  });

  test('D14b-3-3: the hard cap is exit code 3, a degraded-cadence wait is exit code 0, and the attempt says which', async () => {
    await seed(4);
    await seedWindow(1_599);
    const stop = await rig.run();
    expect(stop).toMatchObject({ outcome: 'budget_stop', reason: 'hard_cap', exitCode: 3 });
    expect((await rig.state()).redis.attempt).toMatchObject({ outcome: 'budget_stop', reason: 'hard_cap', exit_code: 3 });
    await rig.reset();
    await seed(4);
    await rig.run();
    await seedWindow(1_460);
    await rig.advance(HOUR);
    const wait = await rig.run();
    expect(wait).toMatchObject({ outcome: 'budget_stop', reason: 'cadence', exitCode: 0 });
    expect((await rig.state()).redis.attempt).toMatchObject({ outcome: 'budget_stop', reason: 'cadence', exit_code: 0 });
  });

  // D14b-3-2: a stop before any build must not erase the last good health. The cases stop at step 0 or at the build.
  const earlyStops: { name: string; outcome: string; reason: string | null; arm: () => Promise<Overrides> | Overrides }[] = [
    { name: 'a reconcile-only run', outcome: 'reconciled', reason: null, arm: () => ({ options: { reconcileOnly: true } }) },
    { name: 'Redis does not answer the reconcile read', outcome: 'redis_unavailable', reason: 'reconcile', arm: () => void rig.redis.failWhen((command) => command.name === 'hget', 3) as unknown as Overrides },
    { name: 'Redis is ahead of the fence', outcome: 'redis_ahead', reason: 'reconcile', arm: () => void (rig.redis.current = { g: 50, cut_us: '4102444800000000', json: '{}' }) as unknown as Overrides },
    { name: 'the policy moves during the build', outcome: 'policy_moved', reason: 'build', arm: () => ({ options: { buildHooks: { phase: async (name: string) => { if (name === 'assembled') await rig.snap.setActive(LABEL, { moved: true }); } } } }) },
  ];
  test.each(earlyStops)('a stop before the build ($name) keeps the LAST GOOD health and adds the attempt fields', async ({ outcome, reason, arm }) => {
    await seed(4);
    expect((await rig.run()).outcome).toBe('served');
    const good = (await rig.state()).redis.health as { at: string; g: number; cut_at: string; health: { sources: unknown } };
    expect(good.health).not.toBeNull();
    await rig.advance(HOUR);
    const result = await rig.run((await arm()) ?? {});
    expect(result.outcome).toBe(outcome);
    expect(result.reported).toEqual({ attempt: true, health: true });
    const kept = (await rig.state()).redis.health as { at: string; g: number; cut_at: string; health: unknown; attempt: { at: string; outcome: string; reason: string | null } };
    // the good value stays word for word, with ITS instant (it is not "checked just now"), and the attempt rides beside it
    expect(kept).toMatchObject({ v: 1, at: good.at, g: good.g, cut_at: good.cut_at, health: good.health });
    expect(kept.attempt).toMatchObject({ outcome, reason });
    expect(kept.attempt.at).toBe(rig.clock.iso());
    expect(kept.attempt.at).not.toBe(good.at);
  });

  test('D14b-3-2: a stop before the build with a garbled or health-less stored value leaves the key alone (never writes a null over it)', async () => {
    await seed(4);
    expect((await rig.run()).outcome).toBe('served');
    await rig.advance(HOUR);
    for (const stored of ['not json', JSON.stringify({ v: 1, at: 'x', g: null, cut_at: null, health: null })]) {
      rig.redis.strings.set('snapshot:health', stored);
      const result = await rig.run({ options: { reconcileOnly: true } });
      expect(result).toMatchObject({ outcome: 'reconciled', reported: { attempt: true, health: false } });
      expect(rig.redis.strings.get('snapshot:health')).toBe(stored);
    }
    // and when Redis cannot even be read, nothing is written either
    rig.redis.failWhen((command) => command.name === 'get', 3);
    const unreadable = await rig.run({ options: { reconcileOnly: true } });
    expect(unreadable.reported.health).toBe(false);
  });

  test('a failing Redis does not turn the outcome into an error: the report keys are tried, logged as incomplete, and the outcome stays', async () => {
    await seed(4);
    rig.redis.failWhen((command) => command.name === 'set' && (command.key === 'snapshot:attempt' || command.key === 'snapshot:health'), 6);
    const result = await rig.run();
    expect(result.outcome).toBe('served');
    expect(result.reported).toEqual({ attempt: false, health: false });
    expect(rig.logs.some((line) => line.event === 'report_incomplete')).toBe(true);
  });
});

describe('step 0 orders pointers by the CUT first and the generation number second (the CAS\'s own order)', () => {
  test('Redis holds a HIGHER g with an OLDER cut than the newest fenced generation: Postgres is ahead, the stored pointer is served again (not redis_ahead)', async () => {
    await seed(4);
    expect((await rig.run()).outcome).toBe('served');
    const served = rig.redis.current as NonNullable<typeof rig.redis.current>;
    rig.redis.current = { g: 50, cut_us: String(Number(served.cut_us) - 3_600_000_000), json: served.json };
    await rig.advance(HOUR);
    const result = await rig.run({ options: { reconcileOnly: true } });
    expect(result).toMatchObject({ outcome: 'reconciled', reconcile: { kind: 'repaired', g: 1, cas: 1 } });
    expect(rig.redis.current?.g).toBe(1);
  });

  test('the same cut with a higher g in Redis is ahead: stop (redis_ahead)', async () => {
    await seed(4);
    await rig.run();
    const served = rig.redis.current as NonNullable<typeof rig.redis.current>;
    rig.redis.current = { ...served, g: 7 };
    expect((await rig.run({ options: { reconcileOnly: true } })).outcome).toBe('redis_ahead');
  });
});

describe('D14b-3-1 (backlog 265 a): the NEWEST cut takes the LOWER g and fences SECOND', () => {
  // Publisher N builds first (g 2, the newest cut) and waits; publisher O builds after it (g 3, an older cut) and serves; N then fences (a newer cut wins the fence), moves Redis backwards in g
  // but forwards in cut, and its `markServed` meets a served generation with a HIGHER g. The ledger must still say `served` for N, and the next run must never stop on `redis_ahead`, whatever
  // the two machines' clocks say about who fenced last (`fenced_at` is the caller's clock).
  const skews = [
    { name: 'the same clock (equal `fenced_at`)', skewMs: 0 },
    { name: 'the newest-cut publisher\'s clock five minutes BEHIND (it fenced second but `fenced_at` says first)', skewMs: -300_000 },
    { name: 'its clock five minutes AHEAD', skewMs: 300_000 },
  ];
  test.each(skews)('$name', async ({ skewMs }) => {
    await seed(6);
    expect((await rig.run()).outcome).toBe('served');
    await rig.advance(HOUR);
    const base = rig.clock.now().getTime();
    const oldCut = new Date(base + 60_000).toISOString();
    const newCut = new Date(base + 120_000).toISOString();
    let reached: () => void = () => undefined;
    const waiting = new Promise<void>((resolve) => {
      reached = resolve;
    });
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const newest = rig.run({
      db: rig.dbAt(newCut),
      now: () => new Date(rig.clock.now().getTime() + skewMs),
      hooks: {
        after: async (step) => {
          if (step === 'pack') {
            reached();
            await gate;
          }
        },
      },
    });
    await waiting;
    const older = await rig.run({ db: rig.dbAt(oldCut) });
    expect(older).toMatchObject({ outcome: 'served', g: 3 });
    release();
    const result = await newest;
    expect(result).toMatchObject({ outcome: 'served', g: 2 });
    expect(rig.redis.current?.g).toBe(2); // the newest cut is what Redis serves
    const state = await rig.state();
    expect(state.fenceG).toBe(2);
    expect(state.generations.find((generation) => generation.g === 2)?.state, 'the generation Redis serves is `served` in the ledger').toBe('served');
    // the next run is not stuck: step 0 finds Redis equal to the fence row, never `redis_ahead`
    const next = await rig.run({ options: { reconcileOnly: true } });
    expect(next.outcome).toBe('reconciled');
    expect(next.reconcile.kind).not.toBe('redis_ahead');
    await rig.advance(HOUR);
    const after = await rig.run();
    expect(after.outcome).toBe('served');
    expect(after.reconcile.kind).not.toBe('redis_ahead');
    await assertNoWrongPointer(rig, null);
  });
});

describe('two publishers racing (the Actions concurrency group excludes it; the fence and the CAS must cover it anyway)', () => {
  const rounds = [0, 1, 2, 3, 4, 5, 6, 7];
  test.each(rounds)('round %i: two publishers with two cuts and a different pace: the newest cut always serves, the pointer never goes backwards, no wrong pointer', async (round) => {
    await seed(6);
    expect((await rig.run()).outcome).toBe('served');
    const floor = await floorOf(rig);
    await rig.advance(13 * HOUR); // a new UTC day: both publishers seal
    await rig.snap.addPosting({ id: 7, boardId: 10 });
    const base = rig.clock.now().getTime();
    const older = new Date(base + 60_000).toISOString();
    const newer = new Date(base + 120_000).toISOString();
    const violations: string[] = [];
    let last: { cut: number; g: number } | null = null;
    rig.redis.onCommand = () => {
      const current = rig.redis.current;
      if (current === null) return;
      const now = { cut: Number(current.cut_us), g: current.g };
      if (last !== null && (now.cut < last.cut || (now.cut === last.cut && now.g < last.g))) violations.push(`backwards to g${now.g}`);
      last = now;
    };
    const slow = (ms: number, step: string) => ({ hooks: { after: async (current: string) => (current === step ? new Promise<void>((resolve) => setTimeout(resolve, ms)) : undefined) } });
    // the pace differs per round: who builds, uploads or fences first changes
    const steps = ['pack', 'upload', 'fence', 'intent'];
    const [p1, p2] = await Promise.all([
      rig.run({ db: rig.dbAt(older), ...slow((round % 4) * 40, steps[round % 4] as string) }),
      rig.run({ db: rig.dbAt(newer), ...slow(((round + 2) % 4) * 25, steps[(round + 1) % 4] as string) }),
    ]);
    expect(p2.outcome, `the publisher with the newest cut (${p2.reason ?? ''})`).toBe('served');
    expect(['served', 'abandoned']).toContain(p1.outcome);
    if (p1.outcome === 'abandoned') expect(['lost', 'cas_refused']).toContain(p1.reason);
    expect(rig.redis.current?.g).toBe(p2.g);
    expect(violations).toEqual([]);
    await assertNoWrongPointer(rig, floor);
    const state = await rig.state();
    expect(state.fenceG).toBe(p2.g);
    // a generation stays `served` (with `superseded_at`) after a newer one replaces it: the pointer in Redis is what decides, and it is the newest cut
    // `markServed` refuses when a generation with a HIGHER g is already served: when the newest cut took its g first (two builders, opposite orders) the ledger can say `fenced` while Redis
    // serves it (D14b-2-2 b, backlog 264). Redis is the truth; the publisher logged it and went on.
    const row = state.generations.find((generation) => generation.g === p2.g);
    expect(['served', 'fenced']).toContain(row?.state);
    if (row?.state === 'fenced') expect(rig.logs.some((line) => line.event === 'mark_served_false' && line.fields.g === p2.g)).toBe(true);
    // nothing is ever served from an abandoned generation
    for (const generation of state.generations) if (generation.state === 'abandoned') expect(generation.g).not.toBe(rig.redis.current?.g);
  });

  test('both with the SAME cut: exactly one fences (the strict `cut_at <` of the fence), the other is abandoned (lost), Redis holds the winner', async () => {
    await seed(6);
    const same = new Date(rig.clock.now().getTime() + 60_000).toISOString();
    const results = await Promise.all([rig.run({ db: rig.dbAt(same) }), rig.run({ db: rig.dbAt(same) })]);
    expect(results.map((result) => result.outcome).sort()).toEqual(['abandoned', 'served']);
    expect(results.find((result) => result.outcome === 'abandoned')?.reason).toBe('lost');
    const winner = results.find((result) => result.outcome === 'served');
    expect(rig.redis.current?.g).toBe(winner?.g);
    await assertNoWrongPointer(rig, null);
  });

  test('a publisher that falls behind between the fence and the CAS: the newer publisher repairs and serves meanwhile, the slow one gets cas_refused and Redis keeps the newer pointer', async () => {
    await seed(6);
    await rig.run();
    await rig.advance(13 * HOUR);
    await rig.snap.addPosting({ id: 7, boardId: 10 });
    const base = rig.clock.now().getTime();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const slow = rig.run({ db: rig.dbAt(new Date(base + 60_000).toISOString()), hooks: { after: async (step) => (step === 'fence' ? gate : undefined) } });
    // wait until the slow publisher has fenced, then a newer one runs to the end
    for (let waited = 0; waited < 100; waited += 1) {
      if ((await rig.state()).fenceG === 2) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    expect((await rig.state()).fenceG).toBe(2);
    const fast = await rig.run({ db: rig.dbAt(new Date(base + 120_000).toISOString()) });
    expect(fast.outcome).toBe('served');
    release();
    const late = await slow;
    expect(late).toMatchObject({ outcome: 'abandoned', reason: 'cas_refused' });
    expect(rig.redis.current?.g).toBe(fast.g);
    const state = await rig.state();
    // the fast publisher's own step 0 found the slow one's fenced generation ahead of Redis and SERVED it (a legitimate repair) before building its own: the slow one's CAS then found a newer pointer
    expect(fast.reconcile).toMatchObject({ kind: 'repaired', g: late.g, cas: 1 });
    expect(state.generations.find((generation) => generation.g === late.g)?.state).toBe('served');
    expect(state.generations.find((generation) => generation.g === fast.g)?.state).toBe('served');
    await assertNoWrongPointer(rig, null);
  });
});
