// Row D14a, parts C and D: `buildGeneration` on a real local PostgreSQL and a local store. The contract tests (i) to (x) of `docs/briefs/row-d14a.md` section 5; (xi) is `scale.db.test.ts`.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { allRolesFilters } from '../../lib/filters/index.ts';
import { getJob, getResults, resolveOut } from '../../lib/data/index.ts';
import { RECEIPT_TTL_MS, createDetailBlobSchema, healthRecordSchema, receiptsSchema, resultsBlobSchema, companyBlobSchema, tombstoneBlobSchema } from '../../lib/data/schema.ts';
import { countCards } from '../clustering/counts.ts';
import { setFieldPolicy } from '../rollout/activate.ts';
import { CANDIDATE_MANIFEST, DETAILS_INDEX, POLICY_FILE, detailPath, generationPath } from './blobs.ts';
import { canonicalJson, sha256Hex } from './canonical.ts';
import { createMemoryStore, type SnapshotStore } from './store.ts';
import { SnapshotError } from './types.ts';
import { AMSTERDAM, LONDON, NEW_YORK } from './testing/rows.ts';
import { AS_OF, HOUR, LABEL, agoOf, createSnapshotRig, type SnapshotRig } from './testing/rig.ts';
import { generationBytes, loadSource } from './testing/source.ts';

let rig: SnapshotRig;
beforeAll(async () => {
  rig = await createSnapshotRig();
});
afterAll(async () => {
  await rig?.close();
});

const MIN = 60_000;

/**
 * The contract dataset: 11 rows of the view, 3 of them held out (two without a representable location (no city and a work mode that is not remote), one without a valid apply link), 8 published in 7 cards.
 * Not in the view: a stale board, a pending classification, a closed posting (a tombstone).
 */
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
  await rig.addPosting({ id: 3, boardId: 10, cityIds: null, countries: null, workMode: null, remoteRegions: ['worldwide'] }); // no city and no published work mode (D14c: a REMOTE one is published, see the D14c describe): held
  await rig.addPosting({ id: 4, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], salary: { min: null, max: 95000, currency: 'EUR', period: 'year' } }); // max-only pay
  await rig.addPosting({ id: 5, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], workMode: 'remote', remoteRegions: ['eu'] }); // a wider claim: remote_from null
  await rig.addPosting({ id: 6, boardId: 20, role: 'research', seniority: 'staff', employmentType: 'contract', cityIds: [NEW_YORK], countries: ['US'], salary: { min: 150000, max: 180000, currency: 'USD', period: 'year' }, workMode: 'onsite' });
  await rig.addPosting({ id: 7, boardId: 20, cityIds: null, countries: ['DE'] }); // country only: published as place_countries (LOC2)
  await rig.addPosting({ id: 8, boardId: 11, role: 'systems' }); // 7 h 59 min since the last healthy fetch
  await rig.addPosting({ id: 9, boardId: 10, applyUrl: 'http://x.example/a', url: 'ftp://x.example/b' }); // no valid link: held
  await rig.addPosting({ id: 10, boardId: 12 }); // stale board: not in the view
  await rig.addPosting({ id: 11, boardId: 10, lifecycle: 'closed', closedAt: agoOf(2 * HOUR) }); // closed: a tombstone
  await rig.addPosting({ id: 12, boardId: 10, status: 'pending' }); // pending: not in the view
  await rig.addPosting({ id: 13, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], employmentType: 'temp' }); // outside the type table
  await rig.addPosting({ id: 14, boardId: 20, seniority: null, employmentType: null, workMode: null, salary: null });
}

const PUBLISHED = ['1', '2', '4', '5', '6', '7', '8', '13', '14'];
const HELD = ['3', '9'];

beforeEach(async () => {
  await rig.reset();
  await seedContract();
});

/**
 * The hash of every file of a generation, with the three files that carry `g` (the candidate manifest and the two sidecars) reduced to their `g`-free content: two builds of the same
 * cut then differ ONLY in the generation number and the paths and hashes that follow from it.
 */
const hashes = async (store: SnapshotStore, g: number): Promise<Record<string, string>> =>
  Object.fromEntries(
    Object.entries(await generationBytes(store, g)).map(([name, text]) => {
      if (name === CANDIDATE_MANIFEST) return [name, sha256Hex(text)];
      if (name === DETAILS_INDEX) return [name, sha256Hex(canonicalJson({ ...JSON.parse(text), g: 0 }))];
      if (name === POLICY_FILE) return [name, sha256Hex(canonicalJson({ ...JSON.parse(text), g: 0, details_index: null }))];
      return [name, sha256Hex(text)];
    }),
  );

describe('(i) every blob of a generation passes the strict schemas', () => {
  test('files, manifest pointers, hashes, details and the details index', async () => {
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    expect(report).toMatchObject({ g: 1, cutAt: AS_OF, activeLabel: LABEL, viewRows: 11, postings: 9, cards: 8, detailsWritten: 9, detailsReused: 0 });
    const source = await loadSource(store, 1); // hash-checked and parsed by the strict schemas
    expect(source.manifest.pointer.details_prefix).toBe('d/');
    expect(Object.keys(source.details).sort()).toEqual([...PUBLISHED].sort());
    expect((await store.list('g1/')).map((path) => path.slice(3))).toEqual(['companies.json', 'details-index.json', 'health.json', 'manifest.candidate.json', 'policy.json', 'receipts.json', 'results.json', 'tombstones.json']);
    expect(await store.has('manifest.json')).toBe(false); // the reader pointer is D14b's
    expect(await store.has(generationPath(1, 'manifest.json'))).toBe(false);
    for (const [path, file] of Object.entries(report.files)) expect(sha256Hex((await store.get(path)) as Uint8Array)).toBe(file.sha256);
    expect(Object.keys(report.files)).toHaveLength(8);
    for (const id of PUBLISHED) {
      const sha = (JSON.parse(new TextDecoder().decode((await store.get(generationPath(1, DETAILS_INDEX))) as Uint8Array)) as { members: [string, string][] }).members.find((member) => member[0] === id)?.[1] as string;
      expect(sha256Hex((await store.get(detailPath(id, sha))) as Uint8Array)).toBe(sha);
    }
    for (const schema of [[resultsBlobSchema, source.results], [receiptsSchema, source.receipts], [companyBlobSchema, source.companies], [tombstoneBlobSchema, source.tombstones], [healthRecordSchema, source.health]] as const) expect(schema[0].safeParse(schema[1]).success).toBe(true);
  });

  test('every file is canonical JSON: sorted keys, no whitespace, one trailing line feed', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    for (const [name, text] of Object.entries(await generationBytes(store, 1))) {
      expect(text.endsWith('}\n'), name).toBe(true);
      expect(text.trimEnd().includes('\n'), name).toBe(false);
      expect(canonicalJson(JSON.parse(text)), name).toBe(text);
    }
  });
});

