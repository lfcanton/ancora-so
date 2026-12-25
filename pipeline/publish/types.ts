/**
 * Shapes of the packer (row D14b-1, `docs/briefs/d14b-design.md` 4.3 and 4.4). No I/O, no `pg`, no Blob: these are plain data in and out of `pack.ts`.
 */
import type { CompanyBlob, CoreBlob, DetailBlob, HealthRecord, KnownIdEntry, Pointer, Receipts, ResultsBlob, TombstoneBlob } from '../../lib/data/schema.ts';
import type { Taxonomy } from '../../lib/taxonomy.ts';

/** Where a published detail lives in the ledger (`snapshot_details.location`): the rolling section of the core, or the path of a sealed pack. */
export type DetailLocation = 'rolling' | (string & {});

/** One row of `snapshot_details`: which version of a posting's detail is published, and where. */
export interface LedgerDetail {
  /** SHA-256 of the canonical bytes of the detail (`canonicalBytes`), as D14a hashes it. */
  readonly sha256: string;
  readonly location: DetailLocation;
}

/** One sealed pack the ledger knows is UPLOADED (a pack in another state can never be referenced). */
export interface LedgerPack {
  readonly path: string;
  /** SHA-256 of the canonical uncompressed pack bytes: the name is `s/v1/pack/{sha256}.json.gz`. */
  readonly sha256: string;
  readonly bytesGz: number;
  /** The generation that sealed it: "oldest pack first" orders by it. */
  readonly createdG: number;
  /** How many details it was sealed with: the live share is the live members over this. */
  readonly size: number;
}

/** What the packer reads of the ledger (D14b-2 builds it from `snapshot_details` and `snapshot_blobs`). */
export interface PackLedger {
  readonly details: ReadonlyMap<string, LedgerDetail>;
  readonly packs: ReadonlyMap<string, LedgerPack>;
  /** The UTC day (`YYYY-MM-DD`) of the cut of the last generation that sealed, or null when nothing was ever sealed. */
  readonly lastSealDay: string | null;
}

export interface PackLimits {
  /** At most this many details in a sealed pack (400). */
  readonly packMax: number;
  /** At most this many details in the core's `rolling` section (400). */
  readonly rollingMax: number;
  /** A core with more gzip bytes than this is refused (`core_too_large`, 4,000,000). */
  readonly coreMaxGz: number;
  /** A sealed pack with fewer live members than this percent of its sealed size is re-homed (25). */
  readonly rehomePercent: number;
}

export interface PackInput {
  readonly generation: number;
  readonly cutAt: string;
  /** The parts of the generation as D14a built them (every blob already parsed by its strict schema). */
  readonly results: ResultsBlob;
  readonly receipts: Receipts;
  readonly companies: CompanyBlob;
  readonly tombstones: TombstoneBlob;
  readonly health: HealthRecord;
  readonly knownIds: readonly KnownIdEntry[];
  /** The detail of EVERY member of `results` (exactly those ids), as D14a wrote them. */
  readonly details: ReadonlyMap<string, DetailBlob>;
  readonly ledger: PackLedger;
  /** The absolute URL of an immutable file by its path. Injected: the core names its packs before they are uploaded, so the URL must follow from the path alone (unverified for Blob, see the report). */
  readonly urlOf: (path: string) => string;
  /** How many `del` calls the sweep owes this run (the publisher knows; default 0): part of the planned operations. */
  readonly deletesDue?: number;
  readonly taxonomy?: Taxonomy;
  readonly limits?: Partial<PackLimits>;
}

/** A file ready to upload. */
export interface PackedFile {
  readonly path: string;
  readonly url: string;
  /** SHA-256 of `raw`. */
  readonly sha256: string;
  /** The canonical uncompressed bytes. */
  readonly raw: Uint8Array;
  /** The deterministic gzip of `raw`: what is uploaded. */
  readonly gz: Uint8Array;
  readonly bytesRaw: number;
  readonly bytesGz: number;
}

export interface SealedPack extends PackedFile {
  /** The member ids in the pack, ascending. */
  readonly ids: readonly string[];
  readonly createdG: number;
  /** True when the ledger already has this path uploaded (a retried seal): nothing is uploaded and it costs no operation. */
  readonly alreadyUploaded: boolean;
}

/** A change to `snapshot_details`: the member's detail now has this hash and lives here, since this generation. */
export interface DetailUpsert {
  readonly id: string;
  readonly sha256: string;
  readonly location: DetailLocation;
  readonly sinceG: number;
}

export interface PlannedOps {
  /** Always 1: the core. */
  readonly core: 1;
  /** Packs to upload (a sealed pack the ledger already has is not counted). */
  readonly packs: number;
  /** `del` calls the sweep owes (the input `deletesDue`). */
  readonly deletes: number;
  /** `core + packs + deletes`: what the governor adds to its window. */
  readonly total: number;
}

export interface PackStats {
  readonly members: number;
  readonly keptInPacks: number;
  readonly rolling: number;
  readonly packsReferenced: number;
  readonly newPacks: number;
  /** Ledger rows whose pack the ledger does not know as uploaded: repaired by treating the detail as new. */
  readonly repairedLedgerRows: number;
}

export interface PackPlan {
  readonly core: PackedFile & { readonly value: CoreBlob };
  readonly pointer: Pointer;
  /** Every pack sealed by this run, in seal order (ids ascending). */
  readonly newPacks: readonly SealedPack[];
  /** Why this run sealed: the day changed, or `rolling` grew past its limit; null when it did not. */
  readonly sealed: 'day' | 'size' | null;
  /** The ledger's `lastSealDay` after this run. */
  readonly sealDay: string | null;
  /** Packs whose live members moved to `rolling` (compaction). */
  readonly rehomed: readonly string[];
  /** Ledger packs the new core does not reference: the sweep may delete them after the grace period. */
  readonly unreferencedPacks: readonly string[];
  readonly ledger: {
    /** Only the rows that change (a new member, a new hash, a new location). */
    readonly upserts: readonly DetailUpsert[];
    /** Ledger ids that are no longer members. */
    readonly removed: readonly string[];
    /** `snapshot_blobs` rows of the packs this run uploads. */
    readonly newPacks: readonly LedgerPack[];
  };
  readonly planned: PlannedOps;
  readonly stats: PackStats;
}

export const PUBLISH_ERROR_CODES = [
  'core_too_large', // the core's gzip is over the limit: refused before any upload (AC-PUB-5)
  'invalid_input', // the inputs do not describe one generation (a member without a detail, a duplicate id, a ledger pack with no size)
  'invalid_core', // the assembled core or a pack fails its strict schema: a defect of the packer, never data
] as const;
export type PublishErrorCode = (typeof PUBLISH_ERROR_CODES)[number];

export class PublishError extends Error {
  readonly code: PublishErrorCode;
  readonly details: Readonly<Record<string, unknown>>;
  constructor(code: PublishErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'PublishError';
    this.code = code;
    this.details = Object.freeze({ ...details });
  }
}

