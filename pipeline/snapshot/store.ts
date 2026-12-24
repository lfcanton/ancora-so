/**
 * The staged store of the snapshot builder (row D14a): a tiny key to bytes interface, a bounded in-memory implementation and a file-system implementation under a
 * directory the caller names. Paths are `/`-separated, relative, made of `[A-Za-z0-9._-]` segments (no `..`, no empty segment, no absolute path): the store is a
 * name space, never a way out of its directory. NO network, NO Vercel Blob: the Blob store is D14b.
 *
 * `put` is the only write. A path is written once (generation files are unique per `g`, detail blobs are content-addressed); the builder never deletes (retention is D14b).
 */

export interface SnapshotStore {
  /** Whether a blob exists at `path`. */
  has(path: string): Promise<boolean>;
  /** Writes `bytes` at `path`; the blob is complete when the promise resolves and absent when it rejects (no half-written file is ever listed). */
  put(path: string, bytes: Uint8Array): Promise<void>;
  /**
   * Writes `bytes` at `path` only if nothing is there, as ONE atomic step (a content-addressed blob: two writers racing the first copy both succeed, one creates it). Resolves `true`
   * when this call created the blob and `false` when it already existed; the existing bytes are never replaced.
   */
  putIfAbsent(path: string, bytes: Uint8Array): Promise<boolean>;
  /** Every path that starts with `prefix`, in code point order. */
  list(prefix: string): Promise<string[]>;
  /** The bytes at `path`, or `null` when there is none. */
  get(path: string): Promise<Uint8Array | null>;
}

const SEGMENT = /^[A-Za-z0-9._-]+$/;

/** Throws on a path that is not a safe relative name. */
export function assertStorePath(path: string): void {
  if (typeof path !== 'string' || path === '' || path.startsWith('/') || path.endsWith('/')) throw new TypeError(`store path is not a relative file name: ${JSON.stringify(path)}`);
  for (const segment of path.split('/')) {
    if (segment === '.' || segment === '..' || !SEGMENT.test(segment)) throw new TypeError(`store path has an unsafe segment: ${JSON.stringify(segment)}`);
  }
}

export interface MemoryStoreOptions {
  /** The most bytes the store may hold; a `put` over it rejects and stores nothing. Default 512 MiB. */
  readonly maxBytes?: number;
}

export function createMemoryStore(options: MemoryStoreOptions = {}): SnapshotStore & { readonly bytes: () => number; readonly paths: () => string[] } {
  const maxBytes = options.maxBytes ?? 512 * 1024 * 1024;
  const files = new Map<string, Uint8Array>();
  let total = 0;
  return {
    async has(path) {
      assertStorePath(path);
      return files.has(path);
    },
    async put(path, bytes) {
      assertStorePath(path);
      const previous = files.get(path)?.byteLength ?? 0;
      if (total - previous + bytes.byteLength > maxBytes) throw new Error('memory store is full');
      files.set(path, bytes.slice());
      total += bytes.byteLength - previous;
    },
    async putIfAbsent(path, bytes) {
      assertStorePath(path);
      if (files.has(path)) return false;
      if (total + bytes.byteLength > maxBytes) throw new Error('memory store is full');
      files.set(path, bytes.slice());
      total += bytes.byteLength;
      return true;
    },
    async list(prefix) {
      return [...files.keys()].filter((path) => path.startsWith(prefix)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    },
    async get(path) {
      assertStorePath(path);
      return files.get(path)?.slice() ?? null;
    },
    bytes: () => total,
    paths: () => [...files.keys()].sort(),
  };
}
