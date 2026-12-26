// Row D14b-4: the sweep (step 10) and the audit (step 11) on a REAL local PostgreSQL through the fakes (`npm run test:db`). No network.
//   AC-PUB-19  the 24 h boundary, the generation served 23 h ago, the 3rd versus the 4th fenced, never `list`; 100 paths a `del`; mark BEFORE delete
//   AC-PUB-20  skipped above 1,450 (sweep and audit), the 03:00 UTC schedule
//   AC-PUB-21  unknown paths become orphans (and are swept), a missing `uploaded` path is an alert, the served core an incident, a path outside the layout is reported only
//   the crash table of the sweep (a kill between the mark and the `del`, between two `del` batches, a failed `del`, a crash inside the `del`)
//   backlog 264 a: an audit-recorded orphan is swept to `deleted`
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { sha256Hex } from '../snapshot/canonical.ts';
import { HOUR, LABEL } from '../snapshot/testing/rig.ts';
import { runAudit, AUDIT_EVERY_MS } from './audit.ts';
import { BLOB_OPS_KEEP_MS } from './ledger.ts';
import { KEYS } from './ports.ts';
import { runRetention } from './retention.ts';
import { DEL_BATCH, runSweep, sweepStartOfDay } from './sweep.ts';
import { assertNoWrongPointer, createPublishRig, type PublishRig } from './testing/publishRig.ts';

let rig: PublishRig;
beforeAll(async () => {
  rig = await createPublishRig();
});
afterAll(async () => {
  await rig?.close();
});
beforeEach(async () => {
  await rig.reset();
});

const DAY = 24 * HOUR;
const NOW = new Date('2026-12-25T12:00:00.000Z');
let counter = 0;
const hex = (): string => sha256Hex(new TextEncoder().encode(`retention blob ${(counter += 1)}`));

interface BlobSpec {
  readonly state?: 'staged' | 'uploaded' | 'orphan';
  /** How long before NOW the blob became available (uploaded, or staged when it never was). */
  readonly ageMs: number;
  readonly kind?: 'core' | 'pack';
  readonly refs?: readonly number[];
  /** `false`: the row says so but the file is not in Blob (a crash). */
  readonly present?: boolean;
  readonly bytes?: number;
}

