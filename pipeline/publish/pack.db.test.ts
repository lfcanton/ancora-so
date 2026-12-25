// Row D14b-1, AC-PUB-4: the D14a contract (a public read equals `visible_postings` at the cut) passes through the PACKER. A generation is built by `buildGeneration` on a real local
// PostgreSQL, packed with an empty ledger and then with the ledger of the first run, "uploaded" to a fake store, and read back by a core -> SnapshotSource adapter (hash-checked
// gunzip, `CoreBlob`, every pack). Every public read through the adapter must equal the same read through the D14a store source, and the SQL reference.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { allRolesFilters } from '../../lib/filters/index.ts';
import { getJob, getResults, resolveOut } from '../../lib/data/index.ts';
import { coreBlobSchema } from '../../lib/data/schema.ts';
import { DETAILS_INDEX, generationPath } from '../snapshot/blobs.ts';
import { canonicalBytes, sha256Hex } from '../snapshot/canonical.ts';
import { detailsIndexSchema } from '../snapshot/sidecar.ts';
import { createMemoryStore, type SnapshotStore } from '../snapshot/store.ts';
import { AMSTERDAM, LONDON, NEW_YORK } from '../snapshot/testing/rows.ts';
import { AS_OF, HOUR, LABEL, agoOf, createSnapshotRig, type SnapshotRig } from '../snapshot/testing/rig.ts';
import { loadSource, type StoreSource } from '../snapshot/testing/source.ts';
import { planPublication } from './pack.ts';
import { loadCoreSource } from './testing/coreSource.ts';
import { FakeBlobs, applyPlan } from './testing/ledger.ts';
import { emptyLedger, urlOf } from './testing/synth.ts';
import type { PackLedger, PackLimits, PackPlan } from './types.ts';

let rig: SnapshotRig;
beforeAll(async () => {
  rig = await createSnapshotRig();
});
afterAll(async () => {
  await rig?.close();
});

const HELD = ['3', '7', '9'];
// The contract dataset of D14a (`build.db.test.ts`): 11 rows in the view, 3 held out, 8 published in 7 cards; a closed posting (a tombstone), a stale board, a pending classification.
async function seedContract(): Promise<void> {
  await rig.addCompany(1, { logo_path: 'logos/acme.png', industry: 'Software & SaaS', country: 'DE', website: 'acme.example', founded: 2011, hq: 'Berlin', size_band: '51-200' });
  await rig.addCompany(2, { industry: 'Fintech', country: 'US' });
  await rig.addBoard(10, 1);
  await rig.addBoard(11, 1, { ats: 'lever', host: 'api.lever.co', hoursAgo: 8 - 1 / 60 });
  await rig.addBoard(20, 2, { ats: 'ashby', host: 'api.ashbyhq.com' });
  await rig.addBoard(12, 2, { stale: true });
  await rig.setActive(LABEL);
  await rig.addPosting({ id: 1, boardId: 10, clusterKey: 'c1', applyUrl: 'https://boards.example.com/acme/jobs/1?gh_jid=77&utm_source=x' });
  await rig.addPosting({ id: 2, boardId: 10, clusterKey: 'c1', cityIds: [LONDON, 2950159], countries: ['GB', 'DE'], seniority: 'mid' });
  await rig.addPosting({ id: 3, boardId: 10, cityIds: null, countries: null, workMode: null, remoteRegions: ['worldwide'] });
  await rig.addPosting({ id: 4, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], salary: { min: null, max: 95000, currency: 'EUR', period: 'year' } });
  await rig.addPosting({ id: 5, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], workMode: 'remote', remoteRegions: ['eu'] });
  await rig.addPosting({ id: 6, boardId: 20, role: 'research', seniority: 'staff', employmentType: 'contract', cityIds: [NEW_YORK], countries: ['US'], salary: { min: 150000, max: 180000, currency: 'USD', period: 'year' }, workMode: 'onsite' });
  await rig.addPosting({ id: 7, boardId: 20, cityIds: null, countries: ['DE'] });
  await rig.addPosting({ id: 8, boardId: 11, role: 'systems' });
  await rig.addPosting({ id: 9, boardId: 10, applyUrl: 'http://x.example/a', url: 'ftp://x.example/b' });
  await rig.addPosting({ id: 10, boardId: 12 });
  await rig.addPosting({ id: 11, boardId: 10, lifecycle: 'closed', closedAt: agoOf(2 * HOUR) });
  await rig.addPosting({ id: 12, boardId: 10, status: 'pending' });
  await rig.addPosting({ id: 13, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], employmentType: 'temp' });
  await rig.addPosting({ id: 14, boardId: 20, seniority: null, employmentType: null, workMode: null, salary: null });
}

beforeEach(async () => {
  await rig.reset();
  await seedContract();
});

