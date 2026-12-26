// Row D14b-2: the Postgres ledger (`ledger.ts`) on a REAL local PostgreSQL (npm run test:db).
//   - the DIFFERENTIAL test: the same seeded churn (30 generations, 4 seeds, one with crashes) through the pure simulator of D14b-1 (`testing/ledger.ts`) and through the tables: the ledger the
//     packer reads, the seals, the re-homes and the planned operations are equal after every generation;
//   - backlog 263: a pack that is already uploaded states the size RECORDED at its upload;
//   - the lifecycle (intent, upload, fence, serve, abandon) and every refusal;
//   - AC-PUB-19: the sweep candidates (the 24 h boundary, the last 3 fenced, a served generation's grace);
//   - AC-PUB-11/12 inputs: the rolling 31-day window (month boundary, failed calls counted, `del` not advanced).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { sha256Hex } from '../snapshot/canonical.ts';
import { ADVANCED_OPS, BLOB_WINDOW_MS, LedgerError, SWEEP_GRACE_MS, type BlobOp, type Ledger } from './ledger.ts';
import { planPublication } from './pack.ts';
import { createLedgerRig, type LedgerRig } from './testing/pgLedger.ts';
import { applyPlan, sweep } from './testing/ledger.ts';
import { emptyLedger, range, synthGeneration, urlOf, type SynthMember } from './testing/synth.ts';
import type { PackLedger, PackLimits, PackPlan } from './types.ts';

