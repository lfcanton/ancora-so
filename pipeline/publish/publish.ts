/**
 * The publisher (row D14b-3, `docs/briefs/d14b-design.md` 4.7, steps 0 to 9; the sweep and the audit, steps 10 and 11, are D14b-4). ONE run publishes at most one generation:
 *
 *   0 reconcile   Postgres ahead of Redis (a crash between the fence and the CAS): serve the stored pointer again, zero Blob operations.
 *   1 build       `buildGeneration` UNCHANGED into the `CompositeStore`; `policy_moved` stops here with no Blob operation.
 *   2 pack        the pure packer (D14b-1): the core, the packs to seal, the ledger changes, the planned operations.
 *   3 governor    stop or degrade BEFORE any upload (window from `blob_ops`).
 *   4 intent      the generation and every blob staged in the ledger, in one transaction.
 *   5 upload      packs first, then the core; a `blob_ops` row BEFORE every call, its outcome after; an already `uploaded` path is never uploaded again.
 *   6 fence       the D14b-2 ledger operation (policy row `FOR SHARE`, identity compare, `snapshot_pointer`): a moved identity or a lost cut race is `abandoned`, Redis untouched.
 *   7 pointer     `snapshot:intent`, then the CAS script; the pointer never moves backwards.
 *   8 revalidate  one POST; a failure is logged, never fatal.
 *   9 report      `snapshot:attempt` and `snapshot:health`, on EVERY outcome, stops included.
 *
 * Everything outside Postgres is a PORT (`ports.ts`): the publisher takes ports, never the environment, and never copies an error's text into a log line or a thrown message (a port
 * error is reduced to its class and kind), so no token and no URL with credentials can leave through it (AC-PUB-26 groundwork). No clock is read here: `deps.now()` is the only one.
 *
 * A thrown error that is not a typed outcome (a dead Postgres connection, a defect) propagates as a CRASH: nothing is written after it, and the next run repairs from the ledger
 * (design 4.8). `snapshot:attempt` then goes stale and the probe alerts on "no attempt for 3 h".
 */
import type { Pointer } from '../../lib/data/schema.ts';
import type { Taxonomy } from '../../lib/taxonomy.ts';
import { buildGeneration } from '../snapshot/build.ts';
import { canonicalJson } from '../snapshot/canonical.ts';
import type { SnapshotStore } from '../snapshot/store.ts';
import { SnapshotError, type BuildHooks, type BuildOptions, type SnapshotDb } from '../snapshot/types.ts';
import { createCompositeStore } from './compositeStore.ts';
import { decideGovernor, GOVERNOR_LINES, type GovernorDecision } from './governor.ts';
import { LedgerError, type GenerationRow, type Ledger } from './ledger.ts';
import { planPublication } from './pack.ts';
import { BlobPortError, KEYS, PUT_OPTIONS, type BlobPort, type CasPath, type PointerPort, type PointerState, type RevalidatePort } from './ports.ts';
import { readGeneration, type GenerationParts } from './readGeneration.ts';
import { runRetention, type RetentionResult } from './retention.ts';
import { PublishError, type PackLimits, type PackPlan, type PackedFile, type PlannedOps } from './types.ts';

/** Every typed end of a run. The first eight are the brief's; `redis_ahead`, `upload_failed` and `busy` are the ones the design's text needs (reported in the row's notes). */
export const PUBLISH_OUTCOMES = [
  'served', // the CAS moved the pointer: readers see the new generation
  'abandoned', // the fence refused (a moved policy identity or a lost cut race), or a newer pointer was already there: Redis untouched, the files are swept later
  'policy_moved', // the active policy moved while the generation was built: nothing was uploaded
  'budget_stop', // the governor held the run back (the hard cap, exit code 3, or the degraded cadence, exit code 0): no upload
  'blob_quota', // a `put` was refused for quota: every further Blob call of the run stopped
  'core_too_large', // the core is over the gzip limit: refused before any Blob call
  'reconciled', // a reconcile-only run (step 0 alone): the pointer in Redis is the one Postgres fenced
  'redis_unavailable', // Redis failed three times in a row: the pointer step is left to step 0 of the next run
  'redis_ahead', // Redis holds a pointer newer than anything Postgres fenced: impossible by construction, so the run stops and alerts
  'upload_failed', // a `put` failed twice (a transient error) or was refused: the staged generation is abandoned
  'busy', // the fence did not get its lock in time (an activation in flight): nothing was written, the generation stays staged, the next run recovers
] as const;
export type PublishOutcome = (typeof PUBLISH_OUTCOMES)[number];

