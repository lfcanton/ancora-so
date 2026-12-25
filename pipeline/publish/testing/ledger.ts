/**
 * Test support of the packer (row D14b-1): the transition D14b-2 will write to Postgres, as pure functions over the packer's `PackLedger`, and a map that plays the Blob store
 * (what was uploaded, by path). Nothing here is production code and nothing talks to a network.
 */
import { gunzipSync } from 'node:zlib';
import { createCoreBlobSchema, createPackBlobSchema, pointerSchema, type CoreBlob, type DetailBlob, type Pointer } from '../../../lib/data/schema.ts';
import { sha256Hex } from '../../snapshot/canonical.ts';
import type { PackLedger, PackPlan } from '../types.ts';

/** The ledger after a run is accepted: details upserted and removed, new packs recorded, the seal day moved. The unreferenced packs stay until `sweep`. */
export function applyPlan(ledger: PackLedger, plan: PackPlan): PackLedger {
  const details = new Map(ledger.details);
  for (const id of plan.ledger.removed) details.delete(id);
  for (const upsert of plan.ledger.upserts) details.set(upsert.id, { sha256: upsert.sha256, location: upsert.location });
  const packs = new Map(ledger.packs);
  for (const pack of plan.ledger.newPacks) packs.set(pack.path, pack);
  return { details, packs, lastSealDay: plan.sealDay };
}

/** The sweep after the grace period: unreferenced packs leave the ledger. */
export function sweep(ledger: PackLedger, plan: PackPlan): PackLedger {
  const packs = new Map(ledger.packs);
  for (const path of plan.unreferencedPacks) packs.delete(path);
  return { ...ledger, packs };
}

/** A fake Blob store: what the publisher would upload, by path. */
export class FakeBlobs {
  readonly files = new Map<string, Uint8Array>();
  put(path: string, gz: Uint8Array): void {
    this.files.set(path, gz);
  }
  upload(plan: PackPlan): void {
    for (const pack of plan.newPacks) if (!pack.alreadyUploaded) this.put(pack.path, pack.gz);
    this.put(plan.core.path, plan.core.gz);
  }
}

const decoder = new TextDecoder();

/** What a reader does with a gzip file named by its content: gunzip, check the SHA-256 of the UNCOMPRESSED bytes against the path, parse. */
export function readVerified(blobs: FakeBlobs, path: string, sha256: string): unknown {
  const gz = blobs.files.get(path);
  if (gz === undefined) throw new Error(`missing file ${path}`);
  const raw = gunzipSync(gz);
  if (sha256Hex(raw) !== sha256) throw new Error(`hash mismatch for ${path}`);
  return JSON.parse(decoder.decode(raw));
}

/** The reader of a published core: pointer, core, every pack it lists. Returns the core and EVERY member's detail (rolling and packs). */
export function readPublication(blobs: FakeBlobs, pointer: Pointer): { core: CoreBlob; details: Map<string, DetailBlob> } {
  const checked = pointerSchema.parse(pointer);
  const core = createCoreBlobSchema().parse(readVerified(blobs, checked.core.path, checked.core.sha256));
  const details = new Map<string, DetailBlob>();
  const packs = core.details.packs.map((ref) => createPackBlobSchema().parse(readVerified(blobs, ref.path, ref.sha256)));
  for (const [id, position] of Object.entries(core.details.index)) {
    const detail = position === -1 ? core.details.rolling[id] : packs[position]?.details[id];
    if (detail === undefined) throw new Error(`member ${id} has no detail in position ${position}`);
    details.set(id, detail);
  }
  return { core, details };
}