let rig: LedgerRig;
let ledger: Ledger;
beforeAll(async () => {
  rig = await createLedgerRig();
  ledger = rig.ledger;
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const T0 = Date.parse('2026-12-20T06:00:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const SMALL: Partial<PackLimits> = { packMax: 6, rollingMax: 6 };

/** A ledger as plain, sortable data. */
const plain = (value: PackLedger) => ({
  details: [...value.details].sort(([a], [b]) => Number(a) - Number(b)),
  packs: [...value.packs].sort(([a], [b]) => (a < b ? -1 : 1)),
  lastSealDay: value.lastSealDay,
});

/** Everything a plan decides, without the bytes. */
const decisions = (plan: PackPlan) => ({
  core: plan.core.sha256,
  coreBytesGz: plan.core.bytesGz,
  pointer: plan.pointer,
  sealed: plan.sealed,
  sealDay: plan.sealDay,
  newPacks: plan.newPacks.map((pack) => [pack.path, pack.createdG, pack.alreadyUploaded, pack.ids.join(',')]),
  rehomed: plan.rehomed,
  unreferencedPacks: plan.unreferencedPacks,
  ledger: plan.ledger,
  planned: plan.planned,
  stats: plan.stats,
});

/** A small seeded generator (mulberry32). */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('the differential test: the tables decide what the simulator of D14b-1 decides', () => {
  /**
   * 30 generations of churn: arrivals, departures, changed details, returning ids with their old detail, cuts 1 to 20 hours apart (so the UTC day changes often) and, when `crashes` is set,
   * about one run in five that dies after uploading a prefix of its packs (the ledger learns those packs and nothing else). Small limits make seals, re-homes and orphaned packs frequent.
   */
  async function churn(seed: number, crashes: boolean) {
    const next = random(seed);
    const pick = (n: number): number => Math.floor(next() * n);
    const members = new Map<string, number>();
    const departed = new Map<string, number>();
    let nextId = 1;
    let simLedger = emptyLedger();
    let cut = T0;
    const tally = { seals: 0, rehomes: 0, crashes: 0, uploadedPacks: 0, fenced: 0, deletedPacks: 0, kept: 0 };
    for (let g = 1; g <= 30; g += 1) {
      for (let i = pick(7) + (g === 1 ? 16 : 0); i > 0; i -= 1) members.set(String(nextId++), 0);
      for (const id of [...members.keys()]) {
        if (next() < 0.13) {
          departed.set(id, members.get(id) as number);
          members.delete(id);
        }
      }
      for (const id of [...members.keys()]) if (next() < 0.06) members.set(id, (members.get(id) as number) + 1);
      for (const [id, variant] of [...departed]) {
        if (next() < 0.12) {
          members.set(id, variant); // a returning id comes back with its old detail
          departed.delete(id);
        }
      }
      cut += (1 + pick(20)) * HOUR;
      const list: SynthMember[] = [...members].map(([id, variant]) => ({ id, variant }));
      const generation = synthGeneration({ g, cutAt: iso(cut), members: list });
      const input = { ...generation, urlOf, limits: SMALL, deletesDue: pick(3) };

      // the ledger the packer reads: equal in both worlds BEFORE the run
      const pgLedger = await ledger.readPackLedger();
      expect(plain(pgLedger), `seed ${seed} g${g}: the ledger read from Postgres`).toEqual(plain(simLedger));
      const simPlan = planPublication({ ...input, ledger: simLedger });
      const pgPlan = planPublication({ ...input, ledger: pgLedger });
      expect(decisions(pgPlan), `seed ${seed} g${g}: the plan`).toEqual(decisions(simPlan));
      if (simPlan.sealed !== null) tally.seals += 1;
      if (simPlan.rehomed.length > 0) tally.rehomes += 1;
      tally.kept += simPlan.stats.keptInPacks;

      const at = new Date(cut + 60_000);
      if (crashes && next() < 0.22) {
        // the run dies after uploading some of its packs: the ledger learns exactly those, nothing else
        const learned = simPlan.ledger.newPacks.slice(0, pick(simPlan.ledger.newPacks.length + 1));
        simLedger = { ...simLedger, packs: new Map([...simLedger.packs, ...learned.map((pack) => [pack.path, pack] as const)]) };
        await ledger.recordIntent({ plan: pgPlan, at });
        for (const pack of learned) await ledger.markUploaded({ path: pack.path, at, bytes: pack.bytesGz });
        tally.crashes += 1;
        tally.uploadedPacks += learned.length;
        const row = await ledger.readGeneration(g);
        expect(row?.state, `seed ${seed} g${g}: a crashed run is staged, never served`).toBe('staged');
        if (next() < 0.5) expect(await ledger.markAbandoned(g)).toBe(true);
        continue;
      }
      simLedger = sweep(applyPlan(simLedger, simPlan), simPlan);
      const fenced = await rig.publish(pgPlan, at);
      expect(fenced.outcome).toBe('fenced');
      tally.fenced += 1;
      tally.uploadedPacks += pgPlan.ledger.newPacks.length;
      // the sweep of the simulator removes the packs the new core does not reference: the ledger marks the same rows deleted
      expect((await ledger.markBlobsDeleted({ paths: pgPlan.unreferencedPacks, at })).sort()).toEqual([...pgPlan.unreferencedPacks].sort());
      tally.deletedPacks += pgPlan.unreferencedPacks.length;

      // the live counts of the tables are the live counts of the simulator's ledger
      const live = new Map<string, number>();
      for (const row of simLedger.details.values()) if (row.location !== 'rolling') live.set(row.location, (live.get(row.location) ?? 0) + 1);
      expect([...(await ledger.readLiveCounts())].sort()).toEqual([...live].sort());
      // and what the tables say about the generation itself
      const row = await ledger.readGeneration(g);
      expect(row).toMatchObject({ g, state: 'served', corePath: pgPlan.core.path, coreBytesGz: pgPlan.core.bytesGz, sealedDay: pgPlan.sealed === null ? null : pgPlan.sealDay });
      expect(row?.pointer).toEqual(pgPlan.pointer);
      const refs = (await rig.session.query(`SELECT path FROM snapshot_blob_refs WHERE g = $1 ORDER BY path`, [g])).rows.map((r) => r.path as string);
      expect(refs).toEqual([pgPlan.core.path, ...pgPlan.core.value.details.packs.map((pack) => pack.path)].sort());
    }
    // the final ledgers agree too, and the fence row is the last cut
    expect(plain(await ledger.readPackLedger()), `seed ${seed}: the final ledger`).toEqual(plain(simLedger));
    expect((await rig.session.query(`SELECT cut_at::text FROM snapshot_pointer`)).rows).toHaveLength(1);
    return tally;
  }

  test.each([[11], [23], [47]])('seed %i: 30 generations without a crash: same ledger, same seals, same re-homes, same planned operations, same details rows', async (seed) => {
    const tally = await churn(seed, false);
    // the churn really exercised the rules (a test that never seals or re-homes would prove nothing)
    expect(tally.fenced).toBe(30);
    expect(tally.seals).toBeGreaterThanOrEqual(4);
    expect(tally.rehomes).toBeGreaterThanOrEqual(1);
    expect(tally.kept).toBeGreaterThan(0);
    expect(tally.deletedPacks).toBeGreaterThan(0);
  }, 120_000);

  test('seed 99, with crashes: a run that dies after some uploads leaves the ledger exactly as the simulator leaves it (staged, nothing served), and the retry re-uses the uploaded packs', async () => {
    const tally = await churn(99, true);
    expect(tally.crashes).toBeGreaterThanOrEqual(3);
    expect(tally.fenced).toBeGreaterThanOrEqual(15);
  }, 120_000);
});

describe('backlog 263: a pack already uploaded states the size recorded at its upload', () => {
  /** A generation that seals one pack of 4 (packMax 4), packed against `base`. */
  const sealing = (g: number, base: PackLedger, cut: string) => planPublication({ ...synthGeneration({ g, cutAt: cut, members: range(1, 4) }), ledger: base, urlOf, limits: { packMax: 4, rollingMax: 4 } });

  test('the ledger returns the size recorded at upload, not the size staged; two different recorded sizes change the core name, and only through the ledger', async () => {
    const first = sealing(1, emptyLedger(), '2026-12-24T12:00:00.000Z');
    const pack = first.newPacks[0];
    expect(pack).toBeDefined();
    const path = (pack as NonNullable<typeof pack>).path;
    const computed = (pack as NonNullable<typeof pack>).bytesGz;
    await ledger.recordIntent({ plan: first, at: new Date(T0) });
    await ledger.markUploaded({ path, at: new Date(T0), bytes: computed + 7 }); // the store reports another size than the packer computed
    const recorded = (await ledger.readPackLedger()).packs.get(path);
    expect(recorded?.bytesGz).toBe(computed + 7);
    expect((await ledger.readBlob(path))?.bytes).toBe(computed + 7);

    // the retry packs the same members: the pack is `alreadyUploaded`, and the core says what the LEDGER recorded
    const retry = sealing(2, await ledger.readPackLedger(), '2026-12-24T13:00:00.000Z');
    expect(retry.newPacks[0]).toMatchObject({ path, alreadyUploaded: true });
    expect(retry.newPacks[0]?.bytesGz).toBe(computed); // the file the run computed again is untouched
    expect(retry.core.value.details.packs[0]).toMatchObject({ path, bytes_gz: computed + 7 });
    expect(retry.planned.packs).toBe(0);

    // the same inputs with another RECORDED size: another core name. With the same recorded size: the same name.
    const other = await rig.session
      .query(`UPDATE snapshot_blobs SET bytes = $2 WHERE path = $1`, [path, computed + 99])
      .then(async () => sealing(2, await ledger.readPackLedger(), '2026-12-24T13:00:00.000Z'));
    expect(other.core.value.details.packs[0]).toMatchObject({ bytes_gz: computed + 99 });
    expect(other.core.sha256).not.toBe(retry.core.sha256);
    expect(other.core.path).not.toBe(retry.core.path);
    await rig.session.query(`UPDATE snapshot_blobs SET bytes = $2 WHERE path = $1`, [path, computed + 7]);
    const again = sealing(2, await ledger.readPackLedger(), '2026-12-24T13:00:00.000Z');
    expect(again.core.sha256).toBe(retry.core.sha256);
    expect(again.pointer).toEqual(retry.pointer);
  });
});

describe('the lifecycle: intent, upload, fence, serve, abandon', () => {
  const plan = (g: number, cutMs: number, members = range(1, 5), ledgerIn: PackLedger = emptyLedger()) =>
    planPublication({ ...synthGeneration({ g, cutAt: iso(cutMs), members }), ledger: ledgerIn, urlOf, limits: SMALL });

  test('an intent records a staged generation and staged blobs; a second intent for the same core resumes; another core for the same g is a conflict; an uploaded path is never staged again', async () => {
    const first = plan(1, T0);
    const result = await ledger.recordIntent({ plan: first, at: new Date(T0) });
    expect(result.resumed).toBe(false);
    expect([...result.staged].sort()).toEqual([first.core.path, ...first.ledger.newPacks.map((pack) => pack.path)].sort());
    const row = await ledger.readGeneration(1);
    expect(row).toMatchObject({ g: 1, state: 'staged', fencedAt: null, servedAt: null, supersededAt: null, sealedDay: null, coreSha256: first.core.sha256, coreBytesGz: first.core.bytesGz, coreBytesRaw: first.core.bytesRaw });
    expect(row?.cutAt).toBe(iso(T0));
    expect((await ledger.readBlob(first.core.path))).toMatchObject({ kind: 'core', state: 'staged', createdG: 1, detailCount: null, bytes: first.core.bytesGz });
    const packPath = first.ledger.newPacks[0]?.path as string;
    expect((await ledger.readBlob(packPath))).toMatchObject({ kind: 'pack', state: 'staged', createdG: 1, detailCount: 5 });
    expect((await ledger.readPackLedger()).packs.size).toBe(0); // a staged pack is not a pack the packer may reference

    expect((await ledger.recordIntent({ plan: first, at: new Date(T0 + 1000) })).resumed).toBe(true);
    const different = plan(1, T0, range(1, 6));
    await expect(ledger.recordIntent({ plan: different, at: new Date(T0) })).rejects.toMatchObject({ code: 'conflict' });

    await ledger.markUploaded({ path: packPath, at: new Date(T0 + 2000), bytes: 123 });
    expect(await ledger.markUploaded({ path: packPath, at: new Date(T0 + 3000) })).toBe('already');
    expect((await ledger.readBlob(packPath))?.bytes).toBe(123); // the second call changed nothing
    // a retry of the same pack in a later intent leaves the uploaded row alone
    const later = plan(2, T0 + HOUR);
    const staged = (await ledger.recordIntent({ plan: later, at: new Date(T0 + HOUR) })).staged;
    expect(staged).not.toContain(packPath);
    expect((await ledger.readBlob(packPath))).toMatchObject({ state: 'uploaded', bytes: 123, createdG: 1 });
    await expect(ledger.markUploaded({ path: 's/v1/pack/' + sha256Hex(new Uint8Array([1])) + '.json.gz', at: new Date(T0) })).rejects.toMatchObject({ code: 'conflict' });
  });

  test('a staged pack that is sealed again by a later run is stated again from the new plan (created_g, count, size); a deleted row comes back as staged', async () => {
    const first = plan(1, T0);
    await ledger.recordIntent({ plan: first, at: new Date(T0) });
    const packPath = first.ledger.newPacks[0]?.path as string;
    const second = plan(2, T0 + HOUR);
    expect(second.ledger.newPacks[0]?.path).toBe(packPath); // the same members, the same pack
    await ledger.recordIntent({ plan: second, at: new Date(T0 + HOUR) });
    expect(await ledger.readBlob(packPath)).toMatchObject({ state: 'staged', createdG: 2 });
    await ledger.markUploaded({ path: packPath, at: new Date(T0 + 2 * HOUR) });
    await ledger.markBlobsDeleted({ paths: [packPath], at: new Date(T0 + 3 * HOUR) });
    expect((await ledger.readBlob(packPath))?.state).toBe('deleted');
    expect((await ledger.readPackLedger()).packs.has(packPath)).toBe(false);
    await ledger.recordIntent({ plan: plan(3, T0 + 4 * HOUR), at: new Date(T0 + 4 * HOUR) });
    expect(await ledger.readBlob(packPath)).toMatchObject({ state: 'staged', createdG: 3 });
    expect((await rig.session.query(`SELECT deleted_at, uploaded_at FROM snapshot_blobs WHERE path = $1`, [packPath])).rows[0]).toEqual({ deleted_at: null, uploaded_at: null });
  });

  test('the fence: refuses what is not uploaded, then wins; it records fenced, the references, the details, the seal day and the instant the previous served generation was superseded; serving moves it on', async () => {
    const one = plan(1, T0);
    await ledger.recordIntent({ plan: one, at: new Date(T0) });
    await rig.writePolicySidecars(1, iso(T0));
    await expect(ledger.fence({ g: 1, plan: one, at: new Date(T0) })).rejects.toMatchObject({ code: 'not_uploaded' });
    expect((await ledger.readGeneration(1))?.state).toBe('staged'); // nothing changed
    expect((await rig.session.query(`SELECT g::text FROM snapshot_pointer`)).rows).toEqual([{ g: '0' }]);
    for (const pack of one.ledger.newPacks) await ledger.markUploaded({ path: pack.path, at: new Date(T0) });
    await expect(ledger.fence({ g: 1, plan: one, at: new Date(T0) })).rejects.toMatchObject({ code: 'not_uploaded' }); // the core is still staged
    await ledger.markUploaded({ path: one.core.path, at: new Date(T0) });
    expect(await ledger.fence({ g: 1, plan: one, at: new Date(T0 + 1000) })).toEqual({ outcome: 'fenced', already: false });
    expect(await ledger.fence({ g: 1, plan: one, at: new Date(T0 + 2000) })).toEqual({ outcome: 'fenced', already: true }); // a repeat changes nothing
    expect(await ledger.readGeneration(1)).toMatchObject({ state: 'fenced', fencedAt: iso(T0 + 1000), servedAt: null, sealedDay: '2026-12-20' });
    expect((await rig.session.query(`SELECT g::text, cut_at FROM snapshot_pointer`)).rows).toEqual([{ g: '1', cut_at: new Date(T0) }]);
    expect((await rig.session.query(`SELECT posting_id::text AS id, location, since_g::text AS g FROM snapshot_details ORDER BY posting_id`)).rows).toHaveLength(5);
    expect((await ledger.readLatestFenced())?.g).toBe(1);
    expect(await ledger.markServed({ g: 1, at: new Date(T0 + 3000) })).toBe(true);
    expect(await ledger.markServed({ g: 1, at: new Date(T0 + 4000) })).toBe(false); // already served
    expect(await ledger.readGeneration(1)).toMatchObject({ state: 'served', servedAt: iso(T0 + 3000), supersededAt: null });

    // g2 fences: g1 is NOT superseded (D14b-4-1: Redis serves g1 until g2 is SERVED); g2 does not seal (same day, rolling within the limit) so it has no seal day
    const two = plan(2, T0 + HOUR, [...range(1, 5), ...range(6, 1)], await ledger.readPackLedger());
    expect(two.sealed).toBeNull();
    await rig.stage(two, new Date(T0 + HOUR));
    await ledger.fence({ g: 2, plan: two, at: new Date(T0 + HOUR + 1000) });
    expect(await ledger.readGeneration(1)).toMatchObject({ state: 'served', supersededAt: null });
    expect(await ledger.readGeneration(2)).toMatchObject({ state: 'fenced', sealedDay: null });
    expect((await ledger.readPackLedger()).lastSealDay).toBe('2026-12-20'); // g1's: the last generation that sealed
    // a fenced generation can be served only while no newer one is served
    const three = plan(3, T0 + 2 * HOUR, range(1, 7), await ledger.readPackLedger());
    await rig.stage(three, new Date(T0 + 2 * HOUR));
    await ledger.fence({ g: 3, plan: three, at: new Date(T0 + 2 * HOUR) });
    expect(await ledger.markServed({ g: 3, at: new Date(T0 + 2 * HOUR) })).toBe(true);
    // g1 stopped being served when g3 was SERVED, not when g2 or g3 were fenced; the generation that was never served is not superseded
    expect(await ledger.readGeneration(1)).toMatchObject({ state: 'served', supersededAt: iso(T0 + 2 * HOUR) });
    expect(await ledger.readGeneration(2)).toMatchObject({ state: 'fenced', servedAt: null, supersededAt: null });
    expect(await ledger.markServed({ g: 2, at: new Date(T0 + 2 * HOUR + 1) })).toBe(false); // a newer pointer already won: g2 stays fenced
    expect((await ledger.readGeneration(2))?.state).toBe('fenced');
  });

  test('markServed orders by the CUT, then g (D14b-3-1): a generation with the newest cut and a LOWER g is served even when a higher g with an older cut already is; the fence row names the generation step 0 compares with', async () => {
    const older = plan(3, T0 + HOUR); // the higher g, the older cut: fences first
    expect((await rig.publish(older, new Date(T0 + HOUR))).outcome).toBe('fenced');
    expect((await ledger.readGeneration(3))?.state).toBe('served');
    const newest = plan(2, T0 + 2 * HOUR); // the lower g, the newest cut: fences second
    await rig.stage(newest, new Date(T0 + 2 * HOUR));
    expect(await ledger.fence({ g: 2, plan: newest, at: new Date(T0 + 2 * HOUR) })).toEqual({ outcome: 'fenced', already: false });
    expect((await rig.session.query(`SELECT g::text FROM snapshot_pointer`)).rows).toEqual([{ g: '2' }]);
    expect(await ledger.markServed({ g: 2, at: new Date(T0 + 2 * HOUR) })).toBe(true);
    expect((await ledger.readGeneration(2))?.state).toBe('served');
    // the older cut is never served after the newer one, whatever its g
    expect(await ledger.markServed({ g: 3, at: new Date(T0 + 3 * HOUR) })).toBe(false);
    // the fence row, read as step 0 reads it: the generation `snapshot_pointer` names (g 2), not the one with the latest `fenced_at` and the highest g (`readLatestFenced` orders by the caller's clock)
    expect((await ledger.readFenceGeneration())?.g).toBe(2);
  });

  test('readFenceGeneration: null while nothing was fenced, and null when the fence row names a generation the ledger does not hold as fenced or served', async () => {
    expect(await ledger.readFenceGeneration()).toBeNull();
    const p = plan(1, T0);
    await rig.stage(p, new Date(T0));
    expect(await ledger.readFenceGeneration()).toBeNull(); // staged only
    await rig.session.query(`ALTER TABLE snapshot_pointer DISABLE TRIGGER snapshot_pointer_monotonic`);
    await rig.session.query(`UPDATE snapshot_pointer SET g = 99, cut_at = '2099-01-01T00:00:00Z'`);
    await rig.session.query(`ALTER TABLE snapshot_pointer ENABLE TRIGGER snapshot_pointer_monotonic`);
    expect(await ledger.readFenceGeneration()).toBeNull(); // no row 99
  });

  test('D14b-4-1: `superseded_at` is set by `markServed`, in the order of the cut: a fence alone supersedes nothing, a served successor supersedes every older-cut served generation once, a refused markServed supersedes nothing', async () => {
    const one = plan(1, T0);
    await rig.publish(one, new Date(T0));
    const two = plan(2, T0 + HOUR, range(1, 6), await ledger.readPackLedger());
    await rig.stage(two, new Date(T0 + HOUR));
    await ledger.fence({ g: 2, plan: two, at: new Date(T0 + HOUR) });
    expect((await ledger.readGeneration(1))?.supersededAt).toBeNull(); // fenced, Redis not moved
    expect(await ledger.markServed({ g: 2, at: new Date(T0 + 5 * HOUR) })).toBe(true); // an outage of 4 h between the fence and the pointer
    expect((await ledger.readGeneration(1))?.supersededAt).toBe(iso(T0 + 5 * HOUR));
    expect((await ledger.readGeneration(2))?.supersededAt).toBeNull();
    expect(await ledger.markServed({ g: 2, at: new Date(T0 + 6 * HOUR) })).toBe(false); // already served: nothing moves
    expect((await ledger.readGeneration(1))?.supersededAt).toBe(iso(T0 + 5 * HOUR));
  });

  test('the fence abandons a generation whose policy moved (label, activation instant, audit tail, field policy) and refuses missing or inconsistent sidecars; none of it touches the fence row', async () => {
    const mover = async (g: number, change: string, reason: string) => {
      const p = plan(g, T0 + g * HOUR);
      await rig.stage(p, new Date(T0 + g * HOUR)); // the sidecars are coherent with the policy as it is now
      await rig.session.query(change);
      const result = await ledger.fence({ g, plan: p, at: new Date(T0 + g * HOUR + 1) });
      expect(result, `g${g}`).toEqual({ outcome: 'policy_moved', reason });
      expect((await ledger.readGeneration(g))?.state).toBe('abandoned');
      expect((await ledger.readGeneration(g))?.fencedAt).toBeNull();
      expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_blob_refs WHERE g = $1`, [g])).rows[0]?.n).toBe(0);
      expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_details`)).rows[0]?.n).toBe(0);
      expect((await rig.session.query(`SELECT g::text, cut_at::text FROM snapshot_pointer`)).rows).toEqual([{ g: '0', cut_at: '-infinity' }]);
      await expect(ledger.fence({ g, plan: p, at: new Date(T0) })).rejects.toMatchObject({ code: 'conflict' }); // an abandoned generation is never fenced
    };
    await mover(1, `UPDATE active_policy_version SET version = 'rules-ledger-2'`, 'label');
    await mover(2, `UPDATE active_policy_version SET activated_at = '2026-12-02T00:00:00Z'`, 'activated_at');
    await mover(3, `UPDATE active_policy_version SET field_policy = '{"salary": false}'::jsonb`, 'field_policy');
    await rig.session.query(`UPDATE active_policy_version SET field_policy = '{}'::jsonb, activated_at = '2026-12-01T00:00:00Z', version = 'rules-ledger-1'`);
    await mover(4, `INSERT INTO policy_activations (version, previous_version, kind, activated_at) VALUES ('rules-ledger-1', '0', 'bootstrap', '2026-12-03T00:00:00Z')`, 'last_activation_at');

    // missing and inconsistent sidecars
    await rig.session.query(`TRUNCATE policy_activations`);
    const p5 = plan(5, T0 + 5 * HOUR);
    await ledger.recordIntent({ plan: p5, at: new Date(T0) });
    for (const pack of p5.ledger.newPacks) await ledger.markUploaded({ path: pack.path, at: new Date(T0) });
    await ledger.markUploaded({ path: p5.core.path, at: new Date(T0) });
    await expect(ledger.fence({ g: 5, plan: p5, at: new Date(T0) })).rejects.toMatchObject({ code: 'sidecar_missing' });
    await rig.writePolicySidecars(5, iso(T0 + 5 * HOUR));
    await ledger.putSidecar('g5/details-index.json', new TextEncoder().encode('{"changed":true}'), new Date(T0)); // not the index the policy file hashes
    await expect(ledger.fence({ g: 5, plan: p5, at: new Date(T0) })).rejects.toMatchObject({ code: 'sidecar_mismatch' });
    expect((await ledger.readGeneration(5))?.state).toBe('staged');
  });

  test('a lost race: a generation whose cut is not newer than the fence row is abandoned (equal cuts too), with no references and no details', async () => {
    const newer = plan(2, T0 + HOUR);
    expect((await rig.publish(newer, new Date(T0 + HOUR))).outcome).toBe('fenced');
    const older = plan(3, T0, range(20, 3)); // a later generation number, an OLDER cut
    expect(await rig.publish(older, new Date(T0 + 2 * HOUR))).toEqual({ outcome: 'lost' });
    expect((await ledger.readGeneration(3))?.state).toBe('abandoned');
    expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_blob_refs WHERE g = 3`)).rows[0]?.n).toBe(0);
    expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_details WHERE posting_id >= 20`)).rows[0]?.n).toBe(0);
    const equal = plan(4, T0 + HOUR, range(30, 3)); // the SAME cut as g2
    expect(await rig.publish(equal, new Date(T0 + 3 * HOUR))).toEqual({ outcome: 'lost' });
    expect((await rig.session.query(`SELECT g::text FROM snapshot_pointer`)).rows).toEqual([{ g: '2' }]);
    // the previous served generation is not superseded by a generation that lost
    expect((await ledger.readGeneration(2))).toMatchObject({ state: 'served', supersededAt: null });
  });

  test('markAbandoned only abandons a staged generation; departed details are removed on their own too', async () => {
    const p = plan(1, T0);
    await ledger.recordIntent({ plan: p, at: new Date(T0) });
    expect(await ledger.markAbandoned(1)).toBe(true);
    expect(await ledger.markAbandoned(1)).toBe(false);
    expect(await ledger.markAbandoned(99)).toBe(false);
    const q = plan(2, T0 + HOUR);
    await rig.publish(q, new Date(T0 + HOUR));
    expect(await ledger.markAbandoned(2)).toBe(false); // served
    expect((await ledger.readGeneration(2))?.state).toBe('served');
    expect(await ledger.removeDepartedDetails(['1', '2', '77'])).toBe(2);
    expect((await ledger.readPackLedger()).details.size).toBe(3);
    expect(await ledger.removeDepartedDetails([])).toBe(0);
    await expect(ledger.markUploaded({ path: q.core.path, at: new Date(T0), bytes: 0 })).rejects.toBeInstanceOf(LedgerError); // a size is a positive whole number
  });
});