async function blob(spec: BlobSpec): Promise<string> {
  const state = spec.state ?? 'uploaded';
  const kind = spec.kind ?? 'pack';
  const hash = hex();
  const path = `s/v1/${kind}/${hash}.json.gz`;
  const at = new Date(NOW.getTime() - spec.ageMs);
  await rig.snap.session.query(
    `INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, detail_count, staged_at, uploaded_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [path, kind, hash, spec.bytes ?? 10, state, state === 'orphan' ? null : 1, kind === 'pack' && state !== 'orphan' ? 5 : null, at, state === 'uploaded' ? at : null],
  );
  for (const g of spec.refs ?? []) await rig.snap.session.query(`INSERT INTO snapshot_blob_refs (g, path) VALUES ($1, $2)`, [g, path]);
  if (spec.present !== false) rig.blob.files.set(path, new Uint8Array(spec.bytes ?? 10));
  return path;
}

async function generation(g: number, state: 'staged' | 'fenced' | 'served' | 'abandoned', times: { fenced?: number; served?: number; superseded?: number } = {}): Promise<string> {
  const at = (ms?: number): Date | null => (ms === undefined ? null : new Date(NOW.getTime() - ms));
  const hash = hex();
  const corePath = `s/v1/core/${hash}.json.gz`;
  await rig.snap.session.query(
    `INSERT INTO snapshot_generations (g, cut_at, core_path, core_sha256, core_bytes_gz, core_bytes_raw, pointer, state, fenced_at, served_at, superseded_at) VALUES ($1, $2, $3, $4, 10, 20, '{}', $5, $6, $7, $8)`,
    [g, new Date(NOW.getTime() - g * 1000), corePath, hash, state, at(times.fenced), at(times.served), at(times.superseded)],
  );
  return corePath;
}

const states = async (): Promise<Record<string, string>> => Object.fromEntries((await rig.snap.session.query(`SELECT path, state FROM snapshot_blobs`)).rows.map((row) => [String(row.path), String(row.state)]));
const log = (event: string, fields: Readonly<Record<string, string | number | boolean | null>>): void => void rig.logs.push({ event, fields: { ...fields } });
const sweepAt = (now: Date = NOW, hook?: Parameters<typeof runSweep>[0]['hook']) => runSweep({ ledger: rig.ledger, blob: rig.blob, pointer: rig.redis, now: () => now, hook, log });
const auditAt = (now: Date = NOW) => runAudit({ ledger: rig.ledger, blob: rig.blob, pointer: rig.redis, now: () => now, log });
async function seedWindow(n: number, op: 'put' | 'list' | 'del' = 'put', at = new Date(NOW.getTime() - 5 * HOUR)): Promise<void> {
  const id = await rig.ledger.recordBlobOp({ at, op, n, path: null, g: null });
  await rig.ledger.finishBlobOp(id, 'ok');
}

/** The invariant of the whole row: no `uploaded` row names a file that is not in Blob, and nothing a protected generation references is deleted. */
async function assertSafe(protectedGs: readonly number[] = []): Promise<void> {
  const rows = (await rig.snap.session.query(`SELECT path, state FROM snapshot_blobs`)).rows;
  for (const row of rows) if (row.state === 'uploaded') expect(rig.blob.files.has(String(row.path)), `an uploaded row for a missing file: ${String(row.path)}`).toBe(true);
  for (const g of protectedGs) {
    const refs = (await rig.snap.session.query(`SELECT b.path, b.state FROM snapshot_blob_refs r JOIN snapshot_blobs b ON b.path = r.path WHERE r.g = $1`, [g])).rows;
    for (const ref of refs) {
      expect(ref.state, `generation ${g} references a swept file`).not.toBe('deleted');
      expect(rig.blob.files.has(String(ref.path)), `generation ${g} references a file that is gone`).toBe(true);
    }
  }
}

describe('AC-PUB-19: what the sweep may delete (boundaries), and that it never lists Blob', () => {
  interface Case {
    readonly name: string;
    /** Builds the world and returns the paths expected to be deleted and kept. */
    readonly build: () => Promise<{ readonly deleted: readonly string[]; readonly kept: readonly string[]; readonly protectedGs?: readonly number[] }>;
  }
  const cases: Case[] = [
    {
      name: 'a blob 23 h 59 m old is kept, one 24 h 00 m 01 s old is deleted (exactly 24 h is kept)',
      build: async () => ({ kept: [await blob({ ageMs: DAY - 60_000 }), await blob({ ageMs: DAY })], deleted: [await blob({ ageMs: DAY + 1_000 })] }),
    },
    {
      name: 'referenced by a generation served 23 h ago (superseded 23 h ago): kept; superseded 25 h ago: deleted',
      build: async () => {
        await generation(1, 'served', { fenced: 3 * DAY, served: 3 * DAY, superseded: 23 * HOUR });
        await generation(2, 'served', { fenced: 4 * DAY, served: 4 * DAY, superseded: 25 * HOUR });
        // three newer fenced generations: g1 and g2 are outside "the last 3 fenced", so only their own serve interval can protect them
        await generation(3, 'fenced', { fenced: 2 * DAY });
        await generation(4, 'fenced', { fenced: 2 * DAY - HOUR });
        await generation(5, 'fenced', { fenced: 2 * DAY - 2 * HOUR });
        return { kept: [await blob({ ageMs: 5 * DAY, refs: [1] })], deleted: [await blob({ ageMs: 5 * DAY, refs: [2] })] };
      },
    },
    {
      name: 'the last 3 fenced generations protect what they reference, the 4th does not (served or not)',
      build: async () => {
        for (const [g, age] of [[1, 9], [2, 8], [3, 7], [4, 6]] as const) await generation(g, 'fenced', { fenced: age * DAY });
        const kept = [await blob({ ageMs: 20 * DAY, refs: [4] }), await blob({ ageMs: 20 * DAY, refs: [3] }), await blob({ ageMs: 20 * DAY, refs: [2] })];
        return { kept, deleted: [await blob({ ageMs: 20 * DAY, refs: [1] })], protectedGs: [2, 3, 4] };
      },
    },
    {
      name: 'a blob shared by the 4th and the 3rd fenced stays (one protected reference is enough)',
      build: async () => {
        for (const [g, age] of [[1, 9], [2, 8], [3, 7], [4, 6]] as const) await generation(g, 'fenced', { fenced: age * DAY });
        return { kept: [await blob({ ageMs: 20 * DAY, refs: [1, 3] })], deleted: [await blob({ ageMs: 20 * DAY, refs: [1] })], protectedGs: [3] };
      },
    },
    {
      name: 'staged rows (a crashed upload) and orphans are swept by when they were staged; a young staged row is kept',
      build: async () => ({ kept: [await blob({ state: 'staged', ageMs: HOUR })], deleted: [await blob({ state: 'staged', ageMs: 3 * DAY }), await blob({ state: 'orphan', ageMs: 2 * DAY })] }),
    },
  ];
  test.each(cases)('$name', async ({ build }) => {
    const { deleted, kept, protectedGs } = await build();
    const result = await sweepAt();
    expect(result).toMatchObject({ status: 'ran', failed: null });
    expect([...result.deleted].sort()).toEqual([...deleted].sort());
    const after = await states();
    for (const path of deleted) {
      expect(after[path]).toBe('deleted');
      expect(rig.blob.files.has(path), `${path} must be gone from Blob`).toBe(false);
    }
    for (const path of kept) {
      expect(after[path]).not.toBe('deleted');
      expect(rig.blob.files.has(path), `${path} must still be in Blob`).toBe(true);
    }
    await assertSafe(protectedGs);
    // the ledger is the whole truth: no list, no head
    expect(rig.blob.count('list')).toBe(0);
    expect(rig.blob.count('head')).toBe(0);
  });

  test('100 paths a `del`: 250 candidates are three calls (100, 100, 50), each a blob_ops row of its size, none an advanced operation', async () => {
    for (let i = 0; i < 250; i += 1) await blob({ ageMs: 3 * DAY + i * 1_000, bytes: 7 });
    const result = await sweepAt();
    expect(result).toMatchObject({ status: 'ran', candidates: 250, delCalls: 3, bytes: 250 * 7 });
    expect(result.deleted).toHaveLength(250);
    expect(rig.blob.calls.filter((call) => call.op === 'del').map((call) => call.paths.length)).toEqual([DEL_BATCH, DEL_BATCH, 50]);
    const ops = (await rig.snap.session.query(`SELECT op, n, outcome FROM blob_ops ORDER BY id`)).rows;
    expect(ops).toEqual([{ op: 'del', n: 100, outcome: 'ok' }, { op: 'del', n: 100, outcome: 'ok' }, { op: 'del', n: 50, outcome: 'ok' }]);
    expect((await rig.ledger.blobWindow(NOW)).advanced).toBe(0); // S2b: `del` is free
    expect((await rig.ledger.blobWindow(NOW)).byOp.del).toBe(250);
    expect(rig.blob.files.size).toBe(0);
  });

  test('every `del` has its blob_ops row BEFORE the call, and its rows are already `deleted` when the call is made (mark before delete)', async () => {
    await blob({ ageMs: 3 * DAY });
    await blob({ ageMs: 4 * DAY });
    const seen: { rows: number; deleted: number }[] = [];
    rig.blob.onCall = async (call) => {
      if (call.op !== 'del') return;
      seen.push({
        rows: Number((await rig.snap.session.query(`SELECT count(*)::int AS n FROM blob_ops WHERE op = 'del' AND outcome = 'started'`)).rows[0]?.n),
        deleted: Number((await rig.snap.session.query(`SELECT count(*)::int AS n FROM snapshot_blobs WHERE state = 'deleted'`)).rows[0]?.n),
      });
    };
    await sweepAt();
    expect(seen).toEqual([{ rows: 1, deleted: 2 }]);
  });
});

describe('AC-PUB-20 and the schedule: 03:00 UTC, once a day, and never above 1,450', () => {
  test.each([
    { at: '2026-12-25T02:59:59.999Z', status: 'skipped', reason: 'before_0300' },
    { at: '2026-12-25T03:00:00.000Z', status: 'ran', reason: null },
    { at: '2026-12-25T23:59:59.999Z', status: 'ran', reason: null },
  ])('a run at $at is $status', async ({ at, status, reason }) => {
    await blob({ ageMs: 5 * DAY });
    const result = await sweepAt(new Date(at));
    expect(result).toMatchObject({ status, reason });
    expect(sweepStartOfDay(new Date(at))).toBe(Date.parse('2026-12-25T03:00:00.000Z'));
  });

  test('the first run after 03:00 sweeps; the next ones that day do not, even with new candidates; the next UTC day does', async () => {
    await blob({ ageMs: 5 * DAY });
    const first = await sweepAt(new Date('2026-12-25T04:00:00.000Z'));
    expect(first).toMatchObject({ status: 'ran', candidates: 1 });
    const second = await blob({ ageMs: 5 * DAY });
    expect(await sweepAt(new Date('2026-12-25T06:00:00.000Z'))).toMatchObject({ status: 'skipped', reason: 'done_today' });
    expect((await states())[second]).toBe('uploaded');
    expect(await sweepAt(new Date('2026-12-26T02:00:00.000Z'))).toMatchObject({ status: 'skipped', reason: 'before_0300' }); // the new day, before its 03:00
    expect(await sweepAt(new Date('2026-12-26T03:00:01.000Z'))).toMatchObject({ status: 'ran', candidates: 1 });
    expect((await states())[second]).toBe('deleted');
  });

  test('an empty sweep also counts as the day\'s sweep; a Redis that cannot be read is a skip, not a guess', async () => {
    expect(await sweepAt(new Date('2026-12-25T04:00:00.000Z'))).toMatchObject({ status: 'ran', candidates: 0, delCalls: 0 });
    expect(await sweepAt(new Date('2026-12-25T05:00:00.000Z'))).toMatchObject({ status: 'skipped', reason: 'done_today' });
    rig.redis.strings.clear();
    rig.redis.failWhen((command) => command.name === 'get', 1);
    await blob({ ageMs: 5 * DAY });
    expect(await sweepAt(new Date('2026-12-25T06:00:00.000Z'))).toMatchObject({ status: 'skipped', reason: 'redis_unavailable' });
    expect(rig.blob.count('del')).toBe(0);
  });

  test('a garbled marker reads as "never swept"', async () => {
    rig.redis.strings.set(KEYS.sweep, 'not json');
    await blob({ ageMs: 5 * DAY });
    expect(await sweepAt()).toMatchObject({ status: 'ran', candidates: 1 });
  });

  test.each([
    { window: 1_450, status: 'ran' },
    { window: 1_451, status: 'skipped' },
    { window: 1_600, status: 'skipped' },
  ])('a window of $window: the sweep is $status', async ({ window, status }) => {
    await seedWindow(window);
    const old = await blob({ ageMs: 5 * DAY });
    const result = await sweepAt();
    expect(result.status).toBe(status);
    if (status === 'skipped') {
      expect(result).toMatchObject({ reason: 'governor', window, deleted: [] });
      expect((await states())[old]).toBe('uploaded'); // not even marked
      expect(rig.blob.count('del')).toBe(0);
      expect(rig.redis.strings.has(KEYS.sweep)).toBe(false); // not done today: a later run may sweep when the window has fallen
    } else {
      expect((await states())[old]).toBe('deleted');
    }
  });

  test('the window is the governor\'s: a `del` call never raises it', async () => {
    await seedWindow(1_450);
    for (let i = 0; i < 3; i += 1) await blob({ ageMs: 5 * DAY });
    expect((await sweepAt()).status).toBe('ran');
    expect((await rig.ledger.blobWindow(NOW)).advanced).toBe(1_450);
  });
});

describe('the sweep prunes blob_ops older than 62 days, in batches', () => {
  test('rows older than 62 days go and are counted; the 31-day window and the rows between are untouched', async () => {
    const at = (days: number) => new Date(NOW.getTime() - days * DAY);
    for (const [days, n] of [[70, 5], [63, 4], [62.5, 3], [40, 2], [10, 1]] as const) await seedWindow(n, 'put', at(days));
    expect(Number((await rig.snap.session.query(`SELECT count(*)::int AS n FROM blob_ops`)).rows[0]?.n)).toBe(5);
    const result = await sweepAt();
    expect(result.pruned).toBe(3);
    expect((await rig.snap.session.query(`SELECT n FROM blob_ops ORDER BY "at"`)).rows).toEqual([{ n: 2 }, { n: 1 }]);
    expect((await rig.ledger.blobWindow(NOW)).advanced).toBe(1); // the 31-day window only ever saw the last one
    expect(BLOB_OPS_KEEP_MS).toBe(62 * DAY);
  });

  test('the ledger prune works in batches of the size it is given (2 at a time over 7 rows) and keeps the boundary row', async () => {
    for (let i = 0; i < 7; i += 1) await seedWindow(1, 'put', new Date(NOW.getTime() - (70 + i) * DAY));
    await seedWindow(1, 'put', new Date(NOW.getTime() - 62 * DAY)); // exactly 62 days: kept (strictly older goes)
    expect(await rig.ledger.pruneBlobOps({ before: new Date(NOW.getTime() - 62 * DAY), batch: 2 })).toBe(7);
    expect(Number((await rig.snap.session.query(`SELECT count(*)::int AS n FROM blob_ops`)).rows[0]?.n)).toBe(1);
  });
});

describe('the crash table of the sweep: no referenced pack is ever deleted, no `uploaded` row ever names a missing file', () => {
  /** Seeds 250 old unreferenced blobs and one protected, referenced one. `old` is in the sweep's order (oldest first), so `old.slice(0, 100)` is its first batch. */
  async function world(): Promise<{ protectedPath: string; old: string[] }> {
    await generation(1, 'served', { fenced: 2 * DAY, served: 2 * DAY });
    const protectedPath = await blob({ ageMs: 9 * DAY, refs: [1] });
    const old: string[] = [];
    for (let i = 0; i < 250; i += 1) old.push(await blob({ ageMs: 3 * DAY + i * 1_000 }));
    old.reverse();
    return { protectedPath, old };
  }
  const later = new Date(NOW.getTime() + DAY); // the next day's sweep

  test('killed between the mark and the first `del`: the rows say `deleted`, the files are there, nothing was called; the audit finds them and the next sweep deletes them', async () => {
    const { protectedPath, old } = await world();
    await expect(
      sweepAt(NOW, (point, batch) => {
        if (point === 'marked' && batch === 1) throw new Error('killed');
      }),
    ).rejects.toThrow('killed');
    expect(rig.blob.count('del')).toBe(0);
    const after = await states();
    expect(old.slice(0, 100).every((path) => after[path] === 'deleted' && rig.blob.files.has(path))).toBe(true); // marked, still in Blob
    expect(after[protectedPath]).toBe('uploaded');
    await assertSafe([1]);
    // the marker was not written (the sweep died): the same day's next run sweeps the rest; the 100 marked ones are the audit's
    const retry = await sweepAt(new Date(NOW.getTime() + HOUR));
    expect(retry).toMatchObject({ status: 'ran', candidates: 150 });
    expect(old.slice(100).every((path) => !rig.blob.files.has(path))).toBe(true);
    expect(old.slice(0, 100).every((path) => rig.blob.files.has(path))).toBe(true);
    const audit = await auditAt(new Date(NOW.getTime() + 2 * HOUR));
    expect(audit.resurrected).toHaveLength(100);
    expect(audit.outcome).toBe('alert');
    const resweep = await sweepAt(later);
    expect(resweep).toMatchObject({ status: 'ran', candidates: 100 });
    expect(rig.blob.files.size).toBe(1); // only the protected one
    await assertSafe([1]);
  });

  test('killed between two `del` batches: batch 1 is gone, batch 2 is still `uploaded` and still present; the next run finishes', async () => {
    const { old } = await world();
    await expect(
      sweepAt(NOW, (point, batch) => {
        if (point === 'deleted' && batch === 1) throw new Error('killed');
      }),
    ).rejects.toThrow('killed');
    const after = await states();
    expect(old.slice(0, 100).every((path) => after[path] === 'deleted' && !rig.blob.files.has(path))).toBe(true);
    expect(old.slice(100).every((path) => after[path] === 'uploaded' && rig.blob.files.has(path))).toBe(true);
    await assertSafe([1]);
    expect(await sweepAt(new Date(NOW.getTime() + HOUR))).toMatchObject({ status: 'ran', candidates: 150 });
    expect(rig.blob.files.size).toBe(1);
    await assertSafe([1]);
  });

  test('a `del` that fails (a transient error): its rows go back to `orphan`, the sweep stops, and the next day\'s sweep retries them', async () => {
    const { old } = await world();
    rig.blob.failWhen((call) => call.op === 'del', 'transient', 1);
    const result = await sweepAt();
    expect(result).toMatchObject({ status: 'ran', delCalls: 1, failed: { batch: 1, kind: 'transient', paths: 100 }, deleted: [] });
    const after = await states();
    expect(old.slice(0, 100).every((path) => after[path] === 'orphan' && rig.blob.files.has(path))).toBe(true);
    expect(old.slice(100).every((path) => after[path] === 'uploaded')).toBe(true); // never marked: the sweep stopped
    expect((await rig.snap.session.query(`SELECT outcome FROM blob_ops WHERE op = 'del'`)).rows).toEqual([{ outcome: 'failed' }]);
    await assertSafe([1]);
    expect(await sweepAt(later)).toMatchObject({ status: 'ran', candidates: 250, failed: null });
    expect(rig.blob.files.size).toBe(1);
  });

  test('a quota refusal of the `del` is recorded as `quota`, stops the sweep, and the rows are retried', async () => {
    await blob({ ageMs: 5 * DAY });
    rig.blob.failWhen((call) => call.op === 'del', 'quota', 1);
    expect(await sweepAt()).toMatchObject({ failed: { kind: 'quota' } });
    expect((await rig.snap.session.query(`SELECT outcome FROM blob_ops WHERE op = 'del'`)).rows).toEqual([{ outcome: 'quota' }]);
    expect(await sweepAt(later)).toMatchObject({ failed: null, candidates: 1 });
  });

  test('the process crashes INSIDE the `del`: the rows say `deleted`, the call is recorded as failed, the files are there; the audit gives them back to the sweep', async () => {
    const { old } = await world();
    rig.blob.failWhen((call) => call.op === 'del', 'crash', 1);
    await expect(sweepAt()).rejects.toThrow('crashed');
    expect((await rig.snap.session.query(`SELECT outcome FROM blob_ops WHERE op = 'del'`)).rows).toEqual([{ outcome: 'failed' }]);
    expect(old.slice(0, 100).every((path) => rig.blob.files.has(path))).toBe(true);
    await assertSafe([1]);
    expect((await auditAt(new Date(NOW.getTime() + HOUR))).resurrected).toHaveLength(100);
  });

  test('a lost acknowledgement (the `del` took effect, the answer was lost) is a failed call whose rows are retried: deleting an absent path is harmless', async () => {
    const path = await blob({ ageMs: 5 * DAY });
    rig.blob.failWhen((call) => call.op === 'del', 'lost_ack', 1);
    expect(await sweepAt()).toMatchObject({ failed: { kind: 'transient' } });
    expect((await states())[path]).toBe('orphan');
    expect(await sweepAt(later)).toMatchObject({ candidates: 1, failed: null });
    expect((await states())[path]).toBe('deleted');
  });
});

describe('D14b-4-3: after a quota refusal of a `del`, the same run makes no `list`', () => {
  test('runRetention: the sweep ends on quota, the audit (due, window low) is skipped with the reason `quota`, no list call, no list row', async () => {
    await blob({ ageMs: 5 * DAY });
    rig.blob.failWhen((call) => call.op === 'del', 'quota', 1);
    const result = await runRetention({ ledger: rig.ledger, blob: rig.blob, pointer: rig.redis, now: () => NOW });
    expect(result.sweep).toMatchObject({ failed: { kind: 'quota' } });
    expect(result.audit).toMatchObject({ status: 'skipped', reason: 'quota' });
    expect(rig.blob.count('list')).toBe(0);
    expect(Number((await rig.snap.session.query(`SELECT count(*)::int AS n FROM blob_ops WHERE op = 'list'`)).rows[0]?.n)).toBe(0);
    // the next run, no quota: the audit runs
    const next = await runRetention({ ledger: rig.ledger, blob: rig.blob, pointer: rig.redis, now: () => new Date(NOW.getTime() + DAY) });
    expect(next.audit).toMatchObject({ status: 'ran' });
  });
  test('a transient failure of the `del` is not a quota: the audit still runs', async () => {
    await blob({ ageMs: 5 * DAY });
    rig.blob.failWhen((call) => call.op === 'del', 'transient', 1);
    const result = await runRetention({ ledger: rig.ledger, blob: rig.blob, pointer: rig.redis, now: () => NOW });
    expect(result.audit?.status).toBe('ran');
  });
});

describe('AC-PUB-21: the weekly audit', () => {
  const validPath = (kind: 'core' | 'pack' = 'pack'): string => `s/v1/${kind}/${hex()}.json.gz`;

  test('unknown paths become orphans with no generation (size from the list), outside-layout paths are reported and never recorded, known paths are left alone; one list call, a blob_ops row', async () => {
    const known = await blob({ ageMs: 2 * HOUR });
    const stray = validPath('pack');
    const strayCore = validPath('core');
    const odd = ['s/v1/pack/not-a-hash.json.gz', 's/v1/other/readme.txt', 's/v1/pack/' + hex().toUpperCase() + '.json.gz'];
    rig.blob.files.set(stray, new Uint8Array(33));
    rig.blob.files.set(strayCore, new Uint8Array(44));
    for (const path of odd) rig.blob.files.set(path, new Uint8Array(1));
    rig.blob.files.set('elsewhere/other.json', new Uint8Array(1)); // outside the prefix: not listed at all
    const result = await auditAt();
    expect(result).toMatchObject({ status: 'ran', outcome: 'alert', pages: 1, missing: [] });
    expect([...result.orphans].sort()).toEqual([stray, strayCore].sort());
    expect([...result.outsideLayout].sort()).toEqual([...odd].sort());
    expect(result.listed).toBe(1 + 2 + odd.length);
    const rows = (await rig.snap.session.query(`SELECT path, state, created_g, bytes, kind FROM snapshot_blobs WHERE path = ANY($1)`, [[stray, strayCore, known]])).rows;
    expect(rows.find((row) => row.path === stray)).toMatchObject({ state: 'orphan', created_g: null, bytes: 33, kind: 'pack' });
    expect(rows.find((row) => row.path === strayCore)).toMatchObject({ state: 'orphan', created_g: null, bytes: 44, kind: 'core' });
    expect(rows.find((row) => row.path === known)).toMatchObject({ state: 'uploaded', created_g: '1' });
    expect(Number((await rig.snap.session.query(`SELECT count(*)::int AS n FROM snapshot_blobs WHERE path = ANY($1)`, [odd])).rows[0]?.n)).toBe(0);
    expect(rig.blob.count('list')).toBe(1);
    expect((await rig.snap.session.query(`SELECT op, n, outcome FROM blob_ops`)).rows).toEqual([{ op: 'list', n: 1, outcome: 'ok' }]);
    expect(JSON.parse(rig.redis.strings.get(KEYS.audit) as string)).toMatchObject({ outcome: 'alert', orphans: 2, outside_layout: 3 });
  });

  test('backlog 264 a, end to end: an orphan the audit recorded is swept to `deleted` once it is older than 24 h (the migration fix)', async () => {
    const stray = validPath();
    rig.blob.files.set(stray, new Uint8Array(5));
    await auditAt(NOW);
    expect(await sweepAt(new Date(NOW.getTime() + 23 * HOUR))).toMatchObject({ status: 'ran', candidates: 0 }); // only 23 h since it was found
    const day2 = new Date(NOW.getTime() + 2 * DAY);
    const swept = await sweepAt(day2);
    expect(swept).toMatchObject({ status: 'ran', candidates: 1, deleted: [stray] });
    expect((await rig.snap.session.query(`SELECT state, created_g FROM snapshot_blobs WHERE path = $1`, [stray])).rows).toEqual([{ state: 'deleted', created_g: null }]);
    expect(rig.blob.files.has(stray)).toBe(false);
  });

  test('a ledger row `uploaded` that is not in the list is an ALERT (a pack); when it is the core a generation serves it is an INCIDENT', async () => {
    const pack = await blob({ ageMs: 5 * HOUR });
    rig.blob.files.delete(pack);
    const alert = await auditAt();
    expect(alert).toMatchObject({ outcome: 'alert', missing: [{ path: pack, kind: 'pack', served: false }] });
    // the served core
    await rig.reset();
    const corePath = await generation(1, 'served', { fenced: 2 * HOUR, served: 2 * HOUR });
    const hash = corePath.slice('s/v1/core/'.length, -'.json.gz'.length);
    await rig.snap.session.query(`INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, uploaded_at, staged_at) VALUES ($1, 'core', $2, 10, 'uploaded', 1, $3, $3)`, [corePath, hash, new Date(NOW.getTime() - 2 * HOUR)]);
    const incident = await auditAt();
    expect(incident).toMatchObject({ outcome: 'incident', missing: [{ path: corePath, kind: 'core', served: true }] });
    // the same core, present: all well
    await rig.reset();
    expect(await auditAt()).toMatchObject({ outcome: 'ok', missing: [], orphans: [] });
  });

  test('a row uploaded AFTER the list began is never "missing" (a run\'s own upload racing the list)', async () => {
    const young = await blob({ ageMs: -HOUR }); // uploaded one hour AFTER NOW
    rig.blob.files.delete(young);
    expect(await auditAt()).toMatchObject({ outcome: 'ok', missing: [] });
  });

  test('a `deleted` row whose file is still there (a crash between the mark and the `del`) goes back to `orphan`', async () => {
    const path = await blob({ ageMs: 5 * DAY });
    await rig.snap.session.query(`UPDATE snapshot_blobs SET state = 'deleted', deleted_at = $2 WHERE path = $1`, [path, NOW]);
    expect(await auditAt()).toMatchObject({ outcome: 'alert', resurrected: [path] });
    expect((await states())[path]).toBe('orphan');
  });

  test('a paginated list: pages of 2 over 5 files are three calls, three blob_ops rows, three advanced operations', async () => {
    rig.blob.pageSize = 2;
    for (let i = 0; i < 5; i += 1) rig.blob.files.set(validPath(), new Uint8Array(1));
    const result = await auditAt();
    expect(result).toMatchObject({ pages: 3, listed: 5 });
    expect(result.orphans).toHaveLength(5);
    expect(rig.blob.count('list')).toBe(3);
    expect((await rig.ledger.blobWindow(NOW)).byOp.list).toBe(3);
    expect((await rig.ledger.blobWindow(NOW)).advanced).toBe(3);
  });

  test('a list that fails halfway concludes NOTHING (no orphan, no alert), is counted, and is not retried within 24 h', async () => {
    rig.blob.pageSize = 2;
    for (let i = 0; i < 5; i += 1) rig.blob.files.set(validPath(), new Uint8Array(1));
    const missing = await blob({ ageMs: 5 * HOUR });
    rig.blob.files.delete(missing);
    rig.blob.failWhen((call) => call.op === 'list' && call.n >= 2, 'transient', 1);
    const result = await auditAt();
    expect(result).toMatchObject({ status: 'failed', outcome: 'failed', reason: 'list_failed', orphans: [], missing: [] });
    expect(Number((await rig.snap.session.query(`SELECT count(*)::int AS n FROM snapshot_blobs`)).rows[0]?.n)).toBe(1);
    expect((await rig.snap.session.query(`SELECT outcome FROM blob_ops ORDER BY id`)).rows).toEqual([{ outcome: 'ok' }, { outcome: 'failed' }]);
    expect(rig.redis.strings.has(KEYS.audit)).toBe(false); // an unfinished audit is not "done"
    expect(await auditAt(new Date(NOW.getTime() + 23 * HOUR))).toMatchObject({ status: 'skipped', reason: 'not_due' });
    expect(await auditAt(new Date(NOW.getTime() + 25 * HOUR))).toMatchObject({ status: 'ran', outcome: 'alert' });
  });

  test('weekly: a finished audit is not repeated for 7 days', async () => {
    expect((await auditAt()).status).toBe('ran');
    expect(await auditAt(new Date(NOW.getTime() + AUDIT_EVERY_MS - 1))).toMatchObject({ status: 'skipped', reason: 'not_due' });
    expect((await auditAt(new Date(NOW.getTime() + AUDIT_EVERY_MS))).status).toBe('ran');
    expect(rig.blob.count('list')).toBe(2);
  });

  test('a Redis that cannot be read is a skip, not a guess', async () => {
    rig.redis.failWhen((command) => command.name === 'get', 1);
    expect(await auditAt()).toMatchObject({ status: 'skipped', reason: 'redis_unavailable' });
    expect(rig.blob.count('list')).toBe(0);
  });

  test.each([
    { window: 1_450, status: 'ran' },
    { window: 1_451, status: 'skipped' },
  ])('AC-PUB-20: a window of $window: the audit is $status', async ({ window, status }) => {
    await seedWindow(window);
    const result = await auditAt();
    expect(result.status).toBe(status);
    if (status === 'skipped') {
      expect(result).toMatchObject({ reason: 'governor' });
      expect(rig.blob.count('list')).toBe(0);
    }
  });

  test('a runaway cursor stops at the page cap and concludes nothing', async () => {
    let calls = 0;
    const original = rig.blob.list.bind(rig.blob);
    rig.blob.list = async (prefix, cursor) => {
      calls += 1;
      const page = await original(prefix, cursor);
      return { ...page, cursor: 'forever' };
    };
    const result = await auditAt();
    expect(result).toMatchObject({ status: 'failed', reason: 'page_cap', orphans: [] });
    expect(calls).toBe(20);
  });
});

describe('steps 10 and 11 inside the publisher (options.retention)', () => {
  async function seed(n: number): Promise<void> {
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= n; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
  }

  test('off by default: a served run makes no `del` and no `list`', async () => {
    await seed(4);
    const result = await rig.run();
    expect(result.retention).toBeNull();
    expect(rig.blob.count('del') + rig.blob.count('list')).toBe(0);
  });

  test('on: a served run after 03:00 UTC runs the audit (first ever) and the sweep; the next run the same day runs neither', async () => {
    await seed(4);
    await rig.setTime('2026-12-25T04:00:00.000Z');
    const first = await rig.run({ options: { retention: true } });
    expect(first.outcome).toBe('served');
    expect(first.retention?.audit).toMatchObject({ status: 'ran', outcome: 'ok', listed: 2 });
    expect(first.retention?.sweep).toMatchObject({ status: 'ran', candidates: 0 });
    expect(rig.blob.count('list')).toBe(1);
    await rig.advance(2 * HOUR);
    const second = await rig.run({ options: { retention: true } });
    expect(second.retention?.sweep).toMatchObject({ status: 'skipped', reason: 'done_today' });
    expect(second.retention?.audit).toMatchObject({ status: 'skipped', reason: 'not_due' });
    expect(rig.blob.count('list')).toBe(1);
    await assertNoWrongPointer(rig, null);
  });

  test('an audit that finds the served core missing is an incident: the run is still `served` but its exit code is 1', async () => {
    await seed(4);
    await rig.setTime('2026-12-25T04:00:00.000Z');
    await rig.run({ options: { retention: true } });
    await rig.advance(8 * DAY); // the weekly audit is due again
    const result = await rig.run({
      options: { retention: true },
      hooks: {
        after: async (step) => {
          if (step === 'cas') rig.blob.files.delete(JSON.parse(rig.redis.current?.json as string).core.path as string);
        },
      },
    });
    expect(result.outcome).toBe('served');
    expect(result.retention?.audit).toMatchObject({ outcome: 'incident' });
    expect(result.exitCode).toBe(1);
  });

  test('a sweep that cannot read its marker is a skip and the served run stays served', async () => {
    await seed(4);
    await rig.setTime('2026-12-25T04:00:00.000Z');
    rig.redis.failWhen((command) => command.name === 'get' && command.key === KEYS.sweep, 1);
    const result = await rig.run({ options: { retention: true } });
    expect(result.outcome).toBe('served');
    expect(result.retention?.sweep).toMatchObject({ status: 'skipped', reason: 'redis_unavailable' });
    expect(await runRetention({ ledger: rig.ledger, blob: rig.blob, pointer: rig.redis, now: () => NOW })).toMatchObject({ error: null });
  });
});

describe('D14b-4-1 (the Checker\'s reproduction): the sweep never deletes the core of a generation Redis served less than 24 h ago', () => {
  async function seed(n: number): Promise<void> {
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1);
    await rig.snap.setActive(LABEL);
    for (let id = 1; id <= n; id += 1) await rig.snap.addPosting({ id, boardId: 10 });
  }
  const coreOf = async (g: number): Promise<string> => String((await rig.snap.session.query(`SELECT core_path FROM snapshot_generations WHERE g = $1`, [g])).rows[0]?.core_path);

  test('one publisher: g1 served 01:00; at 03:00 the CAS fails (g2 fenced, Redis still serves g1); at 05:00 step 0 serves g2 and the run serves g3 (Redis leaves g1 at 05:00); the sweep of the next day at 03:00:30 is 22 h later and keeps g1\'s core; the one after it deletes it', async () => {
    await seed(4);
    const options = { retention: true };
    await rig.setTime('2026-12-25T01:00:00.000Z');
    expect(await rig.run({ options })).toMatchObject({ outcome: 'served', g: 1 });
    await rig.setTime('2026-12-25T03:00:00.000Z');
    rig.redis.failWhen((command) => command.name === 'eval', 3);
    expect(await rig.run({ options })).toMatchObject({ outcome: 'redis_unavailable', reason: 'cas', g: 2 });
    expect(rig.redis.current?.g).toBe(1); // Redis still serves g1: g2 is fenced and nothing more
    expect((await rig.ledger.readGeneration(1))?.supersededAt).toBeNull();
    for (const hour of ['05', '07', '09', '11']) {
      await rig.setTime(`2026-12-25T${hour}:00:00.000Z`);
      expect((await rig.run({ options })).outcome).toBe('served');
    }
    expect(rig.redis.current?.g).toBe(6);
    // Redis stopped serving g1 at 05:00 (step 0 of that run served g2)
    expect((await rig.ledger.readGeneration(1))?.supersededAt).toBe('2026-12-25T05:00:00.000Z');
    const core1 = await coreOf(1);
    await rig.setTime('2026-12-26T03:00:30.000Z'); // 22 h after Redis stopped serving g1, 24 h and 30 s after the fence of g2
    const keep = await rig.run({ options });
    expect(keep.retention?.sweep).toMatchObject({ status: 'ran', failed: null });
    expect((await states())[core1], 'g1\'s core, served until 05:00 the day before').toBe('uploaded');
    expect(rig.blob.files.has(core1)).toBe(true);
    await assertSafe();
    // a day later g1 is old news and the sweep deletes it (the sweep still works)
    await rig.setTime('2026-12-27T03:00:30.000Z');
    const gone = await rig.run({ options });
    expect(gone.retention?.sweep?.deleted).toContain(core1);
    expect((await states())[core1]).toBe('deleted');
    expect(rig.blob.files.has(core1)).toBe(false);
    await assertSafe();
  });
});
