/**
 * The publication ledger in Postgres (row D14b-2, `docs/briefs/d14b-design.md` 4.1 and 4.7): what the pipeline knows about every Blob file it ever tried to publish, so it never lists or
 * heads Blob to find out. SQL only: no Blob, no Redis, no network, no clock (every instant arrives as a `Date` argument, so a test moves time without waiting).
 *
 * ONE TRANSACTION PER OPERATION, `lock_timeout` and `statement_timeout` set for that transaction only (`set_config(..., true)`: a pooler hands the next statement to another session). A lock
 * that is not granted in time is a typed `busy` error and nothing is half written. Every method checks a connection out of the pool it was given (`pg.Pool` satisfies `LedgerDb`) and gives it
 * back, destroyed when it emitted an error or a rollback failed.
 *
 * Its decisions equal the pure simulator of D14b-1 (`testing/ledger.ts`): `readPackLedger` is what the packer reads, `recordIntent` + `markUploaded` + `fence` do what `applyPlan` does,
 * `markBlobsDeleted` what `sweep` does (a differential test runs the same churn through both).
 *
 * THE FENCE (`fence`, design 4.7 step 6): ONE transaction that locks the generation row, takes the policy row `FOR SHARE`, compares the identity in the generation's `policy.json` sidecar
 * (label, activation instant, audit tail, field-policy digest, details-index hash) with it, then `UPDATE snapshot_pointer ... WHERE cut_at < $cut` (the monotonic trigger of migration 0000
 * stays the second line), and in the same transaction records `fenced`, the references of the core, the details and the seal day. A moved policy or a lost race is `abandoned` and
 * committed; a lock timeout leaves the generation `staged`.
 */
import { guardClient } from '../core/checkout.ts';
import { pointerSchema, type Pointer } from '../../lib/data/schema.ts';
import { sha256Hex } from '../snapshot/canonical.ts';
import { fieldPolicyDigest, policyFileSchema } from '../snapshot/sidecar.ts';
import type { SnapshotDb } from '../snapshot/types.ts';
import type { LedgerPack, PackLedger, PackPlan } from './types.ts';

/** What the ledger takes of the database: connections (the same shape as the builder's). A `pg.Pool` satisfies it. */
export type LedgerDb = SnapshotDb;
type Conn = Awaited<ReturnType<LedgerDb['connect']>>;

/** A blob is a candidate for the sweep only when it is OLDER than this (design 4.7 step 10, C1's grace). */
export const SWEEP_GRACE_MS = 24 * 3_600_000;
/** The last this-many FENCED generations always keep their blobs, served or not. */
export const KEEP_FENCED = 3;
/** The governor's window: a rolling 31 days (design 4.5), in elapsed hours, never calendar days. */
export const BLOB_WINDOW_MS = 31 * 24 * 3_600_000;
/** The sidecars of this many generations stay in Postgres (design 4.2). */
export const SIDECAR_KEEP = 5;
/** `blob_ops` rows older than this are pruned by the sweep (the governor's window is 31 days). */
export const BLOB_OPS_KEEP_MS = 62 * 24 * 3_600_000;
/** Connections tried for one transaction when `BEGIN` itself fails (a dead idle client of the pool). */
const BEGIN_ATTEMPTS = 5;
export const DEFAULT_LOCK_TIMEOUT_MS = 3_000;
export const DEFAULT_STATEMENT_TIMEOUT_MS = 30_000;

/** `put` and `list` are advanced operations (2,000 a month); `del` is NOT (S2b: it counts only toward the rate limit); `head` and `get` are simple operations. */
export const ADVANCED_OPS = ['put', 'list'] as const;
export const SIMPLE_OPS = ['head', 'get'] as const;
export type BlobOp = 'put' | 'del' | 'list' | 'head' | 'get';
export type BlobOpOutcome = 'started' | 'ok' | 'failed' | 'quota' | 'exists';

export const LEDGER_ERROR_CODES = [
  'busy', // a lock was not granted within `lock_timeout`: nothing was written, try again later
  'conflict', // the row is in a state that does not allow the operation (a second intent for a generation with another core, a generation that was abandoned, a blob that is not staged)
  'not_uploaded', // the fence refused: the core or a pack it references is not `uploaded` in the ledger
  'sidecar_missing', // the fence needs `g{N}/policy.json` and `g{N}/details-index.json` in the sidecars
  'sidecar_mismatch', // the sidecars contradict each other or the generation (a policy file of another generation, a details index whose hash is not the one the policy file states)
  'invalid', // the arguments do not describe one generation
] as const;
export type LedgerErrorCode = (typeof LEDGER_ERROR_CODES)[number];

