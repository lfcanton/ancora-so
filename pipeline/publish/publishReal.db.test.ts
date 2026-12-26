// Row D14b-3: a FULL run of the publisher through the fakes on REAL data: the real corpus of D10c (about 940 normalised postings, swept with the real rules, 25 published) and the five
// recorded feeds through the real runner (4 published). Served; then a second run over the same data; then a third after a new posting. The reader of the served pointer (hash-checked
// gunzip, `CoreBlob`, every pack) must give the very details the builder wrote. No network: Blob, Redis and revalidate are the in-memory fakes.
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { seedGeoCities } from '../../db/seedGeo.ts';
import { pointerSchema } from '../../lib/data/schema.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { insertPosting } from '../rollout/testing/db.ts';
import { realNormalizedPostings } from '../rollout/testing/realPostings.ts';
import { RULES_VERSION } from '../rollout/version.ts';
import { FEED_BOARDS } from '../runner/testing/feeds.ts';
import { createRig, LABEL as RUNNER_LABEL, MINUTE, type Rig } from '../runner/testing/rig.ts';
import { createMemoryStore } from '../snapshot/store.ts';
import { loadSource } from '../snapshot/testing/source.ts';
import type { SnapshotDb } from '../snapshot/types.ts';
import { createCompositeStore } from './compositeStore.ts';
import { createLedger } from './ledger.ts';
import { publishGeneration, type PublishDeps } from './publish.ts';
import { assertNoWrongPointer, createPublishRig, floorOf, type PublishRig } from './testing/publishRig.ts';
import { FakeBlob, FakePointer, FakeRevalidate, createClock } from './testing/fakes.ts';
import { loadCoreSource } from './testing/coreSource.ts';
import { urlOf } from './testing/synth.ts';

const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;

describe('the REAL corpus (D10c): the five ATS, swept with the real rules', () => {
  let rig: PublishRig;
  beforeAll(async () => {
    rig = await createPublishRig();
    const snap = rig.snap;
    await snap.session.query('TRUNCATE geo_cities');
    await seedGeoCities(snap.session);
    for (const [index, ats] of ATS.entries()) {
      await snap.addCompany(index + 1);
      await snap.addBoard(index + 1, index + 1, { ats, slug: `${ats}-board`, host: `${ats}.example.com` });
    }
    for (const [index, post] of realNormalizedPostings().entries()) await insertPosting(snap.session, index + 1, ATS.indexOf(post.ats as (typeof ATS)[number]) + 1, post.normalized);
    await sweepVersion(snap.session, { version: RULES_VERSION, places: loadPlaceIndex(), mapper: rulesMapper });
    await snap.setActive(RULES_VERSION);
  }, 240_000);
  afterAll(async () => {
    await rig?.close();
  });

  test('served; a second run over the same data uploads only its own core; reconcile-only moves nothing; a third after a new posting uploads one core and no pack', async () => {
    const local = createMemoryStore();
    const first = await rig.run({ local });
    expect(first).toMatchObject({ outcome: 'served', g: 1, reconcile: { kind: 'none' }, blobCalls: { put: 2 } });
    const members = first.planned?.packs === 1 ? JSON.parse(rig.redis.strings.get('snapshot:health') as string).g : 0;
    expect(members).toBe(1);
    expect(first.planned).toEqual({ core: 1, packs: 1, deletes: 0, total: 2 });
    const pointer1 = pointerSchema.parse(JSON.parse(rig.redis.current?.json as string));
    // the reader of the served pointer reads the builder's own generation, detail for detail (hash-checked, strict schemas)
    const composite = createCompositeStore({ ledger: rig.ledger, local });
    const viaBuilder = await loadSource(composite, 1);
    const viaCore = loadCoreSource({ files: rig.blob.files } as never, pointer1);
    expect(viaCore.results).toEqual(viaBuilder.results);
    expect(viaCore.receipts).toEqual(viaBuilder.receipts);
    expect(viaCore.details).toEqual(viaBuilder.details);
    expect(Object.keys(viaCore.details).length).toBeGreaterThan(0);
    await assertNoWrongPointer(rig, null);

    // second run, ten minutes later, same data: every detail is kept in the first pack, so ONLY the new core goes up
    await rig.advance(10 * MINUTE);
    const callsBefore = rig.blob.calls.length;
    const second = await rig.run();
    expect(second).toMatchObject({ outcome: 'served', g: 2, planned: { core: 1, packs: 0, deletes: 0, total: 1 }, blobCalls: { put: 1 } });
    expect(rig.blob.calls.slice(callsBefore).map((call) => (call.paths[0] as string).split('/')[2])).toEqual(['core']);
    const pointer2 = pointerSchema.parse(JSON.parse(rig.redis.current?.json as string));
    expect(pointer2.generation).toBe(2);
    expect(pointer2.core.path).not.toBe(pointer1.core.path); // a new generation, a new core
    const core2 = loadCoreSource({ files: rig.blob.files } as never, pointer2);
    expect(core2.details).toEqual(viaBuilder.details); // the same details, kept in the same pack
    expect(rig.blob.files.size).toBe(3);

    // a reconcile-only run on a served state: no Blob call, the same pointer
    const floor = await floorOf(rig);
    const calls = rig.blob.calls.length;
    const reconciled = await rig.run({ options: { reconcileOnly: true } });
    expect(reconciled).toMatchObject({ outcome: 'reconciled', reconcile: { kind: 'none' }, blobCalls: { put: 0 } });
    expect(rig.blob.calls.length).toBe(calls);
    expect(JSON.parse(rig.redis.current?.json as string)).toEqual(pointer2);
    expect(await floorOf(rig)).toEqual(floor);

    // a new posting (the first board's, classified under the active label): one core, no pack, the new detail rides in rolling
    await rig.advance(10 * MINUTE);
    await rig.snap.addPosting({ id: 100_001, boardId: 1, version: RULES_VERSION, role: 'product', roleFamily: 'design', cityIds: null, countries: ['DE'], workMode: 'remote', remoteRegions: ['eu'] });
    const before = rig.blob.calls.length;
    const third = await rig.run();
    expect(third.outcome).toBe('served');
    expect(third.planned).toEqual({ core: 1, packs: 0, deletes: 0, total: 1 });
    expect(rig.blob.calls.slice(before)).toHaveLength(1);
    const pointer3 = pointerSchema.parse(JSON.parse(rig.redis.current?.json as string));
    const core3 = loadCoreSource({ files: rig.blob.files } as never, pointer3);
    expect(Object.keys(core3.details)).toContain('100001');
    expect(Object.keys(core3.details).length).toBe(Object.keys(viaBuilder.details).length + 1);
    await assertNoWrongPointer(rig, floor);
    // every Blob call of the three runs is a put, every put has its ledger row, and the window equals the calls
    expect(rig.blob.calls.every((call) => call.op === 'put')).toBe(true);
    expect((await rig.ledger.blobWindow(rig.clock.now())).advanced).toBe(rig.blob.calls.length);
  }, 240_000);
});