describe('(ii) projection equality (C1): published + held out = the view at the cut', () => {
  test('the published ids are the view ids minus the counted held-out ids; the sum is the view; the cards are the distinct card ids of the published', async () => {
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const view = (await rig.rows(`SELECT posting_id::text AS id FROM visible_postings ORDER BY posting_id`)).map((row) => row.id as string);
    const source = await loadSource(store, 1);
    const publishedIds = source.results.rows.map((row) => row.id).sort((a, b) => Number(a) - Number(b));
    expect(view).toEqual(['1', '2', '3', '4', '5', '6', '7', '8', '9', '13', '14']);
    expect(publishedIds).toEqual(view.filter((id) => !HELD.includes(id)));
    expect(report.heldOut).toEqual({ noApplyUrl: 1, noLocation: 1, receiptAhead: 0, schema: 0, taxonomy: 0 });
    expect(report.postings + Object.values(report.heldOut).reduce((a, b) => a + b, 0)).toBe(report.viewRows);
    const sqlCards = (await rig.rows(`SELECT count(DISTINCT coalesce(cluster_key, 'u' || posting_id::text))::int AS n FROM visible_postings WHERE posting_id <> ALL($1::bigint[])`, [HELD]))[0]?.n;
    expect(report.cards).toBe(sqlCards);
    expect(report.cards).toBe(8);
    expect(source.results.facets.total).toBe(8);
  });

  test('with nothing held out the card count equals countCards (D9b), the reference semantics', async () => {
    await rig.session.query(`DELETE FROM postings WHERE id IN (3, 9)`);
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    expect(report.heldOut).toEqual({ noApplyUrl: 0, noLocation: 0, receiptAhead: 0, schema: 0, taxonomy: 0 });
    expect(report.cards).toBe(await countCards(rig.session as never));
    expect(report.postings).toBe(report.viewRows);
  });

  test('a posting that is not in the view is never published: stale board, pending, closed, edited', async () => {
    await rig.session.query(`UPDATE postings SET input_hash = repeat('f', 64) WHERE id = 6`); // edited since classified: hidden until reclassified
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const ids = (await loadSource(store, 1)).results.rows.map((row) => row.id);
    for (const hidden of ['6', '10', '11', '12']) expect(ids).not.toContain(hidden);
    expect(report.viewRows).toBe(10);
  });
});

describe('(iii) the web\'s own reader over the generated store', () => {
  test('getResults returns the SQL reference total and facet counts, unfiltered and for three filters', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    const source = await loadSource(store, 1);
    const now = AS_OF;
    const ask = (patch: Partial<ReturnType<typeof allRolesFilters>> = {}) => {
      const result = getResults({ filters: { ...allRolesFilters(), ...patch } }, { now, source });
      if (result.status !== 'ok') throw new Error(`${result.status}`);
      return result.data;
    };
    const sql = async (where: string): Promise<number> =>
      (await rig.rows(`SELECT count(DISTINCT coalesce(cluster_key, 'u' || posting_id::text))::int AS n FROM visible_postings WHERE posting_id <> ALL($1::bigint[]) AND ${where}`, [HELD]))[0]?.n as number;

    const all = ask();
    expect(all.rows).toHaveLength(8);
    expect(all.facets.total).toBe(await sql('true'));
    expect(all.facets.levels.find((option) => option.value === 'Senior')?.count).toBe(await sql(`seniority = 'senior'`));
    expect(all.facets.modes.find((option) => option.value === 'remote')?.count).toBe(await sql(`work_mode = 'remote'`));
    expect(all.facets.countries.find((option) => option.value === 'NL')?.count).toBe(await sql(`${AMSTERDAM} = ANY(city_ids)`));
    expect(all.facets.countries.find((option) => option.value === 'DE')?.count).toBe(await sql(`2950159 = ANY(city_ids)`));
    expect(all.facets.salary).toBe(await sql(`salary_min IS NOT NULL`));
    expect(all.facets.roles.find((option) => option.value === 'product')?.count).toBe(await sql(`role = 'product'`));
    expect(all.earliest_expires_at).toBe(agoOf(-MIN)); // board 11, 7 h 59 min old, expires first

    expect(ask({ levels: ['Senior'] }).facets.total).toBe(await sql(`seniority = 'senior'`));
    expect(ask({ modes: ['remote'] }).facets.total).toBe(await sql(`work_mode = 'remote'`));
    expect(ask({ countries: ['NL'] }).facets.total).toBe(await sql(`${AMSTERDAM} = ANY(city_ids)`));
    expect(ask({ levels: ['Senior'], countries: ['DE'] }).facets.total).toBe(await sql(`seniority = 'senior' AND 2950159 = ANY(city_ids)`));
  });

  test('the reader reads a job, resolves a click-out by location index and never sees apply_url in a list', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    const source = await loadSource(store, 1);
    const job = getJob('2', { now: AS_OF, source });
    expect(job).toMatchObject({ status: 'ok', data: { job: { id: '2', locations: [{ city: 'London' }, { city: 'Berlin' }] }, company: { name: 'Company 1', country_name: 'Germany' } } });
    const out0 = resolveOut('2', 0, { now: AS_OF, source });
    const out1 = resolveOut('2', 1, { now: AS_OF, source });
    expect(out0).toMatchObject({ status: 'ok', data: { url: 'https://boards.example.com/c10/jobs/2/apply', location_index: 0, company: 'Company 1', field: 'design' } });
    expect(out1).toMatchObject({ status: 'ok', data: { location_index: 1 } });
    expect(resolveOut('2', 2, { now: AS_OF, source }).status).toBe('notFound');
    expect(resolveOut('1', 0, { now: AS_OF, source })).toMatchObject({ status: 'ok', data: { url: 'https://boards.example.com/acme/jobs/1?gh_jid=77&utm_source=x' } });
    // the closed posting is a tombstone with its similar roles, the held-out one is unknown
    expect(getJob('11', { now: AS_OF, source })).toMatchObject({ status: 'closed', tombstone: { id: '11', similar_ids: ['1', '2', '4', '5', '13'] } });
    expect(getJob('3', { now: AS_OF, source }).status).toBe('notFound');
  });
});