describe('AC-PUB-19: the sweep candidates', () => {
  const NOW = new Date('2026-12-25T12:00:00.000Z');
  let counter = 0;
  const hex = (): string => sha256Hex(new TextEncoder().encode(`blob ${(counter += 1)}`));

  /** A blob row written directly. `age` is how long before NOW it became available (uploaded, or staged when it never was). */
  async function blob(options: { state?: 'staged' | 'uploaded' | 'deleted' | 'orphan'; ageMs: number; kind?: 'core' | 'pack'; refs?: number[] }): Promise<string> {
    const state = options.state ?? 'uploaded';
    const kind = options.kind ?? 'pack';
    const hash = hex();
    const path = `s/v1/${kind}/${hash}.json.gz`;
    const at = new Date(NOW.getTime() - options.ageMs);
    await rig.session.query(
      `INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, detail_count, staged_at, uploaded_at, deleted_at) VALUES ($1, $2, $3, 10, $4, $5, $6, $7, $8, $9)`,
      [path, kind, hash, state, state === 'orphan' ? null : 1, kind === 'pack' && state !== 'deleted' && state !== 'orphan' ? 5 : null, at, state === 'uploaded' ? at : null, state === 'deleted' ? at : null],
    );
    for (const g of options.refs ?? []) await rig.session.query(`INSERT INTO snapshot_blob_refs (g, path) VALUES ($1, $2)`, [g, path]);
    return path;
  }
  /** A generation row written directly. */
  async function generation(g: number, state: 'staged' | 'fenced' | 'served' | 'abandoned', times: { fenced?: number; served?: number; superseded?: number } = {}): Promise<void> {
    const at = (ms?: number): Date | null => (ms === undefined ? null : new Date(NOW.getTime() - ms));
    const hash = hex();
    await rig.session.query(
      `INSERT INTO snapshot_generations (g, cut_at, core_path, core_sha256, core_bytes_gz, core_bytes_raw, pointer, state, fenced_at, served_at, superseded_at) VALUES ($1, $2, $3, $4, 10, 20, '{}', $5, $6, $7, $8)`,
      [g, new Date(NOW.getTime() - g * 1000), `s/v1/core/${hash}.json.gz`, hash, state, at(times.fenced), at(times.served), at(times.superseded)],
    );
  }
  const candidates = async (extra: { graceMs?: number; keepFenced?: number; limit?: number; now?: Date } = {}): Promise<string[]> => (await ledger.sweepCandidates({ now: extra.now ?? NOW, ...extra })).map((c) => c.path).sort();

  test('the 24 h boundary: strictly older than 24 h is a candidate, exactly 24 h and younger are not; staged and orphan rows count by when they were staged, deleted rows never', async () => {
    expect(SWEEP_GRACE_MS).toBe(DAY);
    const old = await blob({ ageMs: DAY + 1 });
    const exact = await blob({ ageMs: DAY });
    const young = await blob({ ageMs: DAY - 1 });
    const staged = await blob({ state: 'staged', ageMs: 3 * DAY });
    const stagedYoung = await blob({ state: 'staged', ageMs: HOUR });
    const orphan = await blob({ state: 'orphan', ageMs: 2 * DAY });
    const deleted = await blob({ state: 'deleted', ageMs: 9 * DAY });
    const core = await blob({ kind: 'core', ageMs: 5 * DAY });
    expect(await candidates()).toEqual([old, staged, orphan, core].sort());
    expect(await candidates()).not.toContain(exact);
    expect(await candidates()).not.toContain(young);
    expect(await candidates()).not.toContain(stagedYoung);
    expect(await candidates()).not.toContain(deleted);
    // the clock moves: one millisecond later the exact one is a candidate
    expect(await candidates({ now: new Date(NOW.getTime() + 1) })).toContain(exact);
    expect(await candidates({ now: new Date(NOW.getTime() + 1) })).not.toContain(young);
    expect(await candidates({ now: new Date(NOW.getTime() + 2) })).toContain(young);
    // the order is oldest first and `limit` cuts it
    expect((await ledger.sweepCandidates({ now: NOW })).map((c) => c.path)).toEqual([core, staged, orphan, old]);
    expect((await ledger.sweepCandidates({ now: NOW, limit: 2 })).map((c) => c.path)).toEqual([core, staged]);
  });

  test('a generation served now, or served within the last 24 h, protects what it references; the grace runs from the moment it was superseded', async () => {
    await generation(1, 'served', { fenced: 9 * DAY, served: 9 * DAY }); // served now: not superseded
    const current = await blob({ ageMs: 9 * DAY, refs: [1] });
    expect(await candidates()).not.toContain(current);
    // superseded 1 ms inside the grace, exactly at its edge, 1 ms outside
    await generation(2, 'served', { fenced: 12 * DAY, served: 12 * DAY, superseded: DAY - 1 });
    await generation(3, 'served', { fenced: 12 * DAY + 1, served: 12 * DAY + 1, superseded: DAY });
    await generation(4, 'served', { fenced: 12 * DAY + 2, served: 12 * DAY + 2, superseded: DAY + 1 });
    const inside = await blob({ ageMs: 10 * DAY, refs: [2] });
    const edge = await blob({ ageMs: 10 * DAY, refs: [3] });
    const outside = await blob({ ageMs: 10 * DAY, refs: [4] });
    // g1 is not superseded in these rows; only 2, 3, 4 are old news besides the three newest fenced: so push them out of the last 3 with newer fenced generations
    for (const g of [5, 6, 7]) await generation(g, 'fenced', { fenced: g * 1000 });
    const result = await candidates();
    expect(result).not.toContain(inside);
    expect(result).toContain(edge); // exactly 24 h after it was superseded: no longer "within 24 h"
    expect(result).toContain(outside);
    expect(result).not.toContain(current); // g1 (served, never superseded) still protects
  });

  test('the last 3 fenced generations protect their blobs, served or not; the 4th does not; keepFenced moves the line; an abandoned generation protects nothing', async () => {
    for (const g of [10, 11, 12, 13, 14]) await generation(g, 'fenced', { fenced: (20 - g) * DAY }); // g14 the newest fence, g10 the oldest
    const refs = new Map<number, string>();
    for (const g of [10, 11, 12, 13, 14]) refs.set(g, await blob({ ageMs: 30 * DAY, refs: [g] }));
    await generation(15, 'abandoned');
    const abandoned = await blob({ ageMs: 30 * DAY, refs: [15] });
    const shared = await blob({ ageMs: 30 * DAY, refs: [10, 14] }); // referenced by an old and a protected generation: protected
    const result = await candidates();
    expect(result).toEqual([refs.get(10), refs.get(11), abandoned].sort());
    expect(result).not.toContain(shared);
    expect(await candidates({ keepFenced: 4 })).toEqual([refs.get(10), abandoned].sort());
    expect(await candidates({ keepFenced: 1 })).toEqual([refs.get(10), refs.get(11), refs.get(12), refs.get(13), abandoned].sort());
    // a tie in the instant of the fence is broken by the generation number
    await rig.session.query(`UPDATE snapshot_generations SET fenced_at = (SELECT fenced_at FROM snapshot_generations WHERE g = 14) WHERE g IN (12, 13)`);
    expect(await candidates()).toEqual([refs.get(10), refs.get(11), abandoned].sort());
    // fenced generation that was served long ago and is no longer among the last 3: its blobs are candidates
    await rig.session.query(`UPDATE snapshot_generations SET state = 'served', served_at = fenced_at, superseded_at = fenced_at + interval '1 hour' WHERE g = 10`);
    expect(await candidates()).toContain(refs.get(10));
  });

  test('markBlobsDeleted flips the rows once and the candidates no longer list them; the served pack set the packer reads loses them', async () => {
    const a = await blob({ ageMs: 3 * DAY });
    const b = await blob({ ageMs: 3 * DAY });
    expect((await ledger.markBlobsDeleted({ paths: [a, 's/v1/pack/' + hex() + '.json.gz'], at: NOW })).sort()).toEqual([a]);
    expect(await ledger.markBlobsDeleted({ paths: [a], at: NOW })).toEqual([]); // already deleted
    expect(await candidates()).toEqual([b]);
    expect((await ledger.readPackLedger()).packs.has(a)).toBe(false);
    expect((await ledger.readPackLedger()).packs.has(b)).toBe(true);
    expect(await ledger.markBlobsDeleted({ paths: [], at: NOW })).toEqual([]);
  });

  test('a blob that nothing references and that is older than 24 h is a candidate only if no generation among the protected ones lists it: a real publish chain keeps what the last 3 fenced name and offers the rest', async () => {
    // generations 1..6, each a new set of members so the packs differ and each core is its own file
    const paths: string[][] = [];
    let current = emptyLedger();
    for (let g = 1; g <= 6; g += 1) {
      const p = planPublication({ ...synthGeneration({ g, cutAt: iso(T0 + g * 2 * DAY), members: range(g * 100, 5) }), ledger: current, urlOf, limits: SMALL });
      expect((await rig.publish(p, new Date(T0 + g * 2 * DAY))).outcome).toBe('fenced');
      paths.push([p.core.path, ...p.core.value.details.packs.map((pack) => pack.path)]);
      current = sweep(applyPlan(current, p), p);
    }
    const now = new Date(T0 + 13 * 2 * DAY);
    const result = (await ledger.sweepCandidates({ now })).map((c) => c.path).sort();
    // g4, g5 and g6 are the last 3 fenced; g6 is served now; g1..g3 are old news (each was superseded more than 24 h ago)
    expect(result).toEqual([...paths[0] as string[], ...(paths[1] as string[]), ...(paths[2] as string[])].sort());
  });
});

