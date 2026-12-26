/**
 * The `CompositeStore` of D14b (row D14b-2, `docs/briefs/d14b-design.md` 4.2): the `SnapshotStore` the builder is given on an ephemeral runner.
 *
 *   - the SIDECARS (`g{N}/details-index.json`, `g{N}/policy.json`, `g{N}/manifest.candidate.json`) go to Postgres (`snapshot_sidecars`), so `readPrevious` finds the previous generation
 *     with an EMPTY local directory (AC-PUB-8);
 *   - EVERYTHING ELSE (`g{N}/results.json` and the other blobs, `d/{posting}/{sha}.json`) goes to the local store the caller gives (a temporary directory of the runner), so the packer has every
 *     detail's bytes at hand. NOTHING but a sidecar ever reaches Postgres (AC-PUB-9): the routing is one pure predicate, and the table's own CHECK refuses any other path.
 *
 * `pipeline/snapshot/build.ts` is not changed: it calls `has` once per member, which is why the local half must be a file store and never Blob.
 */
import { assertStorePath, type SnapshotStore } from '../snapshot/store.ts';
import { SIDECAR_KEEP, isSidecarPath, type Ledger } from './ledger.ts';

export interface CompositeStoreOptions {
  /** The ledger whose sidecar methods hold the Postgres half. */
  readonly ledger: Pick<Ledger, 'putSidecar' | 'putSidecarIfAbsent' | 'getSidecar' | 'hasSidecar' | 'listSidecars' | 'pruneSidecars'>;
  /** Everything that is not a sidecar. */
  readonly local: SnapshotStore;
  /** The instant written as `created_at` of a sidecar (the publisher's clock; default `new Date()`). */
  readonly now?: () => Date;
}

export interface CompositeStore extends SnapshotStore {
  /** Removes the sidecars of generations older than the last `keep` (default 5). The publisher calls it after a publish. */
  pruneSidecars(keep?: number): Promise<{ readonly removedGenerations: number[]; readonly removedFiles: number }>;
}

const byCodePoint = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function createCompositeStore(options: CompositeStoreOptions): CompositeStore {
  const { ledger, local } = options;
  const now = options.now ?? (() => new Date());
  return {
    async has(path) {
      assertStorePath(path);
      return isSidecarPath(path) ? ledger.hasSidecar(path) : local.has(path);
    },
    async put(path, bytes) {
      assertStorePath(path);
      if (isSidecarPath(path)) await ledger.putSidecar(path, bytes, now());
      else await local.put(path, bytes);
    },
    async putIfAbsent(path, bytes) {
      assertStorePath(path);
      return isSidecarPath(path) ? ledger.putSidecarIfAbsent(path, bytes, now()) : local.putIfAbsent(path, bytes);
    },
    async list(prefix) {
      // A sidecar-named file in the local directory (a leftover) is invisible: the sidecars are Postgres's.
      const [files, sidecars] = await Promise.all([local.list(prefix), ledger.listSidecars(prefix)]);
      return [...new Set([...files.filter((path) => !isSidecarPath(path)), ...sidecars])].sort(byCodePoint);
    },
    async get(path) {
      assertStorePath(path);
      return isSidecarPath(path) ? ledger.getSidecar(path) : local.get(path);
    },
    pruneSidecars: (keep = SIDECAR_KEEP) => ledger.pruneSidecars(keep),
  };
}
