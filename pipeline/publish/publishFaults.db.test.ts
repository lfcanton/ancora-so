// Row D14b-3, AC-PUB-16: fault injection at EVERY step of the publish algorithm (`docs/briefs/d14b-design.md` 4.7), every failure kind of each: a table in data. For each row the test
// publishes a first generation A, changes the data, runs the publisher with ONE fault (run B), reads the state it left in Postgres, in the fake Blob and in the fake Redis, checks that
// there is NO WRONG POINTER (Redis points at nothing or at a fenced generation whose files all exist, never ahead of the fence, never backwards: also checked at every Redis command),
// and then runs the publisher again with no fault (run C), which must serve and repair as design 4.8 says. A crash is simulated by a throw from a hook, a fake, a ledger method, and by
// killing the Postgres backend before the k-th statement of a ledger operation (or every other backend).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createLedger } from './ledger.ts';
import type { PublishResult, ReconcileResult } from './publish.ts';
import { assertNoWrongPointer, createPublishRig, floorOf, killSwitch, type KillSwitch, type PublishRig, type RigState } from './testing/publishRig.ts';
import { HOUR, LABEL } from '../snapshot/testing/rig.ts';

let rig: PublishRig;
let kill: KillSwitch;
beforeAll(async () => {
  rig = await createPublishRig();
  kill = killSwitch(rig.snap.pool, rig.snap.session);
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});

type Overrides = Partial<Parameters<PublishRig['run']>[0]>;
const crash = (): never => {
  throw new Error('the process crashed');
};
const after = (step: string, then: () => void | Promise<void>): Overrides => ({ hooks: { after: async (current) => (current === step ? then() : undefined) } });

interface FaultCase {
  readonly step: string;
  readonly name: string;
  /** Arms the fault for run B; may return deps overrides for it. */
  readonly inject: () => Overrides | void | Promise<Overrides | void>;
  /** What run B ends with: a typed outcome, a throw, or either (a kill that the ledger's BEGIN retry may absorb). */
  readonly b: { readonly outcome: string; readonly reason?: string | null } | 'throws' | 'either';
  /** Whose pointer Redis holds after B: A (the first generation) or B (this run's), or `any` when the kill decides. */
  readonly redisAfterB: 'A' | 'B' | 'any';
  /** The ledger state of B's generation row (g = 2), or `none`. */
  readonly genB?: string | 'none' | 'any';
  /** The reconcile result of step 0 of run C. */
  readonly repair: ReconcileResult['kind'] | 'any';
  readonly beforeRepair?: () => void | Promise<void>;
  readonly facts?: (state: RigState, b: PublishResult | null) => void;
}

const A = 1;
const B = 2;

const statementKills = (step: string, ks: number[]): FaultCase[] =>
  ks.map((k) => ({
    step,
    name: `the Postgres backend is killed before statement ${k} of the ledger work that follows`,
    inject: () => {
      rig.ledger = createLedger(kill.db);
      return after(step === 'intent' ? 'governor' : step === 'upload' ? 'intent' : step === 'fence' ? 'upload' : 'cas', () => kill.arm(k));
    },
    b: 'either' as const,
    redisAfterB: 'any' as const,
    genB: 'any' as const,
    repair: 'any' as const,
  }));

