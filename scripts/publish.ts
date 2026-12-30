// `npm run publish` (row D14b-5): ONE publication run of the snapshot pipeline (design 4.7 steps 0 to 11). It reads `DATABASE_URL` (plus `ALLOW_REMOTE_DB=1`, a DIRECT
// host and TLS on a non-loopback URL: the same D29 guard as ingest/purge/report/db:migrate), `SNAPSHOT_DIR` (the local `fsStore` the builder works in), and the three adapters'
// environment:
//   BLOB_READ_WRITE_TOKEN, KV_REST_API_URL, KV_REST_API_TOKEN, REVALIDATE_SECRET, SNAPSHOT_REVALIDATE_URL and the optional VERCEL_AUTOMATION_BYPASS_SECRET.
// The web deployment (not this workflow) also sets SNAPSHOT_SOURCE, SNAPSHOT_BLOB_ORIGIN and KV_REST_API_READ_ONLY_TOKEN; the CLI never requires those (only dry may use the
// origin to precompute the core hash). The environment is the caller's: this script never reads `.env*` files, never reads real secrets in tests, and never prints a token, a URL
// with credentials, or an adapter error's raw text.
//
//   DATABASE_URL=postgres://… SNAPSHOT_DIR=/tmp/ancora-snapshot npm run publish -- --dry
//   DATABASE_URL=postgres://… SNAPSHOT_DIR=/tmp/ancora-snapshot npm run publish
//
// `--dry` prints the plan, the planned operations and the governor's window with NO network call and NO Blob, Redis or revalidate adapter constructed. It may read Postgres; it
// builds through an in-memory sidecar overlay and reads the next generation number without advancing the sequence, so it writes nothing to Postgres. It uses the filesystem only
// for local builder detail files (SNAPSHOT_DIR), or memory if that is unavailable.
//
// The publisher's retention steps are ON (`retention: true`, backlog 266 d). `--sweep-only` and `--audit` are NOT accepted: the publisher exposes neither selector.
//
// stdout carries exactly ONE JSON summary line (outcome, reason, exit_code, g, cut_at, window, planned, packs, core_hash, cas_path, …); logs and errors go to stderr. Exit codes:
//   0   served, reconciled, a dry run, or a `budget_stop` that is only the degraded cadence wait
//   3   `budget_stop` at the governor's hard cap (design 4.5)
//   4   `blob_quota` (a quota refusal stopped every further Blob call)
//   5   `core_too_large` (refused before any upload)
//   6   `redis_unavailable` (the pointer step is left to step 0 of the next run)
//   7   `redis_ahead` (Redis holds a pointer newer than the fence: impossible by construction)
//   8   `upload_failed` (a put failed twice or was refused)
//   9   `busy` (the fence did not get its lock in time)
//   10  `abandoned` (a moved policy identity or a lost cut race at the fence, or a refused CAS)
//   11  `policy_moved` (the policy moved while the generation was built)
//   1   a run that could not start (bad environment, refused host, unreachable database) or another failure (an audit incident also raises 0 to 1)
//
// The publisher (D14b-3/4) and the live adapters (D14b-5) are loaded after the local argument/environment guard, with a small Node module-resolution hook for the repo's
// extensionless `lib/` imports, so this file loads under plain `node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON` (backlog 247).

