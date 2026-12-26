/**
 * Reads ONE generation back from the store the builder wrote it to (the `CompositeStore`: the generation files and every detail blob are in its local half), checks every file against
 * the SHA-256 the candidate manifest names, parses each by its strict schema, and returns what the packer takes (row D14b-3, step 1 to 2 of `docs/briefs/d14b-design.md` 4.7). Production
 * code (the test twin is `pipeline/snapshot/testing/source.ts`, which is test support and not importable here). A missing or altered file throws: the publisher never packs a generation it
 * cannot verify.
 */
import {
  companyBlobSchema,
  createDetailBlobSchema,
  createManifestSchema,
  createResultsBlobSchema,
  healthRecordSchema,
  receiptsSchema,
  tombstoneBlobSchema,
  type DetailBlob,
} from '../../lib/data/schema.ts';
import type { Taxonomy } from '../../lib/taxonomy.ts';
import { DETAILS_INDEX, POLICY_FILE, detailPath, generationPath } from '../snapshot/blobs.ts';
import { sha256Hex } from '../snapshot/canonical.ts';
import { detailsIndexSchema, policyFileSchema } from '../snapshot/sidecar.ts';
import type { SnapshotStore } from '../snapshot/store.ts';
import type { PackInput } from './types.ts';

export type GenerationParts = Pick<PackInput, 'generation' | 'cutAt' | 'results' | 'receipts' | 'companies' | 'tombstones' | 'health' | 'knownIds' | 'details'>;

const decoder = new TextDecoder();

async function read(store: SnapshotStore, path: string, sha256?: string): Promise<unknown> {
  const bytes = await store.get(path);
  if (bytes === null) throw new Error(`the generation is missing the file ${path}`);
  if (sha256 !== undefined && sha256Hex(bytes) !== sha256) throw new Error(`the file ${path} does not match its recorded hash`);
  return JSON.parse(decoder.decode(bytes));
}

export async function readGeneration(store: SnapshotStore, g: number, taxonomy?: Taxonomy): Promise<GenerationParts> {
  const manifest = createManifestSchema(taxonomy).parse(await read(store, generationPath(g, 'manifest.candidate.json')));
  if (manifest.generation !== g) throw new Error('the candidate manifest is of another generation');
  const { pointer } = manifest;
  const results = createResultsBlobSchema(taxonomy).parse(await read(store, pointer.results.path, pointer.results.sha256));
  const receipts = receiptsSchema.parse(await read(store, pointer.receipts.path, pointer.receipts.sha256));
  const companies = companyBlobSchema.parse(await read(store, pointer.companies.path, pointer.companies.sha256));
  const tombstones = tombstoneBlobSchema.parse(await read(store, pointer.tombstones.path, pointer.tombstones.sha256));
  const health = healthRecordSchema.parse(await read(store, pointer.health.path, pointer.health.sha256));
  const policy = policyFileSchema.parse(await read(store, generationPath(g, POLICY_FILE)));
  const index = detailsIndexSchema.parse(await read(store, generationPath(g, DETAILS_INDEX), policy.details_index.sha256));
  const details = new Map<string, DetailBlob>();
  const schema = createDetailBlobSchema(taxonomy);
  for (const member of index.members) details.set(member[0], schema.parse(await read(store, detailPath(member[0], member[1]), member[1])));
  return { generation: g, cutAt: manifest.cut_at, results, receipts, companies, tombstones, health, knownIds: manifest.known_ids, details };
}
