/**
 * Test support of the publisher (row D14b-3): the D14a snapshot rig (a REAL local PostgreSQL, `npm run test:db`), the D14b-2 ledger over its pool, the three fakes, a controlled clock and
 * `run()`, which plays one publisher run on an ephemeral runner (a fresh local store each time). Plus the state reader the fault table compares and the safety invariants. Test support only.
 */
import type pg from 'pg';
import { readPublication, type FakeBlobs } from './ledger.ts';
import { pointerSchema, type Pointer } from '../../../lib/data/schema.ts';
import { createMemoryStore } from '../../snapshot/store.ts';
import { AS_OF, createSnapshotRig, type SnapshotRig } from '../../snapshot/testing/rig.ts';
import type { SnapshotConn, SnapshotDb } from '../../snapshot/types.ts';
import { createLedger, type Ledger, type LedgerDb, type LedgerOptions } from '../ledger.ts';
import { publishGeneration, type PublishDeps, type PublishLog, type PublishResult } from '../publish.ts';
import { FakeBlob, FakePointer, FakeRevalidate, createClock } from './fakes.ts';
import { urlOf } from './synth.ts';

export interface PublishRig {
  readonly snap: SnapshotRig;
  ledger: Ledger;
  blob: FakeBlob;
  redis: FakePointer;
  reval: FakeRevalidate;
  readonly clock: ReturnType<typeof createClock>;
  readonly logs: { event: string; fields: Record<string, unknown> }[];
  /** Fresh fakes and an empty ledger, the fence and the policy as the migration made them, the clock at `AS_OF`. */
  reset(): Promise<void>;
  /** Moves the controlled clock of the publisher AND the cut (`jb.as_of`) to the same instant. */
  setTime(iso: string): Promise<void>;
  advance(ms: number): Promise<void>;
  /** A builder connection source whose cut is at `iso` whatever the rig's clock says (two publishers with two cuts). */
  dbAt(iso: string): SnapshotDb;
  deps(overrides?: Partial<PublishDeps>): PublishDeps;
  run(overrides?: Partial<PublishDeps>): Promise<PublishResult>;
  state(): Promise<RigState>;
  close(): Promise<void>;
}

export interface RigState {
  readonly generations: readonly { g: number; state: string }[];
  readonly blobs: readonly { path: string; kind: string; state: string }[];
  /** `snapshot_pointer.g` (the fence). */
  readonly fenceG: number;
  readonly redis: { currentG: number | null; intentG: number | null; attempt: Record<string, unknown> | null; health: Record<string, unknown> | null };
  readonly files: readonly string[];
  readonly ops: { total: number; byOutcome: Record<string, number> };
}

const TABLES = `blob_ops, snapshot_blob_refs, snapshot_blobs, snapshot_details, snapshot_sidecars, snapshot_generations`;

export async function createPublishRig(options: { readonly ledger?: LedgerOptions } = {}): Promise<PublishRig> {
  const snap = await createSnapshotRig();
  const clock = createClock(AS_OF);
  const logs: PublishRig['logs'] = [];
  const log: PublishLog = (event, fields) => {
    logs.push({ event, fields: { ...fields } });
  };

  const rig: PublishRig = {
    snap,
    ledger: createLedger(snap.pool, options.ledger),
    blob: new FakeBlob(),
    redis: new FakePointer(),
    reval: new FakeRevalidate(),
    clock,
    logs,
    async reset() {
      await snap.reset();
      await snap.session.query(`TRUNCATE ${TABLES} RESTART IDENTITY CASCADE`);
      await snap.session.query(`ALTER TABLE snapshot_pointer DISABLE TRIGGER snapshot_pointer_monotonic`);
      await snap.session.query(`UPDATE snapshot_pointer SET g = 0, cut_at = '-infinity'`);
      await snap.session.query(`ALTER TABLE snapshot_pointer ENABLE TRIGGER snapshot_pointer_monotonic`);
      rig.ledger = createLedger(snap.pool, options.ledger);
      rig.blob = new FakeBlob();
      rig.redis = new FakePointer();
      rig.reval = new FakeRevalidate();
      logs.length = 0;
      clock.set(AS_OF);
      await snap.setClock(AS_OF);
    },
    async setTime(iso) {
      clock.set(iso);
      await snap.setClock(iso);
      // every board was fetched healthy an hour before the new cut: its receipts are fresh (a window is 8 h), so the members stay visible however far the clock moves
      await snap.session.query(`UPDATE boards SET last_healthy_fetch_at = $1::timestamptz - interval '1 hour'`, [iso]);
    },
    async advance(ms) {
      await rig.setTime(new Date(clock.now().getTime() + ms).toISOString());
    },
    dbAt(iso) {
      return {
        async connect(): Promise<SnapshotConn> {
          const client = await snap.pool.connect();
          await client.query(`SELECT set_config('jb.as_of', $1, false)`, [iso]);
          return client as never;
        },
      };
    },
    deps(overrides = {}) {
      return {
        db: snap.counted,
        ledger: rig.ledger,
        local: createMemoryStore(),
        blob: rig.blob,
        pointer: rig.redis,
        revalidate: rig.reval,
        now: clock.now,
        urlOf,
        log,
        ...overrides,
      };
    },
    run: (overrides) => publishGeneration(rig.deps(overrides)),
    async state() {
      const rows = async (sql: string): Promise<Record<string, unknown>[]> => (await snap.session.query(sql)).rows;
      const generations = (await rows(`SELECT g::int AS g, state FROM snapshot_generations ORDER BY g`)).map((row) => ({ g: Number(row.g), state: String(row.state) }));
      const blobs = (await rows(`SELECT path, kind, state FROM snapshot_blobs ORDER BY path`)).map((row) => ({ path: String(row.path), kind: String(row.kind), state: String(row.state) }));
      const fenceG = Number((await rows(`SELECT g::int AS g FROM snapshot_pointer`))[0]?.g);
      const ops = await rows(`SELECT outcome, count(*)::int AS n FROM blob_ops GROUP BY outcome`);
      const intent = rig.redis.strings.get('snapshot:intent');
      const attempt = rig.redis.strings.get('snapshot:attempt');
      const health = rig.redis.strings.get('snapshot:health');
      return {
        generations,
        blobs,
        fenceG,
        redis: {
          currentG: rig.redis.current?.g ?? null,
          intentG: intent === undefined ? null : (JSON.parse(intent) as { g: number }).g,
          attempt: attempt === undefined ? null : (JSON.parse(attempt) as Record<string, unknown>),
          health: health === undefined ? null : (JSON.parse(health) as Record<string, unknown>),
        },
        files: [...rig.blob.files.keys()].sort(),
        ops: { total: ops.reduce((sum, row) => sum + Number(row.n), 0), byOutcome: Object.fromEntries(ops.map((row) => [String(row.outcome), Number(row.n)])) },
      };
    },
    async close() {
      await snap.close();
    },
  };
  await rig.reset();
  return rig;
}

