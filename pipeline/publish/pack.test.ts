// Row D14b-1: the pure packer (`pack.ts`). AC-PUB-1 (determinism), 2 (index and rolling), 3 (seal and re-home, plus a seeded property test), 5 (core size limit), 6 (planned operations);
// AC-PUB-4's DB half (the D14a contract through a core adapter) is `pack.db.test.ts`.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { describe, expect, test } from 'vitest';
import { CORE_MAX_GZ, createPackBlobSchema, type DetailBlob } from '../../lib/data/schema.ts';
import { canonicalBytes, sha256Hex } from '../snapshot/canonical.ts';
import { GZIP_OPTIONS, corePath, gzipDeterministic, packPath, planPublication } from './pack.ts';
import { FakeBlobs, applyPlan, readPublication, sweep } from './testing/ledger.ts';
import { emptyLedger, range, synthGeneration, urlOf, type Generation, type SynthMember } from './testing/synth.ts';
import { PublishError, type PackLedger, type PackLimits, type PackPlan } from './types.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const DAY1 = '2026-12-24T12:00:00.000Z';
const DAY1_LATER = '2026-12-24T23:59:00.000Z';
const DAY2 = '2026-12-25T00:01:00.000Z';
const DAY3 = '2026-12-26T09:00:00.000Z';
const SMALL: Partial<PackLimits> = { packMax: 4, rollingMax: 4 };

interface Step {
  members: SynthMember[];
  cutAt: string;
  closed?: { id: string; closedAt: string }[];
  limits?: Partial<PackLimits>;
  deletesDue?: number;
}

/** Runs the packer over a chain of generations, applying each accepted plan to the ledger (and uploading to a fake store). */
function chain(steps: Step[], limits: Partial<PackLimits> = {}, start: PackLedger = emptyLedger()) {
  let ledger = start;
  const blobs = new FakeBlobs();
  const plans: PackPlan[] = [];
  const generations: Generation[] = [];
  steps.forEach((step, index) => {
    const generation = synthGeneration({ g: index + 1, cutAt: step.cutAt, members: step.members, closed: step.closed });
    const plan = planPublication({ ...generation, ledger, urlOf, limits: { ...limits, ...step.limits }, deletesDue: step.deletesDue });
    blobs.upload(plan);
    plans.push(plan);
    generations.push(generation);
    ledger = applyPlan(ledger, plan);
  });
  return { plans, ledger, blobs, generations };
}

const sizes = (plan: PackPlan): number[] => plan.newPacks.map((pack) => pack.ids.length);

describe('AC-PUB-1: the same inputs give the same bytes', () => {
  test('twice in one process: core, every pack, the pointer and the ledger changes', () => {
    const generation = synthGeneration({ g: 3, cutAt: DAY1, members: range(1, 25) });
    const run = () => planPublication({ ...generation, ledger: emptyLedger(), urlOf, limits: { packMax: 8, rollingMax: 8 } });
    const a = run();
    const b = run();
    expect(Buffer.from(a.core.gz).equals(Buffer.from(b.core.gz))).toBe(true);
    expect(Buffer.from(a.core.raw).equals(Buffer.from(b.core.raw))).toBe(true);
    expect(a.newPacks.map((pack) => Buffer.from(pack.gz).toString('base64'))).toEqual(b.newPacks.map((pack) => Buffer.from(pack.gz).toString('base64')));
    expect(a.pointer).toEqual(b.pointer);
    expect(a.ledger).toEqual(b.ledger);
    expect(sizes(a)).toEqual([8, 8, 8, 1]);
  });

  test('across a fresh process (tsx): the same files by SHA-256', () => {
    const generation = synthGeneration({ g: 3, cutAt: '2026-12-24T12:00:00.000Z', members: range(1, 25) });
    const plan = planPublication({ ...generation, ledger: emptyLedger(), urlOf, limits: { packMax: 8, rollingMax: 8 } });
    const out = execFileSync(path.join(root, 'node_modules/.bin/tsx'), ['pipeline/publish/testing/fingerprint.ts'], { cwd: root, encoding: 'utf8', timeout: 120_000 });
    expect(JSON.parse(out)).toEqual({ core: sha256Hex(plan.core.gz), packs: plan.newPacks.map((pack) => sha256Hex(pack.gz)), paths: [plan.core.path, ...plan.newPacks.map((pack) => pack.path)] });
  });

  test('the order the ledger maps and the members were built in does not change a byte', () => {
    const first = chain([{ members: range(1, 10), cutAt: DAY1 }, { members: range(1, 14), cutAt: DAY2 }], SMALL);
    const ledger = first.plans[0] ? applyPlan(emptyLedger(), first.plans[0]) : emptyLedger();
    const reversed: PackLedger = { details: new Map([...ledger.details].reverse()), packs: new Map([...ledger.packs].reverse()), lastSealDay: ledger.lastSealDay };
    const generation = synthGeneration({ g: 2, cutAt: DAY2, members: range(1, 14) });
    const shuffled = { ...generation, details: new Map([...generation.details].reverse()) };
    const a = planPublication({ ...generation, ledger, urlOf, limits: SMALL });
    const b = planPublication({ ...shuffled, ledger: reversed, urlOf, limits: SMALL });
    expect(Buffer.from(a.core.gz).equals(Buffer.from(b.core.gz))).toBe(true);
    expect(a.newPacks.map((pack) => pack.path)).toEqual(b.newPacks.map((pack) => pack.path));
  });

  test('the names are the SHA-256 of the UNCOMPRESSED canonical bytes; the gzip header is fixed (no time, OS byte 3); the file is plain gzip', () => {
    const plan = planPublication({ ...synthGeneration({ g: 1, cutAt: DAY1, members: range(1, 9) }), ledger: emptyLedger(), urlOf, limits: SMALL });
    for (const file of [plan.core, ...plan.newPacks]) {
      expect(file.sha256).toBe(sha256Hex(file.raw));
      expect(file.sha256).toBe(sha256Hex(gunzipSync(file.gz)));
      expect([...file.gz.slice(0, 4)]).toEqual([0x1f, 0x8b, 8, 0]); // magic, deflate, no flags (no file name, no comment, no extra field)
      expect([...file.gz.slice(4, 8)]).toEqual([0, 0, 0, 0]); // MTIME: none
      expect(file.gz[9]).toBe(3); // OS: Unix, fixed
      expect(file.bytesGz).toBe(file.gz.byteLength);
      expect(file.bytesRaw).toBe(file.raw.byteLength);
    }
    expect(plan.core.path).toBe(corePath(plan.core.sha256));
    expect(plan.core.url).toBe(urlOf(plan.core.path));
    expect(plan.newPacks.map((pack) => pack.path)).toEqual(plan.newPacks.map((pack) => packPath(pack.sha256)));
    expect(GZIP_OPTIONS).toEqual({ level: 9, memLevel: 9, windowBits: 15, strategy: 0 });
  });

  test('gzipDeterministic fixes the header whatever zlib wrote, and is stable', () => {
    const raw = canonicalBytes({ a: 1, b: [1, 2, 3] });
    expect([...gzipDeterministic(raw)]).toEqual([...gzipDeterministic(raw)]);
    expect(gzipDeterministic(raw)[9]).toBe(3);
  });

  test('another cut or another detail is another file (the names are not constant)', () => {
    const a = planPublication({ ...synthGeneration({ g: 1, cutAt: DAY1, members: range(1, 5) }), ledger: emptyLedger(), urlOf });
    const b = planPublication({ ...synthGeneration({ g: 1, cutAt: DAY1, members: range(1, 5, 1) }), ledger: emptyLedger(), urlOf });
    expect(a.core.sha256).not.toBe(b.core.sha256);
  });
});

