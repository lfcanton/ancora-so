import { sql } from 'drizzle-orm';
import { bigint, check, customType, date, foreignKey, index, integer, jsonb, pgTable, primaryKey, text, timestamp } from 'drizzle-orm/pg-core';
import { inList } from './sql.ts';

/**
 * The publication ledger of D14b (row D14b-2, `docs/briefs/d14b-design.md` 4.1): what the pipeline knows about every Blob file it ever tried to publish, so it never lists or heads Blob to
 * find out. Six tables. The fence itself stays `snapshot_pointer` (migration 0000, `policy.ts`): nothing here changes it.
 *
 * Every state is a CHECK constraint, every path is tied to its content hash by a CHECK (a file is named by the SHA-256 of its canonical uncompressed bytes), and `snapshot_sidecars` can only
 * hold the three D14a sidecar files (AC-PUB-9: a detail or a results file never reaches Postgres, even by a bug).
 */

/** The prefixes of the content-addressed Blob paths (the same as `CORE_PATH_PREFIX` and `PACK_PATH_PREFIX` of `lib/data/schema.ts`; a test pins them equal: `db/` does not import `lib/`). */
export const CORE_PATH_PREFIX = 's/v1/core/';
export const PACK_PATH_PREFIX = 's/v1/pack/';
const BLOB_NAME_SUFFIX = '.json.gz';

/** `staged` (intent recorded), `fenced` (won the fence), `served` (the Redis pointer moved to it), `abandoned` (policy moved or a newer generation won). */
export const GENERATION_STATES = ['staged', 'fenced', 'served', 'abandoned'] as const;
export const BLOB_KINDS = ['core', 'pack'] as const;
/** `staged` (intent, not yet put), `uploaded`, `deleted` (swept), `orphan` (found by the audit, not by an intent). */
export const BLOB_STATES = ['staged', 'uploaded', 'deleted', 'orphan'] as const;
/** `put`, `list` and `copy` are advanced operations; `del` is NOT (S2b); `head` and `get` are simple. */
export const BLOB_OPS = ['put', 'del', 'list', 'head', 'get'] as const;
/** `started` is written BEFORE the call (AC-PUB-12) and stays if the process dies: the window counts it. */
export const BLOB_OP_OUTCOMES = ['started', 'ok', 'failed', 'quota', 'exists'] as const;
/** The three sidecars of D14a that the `CompositeStore` keeps in Postgres, and only these. */
export const SIDECAR_FILES = ['details-index.json', 'policy.json', 'manifest.candidate.json'] as const;

const bytea = customType<{ data: Uint8Array; driverData: Buffer }>({
  dataType: () => 'bytea',
  toDriver: (value) => Buffer.from(value),
  fromDriver: (value) => new Uint8Array(value),
});

const HEX64 = '^[0-9a-f]{64}$';