describe('(iv) determinism and (v) immutable reuse', () => {
  test('two builds of the same cut give byte-identical files; only the candidate manifest (g, paths) differs', async () => {
    const store = createMemoryStore();
    const first = await rig.build({}, store);
    const second = await rig.build({}, store);
    expect([first.g, second.g]).toEqual([1, 2]);
    const a = await hashes(store, 1);
    const b = await hashes(store, 2);
    const differing = Object.keys(a).filter((name) => a[name] !== b[name]);
    expect(differing).toEqual([CANDIDATE_MANIFEST]);
    const ma = JSON.parse((await generationBytes(store, 1))[CANDIDATE_MANIFEST] as string);
    const mb = JSON.parse((await generationBytes(store, 2))[CANDIDATE_MANIFEST] as string);
    expect(mb.pointer.results.sha256).toBe(ma.pointer.results.sha256);
    expect(mb.pointer.results.path).toBe('g2/results.json');
    expect({ ...mb, generation: 1, pointer: { ...mb.pointer, results: ma.pointer.results, receipts: ma.pointer.receipts, companies: ma.pointer.companies, tombstones: ma.pointer.tombstones, health: ma.pointer.health } }).toEqual(ma);
    expect(second).toMatchObject({ detailsWritten: 0, detailsReused: 9, previousGeneration: 1 });
    expect(second.writes).toBe(8); // the eight generation files; not one detail blob
  });

  test('the same data in a fresh store gives the same bytes (the store holds no hidden state)', async () => {
    const one = createMemoryStore();
    const two = createMemoryStore();
    await rig.build({}, one);
    await rig.build({}, two);
    const a = await hashes(one, 1);
    const b = await hashes(two, 2);
    delete a[CANDIDATE_MANIFEST];
    delete b[CANDIDATE_MANIFEST];
    expect(a).toEqual(b);
    expect(await one.list('d/')).toEqual(await two.list('d/'));
  });

  test('a renewed receipt (a board\'s last healthy fetch moved) changes receipts.json only: no detail blob is written, results and companies keep their bytes', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    await rig.session.query(`UPDATE boards SET last_healthy_fetch_at = last_healthy_fetch_at + interval '30 minutes' WHERE id = 10`);
    const renewed = await rig.build({}, store);
    expect(renewed).toMatchObject({ detailsWritten: 0, detailsReused: 9, postings: 9 });
    const a = await hashes(store, 1);
    const b = await hashes(store, 2);
    const differing = Object.keys(a).filter((name) => a[name] !== b[name]).sort();
    expect(differing).toEqual([CANDIDATE_MANIFEST, 'receipts.json']);
    const receipts = (await loadSource(store, 2)).receipts;
    expect(receipts.boards['10']).toEqual({ verified_at: agoOf(HOUR - 30 * MIN), expires_at: agoOf(HOUR - 30 * MIN - RECEIPT_TTL_MS) });
  });

  test('a changed fact writes a NEW content hash for that posting only and leaves the old blob untouched', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    const before = await store.list('d/1/');
    expect(before).toHaveLength(1);
    const oldBytes = (await store.get(before[0] as string)) as Uint8Array;
    await rig.session.query(`UPDATE classifications SET seniority = 'staff' WHERE posting_id = 1`);
    const report = await rig.build({}, store);
    expect(report).toMatchObject({ detailsWritten: 1, detailsReused: 8 });
    const after = await store.list('d/1/');
    expect(after).toHaveLength(2);
    expect(after).toContain(before[0]);
    expect(Buffer.from((await store.get(before[0] as string)) as Uint8Array).equals(Buffer.from(oldBytes))).toBe(true);
    expect((await loadSource(store, 2)).results.rows.find((row) => row.id === '1')?.level).toBe('Staff');
    expect((await loadSource(store, 1)).results.rows.find((row) => row.id === '1')?.level).toBe('Senior'); // the earlier generation still reads its own blobs
    expect(await store.list('d/2/')).toHaveLength(1);
  });
});

describe('(vi) expiry', () => {
  test('7 h 59 min since the last healthy fetch is in the snapshot with expires_at 8 h after verified_at; 9 h is not; at exactly 8 h it leaves', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    const source = await loadSource(store, 1);
    expect(source.results.rows.map((row) => row.id)).toContain('8');
    expect(source.results.rows.map((row) => row.id)).not.toContain('10');
    const board = source.receipts.boards['11'];
    expect(board).toEqual({ verified_at: agoOf(8 * HOUR - MIN), expires_at: agoOf(-MIN) });
    expect(Date.parse(board!.expires_at) - Date.parse(board!.verified_at)).toBe(RECEIPT_TTL_MS);
    // the stale board still has its receipt (expired), so a company can read "unreachable" with a time, not "not stated"
    expect(source.receipts.boards['12']).toEqual({ verified_at: agoOf(9 * HOUR), expires_at: agoOf(HOUR) });

    await rig.setClock(new Date(Date.parse(AS_OF) + MIN).toISOString()); // board 11 is now exactly 8 h old: the view's rule is strictly younger
    const later = await rig.build({}, store);
    expect((await loadSource(store, later.g)).results.rows.map((row) => row.id)).not.toContain('8');
    expect(later.viewRows).toBe(10);
  });

  test('the earliest expiry the reader derives is the minimum over every active member, including those only facets count', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    const source = await loadSource(store, 1);
    const result = getResults({ filters: { ...allRolesFilters(), levels: ['Staff'] } }, { now: AS_OF, source });
    if (result.status !== 'ok') throw new Error('not ok');
    expect(result.data.rows).toHaveLength(1);
    expect(result.data.earliest_expires_at).toBe(agoOf(-MIN)); // board 11 (7 h 59 min old) holds an active member that the filter excludes
  });
});