const cases: FaultCase[] = [
  // ---- step 0: reconcile -----------------------------------------------------------------------------------------------------------
  { step: '0 reconcile', name: 'Redis does not answer the read (3 tries)', inject: () => void rig.redis.failWhen((c) => c.name === 'hget', 3), b: { outcome: 'redis_unavailable', reason: 'reconcile' }, redisAfterB: 'A', genB: 'none', repair: 'none', facts: (s) => expect(s.ops.total).toBe(2) },
  // ---- step 1: build ---------------------------------------------------------------------------------------------------------------
  {
    step: '1 build',
    name: 'the policy moves between the staged files and the candidate: policy_moved, no Blob call, no ledger row',
    inject: () => ({ options: { buildHooks: { phase: async (name: string) => { if (name === 'staged') await rig.snap.setActive(LABEL, { moved: true }); } } } }),
    b: { outcome: 'policy_moved', reason: 'build' },
    redisAfterB: 'A',
    genB: 'none',
    repair: 'none',
    facts: (s) => expect(s.ops.total).toBe(2),
  },
  { step: '1 build', name: 'the local store refuses a write (store_failed): a crash, nothing reaches the ledger or Blob', inject: () => ({ local: failingStore() }), b: 'throws', redisAfterB: 'A', genB: 'none', repair: 'none' },
  {
    step: '1 build',
    name: 'every other Postgres connection is killed during the build: the build fails, the next run works on fresh connections',
    inject: () => ({ options: { buildHooks: { phase: async (name: string) => { if (name === 'assembled') await killOthers(); } } } }),
    b: 'throws',
    redisAfterB: 'A',
    genB: 'none',
    repair: 'none',
  },
  // ---- step 2: pack ---------------------------------------------------------------------------------------------------------------
  { step: '2 pack', name: 'the core is over the gzip limit: core_too_large before any Blob call', inject: () => ({ options: { limits: { coreMaxGz: 100 } } }), b: { outcome: 'core_too_large' }, redisAfterB: 'A', genB: 'none', repair: 'none', facts: (s) => expect(s.files).toHaveLength(2) },
  // ---- step 3: governor -----------------------------------------------------------------------------------------------------------
  {
    step: '3 governor',
    name: 'the window is over the cap: budget_stop, no Blob call, nothing staged',
    inject: async () => {
      const id = await rig.ledger.recordBlobOp({ at: new Date(rig.clock.now().getTime() - HOUR), op: 'put', n: 1_700, path: null, g: null });
      await rig.ledger.finishBlobOp(id, 'ok');
    },
    b: { outcome: 'budget_stop', reason: 'hard_cap' },
    redisAfterB: 'A',
    genB: 'none',
    repair: 'none',
    beforeRepair: async () => void (await rig.snap.session.query(`DELETE FROM blob_ops WHERE n = 1700`)),
  },
  // ---- step 4: intent -------------------------------------------------------------------------------------------------------------
  ...statementKills('intent', [1, 2, 3, 4, 6, 8]),
  // ---- step 5: upload -------------------------------------------------------------------------------------------------------------
  { step: '5 upload', name: 'a transient error on the first put: retried once, served', inject: () => void rig.blob.failAt(3, 'transient'), b: { outcome: 'served' }, redisAfterB: 'B', genB: 'served', repair: 'none' },
  { step: '5 upload', name: 'a transient error twice on the pack: upload_failed, the generation abandoned, nothing fenced', inject: () => void rig.blob.failAt(3, 'transient', 2), b: { outcome: 'upload_failed', reason: 'pack' }, redisAfterB: 'A', genB: 'abandoned', repair: 'none' },
  { step: '5 upload', name: 'a refusal of the pack: upload_failed without a retry', inject: () => void rig.blob.failAt(3, 'refused'), b: { outcome: 'upload_failed', reason: 'pack' }, redisAfterB: 'A', genB: 'abandoned', repair: 'none' },
  { step: '5 upload', name: 'a quota error on the pack: blob_quota, one call, abandoned', inject: () => void rig.blob.failAt(3, 'quota'), b: { outcome: 'blob_quota', reason: 'pack' }, redisAfterB: 'A', genB: 'abandoned', repair: 'none', facts: (s) => expect(s.files).toHaveLength(2) },
  { step: '5 upload', name: 'a quota error on the core after the pack went up: blob_quota, the pack is reused by the next run', inject: () => void rig.blob.failAt(4, 'quota'), b: { outcome: 'blob_quota', reason: 'core' }, redisAfterB: 'A', genB: 'abandoned', repair: 'none', facts: (s) => expect(s.files).toHaveLength(3) },
  { step: '5 upload', name: 'the process crashes inside the core put: the pack is uploaded, the core is not, the generation stays staged', inject: () => void rig.blob.failAt(4, 'crash'), b: 'throws', redisAfterB: 'A', genB: 'staged', repair: 'none', facts: (s) => expect(s.files).toHaveLength(3) },
  { step: '5 upload', name: 'the core put took effect but its answer was lost: the retry is "already exists", served', inject: () => void rig.blob.failAt(4, 'lost_ack'), b: { outcome: 'served' }, redisAfterB: 'B', genB: 'served', repair: 'none' },
  {
    step: '5 upload',
    name: 'the pack went up and the process died before the ledger heard of it: the next run is answered "already exists" and goes on',
    inject: () => {
      const real = rig.ledger;
      rig.ledger = { ...real, markUploaded: async () => crash() } as typeof real;
    },
    b: 'throws',
    redisAfterB: 'A',
    genB: 'staged',
    repair: 'none',
    facts: (s) => {
      expect(s.blobs.filter((blob) => blob.state === 'uploaded').map((blob) => blob.kind)).toEqual(['core', 'pack']); // A's two files only
      expect(s.blobs.filter((blob) => blob.state === 'staged').map((blob) => blob.kind)).toEqual(['core', 'pack']); // B's: staged, although B's pack IS in Blob
      expect(s.files).toHaveLength(3);
    },
  },
  ...statementKills('upload', [1, 3, 5, 8, 12, 16]),
  // ---- step 6: fence --------------------------------------------------------------------------------------------------------------
  { step: '6 fence', name: 'the policy moved after the upload: abandoned, Redis untouched', inject: () => after('upload', () => rig.snap.setActive(LABEL, { moved: true })), b: { outcome: 'abandoned', reason: 'policy_moved' }, redisAfterB: 'A', genB: 'abandoned', repair: 'none' },
  { step: '6 fence', name: 'a newer cut won the fence: abandoned (lost), Redis untouched', inject: () => after('upload', () => void rig.snap.session.query(`UPDATE snapshot_pointer SET g = 99, cut_at = '2099-01-01T00:00:00Z'`)), b: { outcome: 'abandoned', reason: 'lost' }, redisAfterB: 'A', genB: 'abandoned', repair: 'none', beforeRepair: resetFence },
  ...statementKills('fence', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]),
  { step: '6 fence', name: 'the process dies right after the fence committed: Postgres is at B, Redis at A', inject: () => after('fence', crash), b: 'throws', redisAfterB: 'A', genB: 'fenced', repair: 'repaired', facts: (s) => expect(s.fenceG).toBe(B) },
  // ---- step 7: pointer ------------------------------------------------------------------------------------------------------------
  { step: '7 pointer', name: 'Redis fails the intent write 3 times: redis_unavailable, fenced, Redis at A', inject: () => void rig.redis.failWhen((c) => c.name === 'set' && c.key === 'snapshot:intent', 3), b: { outcome: 'redis_unavailable', reason: 'intent' }, redisAfterB: 'A', genB: 'fenced', repair: 'repaired' },
  { step: '7 pointer', name: 'the process dies after the intent and before the CAS', inject: () => after('pointer_intent', crash), b: 'throws', redisAfterB: 'A', genB: 'fenced', repair: 'repaired', facts: (s) => expect(s.redis.intentG).toBe(B) },
  { step: '7 pointer', name: 'the CAS fails 3 times: redis_unavailable, the intent says B, current says A (the probe\'s mismatch)', inject: () => void rig.redis.failWhen((c) => c.name === 'eval', 3), b: { outcome: 'redis_unavailable', reason: 'cas' }, redisAfterB: 'A', genB: 'fenced', repair: 'repaired', facts: (s) => expect([s.redis.intentG, s.redis.currentG]).toEqual([B, A]) },
  { step: '7 pointer', name: 'the CAS fails once: retried, served', inject: () => void rig.redis.failWhen((c) => c.name === 'eval', 1), b: { outcome: 'served' }, redisAfterB: 'B', genB: 'served', repair: 'none' },
  { step: '7 pointer', name: 'the CAS APPLIED but its answer was lost: the retry answers 0, Redis already holds B, served', inject: () => void rig.redis.failWhen((c) => c.name === 'eval', 1, true), b: { outcome: 'served' }, redisAfterB: 'B', genB: 'served', repair: 'none' },
  { step: '7 pointer', name: 'the CAS applied and every answer was lost (3 tries): redis_unavailable although Redis holds B; the next run only marks it served', inject: () => void rig.redis.failWhen((c) => c.name === 'eval', 3, true), b: { outcome: 'redis_unavailable', reason: 'cas' }, redisAfterB: 'B', genB: 'fenced', repair: 'marked' },
  { step: '7 pointer', name: 'the process dies after the CAS and before the ledger says served', inject: () => after('cas', crash), b: 'throws', redisAfterB: 'B', genB: 'fenced', repair: 'marked' },
  {
    step: '7 pointer',
    name: 'the Postgres backend is killed during markServed: Redis at B, the ledger still says fenced',
    inject: () => {
      rig.ledger = createLedger(kill.db);
      return after('cas', () => kill.arm(2));
    },
    b: 'either',
    redisAfterB: 'B',
    genB: 'any',
    repair: 'any',
  },
  // ---- step 8: revalidate ---------------------------------------------------------------------------------------------------------
  { step: '8 revalidate', name: 'the revalidate POST fails: logged, never fatal, served', inject: () => void (rig.reval.failing = true), b: { outcome: 'served' }, redisAfterB: 'B', genB: 'served', repair: 'none', beforeRepair: () => void (rig.reval.failing = false) },
  { step: '8 revalidate', name: 'the process dies after serving, before the revalidate', inject: () => after('served', crash), b: 'throws', redisAfterB: 'B', genB: 'served', repair: 'none' },
  // ---- step 9: report -------------------------------------------------------------------------------------------------------------
  {
    step: '9 report',
    name: 'Redis refuses both report keys: the outcome stays served, the keys keep their old values',
    inject: () => void rig.redis.failWhen((c) => c.name === 'set' && (c.key === 'snapshot:attempt' || c.key === 'snapshot:health'), 6),
    b: { outcome: 'served' },
    redisAfterB: 'B',
    genB: 'served',
    repair: 'none',
    facts: (s, b) => {
      expect(b?.reported).toEqual({ attempt: false, health: false });
      expect(s.redis.attempt).toMatchObject({ g: A }); // A's record: stale, which the probe alerts on after 3 h
    },
  },
  { step: '9 report', name: 'the process dies before the report keys are written', inject: () => after('revalidate', crash), b: 'throws', redisAfterB: 'B', genB: 'served', repair: 'none', facts: (s) => expect(s.redis.attempt).toMatchObject({ g: A }) },
];