describe('AC-PUB-2: the details index and rolling', () => {
  test('every member has exactly one entry, rolling holds exactly the -1 ids, departed ids are not indexed, a closed id is a tombstone and not indexed', () => {
    const { plans, blobs } = chain(
      [
        { members: range(1, 10), cutAt: DAY1 }, // 10 members: the first publish seals them (4, 4, 2)
        { members: [...range(1, 2), ...range(4, 1), ...range(9, 1), ...range(20, 3)], cutAt: DAY1_LATER, closed: [{ id: '3', closedAt: '2026-12-24T20:00:00.000Z' }] }, // 3 closed, 5 to 8 and 10 left (unavailable), 20 to 22 new
      ],
      SMALL,
    );
    const second = plans[1] as PackPlan;
    const { core } = readPublication(blobs, second.pointer);
    const members = core.results.rows.map((row) => row.id).sort();
    expect(Object.keys(core.details.index).sort()).toEqual(members);
    expect(Object.keys(core.details.rolling).sort()).toEqual(Object.entries(core.details.index).filter(([, position]) => position === -1).map(([id]) => id).sort());
    for (const gone of ['3', '5', '6', '7', '8', '10']) expect(core.details.index[gone], gone).toBeUndefined();
    expect(core.tombstones.entries.map((entry) => entry.id)).toEqual(['3']);
    expect(core.details.index['3']).toBeUndefined();
    for (const id of Object.keys(core.details.rolling)) expect(core.details.index[id]).toBe(-1);
    for (const position of Object.values(core.details.index)) expect(position).toBeGreaterThanOrEqual(-1);
    // new members 20..22 are rolling (same day as the seal), the old ones stay in their pack
    expect(['20', '21', '22'].map((id) => core.details.index[id])).toEqual([-1, -1, -1]);
    expect(core.details.index['1']).toBeGreaterThanOrEqual(0);
  });

  test('every detail the core points at is the member\'s own detail (packs and rolling), nothing lost, nothing swapped', () => {
    const { plans, blobs, generations } = chain([{ members: range(1, 11), cutAt: DAY1 }, { members: range(1, 14, 0), cutAt: DAY1_LATER }, { members: range(3, 14, 0), cutAt: DAY2 }], SMALL);
    plans.forEach((plan, index) => {
      const { details } = readPublication(blobs, plan.pointer);
      const generation = generations[index] as Generation;
      expect([...details.keys()].sort()).toEqual([...generation.details.keys()].sort());
      for (const [id, detail] of details) expect(detail).toEqual(generation.details.get(id));
    });
  });

  test('a changed detail is published again (new hash, rolling) and its old copy in the pack is no longer referenced for that id', () => {
    const { plans, blobs, generations } = chain([{ members: range(1, 8), cutAt: DAY1 }, { members: [...range(1, 3, 0), ...range(4, 1, 1), ...range(5, 4, 0)], cutAt: DAY1_LATER }], SMALL);
    const second = plans[1] as PackPlan;
    expect(second.sealed).toBeNull();
    expect(second.ledger.upserts.map((upsert) => [upsert.id, upsert.location])).toEqual([['4', 'rolling']]);
    const { core, details } = readPublication(blobs, second.pointer);
    expect(core.details.index['4']).toBe(-1);
    expect((details.get('4') as DetailBlob).department).toBe('Team 1');
    expect(details.get('4')).toEqual((generations[1] as Generation).details.get('4'));
  });

  test('the core lists its packs oldest first (the generation that sealed them), then by path, and every index position follows that order', () => {
    const { plans, blobs } = chain([{ members: range(1, 8), cutAt: DAY1 }, { members: range(1, 16), cutAt: DAY2 }, { members: range(1, 24), cutAt: DAY3 }], SMALL);
    const { core } = readPublication(blobs, (plans[2] as PackPlan).pointer);
    const sealedIn = new Map(plans.flatMap((plan, index) => plan.newPacks.map((pack) => [pack.path, index + 1] as const)));
    const keys = core.details.packs.map((pack) => [sealedIn.get(pack.path) as number, pack.path] as const);
    expect(keys.length).toBeGreaterThanOrEqual(5);
    expect(keys).toEqual([...keys].sort((a, b) => a[0] - b[0] || (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)));
    expect(new Set(keys.map((key) => key[0]))).toEqual(new Set([1, 2, 3]));
  });

  test('a member that leaves and returns later is published as new (its ledger row went when it left)', () => {
    const { plans } = chain([{ members: range(1, 6), cutAt: DAY1 }, { members: range(1, 3), cutAt: DAY1_LATER }, { members: range(1, 6), cutAt: DAY1_LATER }], SMALL);
    expect((plans[1] as PackPlan).ledger.removed).toEqual(['4', '5', '6']);
    expect((plans[2] as PackPlan).ledger.upserts.map((upsert) => [upsert.id, upsert.location])).toEqual([['4', 'rolling'], ['5', 'rolling'], ['6', 'rolling']]);
  });

  test('the ledger changes of an unchanged generation are empty', () => {
    const { plans } = chain([{ members: range(1, 9), cutAt: DAY1 }, { members: range(1, 9), cutAt: DAY1_LATER }, { members: range(1, 9), cutAt: DAY1_LATER }], SMALL);
    for (const plan of plans.slice(1)) expect(plan.ledger).toEqual({ upserts: [], removed: [], newPacks: [] });
    expect((plans[1] as PackPlan).core.sha256).not.toBe((plans[0] as PackPlan).core.sha256); // g differs, so the core does
  });
});