import { existsSync, statSync } from 'node:fs';
import { registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pg from 'pg';
import { assertRemoteTls } from '../db/migrate.ts';
import { checkDirect, checkHost } from './db-guard.ts';
import { assertLocalDatabaseUrl } from './local-url-guard.mjs';
import type { BlobAdapterOptions, BlobHeadRecorder } from '../pipeline/publish/adapters/blob.ts';
import type { RedisAdapterOptions } from '../pipeline/publish/adapters/redis.ts';
import type { RevalidateAdapterOptions } from '../pipeline/publish/adapters/revalidate.ts';
import type { CompositeStore } from '../pipeline/publish/compositeStore.ts';
import type { GovernorDecision } from '../pipeline/publish/governor.ts';
import type { Ledger } from '../pipeline/publish/ledger.ts';
import type { BlobPort, CasPath, PointerPort, RevalidatePort } from '../pipeline/publish/ports.ts';
import type { PublishOutcome, PublishResult, ReconcileResult } from '../pipeline/publish/publish.ts';
import type { PackPlan, PlannedOps } from '../pipeline/publish/types.ts';
import type { RetentionResult } from '../pipeline/publish/retention.ts';
import type { BuildReport, SnapshotConn, SnapshotDb } from '../pipeline/snapshot/types.ts';
import type { SnapshotStore } from '../pipeline/snapshot/store.ts';

export const SNAPSHOT_DIR_ENV = 'SNAPSHOT_DIR';
export const BLOB_TOKEN_ENV = 'BLOB_READ_WRITE_TOKEN';
export const REVALIDATE_SECRET_ENV = 'REVALIDATE_SECRET';
export const REVALIDATE_URL_ENV = 'SNAPSHOT_REVALIDATE_URL';
export const VERCEL_AUTOMATION_BYPASS_SECRET_ENV = 'VERCEL_AUTOMATION_BYPASS_SECRET';
export const SNAPSHOT_BLOB_ORIGIN_ENV = 'SNAPSHOT_BLOB_ORIGIN';
export const KV_REST_API_URL_ENV = 'KV_REST_API_URL';
export const KV_REST_API_TOKEN_ENV = 'KV_REST_API_TOKEN';

export interface PublishArgs {
  readonly dry: boolean;
}

export interface PublishConfig {
  readonly databaseUrl: string;
  readonly allowRemote: boolean;
  readonly snapshotDir: string;
  readonly dry: boolean;
  readonly blobToken: string | null;
  readonly redisUrl: string | null;
  readonly redisToken: string | null;
  readonly revalidateUrl: string | null;
  readonly revalidateSecret: string | null;
  readonly bypassSecret: string | null;
  readonly blobOrigin: string | null;
}

export interface PublishCliSummary {
  readonly outcome: PublishOutcome | 'dry_run';
  readonly reason: string | null;
  readonly exit_code: number;
  readonly dry: boolean;
  readonly g: number | null;
  readonly cut_at: string | null;
  readonly window: number | null;
  readonly planned: PlannedOps | null;
  readonly packs: number;
  readonly core_hash: string | null;
  readonly cas_path: CasPath | null;
  readonly governor: GovernorDecision | null;
  readonly reconcile: ReconcileResult | null;
  readonly blob_calls: { readonly put: number; readonly del: number; readonly list: number } | null;
  readonly uploaded: { readonly created: readonly string[]; readonly existed: readonly string[] } | null;
  readonly revalidated: boolean | null;
  readonly reported: { readonly attempt: boolean; readonly health: boolean } | null;
  readonly retention: RetentionResult | null;
}

export interface PublishCliIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** Test seam: the fetch both live HTTP adapters use (the process uses the global fetch). */
  readonly fetch?: typeof fetch;
  readonly now?: () => Date;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Test seam: adapter factories; default constructs the live Blob, Redis and revalidate adapters. Never constructed by `--dry`. */
  readonly adapters?: {
    readonly blob?: (options: BlobAdapterOptions) => BlobPort;
    readonly pointer?: (options: RedisAdapterOptions) => PointerPort;
    readonly revalidate?: (options: RevalidateAdapterOptions) => RevalidatePort;
  };
}

/** Exit codes of every typed publisher outcome (documented in the file header). */
export const PUBLISH_EXIT_CODES = Object.freeze({
  served: 0,
  reconciled: 0,
  cadenceWait: 0,
  hardCap: 3,
  blobQuota: 4,
  coreTooLarge: 5,
  redisUnavailable: 6,
  redisAhead: 7,
  uploadFailed: 8,
  busy: 9,
  abandoned: 10,
  policyMoved: 11,
} as const);

