// Row D14b-2: two connections and a dying connection against the ledger, on a REAL local PostgreSQL (npm run test:db).
//   - the fence and the intent under a held lock: `lock_timeout` is respected and nothing is half written (`busy`);
//   - two fences racing for the fence row: the one with the older cut loses cleanly, and the row ends on the newer cut;
//   - two intents for one generation: one creates it, the other resumes (same core) or is refused (another core);
//   - crash cases: the connection dies between the intent and the fence, in the middle of the fence, and in the middle of the intent: the next read sees `staged` and nothing served, and the retry works.
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { createLedger, LedgerError, type Ledger } from './ledger.ts';
import { planPublication } from './pack.ts';
import { createLedgerRig, type LedgerRig } from './testing/pgLedger.ts';
import { emptyLedger, range, synthGeneration, urlOf } from './testing/synth.ts';
import type { PackLedger, PackPlan } from './types.ts';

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
const T0 = Date.parse('2026-12-20T06:00:00.000Z');
const iso = (ms: number): string => new Date(ms).toISOString();
const plan = (g: number, cutMs: number, members = range(1, 5), base: PackLedger = emptyLedger()): PackPlan =>
  planPublication({ ...synthGeneration({ g, cutAt: iso(cutMs), members }), ledger: base, urlOf, limits: { packMax: 6, rollingMax: 6 } });