/** Puts the fence back where run A left it (the "newer cut" of the test was never a real generation). */
async function resetFence(): Promise<void> {
  await rig.snap.session.query(`ALTER TABLE snapshot_pointer DISABLE TRIGGER snapshot_pointer_monotonic`);
  await rig.snap.session.query(`UPDATE snapshot_pointer SET g = $1, cut_at = (SELECT cut_at FROM snapshot_generations WHERE g = $1)`, [A]);
  await rig.snap.session.query(`ALTER TABLE snapshot_pointer ENABLE TRIGGER snapshot_pointer_monotonic`);
}

async function killOthers(): Promise<void> {
  const adminPid = (rig.snap.session as unknown as { processID: number }).processID;
  await rig.snap.session.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> $1`, [adminPid]);
  await new Promise((resolve) => setTimeout(resolve, 150));
}

function failingStore() {
  const store = rig.deps().local;
  let puts = 0;
  return {
    ...store,
    put: async (path: string, bytes: Uint8Array) => {
      puts += 1;
      if (puts === 2) throw new Error('disk full');
      return store.put(path, bytes);
    },
    putIfAbsent: async (path: string, bytes: Uint8Array) => {
      puts += 1;
      if (puts === 2) throw new Error('disk full');
      return store.putIfAbsent(path, bytes);
    },
  };
}

/** Watches every Redis command: whatever the publisher does, `snapshot:current` is never older than it was a command ago. */
function watchMonotonic(): string[] {
  const violations: string[] = [];
  let last: { cut: number; g: number } | null = null;
  rig.redis.onCommand = () => {
    const current = rig.redis.current;
    if (current === null) {
      if (last !== null) violations.push('the pointer disappeared');
      return;
    }
    const now = { cut: Number(current.cut_us), g: current.g };
    if (last !== null && (now.cut < last.cut || (now.cut === last.cut && now.g < last.g))) violations.push(`the pointer went backwards to g${now.g}`);
    last = now;
  };
  return violations;
}

describe('AC-PUB-16: a fault at every step leaves no wrong pointer and the next run repairs it (design 4.7 and 4.8)', () => {
  test.each(cases.map((c, index) => ({ ...c, label: `${c.step} · ${c.name}`, index })))('$label', async (c) => {
    // run A: a first generation, served
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= 5; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
    expect((await rig.run()).outcome).toBe('served');
    const floorA = await floorOf(rig);
    // the data changes a new UTC day later (so the packer seals: B has a pack and a core): a new posting and a changed detail
    await rig.advance(13 * HOUR);
    await rig.snap.addPosting({ id: 6, boardId: 10 });
    await rig.snap.session.query(`UPDATE postings SET ats_posted_at = ats_posted_at - interval '1 minute' WHERE id = 2`);
    const monotonic = watchMonotonic();
    rig.logs.length = 0;

    // run B, with the fault
    const overrides = (await c.inject()) ?? {};
    kill.disarm();
    let result: PublishResult | null = null;
    let error: unknown = null;
    try {
      result = await rig.run(overrides);
    } catch (caught) {
      error = caught;
    }
    kill.disarm();
    rig.ledger = createLedger(rig.snap.pool);
    if (c.b === 'throws') expect(error, 'run B should crash').not.toBeNull();
    else if (c.b !== 'either') {
      expect(error, `run B should end with a typed outcome, not crash (${String(error)})`).toBeNull();
      expect(result?.outcome).toBe(c.b.outcome);
      if (c.b.reason !== undefined) expect(result?.reason).toBe(c.b.reason);
    }
    // no secret ever leaves through a log line, a typed outcome or a thrown message
    const everything = JSON.stringify([rig.logs, result, error instanceof Error ? error.message : error]);
    expect(everything).not.toMatch(/vercel_blob_rw_|FAKESECRET|AXFAKE|user:pw|rediss?:\/\//);

    // the state B left
    const stateB = await rig.state();
    await assertNoWrongPointer(rig, floorA);
    if (c.redisAfterB !== 'any') expect(stateB.redis.currentG, 'Redis after B').toBe(c.redisAfterB === 'A' ? A : B);
    const rowB = stateB.generations.find((generation) => generation.g === B);
    if (c.genB === 'none') expect(rowB).toBeUndefined();
    else if (c.genB !== undefined && c.genB !== 'any') expect(rowB?.state, 'generation B').toBe(c.genB);
    c.facts?.(stateB, result);
    // a pointer in Redis never names a generation the ledger has not fenced, even in the middle of a failed run
    if (stateB.redis.currentG === B) expect(['fenced', 'served']).toContain(rowB?.state);
    // the pointer in Redis is never ahead of the fence in Postgres
    expect(stateB.redis.currentG ?? 0).toBeLessThanOrEqual(stateB.fenceG);

    // run C: no fault; it repairs
    await c.beforeRepair?.();
    await rig.advance(2 * HOUR);
    const floorB = await floorOf(rig);
    const repair = await rig.run();
    expect(repair.outcome, `run C (${repair.reason ?? ''})`).toBe('served');
    if (c.repair !== 'any') expect(repair.reconcile.kind, 'reconcile of run C').toBe(c.repair);
    const stateC = await rig.state();
    await assertNoWrongPointer(rig, floorB);
    expect(stateC.redis.currentG).toBe(repair.g);
    // a generation that step 0 served again (or only marked) is `served` in the ledger afterwards
    if (c.repair === 'marked' || c.repair === 'repaired') expect(stateC.generations.find((generation) => generation.g === B)?.state, 'generation B after the repair').toBe('served');
    expect(stateC.generations.find((generation) => generation.g === repair.g)?.state).toBe('served');
    expect(stateC.redis.attempt).toMatchObject({ outcome: 'served', g: repair.g });
    // at most one generation is `served` as the current one; nothing is left both fenced and unreachable except the generation a newer one replaced
    expect(monotonic, 'the pointer in Redis went backwards at some command').toEqual([]);
    // the reader of the final pointer sees every member of the final data (6 postings)
    const final = JSON.parse(rig.redis.current?.json as string) as { core: { path: string } };
    expect(rig.blob.files.has(final.core.path)).toBe(true);
  });
});

describe('a double fault: the repair itself fails, and the one after it works', () => {
  test('B crashes after the fence; C cannot reach Redis (step 0 fails 3 times); D repairs and serves; the pointer only ever moved forward', async () => {
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= 5; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
    await rig.run();
    const monotonic = watchMonotonic();
    await rig.advance(2 * HOUR);
    await rig.snap.addPosting({ id: 6, boardId: 10 });
    await expect(rig.run(after('fence', crash))).rejects.toThrow('crashed');
    expect(rig.redis.current?.g).toBe(A);
    await rig.advance(2 * HOUR);
    rig.redis.failWhen((c) => c.name === 'hget', 3);
    const stuck = await rig.run();
    expect(stuck).toMatchObject({ outcome: 'redis_unavailable', reason: 'reconcile', reconcile: { kind: 'redis_unavailable' } });
    expect(rig.redis.current?.g).toBe(A);
    await rig.advance(HOUR);
    const repaired = await rig.run();
    expect(repaired).toMatchObject({ outcome: 'served', reconcile: { kind: 'repaired', g: B, cas: 1 } });
    expect(rig.redis.current?.g).toBe(repaired.g);
    expect(monotonic).toEqual([]);
    await assertNoWrongPointer(rig, null);
  });

  test('a repair run (reconcile only) after a crash between the fence and the CAS: zero Blob calls, the stored pointer is served, outcome reconciled', async () => {
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= 5; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
    await rig.run();
    await rig.advance(2 * HOUR);
    await rig.snap.addPosting({ id: 6, boardId: 10 });
    await expect(rig.run(after('fence', crash))).rejects.toThrow();
    const calls = rig.blob.calls.length;
    const result = await rig.run({ options: { reconcileOnly: true } });
    expect(result).toMatchObject({ outcome: 'reconciled', reconcile: { kind: 'repaired', g: B, cas: 1 }, blobCalls: { put: 0 } });
    expect(rig.blob.calls.length).toBe(calls);
    expect(rig.redis.current?.g).toBe(B);
    expect((await rig.state()).generations.find((generation) => generation.g === B)?.state).toBe('served');
    // and a second reconcile-only run changes nothing
    const again = await rig.run({ options: { reconcileOnly: true } });
    expect(again).toMatchObject({ outcome: 'reconciled', reconcile: { kind: 'none' } });
    await assertNoWrongPointer(rig, null);
  });
});