/** Maps one publisher result to the CLI exit code: 0, 3 at the hard cap, and a distinct non-zero code for every failure outcome. */
export function exitCodeFor(result: Pick<PublishResult, 'outcome' | 'reason' | 'exitCode'>): number {
  switch (result.outcome) {
    case 'served':
    case 'reconciled':
      return result.exitCode === 0 ? 0 : result.exitCode;
    case 'budget_stop':
      return result.reason === 'hard_cap' || result.exitCode === PUBLISH_EXIT_CODES.hardCap ? PUBLISH_EXIT_CODES.hardCap : PUBLISH_EXIT_CODES.cadenceWait;
    case 'blob_quota':
      return PUBLISH_EXIT_CODES.blobQuota;
    case 'core_too_large':
      return PUBLISH_EXIT_CODES.coreTooLarge;
    case 'redis_unavailable':
      return PUBLISH_EXIT_CODES.redisUnavailable;
    case 'redis_ahead':
      return PUBLISH_EXIT_CODES.redisAhead;
    case 'upload_failed':
      return PUBLISH_EXIT_CODES.uploadFailed;
    case 'busy':
      return PUBLISH_EXIT_CODES.busy;
    case 'abandoned':
      return PUBLISH_EXIT_CODES.abandoned;
    case 'policy_moved':
      return PUBLISH_EXIT_CODES.policyMoved;
    default:
      return 1;
  }
}

/** Pure argument parsing: only `--dry` is accepted (`--sweep-only`/`--audit` have no publisher selector). */
export function parsePublishArgs(args: readonly string[]): PublishArgs {
  let dry = false;
  for (const arg of args) {
    if (arg === '--dry') {
      dry = true;
      continue;
    }
    throw new RangeError(`Unknown option ${arg}. Usage: npm run publish -- [--dry]`);
  }
  return { dry };
}

/**
 * The local database guard (same D29 rules as db/migrate.ts): a non-loopback host requires ALLOW_REMOTE_DB=1, a direct (never `-pooler`) host and TLS (`sslmode` require,
 * verify-ca or verify-full). Messages name the refused host or the setting, never the URL or its credentials.
 */
export function checkPublishDatabase(databaseUrl: string, allowRemote: boolean): void {
  checkHost(databaseUrl, allowRemote);
  checkDirect(databaseUrl, 'the publisher');
  let local = false;
  try {
    assertLocalDatabaseUrl(databaseUrl);
    local = true;
  } catch {
    local = false;
  }
  if (!local) assertRemoteTls(databaseUrl);
}