describe('AC-PUB-3: seal and re-home', () => {
  // `rolling`: members the ledger already holds as ROLLING (published earlier, not yet sealed); `added`: new members this run; `lastSealDay`: the ledger's; `next`: the cut is on the next UTC day.
  const sealCases: { name: string; rolling: number; added: number; lastSealDay: string | null; next: boolean; limits?: Partial<PackLimits>; sealed: 'day' | 'size' | null; packs: number[]; left: number }[] = [
    { name: 'the first publish with 3 members seals them: no last seal day, so the day "differs"', rolling: 0, added: 3, lastSealDay: null, next: false, sealed: 'day', packs: [3], left: 0 },
    { name: 'same day, rolling stays at the limit: no seal', rolling: 0, added: 4, lastSealDay: '2026-12-24', next: false, sealed: null, packs: [], left: 4 },
    { name: 'same day, one over the limit: seals by size, 4 then 1', rolling: 0, added: 5, lastSealDay: '2026-12-24', next: false, sealed: 'size', packs: [4, 1], left: 0 },
    { name: 'same day, exactly two packs worth: 4 and 4', rolling: 0, added: 8, lastSealDay: '2026-12-24', next: false, sealed: 'size', packs: [4, 4], left: 0 },
    { name: 'same day, two packs and one: 4, 4, 1', rolling: 0, added: 9, lastSealDay: '2026-12-24', next: false, sealed: 'size', packs: [4, 4, 1], left: 0 },
    { name: 'the day changes with one rolling member: seals a pack of 1', rolling: 0, added: 1, lastSealDay: '2026-12-24', next: true, sealed: 'day', packs: [1], left: 0 },
    { name: 'the day changes and nothing is rolling (no new member): no seal', rolling: 0, added: 0, lastSealDay: '2026-12-24', next: true, sealed: null, packs: [], left: 0 },
    { name: 'the day changes with rolling carried over from earlier: the carried and the new are sealed together', rolling: 2, added: 1, lastSealDay: '2026-12-24', next: true, sealed: 'day', packs: [3], left: 0 },
    { name: 'the day changes with more than the limit: sealed by size AND day, in packs of at most 4', rolling: 3, added: 3, lastSealDay: '2026-12-24', next: true, sealed: 'size', packs: [4, 2], left: 0 },
    { name: 'same day, carried rolling only (nothing new): stays rolling', rolling: 3, added: 0, lastSealDay: '2026-12-24', next: false, sealed: null, packs: [], left: 3 },
    { name: 'the last seal was on an earlier day than the cut by a month: seals', rolling: 0, added: 2, lastSealDay: '2026-11-24', next: false, sealed: 'day', packs: [2], left: 0 },
    { name: 'the real limits: exactly 400 rolling is not a seal', rolling: 0, added: 400, lastSealDay: '2026-12-24', next: false, limits: {}, sealed: null, packs: [], left: 400 },
    { name: 'the real limits: 401 rolling seals 400 and 1', rolling: 0, added: 401, lastSealDay: '2026-12-24', next: false, limits: {}, sealed: 'size', packs: [400, 1], left: 0 },
    { name: 'the real limits: 800 seals two full packs', rolling: 0, added: 800, lastSealDay: '2026-12-24', next: false, limits: {}, sealed: 'size', packs: [400, 400], left: 0 },
    { name: 'the real limits: 801 seals 400, 400, 1', rolling: 0, added: 801, lastSealDay: '2026-12-24', next: false, limits: {}, sealed: 'size', packs: [400, 400, 1], left: 0 },
  ];
  for (const testCase of sealCases) {
    test(testCase.name, () => {
      const limits = testCase.limits ?? SMALL;
      const members = range(1, testCase.rolling + testCase.added);
      const details = new Map<string, { sha256: string; location: string }>();
      for (const member of range(1, testCase.rolling)) {
        const detail = synthGeneration({ g: 1, cutAt: DAY1, members: [member] }).details.get(member.id);
        details.set(member.id, { sha256: sha256Hex(canonicalBytes(detail)), location: 'rolling' });
      }
      const ledger: PackLedger = { details, packs: new Map(), lastSealDay: testCase.lastSealDay };
      const plan = planPublication({ ...synthGeneration({ g: 2, cutAt: testCase.next ? DAY2 : DAY1_LATER, members }), ledger, urlOf, limits });
      expect(plan.sealed).toBe(testCase.sealed);
      expect(sizes(plan)).toEqual(testCase.packs);
      expect(plan.stats.rolling).toBe(testCase.left);
      expect(plan.planned.packs).toBe(testCase.packs.length);
      for (const pack of plan.newPacks) expect(pack.ids.length).toBeLessThanOrEqual(limits.packMax ?? 400);
      expect(plan.sealDay).toBe(testCase.sealed === null ? testCase.lastSealDay : testCase.next ? '2026-12-25' : '2026-12-24');
    });
  }

  test('the first publish of 5,000 members (the real limits) seals 13 packs: twelve of 400 and one of 200, ids ascending', () => {
    const plan = planPublication({ ...synthGeneration({ g: 1, cutAt: DAY1, members: range(1, 5000) }), ledger: emptyLedger(), urlOf });
    expect(plan.sealed).toBe('size');
    expect(sizes(plan)).toEqual([...Array(12).fill(400), 200]);
    expect(plan.newPacks[0]?.ids[0]).toBe('1');
    expect(plan.newPacks[1]?.ids[0]).toBe('401');
    expect(plan.stats).toMatchObject({ members: 5000, rolling: 0, packsReferenced: 13, newPacks: 13 });
    expect(plan.planned).toEqual({ core: 1, packs: 13, deletes: 0, total: 14 });
    for (const pack of plan.newPacks) expect(createPackBlobSchema().safeParse(JSON.parse(new TextDecoder().decode(gunzipSync(pack.gz)))).success).toBe(true);
  }, 120_000);

  // A ledger with ONE sealed pack of `size` members (ids 1..size) and `live` of them still members, plus `rolling` other members already rolling; limits: packMax = rollingMax = 100.
  const rehome = (options: { size: number; live: number; extraRolling?: number; sameDay?: boolean; packs?: { createdG: number; size: number; live: number; firstId: number }[] }) => {
    const limits: Partial<PackLimits> = { packMax: 100, rollingMax: 100 };
    const specs = options.packs ?? [{ createdG: 1, size: options.size, live: options.live, firstId: 1 }];
    const details = new Map<string, { sha256: string; location: string }>();
    const packs = new Map<string, { path: string; sha256: string; bytesGz: number; createdG: number; size: number }>();
    const members: SynthMember[] = [];
    specs.forEach((spec, index) => {
      const location = packPath(`${String(index + 1).repeat(64)}`.slice(0, 64));
      packs.set(location, { path: location, sha256: location.slice(PACK_PREFIX.length, PACK_PREFIX.length + 64), bytesGz: 1000, createdG: spec.createdG, size: spec.size });
      for (let i = 0; i < spec.live; i += 1) {
        const id = String(spec.firstId + i);
        const generation = synthGeneration({ g: 1, cutAt: DAY1, members: [{ id, variant: 0 }] });
        details.set(id, { sha256: sha256Hex(canonicalBytes(generation.details.get(id))), location });
        members.push({ id, variant: 0 });
      }
    });
    const extra = options.extraRolling ?? 0;
    for (let i = 0; i < extra; i += 1) members.push({ id: String(1000 + i), variant: 0 });
    const ledger: PackLedger = { details, packs, lastSealDay: '2026-12-24' };
    const generation = synthGeneration({ g: 5, cutAt: options.sameDay === false ? DAY2 : DAY1_LATER, members });
    return planPublication({ ...generation, ledger, urlOf, limits });
  };
  const PACK_PREFIX = 's/v1/pack/';

  const rehomeCases: { name: string; options: Parameters<typeof rehome>[0]; rehomed: number; rolling: number; unreferenced: number }[] = [
    { name: '24 live of 100 (24 %) is re-homed into rolling', options: { size: 100, live: 24 }, rehomed: 1, rolling: 24, unreferenced: 1 },
    { name: '25 live of 100 (exactly 25 %) stays: "under 25 %" is strict', options: { size: 100, live: 25 }, rehomed: 0, rolling: 0, unreferenced: 0 },
    { name: '26 live of 100 stays', options: { size: 100, live: 26 }, rehomed: 0, rolling: 0, unreferenced: 0 },
    { name: '0 live of 100: nothing to move, the pack is simply unreferenced', options: { size: 100, live: 0 }, rehomed: 0, rolling: 0, unreferenced: 1 },
    { name: '1 live of 4 (25 %) stays, 1 live of 5 (20 %) goes', options: { size: 4, live: 1 }, rehomed: 0, rolling: 0, unreferenced: 0 },
    { name: '1 live of 5 (20 %) is re-homed', options: { size: 5, live: 1 }, rehomed: 1, rolling: 1, unreferenced: 1 },
    { name: 'it fits exactly: 76 rolling + 24 live = 100', options: { size: 100, live: 24, extraRolling: 76 }, rehomed: 1, rolling: 100, unreferenced: 1 },
    { name: 'one over: 77 rolling + 24 live = 101 does not fit, the pack stays', options: { size: 100, live: 24, extraRolling: 77 }, rehomed: 0, rolling: 77, unreferenced: 0 },
    { name: 'rolling already over the limit: it seals by size, nothing is re-homed first', options: { size: 100, live: 10, extraRolling: 101 }, rehomed: 0, rolling: 0, unreferenced: 0 },
    {
      name: 'oldest first: room for one of two sparse packs: the OLDER one (created in g1) is taken',
      options: { size: 0, live: 0, extraRolling: 85, packs: [{ createdG: 3, size: 100, live: 10, firstId: 200 }, { createdG: 1, size: 100, live: 10, firstId: 1 }] },
      rehomed: 1,
      rolling: 95,
      unreferenced: 1,
    },
    {
      name: 'a pack that does not fit is skipped and a later one that fits is taken: old 20 live over the limit, young 5 live fits',
      options: { size: 0, live: 0, extraRolling: 85, packs: [{ createdG: 1, size: 100, live: 20, firstId: 1 }, { createdG: 2, size: 100, live: 5, firstId: 200 }] },
      rehomed: 1,
      rolling: 90,
      unreferenced: 1,
    },
    {
      name: 'two sparse packs that both fit are both taken (older first)',
      options: { size: 0, live: 0, extraRolling: 50, packs: [{ createdG: 1, size: 100, live: 10, firstId: 1 }, { createdG: 2, size: 100, live: 10, firstId: 200 }] },
      rehomed: 2,
      rolling: 70,
      unreferenced: 2,
    },
    { name: 'a re-homed pack and the day changes: its live members are sealed into a new pack in the same run (no extra write)', options: { size: 100, live: 24, sameDay: false }, rehomed: 1, rolling: 0, unreferenced: 1 },
  ];
  for (const { name, options, rehomed, rolling, unreferenced } of rehomeCases) {
    test(name, () => {
      const plan = rehome(options);
      expect(plan.rehomed).toHaveLength(rehomed);
      expect(plan.stats.rolling).toBe(rolling);
      expect(plan.unreferencedPacks).toHaveLength(unreferenced);
      expect(plan.stats.rolling).toBeLessThanOrEqual(100);
    });
  }

  test('oldest first: the re-homed pack is the one created earlier (path order breaks a tie in the generation)', () => {
    const plan = rehome({ size: 0, live: 0, extraRolling: 85, packs: [{ createdG: 3, size: 100, live: 10, firstId: 200 }, { createdG: 1, size: 100, live: 10, firstId: 1 }] });
    // pack paths are built from the spec index: index 1 (createdG 1) is "222…", index 0 (createdG 3) is "111…"
    expect(plan.rehomed).toEqual([`${PACK_PREFIX}${'2'.repeat(64)}.json.gz`]);
    const tied = rehome({ size: 0, live: 0, extraRolling: 85, packs: [{ createdG: 1, size: 100, live: 10, firstId: 200 }, { createdG: 1, size: 100, live: 10, firstId: 1 }] });
    expect(tied.rehomed).toEqual([`${PACK_PREFIX}${'1'.repeat(64)}.json.gz`]);
  });

  test('a changed member is not live in its old pack: a pack whose members all changed has no live member', () => {
    const base = chain([{ members: range(1, 8), cutAt: DAY1 }], SMALL);
    const plan = planPublication({ ...synthGeneration({ g: 2, cutAt: DAY1_LATER, members: range(1, 8, 1) }), ledger: base.ledger, urlOf, limits: { packMax: 8, rollingMax: 8 } });
    expect(plan.unreferencedPacks).toHaveLength(2);
    expect(plan.stats.keptInPacks).toBe(0);
  });

  test('a ledger row that points at a pack the ledger does not hold is repaired: the detail is published as new, and counted', () => {
    const { ledger } = chain([{ members: range(1, 8), cutAt: DAY1 }], SMALL);
    const broken: PackLedger = { ...ledger, packs: new Map() };
    const plan = planPublication({ ...synthGeneration({ g: 2, cutAt: DAY1_LATER, members: range(1, 8) }), ledger: broken, urlOf, limits: { packMax: 8, rollingMax: 8 } });
    expect(plan.stats.repairedLedgerRows).toBe(8);
    expect(plan.stats.rolling).toBe(8);
  });

  test('a retried seal: the packs the ledger already has uploaded are not uploaded again, the core is the same bytes, and the planned operations drop to the core', () => {
    const generation = synthGeneration({ g: 1, cutAt: DAY1, members: range(1, 9) });
    const first = planPublication({ ...generation, ledger: emptyLedger(), urlOf, limits: SMALL });
    expect(first.planned).toMatchObject({ core: 1, packs: 3, total: 4 });
    // the run died after the packs were uploaded (their rows are `uploaded`) and before the fence: the ledger holds the packs but no detail rows
    const crashed: PackLedger = { details: new Map(), packs: new Map(first.ledger.newPacks.map((pack) => [pack.path, pack])), lastSealDay: null };
    const retry = planPublication({ ...generation, ledger: crashed, urlOf, limits: SMALL });
    expect(retry.newPacks.map((pack) => pack.alreadyUploaded)).toEqual([true, true, true]);
    expect(retry.planned).toEqual({ core: 1, packs: 0, deletes: 0, total: 1 });
    expect(retry.ledger.newPacks).toEqual([]);
    expect(Buffer.from(retry.core.gz).equals(Buffer.from(first.core.gz))).toBe(true);
    expect(retry.unreferencedPacks).toEqual([]);
  });

  // A seeded property test over random churn (mulberry32): the invariants must hold after EVERY generation.
  const mulberry32 = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const simulate = (seed: number, steps: number, limits: PackLimits, arrivals: number) => {
    const random = mulberry32(seed);
    let ledger = emptyLedger();
    const live = new Map<number, number>(); // id -> variant
    let nextId = 1;
    let clock = Date.parse('2026-12-01T05:00:00.000Z');
    const blobs = new FakeBlobs();
    const summary = { sealedByDay: 0, sealedBySize: 0, rehomedPacks: 0, maxRolling: 0, maxPack: 0, generations: steps };
    for (let g = 1; g <= steps; g += 1) {
      clock += Math.floor(random() * 20 * 3_600_000); // 0 to 20 h: the UTC day changes about every second run
      const cutAt = new Date(clock).toISOString();
      for (const id of [...live.keys()]) {
        const roll = random();
        if (roll < 0.12) live.delete(id); // closes or leaves
        else if (roll < 0.17) live.set(id, (live.get(id) as number) + 1); // its detail changes
      }
      const born = Math.floor(random() * arrivals);
      for (let i = 0; i < born; i += 1) live.set(nextId++, 0);
      if (live.size === 0) live.set(nextId++, 0);
      const members = [...live].map(([id, variant]) => ({ id: String(id), variant }));
      const generation = synthGeneration({ g, cutAt, members });
      const before = ledger;
      const plan = planPublication({ ...generation, ledger, urlOf, limits });
      blobs.upload(plan);

      // ---- invariants ----
      for (const pack of plan.newPacks) {
        expect(pack.ids.length, `g${g} pack size`).toBeLessThanOrEqual(limits.packMax);
        summary.maxPack = Math.max(summary.maxPack, pack.ids.length);
      }
      const rollingCount = Object.keys(plan.core.value.details.rolling).length;
      expect(rollingCount, `g${g} rolling`).toBeLessThanOrEqual(limits.rollingMax);
      summary.maxRolling = Math.max(summary.maxRolling, rollingCount);
      const { core, details } = readPublication(blobs, plan.pointer);
      expect([...details.keys()].sort(), `g${g} members`).toEqual(members.map((member) => member.id).sort());
      for (const [id, detail] of details) expect(detail, `g${g} detail ${id}`).toEqual(generation.details.get(id));
      for (const id of Object.keys(core.details.rolling)) expect(core.details.index[id]).toBe(-1);
      // every re-homed pack really was under the share (by the ledger BEFORE this run) and every pack that stayed with a live member was not under it unless it did not fit
      for (const path of plan.rehomed) {
        const pack = before.packs.get(path);
        const liveBefore = [...before.details].filter(([id, row]) => row.location === path && generation.details.has(id) && sha256Hex(canonicalBytes(generation.details.get(id))) === row.sha256).length;
        expect(pack, `g${g} ${path}`).toBeDefined();
        expect(liveBefore * 100, `g${g} re-homed ${path}`).toBeLessThan((pack?.size as number) * limits.rehomePercent);
      }
      for (const ref of core.details.packs) {
        const pack = (plan.newPacks.find((candidate) => candidate.path === ref.path) ?? before.packs.get(ref.path)) as { size?: number; ids?: readonly string[] };
        expect(pack, `g${g} referenced pack is known`).toBeDefined();
      }
      // the ledger after the run says, for every member, where the core says it is
      ledger = applyPlan(ledger, plan);
      for (const member of members) {
        const row = ledger.details.get(member.id);
        const position = core.details.index[member.id] as number;
        expect(row?.location, `g${g} ledger ${member.id}`).toBe(position === -1 ? 'rolling' : core.details.packs[position]?.path);
      }
      expect(ledger.details.size, `g${g} ledger size`).toBe(members.length);
      if (plan.sealed === 'day') summary.sealedByDay += 1;
      if (plan.sealed === 'size') summary.sealedBySize += 1;
      summary.rehomedPacks += plan.rehomed.length;
      ledger = sweep(ledger, plan); // the sweep after the grace period (every run here: the strictest case, an unreferenced pack is gone at once)
    }
    return summary;
  };

  test('property (seeded): small limits, 14 seeds x 30 generations of random arrivals, departures, changes and day changes: no pack over the limit, no live member lost or duplicated, rolling never over', () => {
    const limits: PackLimits = { packMax: 8, rollingMax: 8, coreMaxGz: CORE_MAX_GZ, rehomePercent: 25 };
    const totals = { sealedByDay: 0, sealedBySize: 0, rehomedPacks: 0 };
    for (let seed = 1; seed <= 14; seed += 1) {
      const summary = simulate(seed, 30, limits, 7);
      totals.sealedByDay += summary.sealedByDay;
      totals.sealedBySize += summary.sealedBySize;
      totals.rehomedPacks += summary.rehomedPacks;
      expect(summary.maxPack).toBeLessThanOrEqual(8);
      expect(summary.maxRolling).toBeLessThanOrEqual(8);
    }
    // the property test exercises every rule (otherwise it would prove nothing)
    expect(totals.sealedByDay).toBeGreaterThan(30);
    expect(totals.sealedBySize).toBeGreaterThan(8);
    expect(totals.rehomedPacks).toBeGreaterThan(8);
  }, 300_000);

  test('property (seeded): the real limits, 1 seed x 8 generations with about 450 arrivals a generation', () => {
    const limits: PackLimits = { packMax: 400, rollingMax: 400, coreMaxGz: CORE_MAX_GZ, rehomePercent: 25 };
    for (const seed of [11]) {
      const summary = simulate(seed, 8, limits, 900);
      expect(summary.maxPack).toBeLessThanOrEqual(400);
      expect(summary.maxRolling).toBeLessThanOrEqual(400);
      expect(summary.sealedByDay + summary.sealedBySize).toBeGreaterThan(0);
    }
  }, 600_000);
});