describe('(vii) the policy fence (C6)', () => {
  /** A store that runs `act` once, right after the first write that `trigger` selects. */
  const moving = (store: SnapshotStore, trigger: 'detail' | 'file', act: () => Promise<unknown>): SnapshotStore => {
    let moved = false;
    const fire = async (): Promise<void> => {
      if (!moved) {
        moved = true;
        await act();
      }
    };
    return {
      ...store,
      async put(path, bytes) {
        await store.put(path, bytes);
        if (trigger === 'file') await fire();
      },
      async putIfAbsent(path, bytes) {
        const created = await store.putIfAbsent(path, bytes);
        if (trigger === 'detail') await fire();
        return created;
      },
    };
  };
  const switchOffSalary = () => setFieldPolicy(rig.session as never, { field: 'salary', enabled: false });

  test('a pointer that moves while the rows are read fails with policy_moved, and nothing of the generation is written', async () => {
    const store = createMemoryStore();
    await expect(rig.build({}, moving(store, 'detail', switchOffSalary))).rejects.toMatchObject({ name: 'SnapshotError', code: 'policy_moved' });
    expect(await store.list('g')).toEqual([]);
    expect((await store.list('d/')).length).toBeGreaterThan(0); // content-addressed blobs are harmless, never referenced
    // the next build sees the new policy and succeeds
    const report = await rig.build({}, store);
    expect(report.dropped['policyOff.salary']).toBe(8); // the eight published postings that carry a pay
  });

  test('D14a-2: a supported setFieldPolicy during the first generation-file write leaves NO candidate manifest (the fence is the last step before it)', async () => {
    const store = createMemoryStore();
    await expect(rig.build({}, moving(store, 'file', switchOffSalary))).rejects.toMatchObject({ name: 'SnapshotError', code: 'policy_moved', details: { stage: 'staged' } });
    expect(await store.has(generationPath(1, CANDIDATE_MANIFEST))).toBe(false);
    expect((await store.list('g1/')).map((path) => path.slice(3))).toEqual(['companies.json', 'details-index.json', 'health.json', 'policy.json', 'receipts.json', 'results.json', 'tombstones.json']); // staged, unreferenced
    // a generation without a candidate is nothing: the next build starts from no previous generation
    const retry = await rig.build({}, store);
    expect(retry).toMatchObject({ g: 2, previousGeneration: null });
    const source = await loadSource(store, 2);
    expect(source.results.rows.every((row) => row.salary === null && row.salary_text === null)).toBe(true);
    expect(Object.values(source.details).every((detail) => detail.salary === null)).toBe(true);
  });

  test('D14a-2: the same change BEFORE the cut builds with the field null; the policy identity of the cut is in the report and in the sidecar', async () => {
    await switchOffSalary();
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const source = await loadSource(store, 1);
    expect(source.results.rows.every((row) => row.salary === null)).toBe(true);
    const pointer = (await rig.rows(`SELECT version, field_policy, to_char(activated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS activated_at FROM active_policy_version`))[0] as { version: string; field_policy: Record<string, unknown>; activated_at: string };
    const policy = JSON.parse(new TextDecoder().decode((await store.get(generationPath(1, POLICY_FILE))) as Uint8Array));
    expect(policy).toEqual({
      version: 1,
      g: 1,
      cut_at: AS_OF,
      active_label: LABEL,
      activated_at: pointer.activated_at, // microsecond text in UTC, whatever the session time zone
      last_activation_at: null,
      field_policy_digest: sha256Hex(canonicalJson({ salary: false })),
      details_index: { path: 'g1/details-index.json', sha256: report.files['g1/details-index.json']?.sha256 },
    });
    expect(report.policy).toEqual({ activeLabel: LABEL, activatedAt: pointer.activated_at, lastActivationAt: null, fieldPolicyDigest: policy.field_policy_digest });
    expect(pointer.activated_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/);
  });

  test('a moved label is a moved policy too, at both fences', async () => {
    for (const trigger of ['detail', 'file'] as const) {
      await rig.setActive(LABEL);
      const store = createMemoryStore();
      await expect(rig.build({}, moving(store, trigger, () => rig.session.query(`UPDATE active_policy_version SET version = 'rules-snap-2', activated_at = clock_timestamp()`)))).rejects.toMatchObject({ code: 'policy_moved' });
      expect(await store.list('g1/').then((paths) => paths.some((path) => path.endsWith(CANDIDATE_MANIFEST)))).toBe(false);
    }
  });

  test('a field switched off by field_policy is null in every blob; the active label is in the report', async () => {
    await rig.setActive(LABEL, { salary: false, seniority: false, work_mode: false });
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const source = await loadSource(store, 1);
    expect(report.activeLabel).toBe(LABEL);
    for (const row of source.results.rows) expect([row.salary, row.salary_text, row.level, row.work_mode]).toEqual([null, null, null, null]);
    for (const detail of Object.values(source.details)) expect([detail.salary, detail.level, detail.work_mode]).toEqual([null, null, null]);
    expect(source.results.facets.salary).toBe(0);
    expect(source.results.facets.levels.map((option) => option.value)).toEqual(['Not stated']);
    expect(report.dropped).toMatchObject({ 'policyOff.salary': 8, 'policyOff.seniority': 8, 'policyOff.work_mode': 8 });
  });

  test('the bootstrap pointer is refused and nothing is written', async () => {
    await rig.session.query(`UPDATE active_policy_version SET version = '0'`);
    const store = createMemoryStore();
    await expect(rig.build({}, store)).rejects.toMatchObject({ code: 'no_active_policy' });
    expect(await store.list('')).toEqual([]);
  });
});

describe('(viii) held out, dropped and mapped counts match the hand-built cases', () => {
  test('every count of the dataset', async () => {
    const report = await rig.build();
    expect(report.heldOut).toEqual({ noApplyUrl: 1, noLocation: 1, receiptAhead: 0, schema: 0, taxonomy: 0 });
    expect(report.dropped).toMatchObject({ salaryMaxOnly: 1, knownIdsOverCap: 0, knownIdsUnresolved: 0, tombstonesOverCap: 0 });
    expect(report.mapped).toEqual({ remoteFromUnmapped: { eu: 1 }, applyUrlCanonicalised: 0, applyFallbackToUrl: 0, countryOnly: 1 });
    expect(report.unknownCounts).toMatchObject({ 'employment.temp': 1, 'health.schema_errors': 3, 'health.stale_removals': 3, 'health.recovery_signal': 3 });
    expect(report.perSource).toEqual({ ashby: { view: 3, published: 3 }, greenhouse: { view: 7, published: 5 }, lever: { view: 1, published: 1 } });
    expect(report.tombstones).toBe(1);
    expect(report.knownIds).toBe(0);
  });

  test('the published facts of the hand-built postings', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    const rows = Object.fromEntries((await loadSource(store, 1)).results.rows.map((row) => [row.id, row]));
    expect(rows['4']).toMatchObject({ salary: null, salary_text: null });
    expect(rows['5']).toMatchObject({ work_mode: 'remote', remote_from: null });
    expect(rows['13']).toMatchObject({ employment: null });
    expect(rows['14']).toMatchObject({ level: null, work_mode: null, salary: null, employment: null });
    expect(rows['7']).toMatchObject({ locations: [], place_countries: ['DE'], work_mode: 'hybrid' });
    expect(rows['6']).toMatchObject({ level: 'Staff', employment: 'Contract', salary_text: '$150k–180k / year', locations: [{ city: 'New York City', country: 'US', region: 'North America' }], source: 'Ashby' });
    expect(rows['2']?.locations?.map((location) => location.city)).toEqual(['London', 'Berlin']);
    expect(rows['1']?.card_id).toBe('c1');
    expect(rows['2']?.card_id).toBe('c1');
  });
});

