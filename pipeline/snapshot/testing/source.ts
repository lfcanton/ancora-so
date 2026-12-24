/**
 * A `SnapshotSource` (the shape `lib/data` reads) over a snapshot STORE: what the reader of W10 will do, in a test. Every file is checked against the SHA-256 the candidate
 * manifest names and parsed by its strict schema; a missing or altered file throws (readers fail closed). Test support only: nothing in `lib/data` knows the store.
 */
import type { CompanyBlob, HealthRecord, Manifest, Receipts, ResultsBlob, TombstoneBlob } from '../../../lib/data/schema.ts';
import { companyBlobSchema, createDetailBlobSchema, createManifestSchema, healthRecordSchema, receiptsSchema, resultsBlobSchema, tombstoneBlobSchema, type DetailBlob } from '../../../lib/data/schema.ts';
import { DETAILS_INDEX, POLICY_FILE, generationPath, detailPath } from '../blobs.ts';
import { detailsIndexSchema, policyFileSchema } from '../sidecar.ts';
import { sha256Hex } from '../canonical.ts';
import type { SnapshotStore } from '../store.ts';

/** The shape `lib/data` reads (`SnapshotSource` of `lib/data/source.ts`, whose import the data boundary forbids outside the data layer). */
export interface StoreSource {
  manifest: Manifest;
  results: ResultsBlob;
  receipts: Receipts;
  details: Record<string, DetailBlob>;
  companies: CompanyBlob;
  tombstones: TombstoneBlob;
  health: HealthRecord;
}

const decoder = new TextDecoder();

async function read(store: SnapshotStore, path: string, sha256?: string): Promise<unknown> {
  const bytes = await store.get(path);
  if (bytes === null) throw new Error(`missing asset ${path}`);
  if (sha256 !== undefined && sha256Hex(bytes) !== sha256) throw new Error(`hash mismatch for ${path}`);
  return JSON.parse(decoder.decode(bytes));
}

export async function loadSource(store: SnapshotStore, g: number): Promise<StoreSource> {
  const manifest = createManifestSchema().parse(await read(store, generationPath(g, 'manifest.candidate.json')));
  const { pointer } = manifest;
  const results = resultsBlobSchema.parse(await read(store, pointer.results.path, pointer.results.sha256));
  const receipts = receiptsSchema.parse(await read(store, pointer.receipts.path, pointer.receipts.sha256));
  const companies = companyBlobSchema.parse(await read(store, pointer.companies.path, pointer.companies.sha256));
  const tombstones = tombstoneBlobSchema.parse(await read(store, pointer.tombstones.path, pointer.tombstones.sha256));
  const health = healthRecordSchema.parse(await read(store, pointer.health.path, pointer.health.sha256));
  const policy = policyFileSchema.parse(await read(store, generationPath(g, POLICY_FILE)));
  const index = detailsIndexSchema.parse(await read(store, generationPath(g, DETAILS_INDEX), policy.details_index.sha256));
  const details: Record<string, DetailBlob> = {};
  for (const [id, sha] of index.members.map((member) => [member[0], member[1]] as const)) details[id] = createDetailBlobSchema().parse(await read(store, detailPath(id, sha), sha));
  return { manifest, results, receipts, companies, tombstones, health, details };
}

/** Every file of a generation and every detail blob it points at, by path, as text: for byte-level comparisons. */
export async function generationBytes(store: SnapshotStore, g: number): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const path of await store.list(`g${g}/`)) out[path.slice(`g${g}/`.length)] = decoder.decode((await store.get(path)) as Uint8Array);
  return out;
}