describe('the five REAL recorded feeds through the real runner', () => {
  let runner: Rig;
  beforeAll(async () => {
    runner = await createRig();
    await seedGeoCities(runner.session);
  }, 120_000);
  afterAll(async () => {
    await runner?.close();
  });

  test('4 published members: served, then a second run, then a new posting', async () => {
    await runner.reset();
    await runner.session.query(`TRUNCATE blob_ops, snapshot_blob_refs, snapshot_blobs, snapshot_details, snapshot_sidecars, snapshot_generations RESTART IDENTITY CASCADE`);
    await runner.session.query(`ALTER TABLE snapshot_pointer DISABLE TRIGGER snapshot_pointer_monotonic`);
    await runner.session.query(`UPDATE snapshot_pointer SET g = 0, cut_at = '-infinity'`);
    await runner.session.query(`ALTER TABLE snapshot_pointer ENABLE TRIGGER snapshot_pointer_monotonic`);
    for (const [index, feed] of FEED_BOARDS.entries()) {
      await runner.addCompany(index + 1);
      await runner.addBoard({ id: index + 1, feed });
      Object.assign(runner.routes, feed.routes());
    }
    await runner.setActive(RUNNER_LABEL);
    const summary = await runner.shard({ runId: 'real-1', maxBoards: 10 }, runner.deps({ mappers: [rulesMapper] }));
    expect(summary).toMatchObject({ claimed: 5, committed: 5, failed: [] });
    await sweepVersion(runner.session, { version: RUNNER_LABEL, places: loadPlaceIndex(), mapper: rulesMapper });

    const clock = createClock(new Date(runner.clock.now().getTime() + 30 * MINUTE).toISOString());
    const dbAt = (): SnapshotDb => ({
      async connect() {
        const client = await runner.pool.connect();
        await client.query(`SELECT set_config('jb.as_of', $1, false)`, [clock.iso()]);
        return client as never;
      },
    });
    const blob = new FakeBlob();
    const redis = new FakePointer();
    const reval = new FakeRevalidate();
    const ledger = createLedger(runner.pool);
    const deps = (): PublishDeps => ({ db: dbAt(), ledger, local: createMemoryStore(), blob, pointer: redis, revalidate: reval, now: clock.now, urlOf });

    const first = await publishGeneration(deps());
    expect(first).toMatchObject({ outcome: 'served', blobCalls: { put: 2 }, planned: { core: 1, packs: 1, deletes: 0, total: 2 } });
    const pointer1 = pointerSchema.parse(JSON.parse(redis.current?.json as string));
    const core1 = loadCoreSource({ files: blob.files } as never, pointer1);
    expect(core1.results.rows).toHaveLength(4);
    expect(Object.keys(core1.details)).toHaveLength(4);

    clock.advance(10 * MINUTE);
    const second = await publishGeneration(deps());
    expect(second).toMatchObject({ outcome: 'served', blobCalls: { put: 1 }, planned: { core: 1, packs: 0, deletes: 0, total: 1 } });
    expect(redis.current?.g).toBe(second.g);

    // the same state read again with nothing to repair costs no Blob call
    const calls = blob.calls.length;
    expect(await publishGeneration({ ...deps(), options: { reconcileOnly: true } })).toMatchObject({ outcome: 'reconciled', reconcile: { kind: 'none' } });
    expect(blob.calls.length).toBe(calls);
    expect(blob.calls.every((call) => call.op === 'put')).toBe(true);
  }, 300_000);
});