describe('(ix) no secret and no URL query leave the details', () => {
  test('the report and the results blob carry no URL, no title and no id; apply_url is only in detail blobs', async () => {
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const text = JSON.stringify(report);
    expect(text).not.toMatch(/https?:|ftp:|apply_url|utm_source|gh_jid|Senior Product Designer|Company \d|boards\.example|\?/i);
    const files = await generationBytes(store, 1);
    for (const [name, content] of Object.entries(files)) {
      if (name === DETAILS_INDEX) continue;
      expect(content, name).not.toMatch(/apply_url|utm_source|gh_jid/);
    }
    expect(files['results.json']).not.toMatch(/https:\/\/boards\.example|loc_key/);
    const detail = new TextDecoder().decode((await store.get((await store.list('d/1/'))[0] as string)) as Uint8Array);
    expect(detail).toContain('"apply_url":"https://boards.example.com/acme/jobs/1?gh_jid=77&utm_source=x"');
    for (const path of await store.list('')) expect(path, path).toMatch(/^(g\d+\/[a-z.-]+\.json|d\/\d+\/[0-9a-f]{64}\.json)$/);
  });

  test('a posting whose apply link only needs its canonical form is published with the canonical link, and the fallback to the page is counted', async () => {
    await rig.addPosting({ id: 50, boardId: 10, applyUrl: 'https://Boards.Example.com/Acme/jobs/50' });
    await rig.addPosting({ id: 51, boardId: 10, applyUrl: 'http://insecure.example/51', url: 'https://boards.example.com/acme/jobs/51' });
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const source = await loadSource(store, 1);
    expect(source.details['50']?.apply_url).toBe('https://boards.example.com/Acme/jobs/50');
    expect(source.details['51']?.apply_url).toBe('https://boards.example.com/acme/jobs/51');
    expect(report.mapped).toMatchObject({ applyUrlCanonicalised: 1, applyFallbackToUrl: 1 });
    for (const detail of Object.values(source.details)) expect(createDetailBlobSchema().safeParse(detail).success).toBe(true);
  });
});

describe('(x) a store that fails', () => {
  const failing = (inner: SnapshotStore, when: (path: string, nth: number) => boolean): SnapshotStore & { puts: string[] } => {
    const puts: string[] = [];
    return {
      puts,
      has: (path) => inner.has(path),
      get: (path) => inner.get(path),
      list: (prefix) => inner.list(prefix),
      async put(path, bytes) {
        if (when(path, puts.length + 1)) throw new Error('disk full');
        puts.push(path);
        await inner.put(path, bytes);
      },
      async putIfAbsent(path, bytes) {
        if (when(path, puts.length + 1)) throw new Error('disk full');
        puts.push(path);
        return inner.putIfAbsent(path, bytes);
      },
    };
  };

  test('a failure in the middle of the details leaves no generation file; what was written is not counted; the retry completes and reuses it', async () => {
    const store = createMemoryStore();
    await expect(rig.build({}, failing(store, (_path, nth) => nth === 4))).rejects.toMatchObject({ name: 'SnapshotError', code: 'store_failed' });
    expect(await store.list('g')).toEqual([]);
    expect(await store.list('d/')).toHaveLength(3);
    const retry = await rig.build({}, store);
    expect(retry).toMatchObject({ g: 2, detailsReused: 3, detailsWritten: 6, postings: 9 });
    await loadSource(store, 2);
  });

  test('a failure while the generation files are written leaves no candidate manifest (it is the last write), and the retry completes', async () => {
    const store = createMemoryStore();
    await expect(rig.build({}, failing(store, (path) => path.endsWith('health.json')))).rejects.toMatchObject({ code: 'store_failed' });
    expect(await store.has(generationPath(1, CANDIDATE_MANIFEST))).toBe(false);
    expect((await store.list('g1/')).map((path) => path.slice(3))).toEqual(['companies.json', 'receipts.json', 'results.json', 'tombstones.json']);
    const retry = await rig.build({}, store);
    expect(retry).toMatchObject({ g: 2, detailsWritten: 0, detailsReused: 9 });
    await loadSource(store, 2);
  });

  test('a half-finished earlier generation (files, no candidate manifest) is never taken for the previous generation', async () => {
    const store = createMemoryStore();
    await rig.build({}, store); // g1 complete
    await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 1`, [agoOf(HOUR)]);
    await expect(rig.build({}, failing(store, (path) => path.endsWith(CANDIDATE_MANIFEST)))).rejects.toMatchObject({ code: 'store_failed' }); // g2: no candidate
    const report = await rig.build({}, store); // g3
    expect(report.previousGeneration).toBe(1);
    expect((await loadSource(store, 3)).manifest.known_ids.map((entry) => [entry.id, entry.state])).toEqual([['1', 'closed']]);
  });

  test('the database connection is released after every outcome', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    await expect(rig.build({}, failing(store, (path) => path.endsWith('results.json')))).rejects.toBeInstanceOf(SnapshotError);
    await expect(rig.build({}, store)).resolves.toBeDefined();
    expect(rig.pool.waitingCount).toBe(0);
    expect(rig.pool.idleCount).toBe(rig.pool.totalCount);
  });
});

describe('tombstones and the known-ID index across generations (4h)', () => {
  test('a posting that closes becomes a tombstone and a closed known id; one that goes stale is unavailable; a reopened one leaves both; ids carry for 7 days', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 2`, [agoOf(10 * MIN)]);
    await rig.session.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 20`, [agoOf(9 * HOUR)]); // board 20 goes stale: its members leave the view
    const second = await rig.build({}, store);
    const source = await loadSource(store, second.g);
    expect(second.postings).toBe(5);
    expect(source.manifest.known_ids).toEqual([
      { id: '2', state: 'closed', left_at: agoOf(10 * MIN), closed_at: agoOf(10 * MIN), last_checked_at: null },
      { id: '6', state: 'unavailable', left_at: AS_OF, closed_at: null, last_checked_at: agoOf(9 * HOUR) },
      { id: '7', state: 'unavailable', left_at: AS_OF, closed_at: null, last_checked_at: agoOf(9 * HOUR) },
      { id: '14', state: 'unavailable', left_at: AS_OF, closed_at: null, last_checked_at: agoOf(9 * HOUR) },
    ].sort((a, b) => (a.left_at < b.left_at ? -1 : a.left_at > b.left_at ? 1 : Number(a.id) - Number(b.id))));
    expect(source.tombstones.entries.map((entry) => entry.id).sort()).toEqual(['11', '2']);
    expect(getJob('2', { now: AS_OF, source }).status).toBe('closed');
    expect(getJob('6', { now: AS_OF, source })).toMatchObject({ status: 'unavailable', reason: 'known_unavailable' });

    // ids carry into the next generation while they are younger than 7 days, and a reopened one leaves the index and the tombstones
    await rig.session.query(`UPDATE postings SET lifecycle = 'open', closed_at = NULL WHERE id = 2`);
    const third = await rig.build({}, store);
    const next = await loadSource(store, third.g);
    expect(next.manifest.known_ids.map((entry) => entry.id).sort()).toEqual(['14', '6', '7']);
    expect(next.manifest.known_ids.find((entry) => entry.id === '6')?.left_at).toBe(AS_OF); // keeps the instant it first left
    expect(next.tombstones.entries.map((entry) => entry.id)).toEqual(['11']);
    expect(next.results.rows.map((row) => row.id)).toContain('2');
    await rig.setClock(new Date(Date.parse(AS_OF) + 8 * 24 * HOUR).toISOString());
    await rig.session.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id IN (10, 11, 12, 20)`, [new Date(Date.parse(AS_OF) + 8 * 24 * HOUR - HOUR).toISOString()]);
    const fourth = await rig.build({}, store);
    expect((await loadSource(store, fourth.g)).manifest.known_ids.map((entry) => entry.id)).toEqual([]); // past 7 days
  });
});

