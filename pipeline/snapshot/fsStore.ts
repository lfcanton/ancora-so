/**
 * The file-system `SnapshotStore` (row D14a): the one impure file of the package. A blob is written to a temporary name next to its place and renamed into it, so a
 * reader (and `has`, and `list`) never sees a half-written file: a crash leaves at most a `.tmp-*` file, which `list` never returns. The directory is the caller's
 * (tests use the scratch directory; `scripts/snapshot.ts` refuses a directory inside the repository). Nothing here touches the network.
 */
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { assertStorePath, type SnapshotStore } from './store.ts';

const TEMP_MARK = '.tmp-';
/**
 * One counter for the whole process, NOT one per store: two stores over the same directory (two builds in one process) must never pick the same temporary name (D14a-5: one of
 * them failed with ENOENT when its sibling renamed the shared name away).
 */
let temporaryCounter = 0;

export function createFileStore(root: string): SnapshotStore {
  const resolve = (path: string): string => {
    assertStorePath(path);
    return join(root, ...path.split('/'));
  };
  const walk = async (dir: string, prefix: string): Promise<string[]> => {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
    const out: string[] = [];
    for (const entry of entries) {
      const path = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) out.push(...(await walk(join(dir, entry.name), path)));
      else if (!entry.name.includes(TEMP_MARK)) out.push(path);
    }
    return out;
  };
  return {
    async has(path) {
      try {
        return (await stat(resolve(path))).isFile();
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    },
    async put(path, bytes) {
      const target = resolve(path);
      await mkdir(dirname(target), { recursive: true });
      temporaryCounter += 1;
      const temporary = `${target}${TEMP_MARK}${process.pid}-${temporaryCounter}`;
      try {
        await writeFile(temporary, bytes);
        await rename(temporary, target);
      } catch (error) {
        await rm(temporary, { force: true }).catch(() => undefined);
        throw error;
      }
    },
    async putIfAbsent(path, bytes) {
      const target = resolve(path);
      await mkdir(dirname(target), { recursive: true });
      temporaryCounter += 1;
      const temporary = `${target}${TEMP_MARK}${process.pid}-${temporaryCounter}`;
      try {
        await writeFile(temporary, bytes);
        // `link` fails with EEXIST when the target exists and otherwise appears whole at once: an atomic create-if-absent that never replaces a blob.
        await link(temporary, target);
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
        throw error;
      } finally {
        await rm(temporary, { force: true }).catch(() => undefined);
      }
    },
    async list(prefix) {
      return (await walk(root, '')).filter((path) => path.startsWith(prefix)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    },
    async get(path) {
      try {
        return new Uint8Array(await readFile(resolve(path)));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
        throw error;
      }
    },
  };
}