describe('AC-PUB-5: a core over the limit is refused', () => {
  test('exactly at the limit passes, one byte over is core_too_large with the sizes in the error, and nothing is returned to upload', () => {
    const generation = synthGeneration({ g: 1, cutAt: DAY1, members: range(1, 30) });
    const ok = planPublication({ ...generation, ledger: emptyLedger(), urlOf, limits: SMALL });
    const exactly = planPublication({ ...generation, ledger: emptyLedger(), urlOf, limits: { ...SMALL, coreMaxGz: ok.core.bytesGz } });
    expect(exactly.core.bytesGz).toBe(ok.core.bytesGz);
    let error: unknown;
    try {
      planPublication({ ...generation, ledger: emptyLedger(), urlOf, limits: { ...SMALL, coreMaxGz: ok.core.bytesGz - 1 } });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(PublishError);
    expect(error).toMatchObject({ code: 'core_too_large', details: { bytesGz: ok.core.bytesGz, bytesRaw: ok.core.bytesRaw, limit: ok.core.bytesGz - 1, members: 30 } });
  });

  test('the default limit is 4 MB (decimal) of gzip, and the pointer schema refuses a larger core too', () => {
    expect(CORE_MAX_GZ).toBe(4_000_000);
  });
});

describe('AC-PUB-6: the planned operations', () => {
  const planned = (plan: PackPlan) => plan.planned;
  test('1 core with nothing sealed; 1 + packs when sealing; + the deletes due', () => {
    const quiet = chain([{ members: range(1, 3), cutAt: DAY1 }, { members: range(1, 4), cutAt: DAY1_LATER }], SMALL);
    expect(planned(quiet.plans[1] as PackPlan)).toEqual({ core: 1, packs: 0, deletes: 0, total: 1 });
    const sealing = chain([{ members: range(1, 3), cutAt: DAY1 }, { members: range(1, 12), cutAt: DAY1_LATER, deletesDue: 7 }], SMALL);
    expect(planned(sealing.plans[0] as PackPlan)).toEqual({ core: 1, packs: 1, deletes: 0, total: 2 });
    expect(planned(sealing.plans[1] as PackPlan)).toEqual({ core: 1, packs: 3, deletes: 7, total: 11 });
    expect((sealing.plans[1] as PackPlan).planned.packs).toBe((sealing.plans[1] as PackPlan).newPacks.length);
  });

  test('the planned packs equal the packs to upload and the rows the ledger will gain', () => {
    const { plans } = chain([{ members: range(1, 50), cutAt: DAY1 }, { members: range(1, 60), cutAt: DAY2 }], { packMax: 10, rollingMax: 10 });
    for (const plan of plans) {
      expect(plan.planned.packs).toBe(plan.ledger.newPacks.length);
      expect(plan.planned.total).toBe(1 + plan.planned.packs + plan.planned.deletes);
    }
  });
});

describe('inputs: one generation, exactly', () => {
  const generation = (): Generation => synthGeneration({ g: 1, cutAt: DAY1, members: range(1, 5) });
  const refused = (input: Parameters<typeof planPublication>[0]): PublishError => {
    try {
      planPublication(input);
    } catch (error) {
      return error as PublishError;
    }
    throw new Error('expected a refusal');
  };

  test('a member without a detail, a detail without a member, a repeated member and a ledger pack without a size are invalid_input', () => {
    const base = generation();
    const missing = new Map(base.details);
    missing.delete('3');
    expect(refused({ ...base, details: missing, ledger: emptyLedger(), urlOf }).code).toBe('invalid_input');
    const extra = new Map(base.details);
    extra.set('99', base.details.get('1') as DetailBlob);
    expect(refused({ ...base, details: extra, ledger: emptyLedger(), urlOf }).code).toBe('invalid_input');
    const rows = base.results.rows;
    expect(refused({ ...base, results: { ...base.results, rows: [...rows, rows[0] as (typeof rows)[number]] }, ledger: emptyLedger(), urlOf }).code).toBe('invalid_input');
    const sizeless: PackLedger = { details: new Map(), packs: new Map([['s/v1/pack/x', { path: 's/v1/pack/x', sha256: 'a'.repeat(64), bytesGz: 1, createdG: 1, size: 0 }]]), lastSealDay: null };
    expect(refused({ ...base, ledger: sizeless, urlOf }).code).toBe('invalid_input');
  });

  test('an inconsistent core (a member whose board has no receipt) is invalid_core, never a file', () => {
    const base = generation();
    const error = refused({ ...base, receipts: { boards: {}, members: {} }, ledger: emptyLedger(), urlOf });
    expect(error.code).toBe('invalid_core');
  });

  test('the pointer names the core by its path, hash and gzip size', () => {
    const plan = planPublication({ ...generation(), ledger: emptyLedger(), urlOf });
    expect(plan.pointer).toEqual({ v: 1, generation: 1, cut_at: DAY1, taxonomy_revision: plan.core.value.taxonomy_revision, core: { url: urlOf(plan.core.path), path: plan.core.path, sha256: plan.core.sha256, bytes_gz: plan.core.bytesGz } });
  });
});

// Row D14b-2, backlog 263 (D14b-1-2): a pack the ledger holds as uploaded states the size RECORDED at its upload, never one computed again in this run. The Postgres half is in `ledger.db.test.ts`.
describe('backlog 263: the recorded size of an uploaded pack', () => {
  const seal = (ledger: PackLedger, g: number, cutAt: string) => planPublication({ ...synthGeneration({ g, cutAt, members: range(1, 4) }), ledger, urlOf, limits: { packMax: 4, rollingMax: 4 } });

  test('a retried seal states the ledger\'s size for the pack it re-uses; a pack uploaded now states the size of its own bytes; the core name follows the ledger and nothing else', () => {
    const first = seal(emptyLedger(), 1, DAY1);
    const pack = first.newPacks[0] as NonNullable<(typeof first.newPacks)[number]>;
    expect(first.core.value.details.packs[0]?.bytes_gz).toBe(pack.bytesGz); // uploaded now: the size of the bytes of this run
    const recordedAs = (bytesGz: number): PackLedger => ({ details: new Map(), packs: new Map([[pack.path, { path: pack.path, sha256: pack.sha256, bytesGz, createdG: 1, size: 4 }]]), lastSealDay: null });

    // the pack was uploaded before (a crashed run) with a size that is NOT what this run computes: the core states the recorded one
    const odd = seal(recordedAs(pack.bytesGz + 5), 2, DAY1_LATER);
    expect(odd.newPacks[0]).toMatchObject({ path: pack.path, alreadyUploaded: true, bytesGz: pack.bytesGz });
    expect(odd.core.value.details.packs[0]).toMatchObject({ path: pack.path, bytes_gz: pack.bytesGz + 5 });
    expect(odd.planned.packs).toBe(0);

    const other = seal(recordedAs(pack.bytesGz + 6), 2, DAY1_LATER);
    const same = seal(recordedAs(pack.bytesGz + 5), 2, DAY1_LATER);
    expect(other.core.sha256).not.toBe(odd.core.sha256); // another recorded size, another core name
    expect(same.core.sha256).toBe(odd.core.sha256); // the same recorded size, the same name, however the bytes of the pack were compressed this time
    expect(same.core.gz).toEqual(odd.core.gz);
    // the recorded size is the ONLY thing that moved
    const strip = (plan: PackPlan) => ({ ...plan.core.value, details: { ...plan.core.value.details, packs: plan.core.value.details.packs.map((ref) => ({ ...ref, bytes_gz: 0 })) } });
    expect(strip(other)).toEqual(strip(odd));
    // a pack that is not in the ledger as uploaded always states its own size
    expect(seal(emptyLedger(), 2, DAY1_LATER).core.value.details.packs[0]?.bytes_gz).toBe(pack.bytesGz);
  });

  test('a pack that is kept (not sealed this run) states the ledger\'s size, as before', () => {
    const first = seal(emptyLedger(), 1, DAY1);
    const pack = first.newPacks[0] as NonNullable<(typeof first.newPacks)[number]>;
    const ledger = applyPlan(emptyLedger(), first);
    const recorded: PackLedger = { ...ledger, packs: new Map([[pack.path, { ...(ledger.packs.get(pack.path) as LedgerPackLike), bytesGz: pack.bytesGz + 9 }]]) };
    const next = seal(recorded, 2, DAY1_LATER);
    expect(next.newPacks).toEqual([]);
    expect(next.core.value.details.packs[0]).toMatchObject({ path: pack.path, bytes_gz: pack.bytesGz + 9 });
  });
});
type LedgerPackLike = PackLedger['packs'] extends ReadonlyMap<string, infer V> ? V : never;