describe('D14a-1: a receipt AHEAD of the cut is not verified (W11): the writer applies the reader\'s skew rule', () => {
  const ahead = async (ms: number) => rig.session.query(`UPDATE boards SET last_healthy_fetch_at = $1 WHERE id = 11`, [new Date(Date.parse(AS_OF) + ms).toISOString()]);
  const SKEW = 5 * MIN;

  test('at +4:59 and exactly +5:00 the board\'s posting is published (age 0); at +5:01 it is held out, counted, and absent from rows, facets and the earliest expiry', async () => {
    for (const [offset, published] of [[SKEW - 1000, true], [SKEW, true], [SKEW + 1000, false]] as const) {
      await rig.reset();
      await seedContract();
      await ahead(offset);
      const store = createMemoryStore();
      const report = await rig.build({}, store);
      const source = await loadSource(store, 1);
      expect(source.results.rows.map((row) => row.id).includes('8'), `+${offset} ms`).toBe(published);
      expect(report.heldOut.receiptAhead).toBe(published ? 0 : 1);
      expect(report.postings + Object.values(report.heldOut).reduce((a, b) => a + b, 0)).toBe(report.viewRows);
      const web = getResults({ filters: allRolesFilters() }, { now: AS_OF, source });
      if (web.status !== 'ok') throw new Error(web.status);
      expect(web.data.facets.total).toBe(published ? 8 : 7); // posting 8 is its own card
      expect(web.data.facets.sources.find((option) => option.value === 'Lever')?.count ?? 0).toBe(published ? 1 : 0);
      // a receipt that is ahead of the cut expires LATER than the others, so it can never be the earliest; the earliest is board 10's, whatever happens to board 11
      expect(web.data.earliest_expires_at).toBe(agoOf(-7 * HOUR));
    }
  });

  test('every facet is computed from the rows that are published: the writer and the reader agree on the cards of the verified set', async () => {
    await ahead(SKEW + MIN);
    const store = createMemoryStore();
    await rig.build({}, store);
    const source = await loadSource(store, 1);
    const web = getResults({ filters: allRolesFilters() }, { now: AS_OF, source });
    if (web.status !== 'ok') throw new Error(web.status);
    const verified = (await rig.rows(`SELECT count(DISTINCT coalesce(cluster_key, 'u' || posting_id::text))::int AS n FROM visible_postings WHERE posting_id <> ALL($1::bigint[]) AND verified_at <= $2::timestamptz + interval '5 minutes'`, [HELD, AS_OF]))[0]?.n;
    expect(web.data.rows).toHaveLength(verified as number);
    expect(source.results.facets.total).toBe(verified);
    expect(web.data.facets.total).toBe(verified);
    expect(source.results.rows.map((row) => row.id)).not.toContain('8');
  });
});