export const snapshotGenerations = pgTable(
  'snapshot_generations',
  {
    g: bigint('g', { mode: 'number' }).primaryKey(),
    cutAt: timestamp('cut_at', { withTimezone: true }).notNull(),
    corePath: text('core_path').notNull(),
    coreSha256: text('core_sha256').notNull(),
    coreBytesGz: integer('core_bytes_gz').notNull(),
    coreBytesRaw: integer('core_bytes_raw').notNull(),
    /** The reader pointer (`Pointer` of `lib/data/schema.ts`) this generation will publish, stored with the intent: step 0 of the next run serves it again after a crash between the fence and the CAS. */
    pointer: jsonb('pointer').notNull(),
    state: text('state').notNull().default('staged'),
    fencedAt: timestamp('fenced_at', { withTimezone: true }),
    servedAt: timestamp('served_at', { withTimezone: true }),
    /** When a newer generation took the fence over from this one (set on the previous SERVED generation). */
    supersededAt: timestamp('superseded_at', { withTimezone: true }),
    /**
     * The UTC day of this generation's cut when it SEALED (its rolling details were cut into packs), null when it did not. The packer reads the newest one as `lastSealDay` (at most one seal a
     * day). Written by the fence. NOT in the design's column list: the packer needs it and the other columns cannot give it exactly (a retried seal re-uses packs created by a crashed run).
     */
    sealedDay: date('sealed_day', { mode: 'string' }),
  },
  (t) => [
    check('snapshot_generations_g_check', sql`${t.g} >= 1`),
    check('snapshot_generations_state_check', inList(t.state, GENERATION_STATES)),
    check('snapshot_generations_core_sha256_check', sql`${t.coreSha256} ~ '${sql.raw(HEX64)}'`),
    check('snapshot_generations_core_path_check', sql`${t.corePath} = '${sql.raw(CORE_PATH_PREFIX)}' || ${t.coreSha256} || '${sql.raw(BLOB_NAME_SUFFIX)}'`),
    check('snapshot_generations_core_bytes_check', sql`${t.coreBytesGz} > 0 AND ${t.coreBytesRaw} > 0`),
    check('snapshot_generations_pointer_check', sql`jsonb_typeof(${t.pointer}) = 'object'`),
    check('snapshot_generations_sealed_day_check', sql`${t.sealedDay} IS NULL OR (${t.fencedAt} IS NOT NULL AND ${t.sealedDay} = (${t.cutAt} AT TIME ZONE 'UTC')::date)`),
    // The instants say the state: fenced and served have a fence instant, only served has a serve instant, and only a generation that was served can be superseded.
    check('snapshot_generations_times_check', sql`((${t.state} IN ('fenced', 'served')) = (${t.fencedAt} IS NOT NULL)) AND ((${t.state} = 'served') = (${t.servedAt} IS NOT NULL)) AND (${t.supersededAt} IS NULL OR ${t.servedAt} IS NOT NULL)`),
    // "The last 3 fenced" of the sweep.
    index('snapshot_generations_fenced_at_idx')
      .on(t.fencedAt)
      .where(sql`${t.fencedAt} IS NOT NULL`),
  ],
);

export const snapshotBlobs = pgTable(
  'snapshot_blobs',
  {
    path: text('path').primaryKey(),
    kind: text('kind').notNull(),
    sha256: text('sha256').notNull(),
    /** The gzip size recorded at upload: what the core and the pointer state for a pack that is already uploaded (backlog 263). */
    bytes: integer('bytes').notNull(),
    state: text('state').notNull().default('staged'),
    /** The generation that sealed or built it; null only for an orphan (whose generation nobody knows), also once it is swept to `deleted` (D14b-4). */
    createdG: bigint('created_g', { mode: 'number' }),
    /** How many details a pack was sealed with (the live share of a pack is its live members over this); null for a core. */
    detailCount: integer('detail_count'),
    stagedAt: timestamp('staged_at', { withTimezone: true }).notNull().defaultNow(),
    uploadedAt: timestamp('uploaded_at', { withTimezone: true }),
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
  },
  (t) => [
    check('snapshot_blobs_kind_check', inList(t.kind, BLOB_KINDS)),
    check('snapshot_blobs_state_check', inList(t.state, BLOB_STATES)),
    check('snapshot_blobs_sha256_check', sql`${t.sha256} ~ '${sql.raw(HEX64)}'`),
    // The name is the hash: `s/v1/core/{sha256}.json.gz` or `s/v1/pack/{sha256}.json.gz`.
    check(
      'snapshot_blobs_path_check',
      sql`${t.path} = (CASE ${t.kind} WHEN 'core' THEN '${sql.raw(CORE_PATH_PREFIX)}' ELSE '${sql.raw(PACK_PATH_PREFIX)}' END) || ${t.sha256} || '${sql.raw(BLOB_NAME_SUFFIX)}'`,
    ),
    check('snapshot_blobs_bytes_check', sql`${t.bytes} > 0`),
    check('snapshot_blobs_created_g_check', sql`${t.createdG} IS NULL OR ${t.createdG} >= 1`),
    check('snapshot_blobs_created_g_known_check', sql`${t.createdG} IS NOT NULL OR ${t.state} IN ('orphan', 'deleted')`),
    check('snapshot_blobs_detail_count_check', sql`(${t.detailCount} IS NULL OR ${t.detailCount} > 0) AND (${t.kind} <> 'core' OR ${t.detailCount} IS NULL) AND (NOT (${t.kind} = 'pack' AND ${t.state} IN ('staged', 'uploaded')) OR ${t.detailCount} IS NOT NULL)`),
    check('snapshot_blobs_times_check', sql`((${t.state} = 'deleted') = (${t.deletedAt} IS NOT NULL)) AND (${t.state} <> 'uploaded' OR ${t.uploadedAt} IS NOT NULL)`),
    // The rows the packer and the sweep read: everything that is not deleted.
    index('snapshot_blobs_live_idx')
      .on(t.state, t.stagedAt)
      .where(sql`${t.state} <> 'deleted'`),
  ],
);