describe('the rolling 31-day window of Blob operations (the governor\'s input)', () => {
  const op = async (at: string, kind: BlobOp, n = 1, outcome: 'ok' | 'failed' | 'quota' | 'exists' | null = 'ok') => {
    const id = await ledger.recordBlobOp({ at: new Date(at), op: kind, n, path: null, g: 1 });
    if (outcome !== null) await ledger.finishBlobOp(id, outcome);
    return id;
  };

  test('put and list are advanced; del is NOT; head and get are simple; every call counts, failed and unfinished ones too, by its n', async () => {
    expect([...ADVANCED_OPS]).toEqual(['put', 'list']);
    await op('2026-12-20T10:00:00Z', 'put');
    await op('2026-12-20T10:00:01Z', 'put', 1, 'failed');
    await op('2026-12-20T10:00:02Z', 'put', 1, 'quota');
    await op('2026-12-20T10:00:03Z', 'put', 1, 'exists');
    await op('2026-12-20T10:00:04Z', 'put', 1, null); // the process died before the answer: still `started`, still counted
    await op('2026-12-20T10:00:05Z', 'list', 1);
    await op('2026-12-20T10:00:06Z', 'list', 3); // three pages
    await op('2026-12-20T10:00:07Z', 'del', 40); // forty URLs: not an advanced operation
    await op('2026-12-20T10:00:08Z', 'head', 2);
    await op('2026-12-20T10:00:09Z', 'get', 5);
    const window = await ledger.blobWindow(new Date('2026-12-21T00:00:00Z'));
    expect(window.advanced).toBe(5 + 1 + 3);
    expect(window.simple).toBe(2 + 5);
    expect(window.byOp).toEqual({ put: 5, del: 40, list: 4, head: 2, get: 5 });
    expect(window.calls).toBe(10);
    expect((await rig.session.query(`SELECT outcome, count(*)::int AS n FROM blob_ops GROUP BY outcome ORDER BY outcome`)).rows).toEqual([
      { outcome: 'exists', n: 1 },
      { outcome: 'failed', n: 1 },
      { outcome: 'ok', n: 6 },
      { outcome: 'quota', n: 1 },
      { outcome: 'started', n: 1 },
    ]);
    await expect(ledger.recordBlobOp({ at: new Date(), op: 'put', n: 0 })).rejects.toBeInstanceOf(LedgerError);
    await expect(ledger.finishBlobOp(999_999, 'ok')).rejects.toMatchObject({ code: 'conflict' });
  });

  test('the window is the 31 days (744 elapsed hours) before now, exclusive at its start: a month boundary, a short month and a clock change cut it where the arithmetic says', async () => {
    expect(BLOB_WINDOW_MS).toBe(31 * DAY);
    // now = 2027-01-01T00:00Z: the window opens at 2026-12-01T00:00Z (exclusive), so the last day of November is out and the whole of December is in
    await op('2026-11-30T23:59:59.999Z', 'put', 10);
    await op('2026-12-01T00:00:00.000Z', 'put', 20); // exactly at the edge: out
    await op('2026-12-01T00:00:00.001Z', 'put', 1);
    await op('2026-12-31T23:59:59.999Z', 'put', 2);
    await op('2027-01-01T00:00:00.000Z', 'put', 4); // at now: in
    expect((await ledger.blobWindow(new Date('2027-01-01T00:00:00.000Z'))).advanced).toBe(1 + 2 + 4);
    // one day later the first of December has left too
    expect((await ledger.blobWindow(new Date('2027-01-02T00:00:00.000Z'))).advanced).toBe(2 + 4);
    // a short month: now = 2026-03-01T00:00Z opens the window on 2026-01-29T00:00Z (31 days back across February's 28)
    await rig.session.query(`TRUNCATE blob_ops`);
    await op('2026-01-28T23:59:59.999Z', 'list', 100);
    await op('2026-01-29T00:00:00.001Z', 'list', 7);
    expect((await ledger.blobWindow(new Date('2026-03-01T00:00:00.000Z'))).advanced).toBe(7);
    // a clock change inside the window: the window is elapsed hours, whatever the session's zone says. 2026-10-25 02:00 -> 01:00 in Madrid (25 hours that day).
    await rig.session.query(`TRUNCATE blob_ops`);
    await op('2026-10-09T23:30:00.000Z', 'put', 50); // 31 calendar days before 2026-11-10 00:00 Madrid would reach this; 744 elapsed hours do not
    await op('2026-10-10T00:00:00.001Z', 'put', 3);
    const madrid = new (await import('pg')).default.Pool({ connectionString: `${rig.db.url}${rig.db.url.includes('?') ? '&' : '?'}options=-c%20timezone%3DEurope%2FMadrid` });
    try {
      const zoned = (await import('./ledger.ts')).createLedger(madrid);
      expect((await madrid.query(`SHOW timezone`)).rows[0]?.TimeZone).toBe('Europe/Madrid');
      expect((await zoned.blobWindow(new Date('2026-11-10T00:00:00.000Z'))).advanced).toBe(3);
      expect((await ledger.blobWindow(new Date('2026-11-10T00:00:00.000Z'))).advanced).toBe(3);
    } finally {
      await madrid.end();
    }
  });

  test('an empty log is a window of zero (the caller decides what "no data" means), and a row in the future still counts (conservative)', async () => {
    expect(await ledger.blobWindow(new Date('2026-12-21T00:00:00Z'))).toMatchObject({ advanced: 0, simple: 0, calls: 0 });
    await op('2026-12-22T00:00:00Z', 'put', 2);
    expect((await ledger.blobWindow(new Date('2026-12-21T00:00:00Z'))).advanced).toBe(2);
  });
});