describe('D14a-3: a tombstone does not depend on the active label, and one TTL rule decides every closure', () => {
  /** Activates a next label the way D10c does: its classifications cover the NON-closed postings only. */
  async function activateNextLabel(): Promise<void> {
    await rig.session.query(
      `INSERT INTO classifications (posting_id, version, input_hash, status, role_family, role, role_confidence, seniority, employment_type, work_mode, remote_regions, remote_countries, countries, city_ids, salary_min, salary_max, salary_currency, salary_period, field_meta)
       SELECT c.posting_id, 'rules-snap-2', c.input_hash, c.status, c.role_family, c.role, c.role_confidence, c.seniority, c.employment_type, c.work_mode, c.remote_regions, c.remote_countries, c.countries, c.city_ids, c.salary_min, c.salary_max, c.salary_currency, c.salary_period, c.field_meta
       FROM classifications c JOIN postings p ON p.id = c.posting_id WHERE c.version = $1 AND p.lifecycle <> 'closed'`,
      [LABEL],
    );
    await rig.setActive('rules-snap-2');
  }

  test('close a published posting, activate the next label, build: the tombstone, the closed known id and the 410 data survive; so does the tombstone of a posting the first label classified', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    expect((await loadSource(store, 1)).tombstones.entries.map((entry) => entry.id)).toEqual(['11']);
    await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 1`, [agoOf(10 * MIN)]);
    await activateNextLabel();
    expect((await rig.rows(`SELECT count(*)::int AS n FROM classifications WHERE version = 'rules-snap-2' AND posting_id IN (1, 11)`))[0]?.n).toBe(0); // the new label does not classify the closed ones
    const report = await rig.build({}, store);
    expect(report).toMatchObject({ activeLabel: 'rules-snap-2', previousGeneration: 1 });
    const source = await loadSource(store, report.g);
    expect(source.tombstones.entries.map((entry) => [entry.id, entry.title, entry.company]).sort()).toEqual([['1', 'Senior Product Designer 1', 'Company 1'], ['11', 'Senior Product Designer 11', 'Company 1']]);
    expect(source.tombstones.entries.find((entry) => entry.id === '1')?.similar_ids).toEqual(['2', '4', '5', '13']); // the role was carried from the previous index
    expect(source.manifest.known_ids.find((entry) => entry.id === '1')).toMatchObject({ state: 'closed', closed_at: agoOf(10 * MIN) });
    expect(getJob('1', { now: AS_OF, source })).toMatchObject({ status: 'closed', tombstone: { id: '1' } });
    expect(getJob('11', { now: AS_OF, source }).status).toBe('closed');
    expect(resolveOut('1', 0, { now: AS_OF, source }).status).toBe('closed');
    // and it keeps surviving the next label-free generation: the ids are carried in the index
    const third = await rig.build({}, store);
    expect((await loadSource(store, third.g)).tombstones.entries.map((entry) => entry.id).sort()).toEqual(['1', '11']);
  });

  test('exactly 7 days, 7 days minus 1 s and 7 days plus 1 s: the known id and the tombstone appear and disappear together (inclusive at 7 days)', async () => {
    const week = 7 * 24 * HOUR;
    for (const [offset, inside] of [[week - 1000, true], [week, true], [week + 1, false], [week + 1000, false]] as const) {
      await rig.reset();
      await seedContract();
      const store = createMemoryStore();
      await rig.build({}, store);
      await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = 1`, [agoOf(offset)]);
      await activateNextLabel();
      const report = await rig.build({}, store);
      const source = await loadSource(store, report.g);
      const tombstone = source.tombstones.entries.some((entry) => entry.id === '1');
      const known = source.manifest.known_ids.some((entry) => entry.id === '1');
      expect([tombstone, known], `closed ${offset} ms ago`).toEqual([inside, inside]);
      expect(getJob('1', { now: AS_OF, source }).status, `closed ${offset} ms ago`).toBe(inside ? 'closed' : 'notFound');
    }
  });

  test('the cap is the SQL LIMIT of group (b): the previously published ones come first and are never cut, the rest fills what is left and the overflow is counted', async () => {
    const store = createMemoryStore();
    await rig.build({}, store); // g1 publishes 1, 2, 4, 5, 6, 8, 13, 14
    for (const id of [1, 2, 4]) await rig.session.query(`UPDATE postings SET lifecycle = 'closed', closed_at = $1, desc_excerpt = NULL WHERE id = $2`, [agoOf(id * MIN), id]);
    for (let id = 100; id < 104; id += 1) await rig.addPosting({ id, boardId: 10, lifecycle: 'closed', closedAt: agoOf((id - 99) * HOUR) }); // eligible under the label, never published
    const report = await rig.build({ options: { tombstonesMax: 5 } }, store);
    const source = await loadSource(store, report.g);
    // group (a): 1, 2, 4; group (b) has 11 and 100 to 103 (five eligible) and room for two: the newest closures, 100 (1 h ago) and 11 (2 h ago)
    expect(source.tombstones.entries.map((entry) => entry.id).sort((a, b) => Number(a) - Number(b))).toEqual(['1', '2', '4', '11', '100']);
    expect(report.dropped.tombstonesOverCap).toBe(3);
    // with a cap below group (a) nothing of group (a) is cut: the five carried tombstones stay (g2 carried them in its index), the overflow is the three left over
    const tiny = await rig.build({ options: { tombstonesMax: 1 } }, store);
    expect((await loadSource(store, tiny.g)).tombstones.entries.map((entry) => entry.id).sort((a, b) => Number(a) - Number(b))).toEqual(['1', '2', '4', '11', '100']);
    expect(tiny.dropped.tombstonesOverCap).toBe(3);
  });
});

describe('D14a-4: the previous generation is read from a verified compact index, never from its results', () => {
  const decode = (bytes: Uint8Array | null) => new TextDecoder().decode(bytes as Uint8Array);
  const encode = (text: string) => new TextEncoder().encode(text);

  test('the previous results.json is never needed: a store without it still has a previous generation', async () => {
    const store = createMemoryStore();
    const first = await rig.build({}, store);
    const copy = createMemoryStore();
    for (const path of await store.list('')) if (path !== `g${first.g}/results.json`) await copy.put(path, (await store.get(path)) as Uint8Array);
    const second = await rig.build({}, copy);
    expect(second).toMatchObject({ previousGeneration: first.g, detailsWritten: 0, detailsReused: 9 });
    expect(second.unknownCounts['previous.unreadable']).toBeUndefined();
  });

  test('an unreadable newest generation is skipped, not a stop: the walk goes back to the newest earlier one whose candidate AND index verify', async () => {
    const store = createMemoryStore();
    await rig.build({}, store); // g1
    await rig.build({}, store); // g2
    await rig.build({}, store); // g3
    // g3: the index bytes no longer hash to what the sidecar says; g2: its sidecar is missing
    await store.put('g3/details-index.json', encode(decode(await store.get('g3/details-index.json')).replace('"version":1', '"version":1 ')));
    const broken = await rig.build({}, store); // g4
    expect(broken.previousGeneration).toBe(2);
    expect(broken.unknownCounts['previous.unreadable']).toBe(1);
    const copy = createMemoryStore();
    for (const path of await store.list('')) if (!path.startsWith('g2/policy') && !path.startsWith('g4/')) await copy.put(path, (await store.get(path)) as Uint8Array);
    const walked = await rig.build({}, copy); // g5 here: g3 has a bad index, g2 has no sidecar, g1 is whole
    expect(walked.previousGeneration).toBe(1);
    expect(walked.unknownCounts['previous.unreadable']).toBe(2);
  });

  test('a previous index that is valid JSON but not the strict schema is unreadable', async () => {
    const store = createMemoryStore();
    await rig.build({}, store);
    const sidecar = JSON.parse(decode(await store.get('g1/policy.json')));
    const garbage = encode('{"version":1,"g":1,"cut_at":"2026-12-24T12:00:00.000Z","members":[["1","nothex","1","product"]],"departed":[]}\n');
    await store.put('g1/details-index.json', garbage);
    await store.put('g1/policy.json', encode(JSON.stringify({ ...sidecar, details_index: { path: 'g1/details-index.json', sha256: sha256Hex(garbage) } })));
    const second = await rig.build({}, store);
    expect(second.previousGeneration).toBeNull();
    expect(second.unknownCounts['previous.unreadable']).toBe(1);
  });
});