export const snapshotBlobRefs = pgTable(
  'snapshot_blob_refs',
  {
    g: bigint('g', { mode: 'number' }).notNull(),
    path: text('path').notNull(),
  },
  (t) => [
    primaryKey({ name: 'snapshot_blob_refs_pkey', columns: [t.g, t.path] }),
    foreignKey({ name: 'snapshot_blob_refs_g_fk', columns: [t.g], foreignColumns: [snapshotGenerations.g] }).onDelete('restrict'),
    foreignKey({ name: 'snapshot_blob_refs_path_fk', columns: [t.path], foreignColumns: [snapshotBlobs.path] }).onDelete('restrict'),
    // "Which generations reference this blob" (the sweep).
    index('snapshot_blob_refs_path_idx').on(t.path),
  ],
);

export const snapshotDetails = pgTable(
  'snapshot_details',
  {
    postingId: bigint('posting_id', { mode: 'number' }).primaryKey(),
    /** SHA-256 of the canonical bytes of the published detail (what D14a's details index hashes). */
    sha256: text('sha256').notNull(),
    /** `rolling` (in the core) or the path of the sealed pack that holds it. */
    location: text('location').notNull(),
    sinceG: bigint('since_g', { mode: 'number' }).notNull(),
  },
  (t) => [
    check('snapshot_details_posting_id_check', sql`${t.postingId} > 0`),
    check('snapshot_details_sha256_check', sql`${t.sha256} ~ '${sql.raw(HEX64)}'`),
    check('snapshot_details_location_check', sql`${t.location} = 'rolling' OR ${t.location} ~ '^${sql.raw(PACK_PATH_PREFIX)}[0-9a-f]{64}\\.json\\.gz$'`),
    check('snapshot_details_since_g_check', sql`${t.sinceG} >= 1`),
    // "How many live members does this pack have".
    index('snapshot_details_location_idx').on(t.location),
  ],
);

export const snapshotSidecars = pgTable(
  'snapshot_sidecars',
  {
    path: text('path').primaryKey(),
    bytes: bytea('bytes').notNull(),
    sha256: text('sha256').notNull(),
    g: bigint('g', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check('snapshot_sidecars_g_check', sql`${t.g} >= 1`),
    // Only `g{N}/details-index.json`, `g{N}/policy.json` and `g{N}/manifest.candidate.json`, and N is `g` (AC-PUB-9).
    check('snapshot_sidecars_path_check', sql`${t.path} ~ '^g[0-9]+/(details-index\\.json|policy\\.json|manifest\\.candidate\\.json)$' AND split_part(${t.path}, '/', 1) = 'g' || ${t.g}`),
    check('snapshot_sidecars_sha256_check', sql`${t.sha256} ~ '${sql.raw(HEX64)}' AND ${t.sha256} = encode(sha256(${t.bytes}), 'hex')`),
    // The retention of the last 5 generations.
    index('snapshot_sidecars_g_idx').on(t.g),
  ],
);

/** One row per Blob call the pipeline makes (design 4.1, 4.5): the governor's window is the sum of `n` over it. */
export const blobOps = pgTable(
  'blob_ops',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    op: text('op').notNull(),
    /** URLs in the call (a `del([...])` of 40 paths is 40); a `list` page and a `put` are 1. */
    n: integer('n').notNull().default(1),
    /** The path of a `put`, a `head` or a `get`; the prefix of a `list`; null for a `del` of many. */
    path: text('path'),
    outcome: text('outcome').notNull().default('started'),
    g: bigint('g', { mode: 'number' }),
  },
  (t) => [
    check('blob_ops_op_check', inList(t.op, BLOB_OPS)),
    check('blob_ops_n_check', sql`${t.n} >= 1`),
    check('blob_ops_outcome_check', inList(t.outcome, BLOB_OP_OUTCOMES)),
    // The rolling 31-day window.
    index('blob_ops_at_idx').on(t.at),
  ],
);