export const PUBLISH_STEPS = ['reconcile', 'build', 'pack', 'governor', 'intent', 'upload', 'fence', 'pointer_intent', 'cas', 'served', 'revalidate', 'report', 'retention'] as const;
export type PublishStep = (typeof PUBLISH_STEPS)[number];

export interface PublishHooks {
  /** Called after each step finished (the test seam that simulates a crash between two steps: throw from it). */
  after?(step: PublishStep): void | Promise<void>;
}

export type LogFields = Readonly<Record<string, string | number | boolean | null>>;
export type PublishLog = (event: string, fields: LogFields) => void;

export interface PublishOptions {
  readonly build?: BuildOptions;
  /** The builder's own test seam (move the world between two phases of the build). */
  readonly buildHooks?: BuildHooks;
  readonly limits?: Partial<PackLimits>;
  /** Run step 0 only and answer `reconciled` (the repair run of the probe's runbook). */
  readonly reconcileOnly?: boolean;
  /** Steps 10 and 11 (row D14b-4): after a SERVED run, the daily sweep and the weekly audit, each when due and allowed by the governor. Off by default: the CLI of D14b-5 turns it on. */
  readonly retention?: boolean;
}

export interface PublishDeps {
  /** The builder's connections (the cut). */
  readonly db: SnapshotDb;
  readonly ledger: Ledger;
  /** Everything the builder writes that is not a sidecar: the runner's temporary directory (`fsStore`) in production, a memory store in tests. NEVER a remote store (one `has` per member). */
  readonly local: SnapshotStore;
  readonly blob: BlobPort;
  readonly pointer: PointerPort;
  readonly revalidate: RevalidatePort;
  /** The only clock. */
  readonly now: () => Date;
  /** A monotonic millisecond counter (durations of the builder's report only). */
  readonly clock?: () => number;
  /** The absolute URL of an immutable file by its path (the core names its packs before they exist). */
  readonly urlOf: (path: string) => string;
  /** Waits between two tries of a retried call. Default: no wait (tests); the CLI passes a real one. */
  readonly sleep?: (ms: number) => Promise<void>;
  readonly log?: PublishLog;
  readonly options?: PublishOptions;
  readonly taxonomy?: Taxonomy;
  readonly hooks?: PublishHooks;
}

export type ReconcileResult =
  | { readonly kind: 'none' } // nothing fenced yet, or Redis already serves the newest fenced generation
  | { readonly kind: 'repaired'; readonly g: number; readonly cas: 0 | 1 } // Postgres was ahead: its stored pointer was served again (cas 0: a newer pointer won meanwhile)
  | { readonly kind: 'marked'; readonly g: number } // Redis already had it; only the ledger state was behind (a crash between the CAS and `markServed`)
  | { readonly kind: 'redis_ahead'; readonly g: number }
  | { readonly kind: 'redis_unavailable' };

export interface BlobCallCounts {
  /** `put` calls this run, retries and "already exists" answers included. */
  readonly put: number;
  readonly del: number;
  readonly list: number;
}