// Row D14c (J144 O1): a REMOTE posting with no resolvable city is published with `locations: []`; the same posting with any other work mode, or none, stays held out as `noLocation`.
describe('D14c: remote postings with no resolvable city are published, any other no-city posting is held out', () => {
  const REMOTE_NO_CITY = ['21', '22', '23', '24'];
  async function seedRemote(): Promise<void> {
    await rig.reset();
    await rig.addCompany(1, { industry: 'Software & SaaS', country: 'DE' });
    await rig.addBoard(10, 1);
    await rig.setActive(LABEL);
    const noCity = { boardId: 10, cityIds: null, countries: null } as const;
    await rig.addPosting({ id: 21, ...noCity, workMode: 'remote', remoteRegions: ['worldwide'] }); // Anywhere
    await rig.addPosting({ id: 22, ...noCity, workMode: 'remote', remoteCountries: ['PT'] }); // one country: its name
    await rig.addPosting({ id: 23, ...noCity, workMode: 'remote', remoteCountries: ['PT', 'FR'], remoteRegions: ['europe'] }); // several: remote_from null, both in the catalog
    await rig.addPosting({ id: 24, ...noCity, workMode: 'remote' }); // nothing stated: "Not stated", never invented
    await rig.addPosting({ id: 25, boardId: 10, cityIds: [AMSTERDAM], countries: ['NL'], workMode: 'remote', remoteCountries: ['PT'] }); // cities and remote countries together
    await rig.addPosting({ id: 26, ...noCity, workMode: 'onsite' }); // held
    await rig.addPosting({ id: 27, ...noCity, workMode: 'hybrid', remoteCountries: ['DE'] }); // held
    await rig.addPosting({ id: 28, ...noCity, workMode: null }); // held: no work mode
    await rig.addPosting({ id: 29, ...noCity, workMode: 'remote', applyUrl: 'http://x.example/a', url: 'ftp://x.example/b' }); // remote, but no valid link: held as noApplyUrl
  }

  test('published and held out, with the counts that mean what they now say', async () => {
    await seedRemote();
    const store = createMemoryStore();
    const report = await rig.build({}, store);
    const source = await loadSource(store, report.g); // every blob through the strict schemas
    expect(report.viewRows).toBe(9);
    expect(source.results.rows.map((row) => row.id).sort()).toEqual(['21', '22', '23', '24', '25']);
    expect(report.heldOut).toEqual({ noApplyUrl: 1, noLocation: 3, receiptAhead: 0, schema: 0, taxonomy: 0 });
    expect(report.postings + Object.values(report.heldOut).reduce((a, b) => a + b, 0)).toBe(report.viewRows);
    for (const id of REMOTE_NO_CITY) {
      const row = source.results.rows.find((item) => item.id === id);
      const detail = source.details[id];
      expect(row, id).toMatchObject({ work_mode: 'remote', locations: [] });
      expect(detail, id).toMatchObject({ work_mode: 'remote', locations: [], apply_url: `https://boards.example.com/c10/jobs/${id}/apply` });
    }
    const by = (id: string) => source.results.rows.find((row) => row.id === id);
    expect([by('21')?.remote_from, by('22')?.remote_from, by('23')?.remote_from, by('24')?.remote_from]).toEqual(['Anywhere', 'Portugal', null, null]);
    expect([by('21')?.remote_countries, by('22')?.remote_countries, by('23')?.remote_countries, by('24')?.remote_countries]).toEqual([[], ['PT'], ['FR', 'PT'], []]);
    expect(by('25')).toMatchObject({ locations: [{ city: 'Amsterdam', country: 'NL' }], remote_countries: ['PT'] });
    expect(JSON.stringify(report)).not.toMatch(/https?:/);
  });

  test('the web reader: the facets (country catalog included), the card, the job page and the click-out of a posting with no city', async () => {
    await seedRemote();
    const store = createMemoryStore();
    await rig.build({}, store);
    const source = await loadSource(store, 1);
    const result = getResults({ filters: allRolesFilters() }, { now: AS_OF, source });
    if (result.status !== 'ok') throw new Error(result.status);
    const countries = Object.fromEntries(result.data.facets.countries.map((option) => [option.value, option.count]));
    // PT is only a remote country of 22, 23 and 25 (3 cards), FR only of 23; NL is the one city; DE is only on a held-out posting, so it is not an option
    expect(countries).toEqual({ FR: 1, NL: 1, PT: 3 });
    expect(result.data.facets.modes.find((option) => option.value === 'remote')?.count).toBe(5);
    expect(result.data.facets.remoteFrom.map((option) => `${option.value}:${option.count}`).sort()).toEqual(['Anywhere:1', 'Not stated:2', 'Portugal:2']);
    expect(getResults({ filters: { ...allRolesFilters(), countries: ['PT'] } }, { now: AS_OF, source })).toMatchObject({ status: 'ok', data: { facets: { total: 3 } } });
    expect(getJob('21', { now: AS_OF, source })).toMatchObject({ status: 'ok', data: { job: { id: '21', locations: [], work_mode: 'remote' } } });
    expect(resolveOut('21', undefined, { now: AS_OF, source })).toMatchObject({ status: 'ok', data: { url: 'https://boards.example.com/c10/jobs/21/apply' } });
    expect(resolveOut('21', 0, { now: AS_OF, source }).status).toBe('notFound'); // no location, no location index
    for (const held of ['26', '27', '28', '29']) expect(getJob(held, { now: AS_OF, source }).status, held).toBe('notFound');
  });

  test('the same cut twice: byte-identical files and every detail blob reused', async () => {
    await seedRemote();
    const store = createMemoryStore();
    const first = await rig.build({}, store);
    const second = await rig.build({}, store);
    expect(second).toMatchObject({ detailsWritten: 0, detailsReused: first.postings });
    const { [CANDIDATE_MANIFEST]: manifestA, ...a } = await hashes(store, first.g);
    const { [CANDIDATE_MANIFEST]: manifestB, ...b } = await hashes(store, second.g);
    expect(a).toEqual(b); // every file but the candidate manifest (it names its own g)
    expect(manifestA).not.toBe(manifestB);
  });

  test('with the work mode switched off by policy, or below the floor, the same postings are held out (a place is never guessed)', async () => {
    await seedRemote();
    await rig.setActive(LABEL, { work_mode: false });
    const off = await rig.build();
    expect(off.heldOut.noLocation).toBe(8); // every posting with no city: with the mode hidden none is known to be remote (so 29 is held for its place before its link)
    expect(off.dropped['policyOff.work_mode']).toBe(1); // only the published posting (25) counts it: a held-out one leaves no count of its mode
    expect(off.postings).toBe(1); // only 25, which has a city
    await rig.setActive(LABEL, {});
    await rig.session.query(`UPDATE classifications SET field_meta = jsonb_set(field_meta, '{work_mode,confidence}', '0.79') WHERE posting_id IN (21, 22)`);
    const low = await rig.build();
    expect(low.heldOut.noLocation).toBe(5); // 21, 22, 26, 27, 28
    expect(low.postings).toBe(3); // 23, 24, 25
  });
});