/** Pure environment parsing and local guards. Never echoes a value (a URL or token may be a secret). */
export function parsePublishEnv(env: Readonly<Record<string, string | undefined>>, args: readonly string[] = []): PublishConfig {
  const { dry } = parsePublishArgs(args);
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
  const allow = env.ALLOW_REMOTE_DB;
  if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');
  const allowRemote = allow === '1';
  const trimmedUrl = databaseUrl.trim();
  checkPublishDatabase(trimmedUrl, allowRemote);

  const snapshotDir = env[SNAPSHOT_DIR_ENV];
  if (snapshotDir === undefined || snapshotDir.trim() === '') throw new RangeError(`${SNAPSHOT_DIR_ENV} is required`);
  const text = (name: string): string | null => {
    const value = env[name];
    return value === undefined || value.trim() === '' ? null : value.trim();
  };
  const blobToken = text(BLOB_TOKEN_ENV);
  const redisUrl = text(KV_REST_API_URL_ENV);
  const redisToken = text(KV_REST_API_TOKEN_ENV);
  const revalidateUrl = text(REVALIDATE_URL_ENV);
  const revalidateSecret = text(REVALIDATE_SECRET_ENV);
  const bypassSecret = text(VERCEL_AUTOMATION_BYPASS_SECRET_ENV);
  const blobOrigin = text(SNAPSHOT_BLOB_ORIGIN_ENV);

  if (!dry) {
    if (blobToken === null) throw new RangeError(`${BLOB_TOKEN_ENV} is required`);
    if (redisUrl === null) throw new RangeError(`${KV_REST_API_URL_ENV} is required`);
    if (redisToken === null) throw new RangeError(`${KV_REST_API_TOKEN_ENV} is required`);
    if (revalidateUrl === null) throw new RangeError(`${REVALIDATE_URL_ENV} is required`);
    if (revalidateSecret === null) throw new RangeError(`${REVALIDATE_SECRET_ENV} is required`);
  }
  return {
    databaseUrl: trimmedUrl,
    allowRemote,
    snapshotDir: snapshotDir.trim(),
    dry,
    blobToken,
    redisUrl,
    redisToken,
    revalidateUrl,
    revalidateSecret,
    bypassSecret,
    blobOrigin,
  };
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Module loading under plain node: the repo's `lib/` files use extensionless imports.
// ---------------------------------------------------------------------------------------------------------------------------------------

let hooksRegistered = false;

function registerExtensionResolution(): void {
  if (hooksRegistered) return;
  hooksRegistered = true;
  registerHooks({
    resolve(specifier, context, nextResolve) {
      try {
        return nextResolve(specifier, context);
      } catch (error) {
        if ((specifier.startsWith('./') || specifier.startsWith('../')) && context.parentURL !== undefined && context.parentURL.startsWith('file:')) {
          let base: string;
          try {
            base = fileURLToPath(new URL(specifier, context.parentURL));
          } catch {
            throw error;
          }
          for (const candidate of [`${base}.ts`, path.join(base, 'index.ts')]) {
            if (existsSync(candidate) && statSync(candidate).isFile()) {
              return { url: pathToFileURL(candidate).href, shortCircuit: true };
            }
          }
        }
        throw error;
      }
    },
  });
}

export async function loadCore() {
  const inVitest =
    process.env.VITEST === 'true' ||
    typeof (globalThis as unknown as { __vitest_worker__?: unknown }).__vitest_worker__ !== 'undefined';
  if (!inVitest) registerExtensionResolution();
  const [
    publishModule,
    ledgerModule,
    compositeModule,
    readGenerationModule,
    packModule,
    governorModule,
    typesModule,
    blobModule,
    redisModule,
    revalidateModule,
    buildModule,
    fsStoreModule,
    storeModule,
    snapshotTypesModule,
    checkoutModule,
  ] = await Promise.all([
    import('../pipeline/publish/publish.ts'),
    import('../pipeline/publish/ledger.ts'),
    import('../pipeline/publish/compositeStore.ts'),
    import('../pipeline/publish/readGeneration.ts'),
    import('../pipeline/publish/pack.ts'),
    import('../pipeline/publish/governor.ts'),
    import('../pipeline/publish/types.ts'),
    import('../pipeline/publish/adapters/blob.ts'),
    import('../pipeline/publish/adapters/redis.ts'),
    import('../pipeline/publish/adapters/revalidate.ts'),
    import('../pipeline/snapshot/build.ts'),
    import('../pipeline/snapshot/fsStore.ts'),
    import('../pipeline/snapshot/store.ts'),
    import('../pipeline/snapshot/types.ts'),
    import('../pipeline/core/checkout.ts'),
  ]);
  return {
    publishGeneration: publishModule.publishGeneration,
    redactText: publishModule.redactText,
    createLedger: ledgerModule.createLedger,
    isSidecarPath: ledgerModule.isSidecarPath,
    createCompositeStore: compositeModule.createCompositeStore,
    readGeneration: readGenerationModule.readGeneration,
    planPublication: packModule.planPublication,
    decideGovernor: governorModule.decideGovernor,
    PublishError: typesModule.PublishError,
    createBlobAdapter: blobModule.createBlobAdapter,
    blobUrlOf: blobModule.blobUrlOf,
    blobPublicOriginFromToken: blobModule.blobPublicOriginFromToken,
    createRedisAdapter: redisModule.createRedisAdapter,
    createRevalidateAdapter: revalidateModule.createRevalidateAdapter,
    buildGeneration: buildModule.buildGeneration,
    createFileStore: fsStoreModule.createFileStore,
    createMemoryStore: storeModule.createMemoryStore,
    SnapshotError: snapshotTypesModule.SnapshotError,
    attachPoolErrorHandler: checkoutModule.attachPoolErrorHandler,
    connectionErrorLine: checkoutModule.connectionErrorLine,
    resetConnectionErrorStats: checkoutModule.resetConnectionErrorStats,
  };
}

type Core = Awaited<ReturnType<typeof loadCore>>;

// ---------------------------------------------------------------------------------------------------------------------------------------
// Redaction of anything a startup error could carry.
// ---------------------------------------------------------------------------------------------------------------------------------------

function redactStartup(text: string, secrets: readonly (string | null | undefined)[]): string {
  let safe = text;
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length > 0) safe = safe.split(secret).join('[redacted]');
  }
  safe = safe.replace(/postgres(?:ql)?:\/\/[^\s"'`]+/gi, 'postgres://[redacted]');
  safe = safe.replace(/vercel_blob_[A-Za-z0-9_-]+/g, '[redacted]');
  safe = safe.replace(/\b(?:Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, '[redacted]');
  safe = safe.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`/@]+@/gi, '[redacted]');
  safe = safe.replace(/\b(?:token|secret|password|apikey|api_key|sig|signature)=[^\s&"']+/gi, '[redacted]');
  return safe;
}

function safeErrorText(error: unknown, secrets: readonly (string | null | undefined)[]): string {
  return redactStartup(error instanceof Error ? error.message : 'unknown error', secrets);
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Dry run: read only in Postgres (sequence not advanced, sidecars kept in memory), local detail files in SNAPSHOT_DIR.
// ---------------------------------------------------------------------------------------------------------------------------------------

function createDryDb(pool: pg.Pool): SnapshotDb {
  return {
    async connect(): Promise<SnapshotConn> {
      const client = await pool.connect();
      return {
        async query(text: string, values?: unknown[]) {
          // The builder asks the sequence for the next generation number. In dry mode read the next value without consuming it.
          if (typeof text === 'string' && text.includes("nextval('snapshot_generation_seq')")) {
            const row = (
              await client.query(
                `SELECT (s.last_value + CASE WHEN s.is_called THEN p.seqincrement ELSE 0 END)::text AS g
                   FROM snapshot_generation_seq s, pg_sequence p
                  WHERE p.seqrelid = 'snapshot_generation_seq'::regclass`,
              )
            ).rows[0];
            return { rows: [{ g: row?.g }], rowCount: 1 };
          }
          return (await client.query(text, values)) as unknown as { rows: Record<string, unknown>[]; rowCount: number | null };
        },
        release: (destroy?: boolean) => client.release(destroy),
        on: (event: 'error', listener: (error: Error) => void) => {
          client.on(event, listener);
          return client;
        },
        removeListener: (event: 'error', listener: (error: Error) => void) => {
          client.removeListener(event, listener);
          return client;
        },
      };
    },
  };
}

function createDryStore(base: CompositeStore, overlay: SnapshotStore, isSidecar: (path: string) => boolean): SnapshotStore {
  return {
    async has(path) {
      return (await overlay.has(path)) || base.has(path);
    },
    async put(path, bytes) {
      if (isSidecar(path)) await overlay.put(path, bytes);
      else await base.put(path, bytes);
    },
    async putIfAbsent(path, bytes) {
      if (isSidecar(path)) {
        if (await base.has(path)) return false;
        return overlay.putIfAbsent(path, bytes);
      }
      return base.putIfAbsent(path, bytes);
    },
    async list(prefix) {
      const all = new Set([...(await overlay.list(prefix)), ...(await base.list(prefix))]);
      return [...all].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));
    },
    async get(path) {
      const written = await overlay.get(path);
      return written !== null ? written : base.get(path);
    },
  };
}

function dryUrlOf(core: Core, config: PublishConfig): (path: string) => string {
  let origin: string | null = null;
  if (config.blobToken !== null) {
    try {
      origin = core.blobPublicOriginFromToken(config.blobToken);
    } catch {
      origin = null;
    }
  }
  if (origin === null && config.blobOrigin !== null) {
    try {
      const parsed = new URL(config.blobOrigin);
      if (parsed.protocol === 'https:' && parsed.origin === config.blobOrigin && parsed.username === '' && parsed.password === '') origin = parsed.origin;
    } catch {
      origin = null;
    }
  }
  const base = origin ?? 'https://dry.invalid';
  return (filePath: string): string => `${base}/${filePath}`;
}

function drySummary(input: {
  readonly outcome: PublishOutcome | 'dry_run';
  readonly reason: string | null;
  readonly exitCode: number;
  readonly g: number | null;
  readonly cutAt: string | null;
  readonly window: number | null;
  readonly plan: PackPlan | null;
  readonly governor: GovernorDecision | null;
}): PublishCliSummary {
  return {
    outcome: input.outcome,
    reason: input.reason,
    exit_code: input.exitCode,
    dry: true,
    g: input.g,
    cut_at: input.cutAt,
    window: input.window,
    planned: input.plan?.planned ?? null,
    packs: input.plan?.planned.packs ?? 0,
    core_hash: input.plan?.core.sha256 ?? null,
    cas_path: null,
    governor: input.governor,
    reconcile: null,
    blob_calls: { put: 0, del: 0, list: 0 },
    uploaded: { created: [], existed: [] },
    revalidated: null,
    reported: { attempt: false, health: false },
    retention: null,
  };
}

async function runDry(core: Core, config: PublishConfig, pool: pg.Pool, now: () => Date): Promise<PublishCliSummary> {
  const ledger: Ledger = core.createLedger(pool);
  const local = core.createFileStore(config.snapshotDir);
  const base = core.createCompositeStore({ ledger, local, now });
  const overlay = core.createMemoryStore();
  const store = createDryStore(base, overlay, core.isSidecarPath);
  let report: BuildReport;
  try {
    report = await core.buildGeneration({ db: createDryDb(pool), store, clock: () => performance.now() });
  } catch (error) {
    if (error instanceof core.SnapshotError && error.code === 'policy_moved') {
      return drySummary({ outcome: 'policy_moved', reason: 'build', exitCode: PUBLISH_EXIT_CODES.policyMoved, g: null, cutAt: null, window: null, plan: null, governor: null });
    }
    throw error;
  }
  const window = (await ledger.blobWindow(now())).advanced;
  let plan: PackPlan;
  try {
    const parts = await core.readGeneration(store, report.g);
    plan = core.planPublication({ ...parts, ledger: await ledger.readPackLedger(), urlOf: dryUrlOf(core, config), deletesDue: 0 });
  } catch (error) {
    if (error instanceof core.PublishError && error.code === 'core_too_large') {
      return drySummary({ outcome: 'core_too_large', reason: null, exitCode: PUBLISH_EXIT_CODES.coreTooLarge, g: report.g, cutAt: report.cutAt, window, plan: null, governor: null });
    }
    throw error;
  }
  const latestFenced = await ledger.readLatestFenced();
  const servedAgeMs = latestFenced === null ? null : now().getTime() - Date.parse(latestFenced.fencedAt ?? latestFenced.cutAt);
  const governor = core.decideGovernor({ window, planned: plan.planned.core + plan.planned.packs, servedAgeMs });
  return drySummary({ outcome: 'dry_run', reason: null, exitCode: 0, g: report.g, cutAt: report.cutAt, window, plan, governor });
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// One CLI run (dry or live). Never throws: a run that could not start is exit code 1 with one safe line on stderr.
// ---------------------------------------------------------------------------------------------------------------------------------------

export async function publish(
  env: Readonly<Record<string, string | undefined>>,
  args: readonly string[] = [],
  io: PublishCliIo = {},
): Promise<{ code: number; summary: PublishCliSummary | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const secrets = [
    env.DATABASE_URL,
    env[BLOB_TOKEN_ENV],
    env[KV_REST_API_TOKEN_ENV],
    env[REVALIDATE_SECRET_ENV],
    env[VERCEL_AUTOMATION_BYPASS_SECRET_ENV],
    env.KV_REST_API_READ_ONLY_TOKEN,
  ];
  let pool: pg.Pool | null = null;
  let core: Core | null = null;
  const now = io.now ?? (() => new Date());
  try {
    const config = parsePublishEnv(env, args);
    const loaded = await loadCore();
    core = loaded;
    core.resetConnectionErrorStats();
    pool = core.attachPoolErrorHandler(new pg.Pool({ connectionString: config.databaseUrl, max: 4 }));

    if (config.dry) {
      const summary = await runDry(core, config, pool, now);
      const line = core.redactText(JSON.stringify(summary));
      stdout.write(`${line}\n`);
      return { code: summary.exit_code, summary };
    }

    const blobToken = config.blobToken as string;
    const redisUrl = config.redisUrl as string;
    const redisToken = config.redisToken as string;
    const revalidateUrl = config.revalidateUrl as string;
    const revalidateSecret = config.revalidateSecret as string;
    const bypassSecret = config.bypassSecret ?? undefined;
    const urlOf = core.blobUrlOf(blobToken);
    const ledger = core.createLedger(pool);
    const headRecorder: BlobHeadRecorder = {
      begin: (headPath: string) => ledger.recordBlobOp({ at: now(), op: 'head', n: 1, path: headPath, g: null }),
      end: (id: number, outcome: 'ok' | 'failed') => ledger.finishBlobOp(id, outcome),
    };
    const fetchImpl = io.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));
    const blob = io.adapters?.blob?.({ token: blobToken, recordHead: headRecorder }) ?? core.createBlobAdapter({ token: blobToken, recordHead: headRecorder });
    const pointer = io.adapters?.pointer?.({ url: redisUrl, token: redisToken, fetch: fetchImpl }) ?? core.createRedisAdapter({ url: redisUrl, token: redisToken, fetch: fetchImpl });
    const revalidateOptions: RevalidateAdapterOptions = { url: revalidateUrl, secret: revalidateSecret, bypassSecret, fetch: fetchImpl };
    const revalidate = io.adapters?.revalidate?.(revalidateOptions) ?? core.createRevalidateAdapter(revalidateOptions);
    const sleep = io.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
    const log = (event: string, fields: Readonly<Record<string, unknown>>): void => {
      // D14b-5-5 b: the publisher's own outcome line must show the CLI's exit code (4..11, not its internal 1).
      let shown = fields;
      if (event === 'outcome') {
        const outcome = fields.outcome as PublishOutcome;
        const reason = typeof fields.reason === 'string' ? fields.reason : null;
        const baseExit = typeof fields.exit_code === 'number' ? fields.exit_code : 0;
        shown = { ...fields, exit_code: exitCodeFor({ outcome, reason, exitCode: baseExit }) };
      }
      const line = loaded.redactText(JSON.stringify({ at: now().toISOString(), event, ...shown }));
      stderr.write(`${line}\n`);
    };
    const result = await core.publishGeneration({
      db: pool as unknown as SnapshotDb,
      ledger,
      local: core.createFileStore(config.snapshotDir),
      blob,
      pointer,
      revalidate,
      now,
      urlOf,
      sleep,
      log,
      options: { retention: true },
    });
    const code = exitCodeFor(result);
    let window = result.governor?.window ?? null;
    if (window === null) {
      try {
        window = (await ledger.blobWindow(now())).advanced;
      } catch {
        window = null;
      }
    }
    const summary: PublishCliSummary = {
      outcome: result.outcome,
      reason: result.reason,
      exit_code: code,
      dry: false,
      g: result.g,
      cut_at: result.cutAt,
      window,
      planned: result.planned,
      packs: result.planned?.packs ?? 0,
      core_hash: result.coreHash,
      cas_path: result.casPath,
      governor: result.governor,
      reconcile: result.reconcile,
      blob_calls: result.blobCalls,
      uploaded: result.uploaded,
      revalidated: result.revalidated,
      reported: result.reported,
      retention: result.retention,
    };
    const line = core.redactText(JSON.stringify(summary));
    stdout.write(`${line}\n`);
    return { code, summary };
  } catch (error) {
    stderr.write(`publish could not start: ${safeErrorText(error, secrets)}\n`);
    return { code: 1, summary: null };
  } finally {
    await pool?.end().catch(() => undefined);
    if (core !== null) {
      const line = core.connectionErrorLine();
      if (line !== null) stderr.write(`${core.redactText(line)}\n`);
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  publish(process.env, process.argv.slice(2)).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