/** D14a builds a generation into `store`; the packer packs it against `ledger`; the fake store receives the plan; the adapter reads it back. */
async function publish(store: SnapshotStore, ledger: PackLedger, blobs: FakeBlobs, limits: Partial<PackLimits> = {}) {
  const report = await rig.build({}, store);
  const d14a = await loadSource(store, report.g); // hash-checked, strict schemas: the reference reader
  const plan = planPublication({
    generation: report.g,
    cutAt: report.cutAt,
    results: d14a.results,
    receipts: d14a.receipts,
    companies: d14a.companies,
    tombstones: d14a.tombstones,
    health: d14a.health,
    knownIds: d14a.manifest.known_ids,
    details: new Map(Object.entries(d14a.details)),
    ledger,
    urlOf,
    limits,
  });
  blobs.upload(plan);
  const viaCore = loadCoreSource(blobs, plan.pointer);
  return { report, d14a, plan, viaCore, ledger: applyPlan(ledger, plan) };
}

const ask = (source: StoreSource, patch: Partial<ReturnType<typeof allRolesFilters>> = {}, now = AS_OF) => {
  const result = getResults({ filters: { ...allRolesFilters(), ...patch } }, { now, source });
  if (result.status !== 'ok') throw new Error(result.status);
  return result.data;
};