export class LedgerError extends Error {
  readonly code: LedgerErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(code: LedgerErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'LedgerError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

const LOCK_NOT_AVAILABLE = '55P03';
/** The content-addressed layout of every Blob file (design 4.1): `s/v1/{core|pack}/{sha256}.json.gz`. */
const BLOB_LAYOUT = /^s\/v1\/(core|pack)\/([0-9a-f]{64})\.json\.gz$/;
const SIDECAR_PATH = /^g([1-9][0-9]*)\/(?:details-index|policy|manifest\.candidate)\.json$/;

/** True for exactly the three D14a sidecar files of a generation (`g{N}/details-index.json`, `g{N}/policy.json`, `g{N}/manifest.candidate.json`). */
export const isSidecarPath = (path: string): boolean => SIDECAR_PATH.test(path);

export type GenerationState = 'staged' | 'fenced' | 'served' | 'abandoned';

export interface GenerationRow {
  readonly g: number;
  readonly cutAt: string;
  readonly corePath: string;
  readonly coreSha256: string;
  readonly coreBytesGz: number;
  readonly coreBytesRaw: number;
  readonly pointer: Pointer;
  readonly state: GenerationState;
  readonly fencedAt: string | null;
  readonly servedAt: string | null;
  readonly supersededAt: string | null;
  /** The UTC day of the cut, when this generation sealed. */
  readonly sealedDay: string | null;
}

export interface BlobRow {
  readonly path: string;
  readonly kind: 'core' | 'pack';
  readonly sha256: string;
  readonly bytes: number;
  readonly state: 'staged' | 'uploaded' | 'deleted' | 'orphan';
  readonly createdG: number | null;
  readonly detailCount: number | null;
}

export type IntentResult = { readonly resumed: boolean; readonly staged: readonly string[] };
export type FenceResult =
  | { readonly outcome: 'fenced'; readonly already: boolean }
  | { readonly outcome: 'policy_moved'; readonly reason: string }
  | { readonly outcome: 'lost' };

export interface SweepCandidate {
  readonly path: string;
  readonly kind: 'core' | 'pack';
  readonly state: 'staged' | 'uploaded' | 'orphan';
  readonly bytes: number;
  readonly createdG: number | null;
}

export interface BlobWindow {
  /** The governor's number: the sum of `n` of `put` and `list` calls inside the window, failed and unfinished calls included. */
  readonly advanced: number;
  /** `head` and `get` calls (simple operations). */
  readonly simple: number;
  /** The sum of `n` per operation (`del` is informational: it is not an advanced operation). */
  readonly byOp: Readonly<Record<BlobOp, number>>;
  /** Rows (calls) inside the window. */
  readonly calls: number;
  /** Exclusive lower bound of the window, ISO. */
  readonly since: string;
}

export interface LedgerOptions {
  readonly lockTimeoutMs?: number;
  readonly statementTimeoutMs?: number;
}

const LIMITS_SQL = `SELECT set_config('lock_timeout', $1::text, true), set_config('statement_timeout', $2::text, true)`;
const text = (value: unknown): string => String(value);
const nullableText = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
const nullableNumber = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value));
const iso = (value: unknown): string => (value instanceof Date ? value.toISOString() : String(value));
const nullableIso = (value: unknown): string | null => (value === null || value === undefined ? null : iso(value));
const dayOf = (isoText: string): string => new Date(Date.parse(isoText)).toISOString().slice(0, 10);

/** The policy identity of the database NOW, at microsecond text precision (the same format as D14a's `readPolicyFence` and `policy.json`). */
const POLICY_SQL = `SELECT a.version, a.field_policy,
  to_char(a.activated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS activated_at,
  (SELECT to_char(max(activated_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') FROM policy_activations) AS last_activation_at
  FROM active_policy_version a FOR SHARE OF a`;

type Row = Record<string, unknown>;

function toGeneration(row: Row): GenerationRow {
  return {
    g: Number(row.g),
    cutAt: iso(row.cut_at),
    corePath: text(row.core_path),
    coreSha256: text(row.core_sha256),
    coreBytesGz: Number(row.core_bytes_gz),
    coreBytesRaw: Number(row.core_bytes_raw),
    pointer: pointerSchema.parse(row.pointer),
    state: text(row.state) as GenerationState,
    fencedAt: nullableIso(row.fenced_at),
    servedAt: nullableIso(row.served_at),
    supersededAt: nullableIso(row.superseded_at),
    sealedDay: nullableText(row.sealed_day),
  };
}

const GENERATION_COLUMNS = `g, cut_at, core_path, core_sha256, core_bytes_gz, core_bytes_raw, pointer, state, fenced_at, served_at, superseded_at, sealed_day::text AS sealed_day`;

function positiveInteger(name: string, value: number): number {
  if (!Number.isSafeInteger(value) || value < 1) throw new LedgerError('invalid', `${name} must be a positive whole number`, { [name]: value });
  return value;
}

