/**
 * A `SnapshotSource` (the shape `lib/data` reads) over a PUBLISHED core: what the reader of W10a will do, in a test. The pointer names the core; the core is gunzipped, its
 * SHA-256 is checked against its path and it is parsed by `CoreBlob`; every pack it lists is read the same way (W10a will load packs lazily; a test loads them all). The
 * `Manifest` the data layer still wants is made from the core (its `pointer` entries name the parts of the core). Test support only.
 */
import { createManifestSchema, type DetailBlob, type Pointer } from '../../../lib/data/schema.ts';
import { canonicalBytes, sha256Hex } from '../../snapshot/canonical.ts';
import type { StoreSource } from '../../snapshot/testing/source.ts';
import { PACK_PATH_PREFIX } from '../../../lib/data/schema.ts';
import { readPublication, type FakeBlobs } from './ledger.ts';

export function loadCoreSource(blobs: FakeBlobs, pointer: Pointer): StoreSource & { readonly details: Record<string, DetailBlob> } {
  const { core, details } = readPublication(blobs, pointer);
  const part = (name: string, value: unknown) => ({ path: `${pointer.core.path}#${name}`, sha256: sha256Hex(canonicalBytes(value)) });
  const manifest = createManifestSchema().parse({
    generation: core.generation,
    cut_at: core.cut_at,
    taxonomy_revision: core.taxonomy_revision,
    pointer: {
      results: part('results', core.results),
      receipts: part('receipts', core.receipts),
      companies: part('companies', core.companies),
      tombstones: part('tombstones', core.tombstones),
      health: part('health', core.health),
      details_prefix: PACK_PATH_PREFIX,
    },
    known_ids: core.known_ids,
  });
  return {
    manifest,
    results: core.results,
    receipts: core.receipts,
    companies: core.companies,
    tombstones: core.tombstones,
    health: core.health,
    details: Object.fromEntries(details),
  };
}
