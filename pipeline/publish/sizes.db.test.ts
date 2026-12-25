// Row D14b-1, AC-PUB-5 (measurement): the sizes of the core and of every pack on the REAL corpus (D10c, 25 published members), the five REAL recorded feeds (4 members) and the SYNTHETIC
// generator of `scale.db.test.ts` (5,000 members; 100,000 members only with SNAPSHOT_MEASURE_100K=1). Nothing here is a precision claim: it prints numbers (and appends them to the file
// `SNAPSHOT_MEASUREMENTS` names) for the report. The assertions are only the shape: the core parses, packs are at most 400, and the 5,000 case is under the 4 MB limit.
import { appendFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { seedGeoCities } from '../../db/seedGeo.ts';
import type { DetailBlob } from '../../lib/data/schema.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { insertPosting } from '../rollout/testing/db.ts';
import { realNormalizedPostings } from '../rollout/testing/realPostings.ts';
import { RULES_VERSION } from '../rollout/version.ts';
import { FEED_BOARDS } from '../runner/testing/feeds.ts';
import { createRig, LABEL as RUNNER_LABEL, MINUTE, type Rig } from '../runner/testing/rig.ts';
import { DETAILS_INDEX, generationPath } from '../snapshot/blobs.ts';
import { canonicalBytes } from '../snapshot/canonical.ts';
import { createFileStore } from '../snapshot/fsStore.ts';
import { detailsIndexSchema } from '../snapshot/sidecar.ts';
import { createMemoryStore } from '../snapshot/store.ts';
import { buildGeneration } from '../snapshot/build.ts';
import { createSnapshotRig, type SnapshotRig } from '../snapshot/testing/rig.ts';
import { loadSource } from '../snapshot/testing/source.ts';
import type { SnapshotDb } from '../snapshot/types.ts';
import type { SnapshotStore } from '../snapshot/store.ts';
import { gzipDeterministic, planPublication } from './pack.ts';
import { applyPlan } from './testing/ledger.ts';
import { insertCompanySet } from './testing/scaleSet.ts';
import { emptyLedger, urlOf } from './testing/synth.ts';
import { PublishError, type PackInput, type PackPlan } from './types.ts';

const record = (text: string): void => {
  console.log(text);
  if (process.env.SNAPSHOT_MEASUREMENTS) appendFileSync(process.env.SNAPSHOT_MEASUREMENTS, `${text}\n`);
};

const gz = (value: unknown): number => gzipDeterministic(canonicalBytes(value)).byteLength;
const raw = (value: unknown): number => canonicalBytes(value).byteLength;
const stat = (values: number[]) => (values.length === 0 ? null : { n: values.length, min: Math.min(...values), max: Math.max(...values), avg: Math.round(values.reduce((a, b) => a + b, 0) / values.length) });

/** What a plan weighs: the core, its sections, every pack, the ratios. */
function sizesOf(label: string, members: number, plan: PackPlan): Record<string, unknown> {
  const core = plan.core.value;
  return {
    label,
    members,
    core: { raw: plan.core.bytesRaw, gz: plan.core.bytesGz, ratio: Number((plan.core.bytesRaw / plan.core.bytesGz).toFixed(2)), rawPerMember: members === 0 ? 0 : Math.round(plan.core.bytesRaw / members), gzPerMember: members === 0 ? 0 : Math.round(plan.core.bytesGz / members) },
    sections: {
      'results.rows': { raw: raw(core.results.rows), gz: gz(core.results.rows) },
      'results.facets': { raw: raw(core.results.facets), gz: gz(core.results.facets) },
      'results.receipts_index': { raw: raw(core.results.receipts_index), gz: gz(core.results.receipts_index) },
      receipts: { raw: raw(core.receipts), gz: gz(core.receipts) },
      companies: { raw: raw(core.companies), gz: gz(core.companies) },
      tombstones: { raw: raw(core.tombstones), gz: gz(core.tombstones) },
      known_ids: { raw: raw(core.known_ids), gz: gz(core.known_ids) },
      'details.index': { raw: raw(core.details.index), gz: gz(core.details.index) },
      'details.packs': { raw: raw(core.details.packs), gz: gz(core.details.packs) },
      'details.rolling': { raw: raw(core.details.rolling), gz: gz(core.details.rolling), details: Object.keys(core.details.rolling).length },
    },
    packs: { count: plan.newPacks.length, rows: stat(plan.newPacks.map((pack) => pack.ids.length)), raw: stat(plan.newPacks.map((pack) => pack.bytesRaw)), gz: stat(plan.newPacks.map((pack) => pack.bytesGz)), ratio: plan.newPacks.length === 0 ? null : Number((plan.newPacks.reduce((a, p) => a + p.bytesRaw, 0) / plan.newPacks.reduce((a, p) => a + p.bytesGz, 0)).toFixed(2)), bytesGzTotal: plan.newPacks.reduce((a, p) => a + p.bytesGz, 0), bytesRawTotal: plan.newPacks.reduce((a, p) => a + p.bytesRaw, 0) },
    planned: plan.planned,
  };
}

async function readParts(store: SnapshotStore, g: number, lean: boolean): Promise<Omit<PackInput, 'ledger' | 'urlOf'>> {
  if (!lean) {
    const source = await loadSource(store, g);
    return { generation: g, cutAt: source.manifest.cut_at, results: source.results, receipts: source.receipts, companies: source.companies, tombstones: source.tombstones, health: source.health, knownIds: source.manifest.known_ids, details: new Map(Object.entries(source.details)) };
  }
  // 100,000 members: JSON.parse only (the packer's own schema pass is the validation), the details one at a time through the index
  const decoder = new TextDecoder();
  const json = async (path: string): Promise<any> => JSON.parse(decoder.decode((await store.get(path)) as Uint8Array)); // eslint-disable-line @typescript-eslint/no-explicit-any
  const manifest = await json(generationPath(g, 'manifest.candidate.json'));
  const index = detailsIndexSchema.parse(await json(generationPath(g, DETAILS_INDEX)));
  const details = new Map<string, DetailBlob>();
  for (const [id, sha] of index.members.map((member) => [member[0], member[1]] as const)) details.set(id, await json(`d/${id}/${sha}.json`));
  return {
    generation: g,
    cutAt: manifest.cut_at,
    results: await json(manifest.pointer.results.path),
    receipts: await json(manifest.pointer.receipts.path),
    companies: await json(manifest.pointer.companies.path),
    tombstones: await json(manifest.pointer.tombstones.path),
    health: await json(manifest.pointer.health.path),
    knownIds: manifest.known_ids,
    details,
  };
}

/** The steady state: the first publish sealed everything; a day later `changed` details differ (the day's new and changed postings ride in rolling). */
function steady(parts: Omit<PackInput, 'ledger' | 'urlOf'>, first: PackPlan, changed: number): PackPlan {
  const ids = [...parts.details.keys()].sort((a, b) => Number(a) - Number(b)).slice(0, changed);
  const details = new Map(parts.details);
  for (const id of ids) details.set(id, { ...(details.get(id) as DetailBlob), department: 'A team that changed' });
  return planPublication({ ...parts, generation: parts.generation + 1, details, ledger: applyPlan(emptyLedger(), first), urlOf });
}

describe('the REAL corpus (D10c): the five ATS, about 940 normalised postings, swept with the real rules', () => {
  const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;
  let rig: SnapshotRig;
  beforeAll(async () => {
    rig = await createSnapshotRig();
    await rig.reset();
    await rig.session.query('TRUNCATE geo_cities');
    await seedGeoCities(rig.session);
    for (const [index, ats] of ATS.entries()) {
      await rig.addCompany(index + 1);
      await rig.addBoard(index + 1, index + 1, { ats, slug: `${ats}-board`, host: `${ats}.example.com` });
    }
    for (const [index, post] of realNormalizedPostings().entries()) await insertPosting(rig.session, index + 1, ATS.indexOf(post.ats as (typeof ATS)[number]) + 1, post.normalized);
    await sweepVersion(rig.session, { version: RULES_VERSION, places: loadPlaceIndex(), mapper: rulesMapper });
    await rig.setActive(RULES_VERSION);
  }, 180_000);
  afterAll(async () => {
    await rig?.close();
  });

  test('sizes of the core and of the packs of the real corpus (first publish, then a day later with 5 changed details)', async () => {
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const parts = await readParts(store, report.g, false);
    const first = planPublication({ ...parts, ledger: emptyLedger(), urlOf });
    record(`PACK SIZES REAL CORPUS ${JSON.stringify(sizesOf('real corpus, first publish', report.postings, first))}`);
    record(`PACK SIZES REAL CORPUS ${JSON.stringify(sizesOf('real corpus, a day later, 5 changed details', report.postings, steady(parts, first, 5)))}`);
    expect(report.postings).toBeGreaterThan(0);
    expect(first.core.bytesGz).toBeLessThan(4_000_000);
    expect(first.stats.members).toBe(report.postings);
  }, 180_000);
});

describe('the five REAL recorded feeds through the real runner', () => {
  let rig: Rig;
  beforeAll(async () => {
    rig = await createRig();
    await seedGeoCities(rig.session);
  }, 120_000);
  afterAll(async () => {
    await rig?.close();
  });

  test('sizes of the core and of the packs of the recorded samples (4 published members)', async () => {
    await rig.reset();
    for (const [index, feed] of FEED_BOARDS.entries()) {
      await rig.addCompany(index + 1);
      await rig.addBoard({ id: index + 1, feed });
      Object.assign(rig.routes, feed.routes());
    }
    await rig.setActive(RUNNER_LABEL);
    const summary = await rig.shard({ runId: 'real-1', maxBoards: 10 }, rig.deps({ mappers: [rulesMapper] }));
    expect(summary).toMatchObject({ claimed: 5, committed: 5, failed: [] });
    await sweepVersion(rig.session, { version: RUNNER_LABEL, places: loadPlaceIndex(), mapper: rulesMapper });
    const asOf = new Date(rig.clock.now().getTime() + 30 * MINUTE).toISOString();
    await rig.session.query(`SELECT set_config('jb.as_of', $1, false)`, [asOf]);
    const db: SnapshotDb = {
      async connect() {
        const client = await rig.pool.connect();
        await client.query(`SELECT set_config('jb.as_of', $1, false)`, [asOf]);
        return client as never;
      },
    };
    const store = createMemoryStore();
    const report = await buildGeneration({ db, store, clock: () => performance.now() });
    const parts = await readParts(store, report.g, false);
    const first = planPublication({ ...parts, ledger: emptyLedger(), urlOf });
    record(`PACK SIZES REAL SAMPLES ${JSON.stringify(sizesOf('real samples, first publish', report.postings, first))}`);
    expect(report.postings).toBe(4);
    expect(first.stats.members).toBe(4);
  }, 300_000);
});

describe('the SYNTHETIC generator of scale.db.test.ts (not real data: uniform roles, levels, cities and pay)', () => {
  let rig: SnapshotRig;
  beforeAll(async () => {
    rig = await createSnapshotRig();
  });
  afterAll(async () => {
    await rig?.close();
  });

  test('5,000 members: the first publish and the steady state with 50, 200 and 400 changed or new details in rolling', async () => {
    await rig.reset();
    await insertCompanySet(rig, 5_000);
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    expect(report.postings).toBe(5_000);
    const parts = await readParts(store, report.g, false);
    const first = planPublication({ ...parts, ledger: emptyLedger(), urlOf });
    record(`PACK SIZES SYNTHETIC 5000 ${JSON.stringify(sizesOf('synthetic 5,000, first publish', 5_000, first))}`);
    for (const changed of [50, 200, 400]) record(`PACK SIZES SYNTHETIC 5000 ${JSON.stringify(sizesOf(`synthetic 5,000, a day later, ${changed} changed details in rolling`, 5_000, steady(parts, first, changed)))}`);
    expect(first.core.bytesGz).toBeLessThan(4_000_000);
    expect(first.newPacks).toHaveLength(13);
    expect(first.planned.total).toBe(14);
  }, 300_000);

  test.skipIf(process.env.SNAPSHOT_MEASURE_100K !== '1')('100,000 members (SNAPSHOT_MEASURE_100K=1): the sizes (and whether the default limit refuses the core)', async () => {
    await rig.reset();
    await insertCompanySet(rig, 100_000);
    const dir = await mkdtemp(join(tmpdir(), 'jb-publish-sizes-'));
    try {
      const store = createFileStore(dir);
      const report = await rig.build({ store, options: { batchSize: 2000 } });
      expect(report.postings).toBe(100_000);
      const parts = await readParts(store, report.g, true);
      // The synthetic rows are uniform, so they compress about 20:1 and the core may stay under the limit: whichever happens is recorded, the limit is lifted only if it refused.
      let refused: PublishError | null = null;
      let plan: PackPlan | null = null;
      try {
        plan = planPublication({ ...parts, ledger: emptyLedger(), urlOf });
      } catch (error) {
        refused = error as PublishError;
      }
      record(`PACK SIZES SYNTHETIC 100000 DEFAULT LIMIT ${JSON.stringify(refused === null ? { refused: false } : { refused: true, code: refused.code, details: refused.details })}`);
      if (refused !== null) {
        expect(refused).toMatchObject({ code: 'core_too_large' });
        plan = planPublication({ ...parts, ledger: emptyLedger(), urlOf, limits: { coreMaxGz: Number.MAX_SAFE_INTEGER } });
      }
      record(`PACK SIZES SYNTHETIC 100000 ${JSON.stringify(sizesOf('synthetic 100,000, first publish', 100_000, plan as PackPlan))}`);
      expect((plan as PackPlan).stats.members).toBe(100_000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 1_800_000);
});