export function createLedger(db: LedgerDb, options: LedgerOptions = {}) {
  const lockTimeoutMs = options.lockTimeoutMs ?? DEFAULT_LOCK_TIMEOUT_MS;
  const statementTimeoutMs = options.statementTimeoutMs ?? DEFAULT_STATEMENT_TIMEOUT_MS;

  /**
   * One transaction: connect, BEGIN, the limits, the work, COMMIT (or ROLLBACK and a typed error), release. A connection that is already dead when `BEGIN` is sent (a pool hands out an idle
   * client whose backend went away before the pool heard of it) is destroyed and the transaction is started again on a new one (up to `BEGIN_ATTEMPTS`: a pool may hold several dead idle clients): nothing had run, so nothing can run twice.
   */
  async function transaction<T>(work: (conn: Conn) => Promise<T>, mode: 'write' | 'read' = 'write'): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const conn = await db.connect();
      const guard = guardClient(conn);
      try {
        try {
          await conn.query(mode === 'read' ? 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY' : 'BEGIN');
        } catch (error) {
          guard.markBroken();
          if (attempt < BEGIN_ATTEMPTS) continue;
          throw error;
        }
        try {
          await conn.query(LIMITS_SQL, [`${lockTimeoutMs}ms`, `${statementTimeoutMs}ms`]);
          const result = await work(conn);
          await conn.query('COMMIT');
          return result;
        } catch (error) {
          await conn.query('ROLLBACK').catch(() => guard.markBroken());
          if (error instanceof LedgerError) throw error;
          if ((error as { code?: unknown } | null)?.code === LOCK_NOT_AVAILABLE) throw new LedgerError('busy', 'a lock was not granted in time; nothing was written', { lockTimeoutMs });
          throw error;
        }
      } finally {
        guard.release();
      }
    }
  }

  // ---- reading the ledger as the packer needs it -------------------------------------------------------------------------------------

  /** The packer's whole input from the ledger, in one read-only snapshot: the details rows, the UPLOADED packs (with their recorded gzip size, backlog 263, and the count they were sealed with) and the seal day. */
  async function readPackLedger(): Promise<PackLedger> {
    return transaction(async (conn) => {
      const details = new Map<string, { sha256: string; location: string }>();
      for (const row of (await conn.query(`SELECT posting_id::text AS id, sha256, location FROM snapshot_details`)).rows) details.set(text(row.id), { sha256: text(row.sha256), location: text(row.location) });
      const packs = new Map<string, LedgerPack>();
      for (const row of (await conn.query(`SELECT path, sha256, bytes, created_g, detail_count FROM snapshot_blobs WHERE kind = 'pack' AND state = 'uploaded'`)).rows) {
        packs.set(text(row.path), { path: text(row.path), sha256: text(row.sha256), bytesGz: Number(row.bytes), createdG: Number(row.created_g), size: Number(row.detail_count) });
      }
      const seal = (await conn.query(`SELECT max(sealed_day)::text AS day FROM snapshot_generations WHERE state IN ('fenced', 'served')`)).rows[0];
      return { details, packs, lastSealDay: nullableText(seal?.day) };
    }, 'read');
  }

  /** How many members of each sealed pack are live now (`snapshot_details` by location): the live counts of the design. */
  async function readLiveCounts(): Promise<Map<string, number>> {
    return transaction(async (conn) => {
      const counts = new Map<string, number>();
      for (const row of (await conn.query(`SELECT location, count(*)::int AS n FROM snapshot_details WHERE location <> 'rolling' GROUP BY location`)).rows) counts.set(text(row.location), Number(row.n));
      return counts;
    }, 'read');
  }

  async function readGeneration(g: number): Promise<GenerationRow | null> {
    return transaction(async (conn) => {
      const row = (await conn.query(`SELECT ${GENERATION_COLUMNS} FROM snapshot_generations WHERE g = $1::bigint`, [g])).rows[0];
      return row === undefined ? null : toGeneration(row);
    }, 'read');
  }

  /** The generation that won the fence last (state fenced or served, newest fence): what step 0 of the next run serves again after a crash between the fence and the CAS. */
  async function readLatestFenced(): Promise<GenerationRow | null> {
    return transaction(async (conn) => {
      const row = (await conn.query(`SELECT ${GENERATION_COLUMNS} FROM snapshot_generations WHERE fenced_at IS NOT NULL ORDER BY fenced_at DESC, g DESC LIMIT 1`)).rows[0];
      return row === undefined ? null : toGeneration(row);
    }, 'read');
  }

  /**
   * The generation the FENCE row (`snapshot_pointer`) names, when the ledger holds it as `fenced` or `served`: what step 0 compares Redis with (design 4.7 step 0, D14b-3-1). The fence row is
   * ordered by the cut and is never the caller's clock, so two publishers with the newest cut on the lower `g` (or two clocks that disagree) cannot make step 0 stop on `redis_ahead`.
   * `null` when nothing was fenced, or when the row names a generation the ledger does not know (a fence moved by hand).
   */
  async function readFenceGeneration(): Promise<GenerationRow | null> {
    return transaction(async (conn) => {
      const row = (await conn.query(`SELECT ${GENERATION_COLUMNS} FROM snapshot_generations WHERE state IN ('fenced', 'served') AND g = (SELECT g FROM snapshot_pointer LIMIT 1)`)).rows[0];
      return row === undefined ? null : toGeneration(row);
    }, 'read');
  }

  async function readBlob(path: string): Promise<BlobRow | null> {
    return transaction(async (conn) => {
      const row = (await conn.query(`SELECT path, kind, sha256, bytes, state, created_g, detail_count FROM snapshot_blobs WHERE path = $1`, [path])).rows[0];
      return row === undefined
        ? null
        : { path: text(row.path), kind: text(row.kind) as BlobRow['kind'], sha256: text(row.sha256), bytes: Number(row.bytes), state: text(row.state) as BlobRow['state'], createdG: nullableNumber(row.created_g), detailCount: nullableNumber(row.detail_count) };
    }, 'read');
  }

  // ---- intent, upload, fence, serve, abandon ------------------------------------------------------------------------------------------

  /**
   * Step 4 of the publish: the generation row `staged` and a `staged` blob row for the core and for every pack this run uploads (`plan.ledger.newPacks`; a path already `uploaded` is never touched).
   * A blob row that is `staged`, `deleted` or `orphan` is stated again from this plan (a retried seal, a swept pack that is sealed again, a path the audit found). Idempotent for the same generation
   * and the same core (`resumed`); another core for the same `g` is a `conflict`.
   */
  async function recordIntent(input: { readonly plan: PackPlan; readonly at: Date }): Promise<IntentResult> {
    const { plan, at } = input;
    const g = positiveInteger('generation', plan.core.value.generation);
    if (plan.pointer.generation !== g || plan.pointer.core.path !== plan.core.path || plan.pointer.core.sha256 !== plan.core.sha256) throw new LedgerError('invalid', 'the pointer does not describe the core of the plan', { g });
    return transaction(async (conn) => {
      const inserted = await conn.query(
        `INSERT INTO snapshot_generations (g, cut_at, core_path, core_sha256, core_bytes_gz, core_bytes_raw, pointer, state) VALUES ($1::bigint, $2::timestamptz, $3, $4, $5, $6, $7::jsonb, 'staged') ON CONFLICT (g) DO NOTHING`,
        [g, plan.core.value.cut_at, plan.core.path, plan.core.sha256, plan.core.bytesGz, plan.core.bytesRaw, JSON.stringify(plan.pointer)],
      );
      let resumed = false;
      if (inserted.rowCount === 0) {
        const existing = (await conn.query(`SELECT core_sha256, state FROM snapshot_generations WHERE g = $1::bigint FOR UPDATE`, [g])).rows[0];
        if (existing === undefined || text(existing.state) !== 'staged' || text(existing.core_sha256) !== plan.core.sha256) {
          throw new LedgerError('conflict', 'the generation already has a ledger row that is not this staged core', { g, state: existing === undefined ? 'gone' : text(existing.state) });
        }
        resumed = true;
      }
      const staged: string[] = [];
      const stage = async (path: string, kind: 'core' | 'pack', sha256: string, bytes: number, detailCount: number | null, createdG: number): Promise<void> => {
        const result = await conn.query(
          `INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, detail_count, staged_at) VALUES ($1, $2, $3, $4, 'staged', $5::bigint, $6, $7::timestamptz)
           ON CONFLICT (path) DO UPDATE SET state = 'staged', bytes = EXCLUDED.bytes, created_g = EXCLUDED.created_g, detail_count = EXCLUDED.detail_count, staged_at = EXCLUDED.staged_at, uploaded_at = NULL, deleted_at = NULL
           WHERE snapshot_blobs.state <> 'uploaded'`,
          [path, kind, sha256, bytes, createdG, detailCount, at],
        );
        if (result.rowCount === 1) staged.push(path);
      };
      await stage(plan.core.path, 'core', plan.core.sha256, plan.core.bytesGz, null, g);
      for (const pack of plan.ledger.newPacks) await stage(pack.path, 'pack', pack.sha256, pack.bytesGz, pack.size, pack.createdG);
      return { resumed, staged };
    });
  }

  /**
   * Step 5: the put succeeded (or the store said the hash path already exists). Records the gzip size ACTUALLY uploaded (`bytes`, default the staged size). A path already `uploaded` is
   * `already`; a path that is missing, deleted or an orphan is a `conflict` (a put without an intent).
   */
  async function markUploaded(input: { readonly path: string; readonly at: Date; readonly bytes?: number }): Promise<'marked' | 'already'> {
    const bytes = input.bytes === undefined ? null : positiveInteger('bytes', input.bytes);
    return transaction(async (conn) => {
      const updated = await conn.query(
        `UPDATE snapshot_blobs SET state = 'uploaded', uploaded_at = $2::timestamptz, bytes = coalesce($3::int, bytes) WHERE path = $1 AND state = 'staged'`,
        [input.path, input.at, bytes],
      );
      if (updated.rowCount === 1) return 'marked';
      const row = (await conn.query(`SELECT state FROM snapshot_blobs WHERE path = $1`, [input.path])).rows[0];
      if (row !== undefined && text(row.state) === 'uploaded') return 'already';
      throw new LedgerError('conflict', 'a blob can only be marked uploaded from staged', { path: input.path, state: row === undefined ? 'unknown' : text(row.state) });
    });
  }

  /**
   * Step 6, the fence. See the file header. `plan` supplies what the fence records: the references (the core and every pack it lists), the changes to `snapshot_details`, and whether the
   * generation sealed. Refuses (`not_uploaded`) when the core or a referenced pack is not `uploaded`.
   */
  async function fence(input: { readonly g: number; readonly plan: PackPlan; readonly at: Date }): Promise<FenceResult> {
    const { g, plan, at } = input;
    positiveInteger('generation', g);
    if (plan.core.value.generation !== g) throw new LedgerError('invalid', 'the plan is of another generation', { g });
    return transaction(async (conn) => {
      const row = (await conn.query(`SELECT ${GENERATION_COLUMNS} FROM snapshot_generations WHERE g = $1::bigint FOR UPDATE`, [g])).rows[0];
      if (row === undefined) throw new LedgerError('conflict', 'the generation has no intent', { g });
      const generation = toGeneration(row);
      if (generation.state === 'fenced' || generation.state === 'served') return { outcome: 'fenced', already: true };
      if (generation.state === 'abandoned') throw new LedgerError('conflict', 'the generation was abandoned', { g });
      if (generation.corePath !== plan.core.path || generation.coreSha256 !== plan.core.sha256) throw new LedgerError('conflict', 'the plan is not the core of the intent', { g });

      const abandon = async (): Promise<void> => {
        await conn.query(`UPDATE snapshot_generations SET state = 'abandoned' WHERE g = $1::bigint`, [g]);
      };

      // C6: the policy row is held FOR SHARE until the end of this transaction (an activation waits), and the identity of the cut is compared with it.
      const sidecars = await conn.query(`SELECT path, bytes, sha256 FROM snapshot_sidecars WHERE path = ANY($1::text[])`, [[`g${g}/policy.json`, `g${g}/details-index.json`]]);
      const byPath = new Map(sidecars.rows.map((sidecar) => [text(sidecar.path), sidecar]));
      const policySidecar = byPath.get(`g${g}/policy.json`);
      const indexSidecar = byPath.get(`g${g}/details-index.json`);
      if (policySidecar === undefined || indexSidecar === undefined) throw new LedgerError('sidecar_missing', 'the fence needs the policy file and the details index of the generation', { g, policy: policySidecar !== undefined, index: indexSidecar !== undefined });
      const policy = policyFileSchema.parse(JSON.parse(Buffer.from(policySidecar.bytes as Buffer).toString('utf8')));
      if (policy.g !== g || policy.details_index.path !== `g${g}/details-index.json`) throw new LedgerError('sidecar_mismatch', 'the policy file is of another generation', { g });
      if (policy.details_index.sha256 !== text(indexSidecar.sha256)) throw new LedgerError('sidecar_mismatch', 'the details index is not the one the policy file states', { g });
      const now = (await conn.query(POLICY_SQL)).rows[0];
      if (now === undefined) throw new LedgerError('conflict', 'active_policy_version has no row');
      const moved =
        policy.active_label !== text(now.version)
          ? 'label'
          : policy.activated_at !== text(now.activated_at)
            ? 'activated_at'
            : policy.last_activation_at !== nullableText(now.last_activation_at)
              ? 'last_activation_at'
              : policy.field_policy_digest !== fieldPolicyDigest(now.field_policy as Record<string, unknown>)
                ? 'field_policy'
                : null;
      if (moved !== null) {
        await abandon();
        return { outcome: 'policy_moved', reason: moved };
      }

      // Everything the core names must exist: the core and every pack it lists are `uploaded`.
      const referenced = [plan.core.path, ...plan.core.value.details.packs.map((pack) => pack.path)];
      const states = (await conn.query(`SELECT path FROM snapshot_blobs WHERE path = ANY($1::text[]) AND state = 'uploaded'`, [referenced])).rows.map((blob) => text(blob.path));
      const missing = referenced.filter((path) => !states.includes(path));
      if (missing.length > 0) throw new LedgerError('not_uploaded', 'the core or a pack it references is not uploaded in the ledger', { g, missing });

      const won = await conn.query(`UPDATE snapshot_pointer SET g = $1::bigint, cut_at = $2::timestamptz WHERE cut_at < $2::timestamptz`, [g, generation.cutAt]);
      if (won.rowCount === 0) {
        await abandon();
        return { outcome: 'lost' };
      }
      await conn.query(`UPDATE snapshot_generations SET state = 'fenced', fenced_at = $2::timestamptz, sealed_day = $3::date WHERE g = $1::bigint`, [g, at, plan.sealed === null ? null : dayOf(generation.cutAt)]);
      await conn.query(`INSERT INTO snapshot_blob_refs (g, path) SELECT $1::bigint, unnest($2::text[]) ON CONFLICT DO NOTHING`, [g, referenced]);
      await applyDetails(conn, plan.ledger.upserts, plan.ledger.removed);
      return { outcome: 'fenced', already: false };
    });
  }

  async function applyDetails(conn: Conn, upserts: PackPlan['ledger']['upserts'], removed: readonly string[]): Promise<void> {
    if (removed.length > 0) await conn.query(`DELETE FROM snapshot_details WHERE posting_id = ANY($1::bigint[])`, [removed]);
    if (upserts.length > 0) {
      await conn.query(
        `INSERT INTO snapshot_details (posting_id, sha256, location, since_g) SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[], $4::bigint[])
         ON CONFLICT (posting_id) DO UPDATE SET sha256 = EXCLUDED.sha256, location = EXCLUDED.location, since_g = EXCLUDED.since_g`,
        [upserts.map((upsert) => upsert.id), upserts.map((upsert) => upsert.sha256), upserts.map((upsert) => upsert.location), upserts.map((upsert) => upsert.sinceG)],
      );
    }
  }

  /**
   * Step 7: the Redis CAS returned 1. Only a `fenced` generation with no newer SERVED one becomes `served`, "newer" in the CAS's own order: the CUT first, then `g` (D14b-3-1: a publisher with the
   * newest cut and a lower `g` is served even when an older cut with a higher `g` already is). A newer pointer already won: the answer is `false`, nothing changes.
   */
  async function markServed(input: { readonly g: number; readonly at: Date }): Promise<boolean> {
    positiveInteger('generation', input.g);
    return transaction(async (conn) => {
      const updated = await conn.query(
        `UPDATE snapshot_generations SET state = 'served', served_at = $2::timestamptz
          WHERE g = $1::bigint AND state = 'fenced'
            AND NOT EXISTS (SELECT 1 FROM snapshot_generations n WHERE n.state = 'served' AND (n.cut_at > snapshot_generations.cut_at OR (n.cut_at = snapshot_generations.cut_at AND n.g > snapshot_generations.g)))`,
        [input.g, input.at],
      );
      if (updated.rowCount !== 1) return false;
      // The generation Redis served before stops being served NOW, not when its successor was fenced (D14b-4-1): an outage between the fence and the pointer update must not shorten the
      // 24 h the sweep keeps what a served generation references. Same transaction, same order (the cut, then `g`).
      await conn.query(
        `UPDATE snapshot_generations o SET superseded_at = $2::timestamptz
          FROM snapshot_generations me
          WHERE me.g = $1::bigint AND o.state = 'served' AND o.superseded_at IS NULL AND o.g <> me.g AND (o.cut_at < me.cut_at OR (o.cut_at = me.cut_at AND o.g < me.g))`,
        [input.g, input.at],
      );
      return true;
    });
  }

  /** A generation that will not be published (the build or the upload failed, a newer one won): `staged` becomes `abandoned`. Any other state is left alone and the answer is `false`. */
  async function markAbandoned(g: number): Promise<boolean> {
    positiveInteger('generation', g);
    return transaction(async (conn) => (await conn.query(`UPDATE snapshot_generations SET state = 'abandoned' WHERE g = $1::bigint AND state = 'staged'`, [g])).rowCount === 1);
  }

  /** Ids that left the results: their `snapshot_details` rows go (the fence does the same for its plan; this is the same step on its own). Returns how many rows went. */
  async function removeDepartedDetails(ids: readonly string[]): Promise<number> {
    if (ids.length === 0) return 0;
    return transaction(async (conn) => (await conn.query(`DELETE FROM snapshot_details WHERE posting_id = ANY($1::bigint[])`, [ids])).rowCount ?? 0);
  }

  // ---- the sweep ------------------------------------------------------------------------------------------------------------------------

  /**
   * AC-PUB-19: the blobs the sweep may delete now. A blob is a candidate when its row is `uploaded`, `staged` or `orphan`, it became available (upload, else intent) STRICTLY more than
   * `graceMs` (24 h) ago, and it is referenced by NO generation that is served now or was served within `graceMs` (its serve interval, `served_at` to `superseded_at`, which `markServed` sets when its SUCCESSOR is served, reaches into the
   * grace) and by none of the last `keepFenced` (3) fenced generations. It never lists Blob: the ledger has a row for every upload attempt.
   */
  async function sweepCandidates(input: { readonly now: Date; readonly graceMs?: number; readonly keepFenced?: number; readonly limit?: number }): Promise<SweepCandidate[]> {
    const graceMs = input.graceMs ?? SWEEP_GRACE_MS;
    const keepFenced = input.keepFenced ?? KEEP_FENCED;
    const since = new Date(input.now.getTime() - graceMs);
    return transaction(async (conn) => {
      const rows = (
        await conn.query(
          `WITH last_fenced AS (SELECT g FROM snapshot_generations WHERE fenced_at IS NOT NULL ORDER BY fenced_at DESC, g DESC LIMIT $2::int),
                protected AS (
                  SELECT g FROM last_fenced
                  UNION
                  SELECT g FROM snapshot_generations WHERE state = 'served' AND (superseded_at IS NULL OR superseded_at > $1::timestamptz)
                )
           SELECT b.path, b.kind, b.state, b.bytes, b.created_g FROM snapshot_blobs b
            WHERE b.state IN ('uploaded', 'staged', 'orphan')
              AND coalesce(b.uploaded_at, b.staged_at) < $1::timestamptz
              AND NOT EXISTS (SELECT 1 FROM snapshot_blob_refs r JOIN protected p ON p.g = r.g WHERE r.path = b.path)
            ORDER BY coalesce(b.uploaded_at, b.staged_at), b.path
            LIMIT $3::int`,
          [since, keepFenced, input.limit ?? 1_000_000],
        )
      ).rows;
      return rows.map((row) => ({ path: text(row.path), kind: text(row.kind) as SweepCandidate['kind'], state: text(row.state) as SweepCandidate['state'], bytes: Number(row.bytes), createdG: nullableNumber(row.created_g) }));
    }, 'read');
  }

  /**
   * The blobs are no longer ours to serve: their rows become `deleted`. Call it BEFORE the `del` (D14b-1 check, D14b-1-3): a crash between the two leaves a file with a `deleted` row, which the
   * audit finds as an orphan and sweeps again, never a row that says `uploaded` for a missing file. Returns the paths whose row changed.
   */
  async function markBlobsDeleted(input: { readonly paths: readonly string[]; readonly at: Date }): Promise<string[]> {
    if (input.paths.length === 0) return [];
    return transaction(async (conn) =>
      (
        await conn.query(`UPDATE snapshot_blobs SET state = 'deleted', deleted_at = $2::timestamptz WHERE path = ANY($1::text[]) AND state <> 'deleted' RETURNING path`, [input.paths, input.at])
      ).rows.map((row) => text(row.path)),
    );
  }

  /**
   * Rows that say `deleted` for files that may still exist (a `del` that failed or was never made, found by the audit) go back to `orphan`: no longer ours to serve, swept again once old enough
   * (they keep their upload instant). Returns the paths whose row changed.
   */
  async function markBlobsOrphan(input: { readonly paths: readonly string[] }): Promise<string[]> {
    if (input.paths.length === 0) return [];
    return transaction(async (conn) =>
      (await conn.query(`UPDATE snapshot_blobs SET state = 'orphan', deleted_at = NULL WHERE path = ANY($1::text[]) AND state = 'deleted' RETURNING path`, [input.paths])).rows.map((row) => text(row.path)),
    );
  }

  /** The weekly audit found these paths in Blob and not in the ledger: `orphan` rows with no generation, swept once they are older than the grace (from `at`). `sizes` holds the sizes the list returned; an unknown size is recorded as 1 byte. */
  async function recordOrphans(input: { readonly paths: readonly string[]; readonly at: Date; readonly sizes?: Readonly<Record<string, number>> }): Promise<string[]> {
    const rows = input.paths.flatMap((path) => {
      const layout = BLOB_LAYOUT.exec(path);
      return layout === null ? [] : [{ path, kind: layout[1] as 'core' | 'pack', sha256: layout[2] as string, bytes: Math.max(1, Math.trunc(input.sizes?.[path] ?? 1)) }];
    });
    if (rows.length === 0) return [];
    return transaction(async (conn) =>
      (
        await conn.query(
          `INSERT INTO snapshot_blobs (path, kind, sha256, bytes, state, created_g, staged_at)
           SELECT t.path, t.kind, t.sha256, t.bytes, 'orphan', NULL, $5::timestamptz FROM unnest($1::text[], $2::text[], $3::text[], $4::int[]) AS t(path, kind, sha256, bytes)
           ON CONFLICT (path) DO NOTHING RETURNING path`,
          [rows.map((row) => row.path), rows.map((row) => row.kind), rows.map((row) => row.sha256), rows.map((row) => row.bytes), input.at],
        )
      ).rows.map((row) => text(row.path)),
    );
  }

  /**
   * What the weekly audit compares: the paths a COMPLETE `list` returned against the ledger. `unknown`: not in the ledger. `deleted`: the ledger says `deleted` and the file is there. `missing`: the
   * ledger says `uploaded` (before `before`, the instant the list began) and the file is not there; `served` is true when that file is the core of the generation the fence names or of one served now.
   */
  async function auditCompare(input: { readonly listed: readonly string[]; readonly before: Date }): Promise<{ readonly unknown: string[]; readonly deleted: string[]; readonly missing: { readonly path: string; readonly kind: 'core' | 'pack'; readonly served: boolean }[] }> {
    return transaction(async (conn) => {
      const known = new Map((await conn.query(`SELECT path, state FROM snapshot_blobs WHERE path = ANY($1::text[])`, [input.listed])).rows.map((row) => [text(row.path), text(row.state)]));
      const missing = (
        await conn.query(
          `SELECT b.path, b.kind,
                  EXISTS (SELECT 1 FROM snapshot_generations g WHERE g.core_path = b.path AND ((g.state = 'served' AND g.superseded_at IS NULL) OR g.g = (SELECT p.g FROM snapshot_pointer p LIMIT 1))) AS served
             FROM snapshot_blobs b
            WHERE b.state = 'uploaded' AND b.uploaded_at <= $2::timestamptz AND NOT (b.path = ANY($1::text[])) ORDER BY b.path`,
          [input.listed, input.before],
        )
      ).rows;
      return {
        unknown: input.listed.filter((path) => !known.has(path)),
        deleted: input.listed.filter((path) => known.get(path) === 'deleted'),
        missing: missing.map((row) => ({ path: text(row.path), kind: text(row.kind) as 'core' | 'pack', served: row.served === true })),
      };
    }, 'read');
  }

  /** The instant of the newest `list` call of any outcome (the audit's retry throttle after a list that did not finish), or `null`. */
  async function lastListCall(): Promise<Date | null> {
    return transaction(async (conn) => {
      const row = (await conn.query(`SELECT max("at") AS at FROM blob_ops WHERE op = 'list'`)).rows[0];
      return row?.at === null || row?.at === undefined ? null : new Date(iso(row.at));
    }, 'read');
  }

  /** Deletes `blob_ops` rows older than `before` in batches of `batch`, each its own short transaction (`lock_timeout`). Returns how many went. The governor's window (31 days) is always younger. */
  async function pruneBlobOps(input: { readonly before: Date; readonly batch?: number }): Promise<number> {
    const batch = positiveInteger('batch', input.batch ?? 1_000);
    let total = 0;
    for (;;) {
      const removed = await transaction(
        async (conn) => (await conn.query(`DELETE FROM blob_ops WHERE id IN (SELECT id FROM blob_ops WHERE "at" < $1::timestamptz ORDER BY "at", id LIMIT $2::int)`, [input.before, batch])).rowCount ?? 0,
      );
      total += removed;
      if (removed < batch) return total;
    }
  }

  // ---- the Blob call log and the governor's window ------------------------------------------------------------------------------------

  /** One row per Blob call, written BEFORE the call (AC-PUB-12). Returns its id for `finishBlobOp`. */
  async function recordBlobOp(input: { readonly at: Date; readonly op: BlobOp; readonly n?: number; readonly path?: string | null; readonly g?: number | null }): Promise<number> {
    const n = positiveInteger('n', input.n ?? 1);
    return transaction(async (conn) => {
      const row = (
        await conn.query(`INSERT INTO blob_ops ("at", op, n, path, outcome, g) VALUES ($1::timestamptz, $2, $3, $4, 'started', $5::bigint) RETURNING id`, [input.at, input.op, n, input.path ?? null, input.g ?? null])
      ).rows[0];
      return Number(row?.id);
    });
  }

  /** The outcome of a call. A call that never finishes stays `started` and still counts. */
  async function finishBlobOp(id: number, outcome: Exclude<BlobOpOutcome, 'started'>): Promise<void> {
    await transaction(async (conn) => {
      const updated = await conn.query(`UPDATE blob_ops SET outcome = $2 WHERE id = $1::bigint`, [id, outcome]);
      if (updated.rowCount !== 1) throw new LedgerError('conflict', 'no such Blob call', { id });
    });
  }

  /** The rolling 31-day window ending at `now`: calls with `at` STRICTLY after `now - 31 days` (in elapsed hours), failed and unfinished ones included. */
  async function blobWindow(now: Date): Promise<BlobWindow> {
    const since = new Date(now.getTime() - BLOB_WINDOW_MS);
    return transaction(async (conn) => {
      const rows = (await conn.query(`SELECT op, sum(n)::bigint AS n, count(*)::int AS calls FROM blob_ops WHERE "at" > $1::timestamptz GROUP BY op`, [since])).rows;
      const byOp: Record<BlobOp, number> = { put: 0, del: 0, list: 0, head: 0, get: 0 };
      let calls = 0;
      for (const row of rows) {
        byOp[text(row.op) as BlobOp] = Number(row.n);
        calls += Number(row.calls);
      }
      return {
        advanced: ADVANCED_OPS.reduce((sum, op) => sum + byOp[op], 0),
        simple: SIMPLE_OPS.reduce((sum, op) => sum + byOp[op], 0),
        byOp,
        calls,
        since: since.toISOString(),
      };
    }, 'read');
  }

  // ---- the sidecars (the CompositeStore's half in Postgres) ---------------------------------------------------------------------------

  function sidecarGeneration(path: string): number {
    const match = SIDECAR_PATH.exec(path);
    if (match === null) throw new LedgerError('invalid', 'only the sidecars of a generation are kept in Postgres', { path });
    return Number(match[1]);
  }

  /** Writes (or replaces) one sidecar. The table's own CHECKs refuse any path that is not a sidecar and any `sha256` that is not the hash of the bytes. */
  async function putSidecar(path: string, bytes: Uint8Array, at: Date): Promise<void> {
    const g = sidecarGeneration(path);
    await transaction(async (conn) => {
      await conn.query(
        `INSERT INTO snapshot_sidecars (path, bytes, sha256, g, created_at) VALUES ($1, $2, $3, $4::bigint, $5::timestamptz)
         ON CONFLICT (path) DO UPDATE SET bytes = EXCLUDED.bytes, sha256 = EXCLUDED.sha256, g = EXCLUDED.g, created_at = EXCLUDED.created_at`,
        [path, Buffer.from(bytes), sha256Hex(bytes), g, at],
      );
    });
  }

  /** Writes one sidecar only if there is none: `true` when this call created it. */
  async function putSidecarIfAbsent(path: string, bytes: Uint8Array, at: Date): Promise<boolean> {
    const g = sidecarGeneration(path);
    return transaction(
      async (conn) =>
        (
          await conn.query(`INSERT INTO snapshot_sidecars (path, bytes, sha256, g, created_at) VALUES ($1, $2, $3, $4::bigint, $5::timestamptz) ON CONFLICT (path) DO NOTHING`, [
            path,
            Buffer.from(bytes),
            sha256Hex(bytes),
            g,
            at,
          ])
        ).rowCount === 1,
    );
  }

  async function getSidecar(path: string): Promise<Uint8Array | null> {
    return transaction(async (conn) => {
      const row = (await conn.query(`SELECT bytes FROM snapshot_sidecars WHERE path = $1`, [path])).rows[0];
      return row === undefined ? null : new Uint8Array(row.bytes as Buffer);
    }, 'read');
  }

  async function hasSidecar(path: string): Promise<boolean> {
    return transaction(async (conn) => (await conn.query(`SELECT 1 FROM snapshot_sidecars WHERE path = $1`, [path])).rows.length === 1, 'read');
  }

  /** Every sidecar path that starts with `prefix`, in code point order (the order `SnapshotStore.list` promises). */
  async function listSidecars(prefix: string): Promise<string[]> {
    return transaction(async (conn) => (await conn.query(`SELECT path FROM snapshot_sidecars WHERE starts_with(path, $1) ORDER BY path COLLATE "C"`, [prefix])).rows.map((row) => text(row.path)), 'read');
  }

  /**
   * The retention of design 4.2 and AC-PUB-9: the sidecars of the newest `keep` (5) generations stay, older ones go. The generation of the newest COMPLETE sidecar set (one with a candidate manifest,
   * the one `readPrevious` needs) is never removed, whatever the count. Returns the generations removed and the files.
   */
  async function pruneSidecars(keep: number = SIDECAR_KEEP): Promise<{ readonly removedGenerations: number[]; readonly removedFiles: number }> {
    positiveInteger('keep', keep);
    return transaction(async (conn) => {
      const deleted = await conn.query(
        `DELETE FROM snapshot_sidecars
          WHERE g NOT IN (SELECT DISTINCT g FROM snapshot_sidecars ORDER BY g DESC LIMIT $1::int)
            AND g <> coalesce((SELECT max(g) FROM snapshot_sidecars WHERE path ~ '^g[0-9]+/manifest\\.candidate\\.json$'), -1)
          RETURNING g`,
        [keep],
      );
      const removed = [...new Set(deleted.rows.map((row) => Number(row.g)))].sort((a, b) => a - b);
      return { removedGenerations: removed, removedFiles: deleted.rowCount ?? 0 };
    });
  }

  return {
    readPackLedger,
    readLiveCounts,
    readGeneration,
    readLatestFenced,
    readFenceGeneration,
    readBlob,
    recordIntent,
    markUploaded,
    fence,
    markServed,
    markAbandoned,
    removeDepartedDetails,
    sweepCandidates,
    markBlobsDeleted,
    markBlobsOrphan,
    recordOrphans,
    auditCompare,
    lastListCall,
    pruneBlobOps,
    recordBlobOp,
    finishBlobOp,
    blobWindow,
    putSidecar,
    putSidecarIfAbsent,
    getSidecar,
    hasSidecar,
    listSidecars,
    pruneSidecars,
  };
}

export type Ledger = ReturnType<typeof createLedger>;