export interface PublishResult {
  readonly outcome: PublishOutcome;
  /** What the CLI should exit with (design 4.5: 3 for the hard cap). 0 for a run that is not a failure, 1 for the rest; D14b-5 may refine. */
  readonly exitCode: number;
  /** The generation this run built, or null when it stopped before the build. */
  readonly g: number | null;
  readonly cutAt: string | null;
  /** A finer reason inside the outcome (`policy_moved`, `lost`, `cadence`, `hard_cap`, `cas_refused`...), or null. */
  readonly reason: string | null;
  readonly reconcile: ReconcileResult;
  readonly governor: GovernorDecision | null;
  readonly planned: PlannedOps | null;
  /** SHA-256 of the canonical core bytes this run planned, or null when it stopped before packing. */
  readonly coreHash: string | null;
  /** Which CAS path answered the last CAS of this run (`eval` or `fallback`), or null when no CAS was answered. */
  readonly casPath: CasPath | null;
  readonly blobCalls: BlobCallCounts;
  /** Paths this run uploaded (created) and paths the store already held. */
  readonly uploaded: { readonly created: readonly string[]; readonly existed: readonly string[] };
  readonly pointer: Pointer | null;
  readonly revalidated: boolean | null;
  /** Whether the two report keys were written (a failing Redis leaves them false: logged, never fatal; a stop with no good health to carry writes none). */
  readonly reported: { readonly attempt: boolean; readonly health: boolean };
  /** Steps 10 and 11 (`options.retention`), or null when they did not run. An audit `incident` (the served core is missing from Blob) raises `exitCode` to at least 1. */
  readonly retention: RetentionResult | null;
}

/** The ledger window of the governor is ALWAYS read from `blob_ops`: the run counts what it attempts, not what the port says. */
const REDIS_RETRIES = 2;
const PUT_RETRIES = 1;
const REDIS_RETRY_DELAY_MS = 500;
const PUT_RETRY_DELAY_MS = 1_000;

/** A failure of a port that is not one of its typed errors: a defect or a crash. Carries the port and the class name only, never a message. */
export class PublishFailure extends Error {
  readonly port: string;
  readonly errorName: string;
  constructor(port: string, errorName: string) {
    super(`the ${port} port failed unexpectedly (${errorName})`);
    this.name = 'PublishFailure';
    this.port = port;
    this.errorName = errorName;
  }
}

const SECRET_PATTERNS: readonly RegExp[] = [
  /vercel_blob_rw_[A-Za-z0-9_-]+/g, // a Blob read-write token
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@]+@/gi, // a URL with credentials
  /\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, // an Authorization header value
  /\b(?:token|secret|password|apikey|api_key|sig|signature)=[^\s&"']+/gi, // a credential in a query string
];

/** Redacts anything that looks like a credential from a text that is about to be logged. Defence in depth: the publisher never logs an error's text in the first place. */
export function redactText(text: string): string {
  let out = text;
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, '[redacted]');
  return out;
}

/** The stored `snapshot:health` with the attempt added, when it holds a good value (an object whose `health` is not null); else `null`: there is nothing good to carry. */
function carryHealth(stored: string | null, attempt: { readonly at: string; readonly outcome: string; readonly reason: string | null }): string | null {
  if (stored === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(stored);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.health !== 'object' || record.health === null) return null;
  return canonicalJson({ ...record, attempt });
}

const errorClass = (error: unknown): string => (error instanceof Error ? error.name : typeof error);
const cutUsOf = (cutAt: string): string => (BigInt(Date.parse(cutAt)) * BigInt(1_000)).toString();
const isoOf = (date: Date): string => date.toISOString();

/** `snapshot:current` ordering as the CAS script sees it: `cut_us` first, then `g`. Negative: `a` is older than `b`. */
function comparePointer(a: { readonly cutUs: string; readonly g: number }, b: { readonly cutUs: string; readonly g: number }): number {
  const cut = BigInt(a.cutUs) - BigInt(b.cutUs);
  if (cut !== BigInt(0)) return cut < BigInt(0) ? -1 : 1;
  return a.g === b.g ? 0 : a.g < b.g ? -1 : 1;
}

const stateKey = (state: PointerState): { cutUs: string; g: number } => ({ cutUs: state.cut_us, g: state.g });