/** A separate connection of the test's own (not the ledger's pool). */
async function holder(): Promise<pg.Client> {
  return rig.db.connect();
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** Waits until `n` backends of this database wait for a lock whose statement starts with `startsWith`; returns their pids. */
async function waiters(n: number, startsWith: string): Promise<number[]> {
  for (let attempt = 0; attempt < 250; attempt += 1) {
    const rows = (await rig.session.query(`SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1`, [`${startsWith}%`])).rows;
    if (rows.length >= n) return rows.map((row) => Number(row.pid));
    await sleep(20);
  }
  throw new Error(`no ${n} backends waiting for a lock on "${startsWith}"`);
}

describe('lock_timeout is respected and a timed-out operation writes nothing', () => {
  test('a fence that cannot take the fence row in time is `busy`, takes about the lock timeout, and leaves the generation staged with no reference and no detail; once the lock is gone it fences', async () => {
    const p = plan(1, T0);
    await rig.stage(p, new Date(T0));
    const lock = await holder();
    await lock.query('BEGIN');
    await lock.query('UPDATE snapshot_pointer SET g = g');
    const short = rig.ledgerWith({ lockTimeoutMs: 250 });
    const started = Date.now();
    const error = await short.fence({ g: 1, plan: p, at: new Date(T0 + 1000) }).catch((e: unknown) => e);
    const elapsed = Date.now() - started;
    expect(error).toBeInstanceOf(LedgerError);
    expect((error as LedgerError).code).toBe('busy');
    expect(elapsed).toBeGreaterThanOrEqual(200);
    expect(elapsed).toBeLessThan(3_000);
    expect(await ledger.readGeneration(1)).toMatchObject({ state: 'staged', fencedAt: null, sealedDay: null });
    expect((await rig.session.query(`SELECT (SELECT count(*) FROM snapshot_blob_refs)::int AS refs, (SELECT count(*) FROM snapshot_details)::int AS details`)).rows[0]).toEqual({ refs: 0, details: 0 });
    // the connection the failed fence used is back in the pool in a clean state
    expect((await ledger.readGeneration(1))?.state).toBe('staged');
    await lock.query('ROLLBACK');
    expect(await short.fence({ g: 1, plan: p, at: new Date(T0 + 2000) })).toEqual({ outcome: 'fenced', already: false });
    await lock.end();
  });

  test('an intent that waits for another connection\'s uncommitted row of the same generation is `busy`; when that row commits with another core, the intent is a conflict; when it rolls back, the intent goes through', async () => {
    const p = plan(7, T0);
    const other = plan(7, T0, range(40, 3));
    const lock = await holder();
    const short = rig.ledgerWith({ lockTimeoutMs: 250 });
    await lock.query('BEGIN');
    await lock.query(`INSERT INTO snapshot_generations (g, cut_at, core_path, core_sha256, core_bytes_gz, core_bytes_raw, pointer) VALUES (7, $1, $2, $3, 1, 1, '{}')`, [iso(T0), other.core.path, other.core.sha256]);
    await expect(short.recordIntent({ plan: p, at: new Date(T0) })).rejects.toMatchObject({ code: 'busy' });
    await lock.query('COMMIT');
    await expect(short.recordIntent({ plan: p, at: new Date(T0) })).rejects.toMatchObject({ code: 'conflict' });
    expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_blobs`)).rows[0]?.n).toBe(0); // the refused intent staged nothing
    await rig.session.query(`DELETE FROM snapshot_generations`);
    await lock.query('BEGIN');
    await lock.query(`INSERT INTO snapshot_generations (g, cut_at, core_path, core_sha256, core_bytes_gz, core_bytes_raw, pointer) VALUES (7, $1, $2, $3, 1, 1, '{}')`, [iso(T0), other.core.path, other.core.sha256]);
    const waiting = short.recordIntent({ plan: p, at: new Date(T0) }).catch((e: unknown) => e);
    expect(((await waiting) as LedgerError).code).toBe('busy');
    await lock.query('ROLLBACK');
    expect((await short.recordIntent({ plan: p, at: new Date(T0) })).resumed).toBe(false);
    await lock.end();
  });
});

describe('two connections racing', () => {
  test('two intents for one generation at once: with the same core one creates the row and the other resumes it; with another core the second is refused', async () => {
    const p = plan(3, T0);
    const [a, b] = await Promise.all([ledger.recordIntent({ plan: p, at: new Date(T0) }), ledger.recordIntent({ plan: p, at: new Date(T0) })]);
    expect([a.resumed, b.resumed].sort()).toEqual([false, true]);
    expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_generations`)).rows[0]?.n).toBe(1);
    await rig.reset();
    const other = plan(3, T0, range(50, 4));
    const results = await Promise.allSettled([ledger.recordIntent({ plan: p, at: new Date(T0) }), ledger.recordIntent({ plan: other, at: new Date(T0) })]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ code: 'conflict' });
    // exactly one core is staged, and it is the winner's
    const winner = results[0]?.status === 'fulfilled' ? p : other;
    expect((await ledger.readGeneration(3))?.coreSha256).toBe(winner.core.sha256);
  });

  test('two fences waiting for the fence row at once: the row ends on the newer cut, and a generation that lost is abandoned with no reference and no detail (repeated, the order of the two is the database\'s)', async () => {
    const outcomes = new Set<string>();
    for (let round = 0; round < 6; round += 1) {
      await rig.reset();
      const older = plan(1, T0, range(1, 4));
      const newer = plan(2, T0 + HOUR, range(100, 4));
      await rig.stage(older, new Date(T0));
      await rig.stage(newer, new Date(T0 + HOUR));
      const lock = await holder();
      await lock.query('BEGIN');
      await lock.query('UPDATE snapshot_pointer SET g = g');
      const long = rig.ledgerWith({ lockTimeoutMs: 10_000 });
      const first = long.fence({ g: 1, plan: older, at: new Date(T0 + 1000) });
      const second = long.fence({ g: 2, plan: newer, at: new Date(T0 + HOUR + 1000) });
      await waiters(2, 'UPDATE snapshot_pointer SET g = $1');
      await lock.query('COMMIT');
      await lock.end();
      const [one, two] = await Promise.all([first, second]);
      expect(two.outcome).toBe('fenced'); // the newer cut always wins
      expect((await rig.session.query(`SELECT g::text FROM snapshot_pointer`)).rows).toEqual([{ g: '2' }]);
      outcomes.add(one.outcome);
      if (one.outcome === 'lost') {
        expect((await ledger.readGeneration(1))?.state).toBe('abandoned');
        expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_blob_refs WHERE g = 1`)).rows[0]?.n).toBe(0);
        expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_details WHERE posting_id < 100`)).rows[0]?.n).toBe(0);
      } else {
        expect(one.outcome).toBe('fenced');
        expect((await ledger.readGeneration(1))?.state).toBe('fenced');
        expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_details`)).rows[0]?.n).toBe(8);
      }
      expect((await ledger.readGeneration(2))?.state).toBe('fenced');
      expect((await ledger.readLatestFenced())?.g).toBe(2);
    }
    expect([...outcomes].every((outcome) => outcome === 'lost' || outcome === 'fenced')).toBe(true);
  });

  test('a fence holds the policy row shared: an activation that wants it exclusively waits for the fence, and a fence that starts after the activation sees the moved policy', async () => {
    const p = plan(1, T0);
    await rig.stage(p, new Date(T0));
    const lock = await holder();
    await lock.query('BEGIN');
    await lock.query('UPDATE snapshot_pointer SET g = g'); // keeps the fence waiting AFTER it has taken the policy row FOR SHARE
    const long = rig.ledgerWith({ lockTimeoutMs: 10_000 });
    const fencing = long.fence({ g: 1, plan: p, at: new Date(T0 + 1000) });
    await waiters(1, 'UPDATE snapshot_pointer SET g = $1');
    const activator = await holder();
    await activator.query('BEGIN');
    await activator.query(`SET LOCAL lock_timeout = '200ms'`);
    const refused = await activator.query(`UPDATE active_policy_version SET version = 'rules-ledger-2'`).then(() => 'granted', (e: { code?: string }) => e.code);
    expect(refused).toBe('55P03'); // the share lock of the fence blocks the activation until the fence ends
    await activator.query('ROLLBACK');
    await lock.query('COMMIT');
    expect(await fencing).toEqual({ outcome: 'fenced', already: false });
    await activator.query(`UPDATE active_policy_version SET version = 'rules-ledger-2'`); // now it goes through
    const late = plan(2, T0 + HOUR);
    await rig.stage(late, new Date(T0 + HOUR)); // sidecars written under the NEW policy
    await activator.query(`UPDATE active_policy_version SET version = 'rules-ledger-3'`);
    expect(await ledger.fence({ g: 2, plan: late, at: new Date(T0 + HOUR + 1) })).toEqual({ outcome: 'policy_moved', reason: 'label' });
    await lock.end();
    await activator.end();
  });
});

describe('crash cases: the next read sees `staged` and nothing served', () => {
  test('the process dies between the intent and the fence: the generation is staged, the blobs are staged or uploaded, nothing is referenced, nothing is served, the fence row and the packer\'s ledger are what they were; the retry fences', async () => {
    const first = plan(1, T0);
    expect((await rig.publish(first, new Date(T0))).outcome).toBe('fenced');
    const before = await ledger.readPackLedger();
    const second = plan(2, T0 + HOUR, range(1, 8), before);
    // a run on its own pool: intent, the first pack uploaded, then every one of its connections is killed
    const own = new (await import('pg')).default.Pool({ connectionString: rig.db.url, max: 2 });
    own.on('error', () => undefined);
    const dying = createLedger(own);
    await dying.recordIntent({ plan: second, at: new Date(T0 + HOUR) });
    const pack = second.ledger.newPacks[0];
    if (pack !== undefined) await dying.markUploaded({ path: pack.path, at: new Date(T0 + HOUR), bytes: pack.bytesGz });
    await rig.session.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'idle'`);
    await own.end().catch(() => undefined);
    // the next reads (the first ledger's pool may have lost an idle connection too: it must come back)
    expect(await ledger.readGeneration(2)).toMatchObject({ state: 'staged', fencedAt: null, servedAt: null, sealedDay: null });
    expect(await ledger.readGeneration(1)).toMatchObject({ state: 'served', supersededAt: null });
    expect((await ledger.readLatestFenced())?.g).toBe(1);
    expect((await rig.session.query(`SELECT g::text FROM snapshot_pointer`)).rows).toEqual([{ g: '1' }]);
    expect((await rig.session.query(`SELECT count(*)::int AS n FROM snapshot_blob_refs WHERE g = 2`)).rows[0]?.n).toBe(0);
    const after = await ledger.readPackLedger();
    expect([...after.details]).toEqual([...before.details]);
    expect(after.lastSealDay).toBe(before.lastSealDay);
    expect([...after.packs.keys()].sort()).toEqual([...before.packs.keys(), ...(pack === undefined ? [] : [pack.path])].sort()); // only the pack that WAS uploaded is known
    // the retry: the same members, a new generation number; the uploaded pack is re-used, the rest is staged, and the fence wins
    const retry = plan(3, T0 + 2 * HOUR, range(1, 8), after);
    if (pack !== undefined) expect(retry.newPacks.find((candidate) => candidate.path === pack.path)?.alreadyUploaded).toBe(true);
    expect((await rig.publish(retry, new Date(T0 + 2 * HOUR))).outcome).toBe('fenced');
    expect(await ledger.markAbandoned(2)).toBe(true); // the dead run's generation is closed by the next run
    expect((await ledger.readGeneration(1))?.supersededAt).toBe(iso(T0 + 2 * HOUR));
  });

  test('the connection dies in the middle of the fence (blocked on the fence row): the transaction rolls back whole; generation staged, previous generation not superseded, nothing referenced; the same fence then succeeds', async () => {
    const first = plan(1, T0);
    await rig.publish(first, new Date(T0));
    const second = plan(2, T0 + HOUR, range(1, 7), await ledger.readPackLedger());
    await rig.stage(second, new Date(T0 + HOUR));
    const lock = await holder();
    await lock.query('BEGIN');
    await lock.query('UPDATE snapshot_pointer SET g = g');
    const long = rig.ledgerWith({ lockTimeoutMs: 10_000 });
    const fencing = long.fence({ g: 2, plan: second, at: new Date(T0 + HOUR + 1000) }).catch((e: unknown) => e);
    const [pid] = await waiters(1, 'UPDATE snapshot_pointer SET g = $1');
    await rig.session.query(`SELECT pg_terminate_backend($1)`, [pid]);
    const error = await fencing;
    expect(error).toBeInstanceOf(Error);
    expect((error as { code?: string }).code).toBe('57P01');
    await lock.query('ROLLBACK');
    await lock.end();
    expect(await ledger.readGeneration(2)).toMatchObject({ state: 'staged', fencedAt: null, sealedDay: null });
    expect(await ledger.readGeneration(1)).toMatchObject({ state: 'served', supersededAt: null });
    expect((await rig.session.query(`SELECT g::text FROM snapshot_pointer`)).rows).toEqual([{ g: '1' }]);
    expect((await rig.session.query(`SELECT (SELECT count(*) FROM snapshot_blob_refs WHERE g = 2)::int AS refs, (SELECT count(*) FROM snapshot_details WHERE since_g = 2)::int AS details`)).rows[0]).toEqual({ refs: 0, details: 0 });
    // the pool survived: the very next fence on it works
    expect(await ledger.fence({ g: 2, plan: second, at: new Date(T0 + HOUR + 2000) })).toEqual({ outcome: 'fenced', already: false });
  });

  test('the connection dies in the middle of the intent: neither the generation row nor a blob row is left; the intent then goes through', async () => {
    const p = plan(1, T0);
    const lock = await holder();
    await lock.query('BEGIN');
    await lock.query(`INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, detail_count) VALUES ($1, 'core', $2, 5, 'staged', 9, NULL)`, [p.core.path, p.core.sha256]); // not committed
    const long = rig.ledgerWith({ lockTimeoutMs: 10_000 });
    const intent = long.recordIntent({ plan: p, at: new Date(T0) }).catch((e: unknown) => e);
    const [pid] = await waiters(1, 'INSERT INTO snapshot_blobs');
    await rig.session.query(`SELECT pg_terminate_backend($1)`, [pid]);
    expect(((await intent) as { code?: string }).code).toBe('57P01');
    await lock.query('ROLLBACK');
    await lock.end();
    expect((await rig.session.query(`SELECT (SELECT count(*) FROM snapshot_generations)::int AS gens, (SELECT count(*) FROM snapshot_blobs)::int AS blobs`)).rows[0]).toEqual({ gens: 0, blobs: 0 });
    expect((await ledger.recordIntent({ plan: p, at: new Date(T0) })).resumed).toBe(false);
  });
});

test('a ledger over a pool whose connection errors is not poisoned: after an error event the next operation works on a fresh connection', async () => {
  const p = plan(1, T0);
  await ledger.recordIntent({ plan: p, at: new Date(T0) });
  await rig.session.query(`SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid() AND state = 'idle'`);
  await sleep(50);
  expect(await ledger.readGeneration(1)).toMatchObject({ state: 'staged' });
});