describe('AC-PUB-4: the D14a contract through the packer and a core adapter', () => {
  test('the core parses with CoreBlob; every member\'s receipt comes from the core; the published ids are the view minus the held-out ids; the details are the builder\'s own, hash for hash', async () => {
    const store = createMemoryStore();
    const blobs = new FakeBlobs();
    const { plan, viaCore, report, d14a } = await publish(store, emptyLedger(), blobs);
    expect(coreBlobSchema.safeParse(plan.core.value).success).toBe(true);
    const view = (await rig.rows(`SELECT posting_id::text AS id FROM visible_postings ORDER BY posting_id`)).map((row) => row.id as string);
    const ids = viaCore.results.rows.map((row) => row.id).sort((a, b) => Number(a) - Number(b));
    expect(ids).toEqual(view.filter((id) => !HELD.includes(id)));
    expect(report.postings + Object.values(report.heldOut).reduce((a, b) => a + b, 0)).toBe(report.viewRows);
    // receipts: every member's board is in the core's own receipts, and the window is the board's (8 h after its last healthy fetch)
    for (const row of viaCore.results.rows) {
      const board = viaCore.results.receipts_index.members[row.id] as string;
      const receipt = plan.core.value.receipts.boards[board];
      expect(receipt, `member ${row.id}`).toBeDefined();
      expect(Date.parse((receipt as { expires_at: string }).expires_at) - Date.parse((receipt as { verified_at: string }).verified_at)).toBe(8 * HOUR);
    }
    expect(viaCore.receipts).toEqual(d14a.receipts);
    // the packer hashes a detail exactly as D14a did: the ledger rows it asks for carry the hashes of the builder's own details index
    const index = detailsIndexSchema.parse(JSON.parse(new TextDecoder().decode((await store.get(generationPath(report.g, DETAILS_INDEX))) as Uint8Array)));
    expect(new Map(plan.ledger.upserts.map((upsert) => [upsert.id, upsert.sha256]))).toEqual(new Map(index.members.map((member) => [member[0], member[1]])));
    expect(plan.core.value.details.rolling).toEqual({}); // the first publish seals everything
    expect(Object.keys(viaCore.details).sort()).toEqual(Object.keys(d14a.details).sort());
  });

  test('every public read through the core equals the same read through the D14a store and the SQL reference: results, facets, jobs, click-outs, tombstones, unknown ids', async () => {
    const blobs = new FakeBlobs();
    const { d14a, viaCore } = await publish(createMemoryStore(), emptyLedger(), blobs);
    const sql = async (where: string): Promise<number> =>
      (await rig.rows(`SELECT count(DISTINCT coalesce(cluster_key, 'u' || posting_id::text))::int AS n FROM visible_postings WHERE posting_id <> ALL($1::bigint[]) AND ${where}`, [HELD]))[0]?.n as number;

    const all = ask(viaCore);
    expect(all.rows).toHaveLength(7);
    expect(all.facets.total).toBe(await sql('true'));
    expect(all.facets.levels.find((option) => option.value === 'Senior')?.count).toBe(await sql(`seniority = 'senior'`));
    expect(all.facets.modes.find((option) => option.value === 'remote')?.count).toBe(await sql(`work_mode = 'remote'`));
    expect(all.facets.countries.find((option) => option.value === 'NL')?.count).toBe(await sql(`${AMSTERDAM} = ANY(city_ids)`));
    expect(all.facets.salary).toBe(await sql(`salary_min IS NOT NULL`));
    expect(all.earliest_expires_at).toBe(agoOf(-60_000)); // board 11, 7 h 59 min old, expires first: the receipt came from the core

    const patches: Partial<ReturnType<typeof allRolesFilters>>[] = [{}, { levels: ['Senior'] }, { modes: ['remote'] }, { countries: ['NL'] }, { levels: ['Senior'], countries: ['DE'] }];
    for (const patch of patches) {
      expect(ask(viaCore, patch)).toEqual(ask(d14a, patch));
    }
    for (const id of ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '999']) {
      expect(getJob(id, { now: AS_OF, source: viaCore }), `getJob ${id}`).toEqual(getJob(id, { now: AS_OF, source: d14a }));
      for (const loc of [0, 1, 2]) expect(resolveOut(id, loc, { now: AS_OF, source: viaCore }), `resolveOut ${id} ${loc}`).toEqual(resolveOut(id, loc, { now: AS_OF, source: d14a }));
    }
    expect(getJob('2', { now: AS_OF, source: viaCore })).toMatchObject({ status: 'ok', data: { job: { id: '2', locations: [{ city: 'London' }, { city: 'Berlin' }] } } });
    expect(resolveOut('2', 1, { now: AS_OF, source: viaCore })).toMatchObject({ status: 'ok', data: { location_index: 1 } });
    expect(getJob('11', { now: AS_OF, source: viaCore })).toMatchObject({ status: 'closed', tombstone: { id: '11', similar_ids: ['1', '2', '4', '5', '13'] } });
    expect(getJob('3', { now: AS_OF, source: viaCore }).status).toBe('notFound');
    // after the receipts' window the reader excludes every member: the expiry still comes from the core's receipts
    expect(getJob('1', { now: new Date(Date.parse(AS_OF) + 9 * HOUR).toISOString(), source: viaCore }).status).toBe('unavailable');
  });

  test('a second generation over the first run\'s ledger: a closed posting is a tombstone and not indexed, a new posting rides in rolling, nothing else is re-published, reads still equal', async () => {
    const store = createMemoryStore();
    const blobs = new FakeBlobs();
    const first = await publish(store, emptyLedger(), blobs);
    expect(first.plan.sealed).toBe('day');
    await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 5`, [agoOf(30 * 60_000)]);
    await rig.addPosting({ id: 15, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'] });
    await rig.session.query(`SELECT set_config('jb.as_of', $1, false)`, [new Date(Date.parse(AS_OF) + 10 * 60_000).toISOString()]);
    await rig.setClock(new Date(Date.parse(AS_OF) + 10 * 60_000).toISOString());
    const second = await publish(store, first.ledger, blobs);
    expect(second.report.previousGeneration).toBe(first.report.g);
    expect(second.plan.sealed).toBeNull(); // same UTC day, one rolling member
    expect(second.plan.planned).toEqual({ core: 1, packs: 0, deletes: 0, total: 1 });
    expect(second.plan.ledger.upserts.map((upsert) => [upsert.id, upsert.location])).toEqual([['15', 'rolling']]);
    expect(second.plan.ledger.removed).toEqual(['5', '8']); // 5 closed; 8 left the view (its board's receipt ran out 10 minutes later): a known id
    const core = second.plan.core.value;
    expect(core.details.index['5']).toBeUndefined();
    expect(core.details.index['8']).toBeUndefined();
    expect(core.known_ids.map((entry) => entry.id)).toContain('8');
    expect(core.details.index['15']).toBe(-1);
    expect(Object.keys(core.details.rolling)).toEqual(['15']);
    expect(core.tombstones.entries.map((entry) => entry.id)).toContain('5');
    const now = new Date(Date.parse(AS_OF) + 10 * 60_000).toISOString();
    expect(getJob('5', { now, source: second.viaCore }).status).toBe('closed');
    expect(getJob('15', { now, source: second.viaCore }).status).toBe('ok');
    for (const id of ['1', '2', '4', '5', '6', '8', '11', '13', '14', '15']) expect(getJob(id, { now, source: second.viaCore }), `getJob ${id}`).toEqual(getJob(id, { now, source: second.d14a }));
    expect(ask(second.viaCore, {}, now)).toEqual(ask(second.d14a, {}, now));
  });

  test('the same cut packed twice with the same ledger is the same bytes (AC-PUB-1 on a real generation)', async () => {
    const store = createMemoryStore();
    const blobs = new FakeBlobs();
    const { d14a, report } = await publish(store, emptyLedger(), blobs);
    const input = {
      generation: report.g,
      cutAt: report.cutAt,
      results: d14a.results,
      receipts: d14a.receipts,
      companies: d14a.companies,
      tombstones: d14a.tombstones,
      health: d14a.health,
      knownIds: d14a.manifest.known_ids,
      details: new Map(Object.entries(d14a.details)),
      ledger: emptyLedger(),
      urlOf,
    };
    const a: PackPlan = planPublication(input);
    const b: PackPlan = planPublication(input);
    expect(sha256Hex(a.core.gz)).toBe(sha256Hex(b.core.gz));
    expect(a.core.sha256).toBe(sha256Hex(canonicalBytes(a.core.value)));
  });
});