export async function publishGeneration(deps: PublishDeps): Promise<PublishResult> {
  const { ledger, blob, pointer, revalidate, now } = deps;
  const wait = deps.sleep ?? (async () => undefined);
  const clock = deps.clock ?? (() => performance.now());
  const options = deps.options ?? {};
  const log = (event: string, fields: LogFields = {}): void => {
    if (deps.log === undefined) return;
    deps.log(event, Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, typeof value === 'string' ? redactText(value) : value])));
  };
  const hook = async (step: PublishStep): Promise<void> => {
    await deps.hooks?.after?.(step);
  };

  const calls = { put: 0, del: 0, list: 0 };
  const created: string[] = [];
  const existed: string[] = [];
  let quotaStop = false;
  let reconcile: ReconcileResult = { kind: 'none' };
  let governor: GovernorDecision | null = null;
  let parts: GenerationParts | null = null;
  let plan: PackPlan | null = null;
  let g: number | null = null;
  let cutAt: string | null = null;
  let revalidated: boolean | null = null;
  let windowOps: number | null = null;
  let casPath: CasPath | null = null;
  const composite = createCompositeStore({ ledger, local: deps.local, now });

  // ---- Redis, with retries -----------------------------------------------------------------------------------------------------------

  async function redis<T>(what: string, call: () => Promise<T>): Promise<{ readonly ok: true; readonly value: T } | { readonly ok: false }> {
    for (let attempt = 0; attempt <= REDIS_RETRIES; attempt += 1) {
      try {
        return { ok: true, value: await call() };
      } catch (error) {
        log('redis_error', { call: what, attempt: attempt + 1, error: errorClass(error) });
        if (attempt < REDIS_RETRIES) await wait(REDIS_RETRY_DELAY_MS);
      }
    }
    return { ok: false };
  }

  // ---- step 9, the report keys, written on every outcome ------------------------------------------------------------------------------

  async function finish(outcome: PublishOutcome, extra: { readonly reason?: string | null; readonly exitCode?: number } = {}): Promise<PublishResult> {
    const failure = outcome === 'blob_quota' || outcome === 'core_too_large' || outcome === 'redis_unavailable' || outcome === 'redis_ahead' || outcome === 'upload_failed' || outcome === 'busy';
    const exitCode = extra.exitCode ?? (failure ? 1 : 0);
    const reason = extra.reason ?? null;
    const at = isoOf(now());
    // The reason and the exit code ride in the attempt (D14b-3-3): a degraded-cadence wait (exit 0) and the hard cap (exit 3) are told apart by the probe.
    const attempt = { at, g, outcome, reason, exit_code: exitCode, window_ops: windowOps, hard_cap: GOVERNOR_LINES.hardCap, degraded: governor?.degraded ?? false };
    const attemptFields = { at, outcome, reason };
    const reported = { attempt: false, health: false };
    const attemptWrite = await redis('set', () => pointer.set(KEYS.attempt, canonicalJson(attempt)));
    reported.attempt = attemptWrite.ok;
    // The health: this build's own when the run built, else the LAST GOOD value carried forward (its own instant stays) with the attempt beside it; with no good value yet, NOTHING is
    // written, never `{ health: null }` over a good one (D14b-3-2).
    let healthJson: string | null = null;
    if (parts !== null) {
      healthJson = canonicalJson({ v: 1, at, g: parts.generation, cut_at: parts.cutAt, health: parts.health, attempt: attemptFields });
    } else {
      const previous = await redis('get', () => pointer.get(KEYS.health));
      if (previous.ok) healthJson = carryHealth(previous.value, attemptFields);
      log('health_carried', { carried: healthJson !== null, read: previous.ok });
    }
    if (healthJson !== null) {
      const healthWrite = await redis('set', () => pointer.set(KEYS.health, healthJson as string));
      reported.health = healthWrite.ok;
    }
    if (!reported.attempt || (healthJson !== null && !reported.health)) log('report_incomplete', { attempt: reported.attempt, health: reported.health });
    await hook('report');
    if (parts !== null && (outcome === 'served' || outcome === 'abandoned')) {
      try {
        await composite.pruneSidecars();
      } catch (error) {
        log('prune_failed', { error: errorClass(error) });
      }
    }
    if (outcome !== 'served') log('outcome', { outcome, g, exit_code: exitCode, window_ops: windowOps });
    return {
      outcome,
      exitCode,
      g,
      cutAt,
      reason,
      reconcile,
      governor,
      planned: plan?.planned ?? null,
      coreHash: plan?.core.sha256 ?? null,
      casPath,
      blobCalls: { ...calls },
      uploaded: { created: [...created], existed: [...existed] },
      pointer: outcome === 'served' ? (plan?.pointer ?? null) : null,
      revalidated,
      reported,
      retention: null,
    };
  }

  // ---- the pointer: intent, CAS, serve (step 7, and step 0's repair) -------------------------------------------------------------------

  /** One CAS and what follows it. `1`: served (the ledger is told). `0`: Redis is checked once, because a lost answer to a CAS that DID apply retries as `0` while our pointer is current. */
  async function moveRedis(row: { readonly g: number; readonly pointer: Pointer }): Promise<{ readonly ok: false } | { readonly ok: true; readonly cas: 0 | 1; readonly current: boolean }> {
    const json = canonicalJson(row.pointer);
    const cas = await redis('evalCas', () => pointer.evalCas(json, cutUsOf(row.pointer.cut_at), row.g));
    if (!cas.ok) return { ok: false };
    casPath = cas.value.path;
    if (cas.value.value === 1) return { ok: true, cas: 1, current: true };
    const read = await redis('hget', () => pointer.hget());
    return { ok: true, cas: 0, current: read.ok && read.value !== null && read.value.g === row.g && read.value.cut_us === cutUsOf(row.pointer.cut_at) };
  }

  async function markServed(row: { readonly g: number }): Promise<void> {
    const marked = await ledger.markServed({ g: row.g, at: now() });
    if (!marked) log('mark_served_false', { g: row.g }); // a newer generation is already served, or this one was served already: logged, never an error (D14b-2 note)
  }

  async function revalidateOnce(): Promise<boolean> {
    try {
      await revalidate.post();
      return true;
    } catch (error) {
      log('revalidate_failed', { error: errorClass(error) });
      return false;
    }
  }

  // ---- step 0 --------------------------------------------------------------------------------------------------------------------------

  async function stepReconcile(): Promise<'ok' | 'redis_unavailable' | 'redis_ahead'> {
    // Redis is compared with the FENCE ROW (`snapshot_pointer` and its generation), design 4.7 step 0: ordered by the cut, never by a caller's clock (D14b-3-1).
    const latest: GenerationRow | null = await ledger.readFenceGeneration();
    if (latest === null) {
      reconcile = { kind: 'none' };
      return 'ok';
    }
    const current = await redis('hget', () => pointer.hget());
    if (!current.ok) {
      reconcile = { kind: 'redis_unavailable' };
      return 'redis_unavailable';
    }
    const target = { cutUs: cutUsOf(latest.pointer.cut_at), g: latest.g };
    const order = current.value === null ? -1 : comparePointer(stateKey(current.value), target);
    if (order > 0) {
      reconcile = { kind: 'redis_ahead', g: latest.g };
      log('redis_ahead', { postgres_g: latest.g, redis_g: current.value?.g ?? null });
      return 'redis_ahead';
    }
    if (order === 0) {
      // Redis already serves the newest fenced generation. A crash between the CAS and `markServed` leaves the ledger behind: catch it up.
      if (latest.state === 'fenced') {
        await markServed(latest);
        reconcile = { kind: 'marked', g: latest.g };
      } else {
        reconcile = { kind: 'none' };
      }
      return 'ok';
    }
    // Postgres is ahead of Redis (or Redis has no pointer): serve the stored pointer again. The core is `uploaded` by construction (the fence refuses otherwise): zero Blob operations.
    const moved = await moveRedis(latest);
    if (!moved.ok) {
      reconcile = { kind: 'redis_unavailable' };
      return 'redis_unavailable';
    }
    if (moved.cas === 1 || moved.current) {
      await markServed(latest);
      if (moved.cas === 1) await revalidateOnce();
    } else {
      log('reconcile_cas_refused', { g: latest.g });
    }
    reconcile = { kind: 'repaired', g: latest.g, cas: moved.cas };
    return 'ok';
  }

  // Early ledger locks (step 0, build, pack, governor, intent, upload) are a typed `busy` outcome (CLI exit 9), not a crash: the wording "could not start" after work may have begun was misleading (D14b-5-5 a).
  let stage: PublishStep | 'read' = 'reconcile';
  const EARLY_STAGES: ReadonlySet<string> = new Set(['reconcile', 'build', 'read', 'pack', 'governor', 'intent', 'upload']);
  try {
    const step0 = await stepReconcile();
    await hook('reconcile');
    if (step0 === 'redis_unavailable') return finish('redis_unavailable', { reason: 'reconcile' });
    if (step0 === 'redis_ahead') return finish('redis_ahead', { reason: 'reconcile' });
    if (options.reconcileOnly === true) return finish('reconciled');

    // ---- step 1: build ---------------------------------------------------------------------------------------------------------------------
    stage = 'build';

    try {
      const report = await buildGeneration({ db: deps.db, store: composite, clock, options: options.build, hooks: options.buildHooks, taxonomy: deps.taxonomy });
      g = report.g;
      cutAt = report.cutAt;
      log('built', { g, members: report.postings, view_rows: report.viewRows });
    } catch (error) {
      if (error instanceof SnapshotError && error.code === 'policy_moved') {
        log('policy_moved', { stage: 'build' });
        return finish('policy_moved', { reason: 'build' });
      }
      throw error;
    }
    await hook('build');
    stage = 'read';
    parts = await readGeneration(composite, g, deps.taxonomy);

    // ---- step 2: pack ----------------------------------------------------------------------------------------------------------------------
    stage = 'pack';

    try {
      plan = planPublication({ ...parts, ledger: await ledger.readPackLedger(), urlOf: deps.urlOf, deletesDue: 0, taxonomy: deps.taxonomy, limits: options.limits });
    } catch (error) {
      if (error instanceof PublishError && error.code === 'core_too_large') {
        log('core_too_large', { bytes_raw: Number(error.details.bytesRaw), bytes_gz: Number(error.details.bytesGz), limit: Number(error.details.limit) });
        return finish('core_too_large');
      }
      throw error;
    }
    await hook('pack');

    // ---- step 3: governor ------------------------------------------------------------------------------------------------------------------
    stage = 'governor';

    const window = await ledger.blobWindow(now());
    windowOps = window.advanced;
    const latestFenced = await ledger.readLatestFenced();
    const servedAgeMs = latestFenced === null ? null : now().getTime() - Date.parse(latestFenced.fencedAt ?? latestFenced.cutAt);
    governor = decideGovernor({ window: window.advanced, planned: plan.planned.core + plan.planned.packs, servedAgeMs });
    if (governor.alert) log('budget_alert', { window: governor.window, planned: governor.planned, degraded: governor.degraded });
    await hook('governor');
    if (governor.action === 'stop') return finish('budget_stop', { reason: 'hard_cap', exitCode: governor.exitCode });
    if (governor.action === 'wait_cadence') return finish('budget_stop', { reason: 'cadence', exitCode: governor.exitCode });

    // ---- step 4: intent in the ledger --------------------------------------------------------------------------------------------------------
    stage = 'intent';

    const intent = await ledger.recordIntent({ plan, at: now() });
    await hook('intent');

    // ---- step 5: upload, packs first, then the core ----------------------------------------------------------------------------------------
    stage = 'upload';

    /** One Blob call with its `blob_ops` row BEFORE it and the outcome after it (AC-PUB-12): a failed call counts. */
    async function putFile(file: PackedFile): Promise<'created' | 'exists' | 'quota' | 'failed'> {
      if (quotaStop) return 'quota'; // a quota answer stops every further Blob call of the run: no row, no call (AC-PUB-17)
      for (let attempt = 0; attempt <= PUT_RETRIES; attempt += 1) {
        const opId = await ledger.recordBlobOp({ at: now(), op: 'put', n: 1, path: file.path, g });
        calls.put += 1;
        try {
          const result = await blob.put(file.path, file.gz, PUT_OPTIONS);
          await ledger.finishBlobOp(opId, result.status === 'exists' ? 'exists' : 'ok');
          return result.status;
        } catch (error) {
          if (!(error instanceof BlobPortError)) {
            await ledger.finishBlobOp(opId, 'failed').catch(() => undefined);
            throw new PublishFailure('blob', errorClass(error));
          }
          if (error.kind === 'exists') {
            await ledger.finishBlobOp(opId, 'exists');
            return 'exists';
          }
          if (error.kind === 'quota') {
            await ledger.finishBlobOp(opId, 'quota');
            quotaStop = true;
            return 'quota';
          }
          await ledger.finishBlobOp(opId, 'failed');
          log('put_failed', { path: file.path, kind: error.kind, attempt: attempt + 1 });
          if (error.kind === 'transient' && attempt < PUT_RETRIES) {
            await wait(PUT_RETRY_DELAY_MS);
            continue;
          }
          return 'failed';
        }
      }
      return 'failed';
    }

    const staged = new Set(intent.staged);
    const files: PackedFile[] = [...plan.newPacks.filter((pack) => !pack.alreadyUploaded), plan.core].filter((file) => staged.has(file.path));
    for (const file of files) {
      const status = await putFile(file);
      if (status === 'quota' || status === 'failed') {
        await ledger.markAbandoned(plan.core.value.generation);
        return finish(status === 'quota' ? 'blob_quota' : 'upload_failed', { reason: file.path === plan.core.path ? 'core' : 'pack' });
      }
      (status === 'created' ? created : existed).push(file.path);
      await ledger.markUploaded({ path: file.path, at: now(), bytes: file.bytesGz });
    }
    await hook('upload');

    // ---- step 6: the fence -------------------------------------------------------------------------------------------------------------------
    stage = 'fence';

    let fenced: Awaited<ReturnType<Ledger['fence']>>;
    try {
      fenced = await ledger.fence({ g, plan, at: now() });
    } catch (error) {
      // A lock that was not granted in time is a typed end of the run, not a crash (D14b-3-4): nothing was written, the generation stays `staged` and its files are swept later.
      if (error instanceof LedgerError && error.code === 'busy') {
        log('fence_busy', { g });
        return finish('busy', { reason: 'fence' });
      }
      throw error;
    }
    await hook('fence');
    if (fenced.outcome === 'policy_moved') {
      log('abandoned', { g, reason: 'policy_moved', moved: fenced.reason });
      return finish('abandoned', { reason: 'policy_moved' });
    }
    if (fenced.outcome === 'lost') {
      log('abandoned', { g, reason: 'lost' });
      return finish('abandoned', { reason: 'lost' });
    }

    // ---- step 7: the pointer -------------------------------------------------------------------------------------------------------------------
    stage = 'pointer_intent';

    const intentJson = canonicalJson({ g, cut_at: plan.pointer.cut_at, core_sha256: plan.core.sha256, at: isoOf(now()) });
    const intentWrite = await redis('set', () => pointer.set(KEYS.intent, intentJson));
    await hook('pointer_intent');
    if (!intentWrite.ok) return finish('redis_unavailable', { reason: 'intent' });
    const moved = await moveRedis({ g, pointer: plan.pointer });
    await hook('cas');
    if (!moved.ok) return finish('redis_unavailable', { reason: 'cas' });
    if (moved.cas === 0 && !moved.current) {
      log('cas_refused', { g });
      return finish('abandoned', { reason: 'cas_refused' });
    }
    await markServed({ g });
    await hook('served');

    // ---- step 8: revalidate (not fatal) ---------------------------------------------------------------------------------------------------------

    stage = 'revalidate';
    revalidated = await revalidateOnce();
    await hook('revalidate');

    const served = await finish('served');
    if (options.retention !== true) {
      log('outcome', { outcome: served.outcome, g: served.g, exit_code: served.exitCode, window_ops: windowOps });
      return served;
    }

    // ---- steps 10 and 11: the sweep and the audit (never fatal) ---------------------------------------------------------------------------------
    const retention = await runRetention({ ledger, blob, pointer, now, log: deps.log === undefined ? undefined : log });
    await hook('retention');
    const final: PublishResult = { ...served, retention, exitCode: retention.audit?.outcome === 'incident' ? Math.max(served.exitCode, 1) : served.exitCode };
    log('outcome', { outcome: final.outcome, g: final.g, exit_code: final.exitCode, window_ops: windowOps });
    return final;
  } catch (error) {
    if (error instanceof LedgerError && error.code === 'busy' && EARLY_STAGES.has(stage)) {
      log('lock_busy', { step: stage });
      return finish('busy', { reason: stage });
    }
    throw error;
  }
}