/**
 * The invariants that must hold after ANY run, whatever failed in it (AC-PUB-16, "no wrong pointer at any point"):
 *   - Redis points at nothing, or at a generation the ledger FENCED (never one that is staged or abandoned);
 *   - Redis is never ahead of the fence (`snapshot_pointer`), and never behind `floor` (the pointer it had before the run);
 *   - the pointer's core, and every pack the core lists, exists in Blob, hashes to its name and parses (a reader can serve it);
 *   - every core the ledger marks `uploaded` as referenced by a fenced generation exists in Blob.
 */
export async function assertNoWrongPointer(rig: PublishRig, floor: { cutUs: number; g: number } | null): Promise<{ g: number | null }> {
  const state = await rig.state();
  const current = rig.redis.current;
  if (current === null) {
    if (floor !== null) throw new Error('the pointer in Redis disappeared');
    return { g: null };
  }
  const pointer: Pointer = pointerSchema.parse(JSON.parse(current.json));
  if (pointer.generation !== current.g) throw new Error('the hash fields disagree with the pointer JSON');
  const row = state.generations.find((generation) => generation.g === current.g);
  if (row === undefined || !(row.state === 'fenced' || row.state === 'served')) throw new Error(`Redis points at generation ${current.g}, which the ledger holds as ${row?.state ?? 'unknown'}`);
  if (current.g > state.fenceG) throw new Error('Redis is ahead of the fence');
  if (floor !== null && (Number(current.cut_us) < floor.cutUs || (Number(current.cut_us) === floor.cutUs && current.g < floor.g))) throw new Error('the pointer moved backwards');
  readPublication({ files: rig.blob.files } as unknown as FakeBlobs, pointer); // throws when a file is missing, altered or does not parse
  return { g: current.g };
}

export async function floorOf(rig: PublishRig): Promise<{ cutUs: number; g: number } | null> {
  const current = rig.redis.current;
  return current === null ? null : { cutUs: Number(current.cut_us), g: current.g };
}

/** What a Postgres kill looks like to the ledger: the pool hands out clients whose backend is terminated just before their `k`th statement after `arm`. */
export interface KillSwitch {
  readonly db: LedgerDb;
  /** The next ledger statement number `k` (1-based, counted from now) is preceded by a termination of its own backend. */
  arm(k: number): void;
  disarm(): void;
  readonly fired: () => boolean;
}

export function killSwitch(pool: pg.Pool, admin: pg.Client): KillSwitch {
  let remaining = 0;
  let fired = false;
  return {
    arm(k) {
      remaining = k;
      fired = false;
    },
    disarm() {
      remaining = 0;
    },
    fired: () => fired,
    db: {
      async connect(): Promise<SnapshotConn> {
        const client = await pool.connect();
        const pid = (client as unknown as { processID: number }).processID;
        return {
          query: (async (text: string, values?: unknown[]) => {
            if (remaining > 0) {
              remaining -= 1;
              if (remaining === 0) {
                fired = true;
                await admin.query(`SELECT pg_terminate_backend($1)`, [pid]);
                await new Promise((resolve) => setTimeout(resolve, 30));
              }
            }
            return client.query(text, values);
          }) as never,
          release: (destroy?: boolean) => client.release(destroy),
          on: (event: 'error', listener: (error: Error) => void) => client.on(event, listener),
          removeListener: (event: 'error', listener: (error: Error) => void) => client.removeListener(event, listener),
        };
      },
    },
  };
}
