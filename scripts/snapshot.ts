// `npm run snapshot` (row D14a): ONE staged snapshot generation. Reads DATABASE_URL and SNAPSHOT_DIR (and ALLOW_REMOTE_DB=1, SNAPSHOT_BATCH_SIZE), builds the generation from
// `visible_postings` into a local directory and prints the `BuildReport` (counts only: no URL, no title) as ONE JSON line on stdout. Exit code 0 unless the build could
// not start or failed (`policy_moved`, a refused store ...): the error code is on stderr.
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (same guard as scripts/ingest.ts). SNAPSHOT_DIR must be
// OUTSIDE the repository. This script writes NO `manifest.json` (the reader pointer is D14b), uploads nothing and reads no `.env*` file. It is NOT run against any real
// database in the row that built it. It imports `lib/` files (extensionless imports), so it runs through `tsx`, not through `node` alone.
//
//   DATABASE_URL=postgres://… SNAPSHOT_DIR=/some/dir/outside/the/repo npm run snapshot

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { attachPoolErrorHandler, connectionErrorLine, resetConnectionErrorStats } from '../pipeline/core/checkout.ts';
import { buildGeneration, SnapshotError, type BuildReport } from '../pipeline/snapshot/index.ts';
import { createFileStore } from '../pipeline/snapshot/fsStore.ts';
import { checkHost } from './ingest.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export interface SnapshotIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
}

/** The directory must exist outside the repository tree: a generation is data, never source. */
export function checkDirectory(dir: string, repoRoot: string = REPO_ROOT): string {
  if (dir === undefined || dir.trim() === '') throw new Error('SNAPSHOT_DIR is required');
  const resolved = path.resolve(dir);
  const relative = path.relative(repoRoot, resolved);
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) throw new Error('SNAPSHOT_DIR must be outside the repository');
  return resolved;
}

export async function snapshot(env: Readonly<Record<string, string | undefined>>, io: SnapshotIo = {}): Promise<{ code: number; report: BuildReport | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let pool: pg.Pool | null = null;
  resetConnectionErrorStats();
  try {
    const databaseUrl = env.DATABASE_URL;
    if (databaseUrl === undefined || databaseUrl === '') throw new Error('DATABASE_URL is required');
    checkHost(databaseUrl, env.ALLOW_REMOTE_DB === '1');
    const dir = checkDirectory(env.SNAPSHOT_DIR ?? '');
    const batchSize = env.SNAPSHOT_BATCH_SIZE === undefined ? undefined : Number(env.SNAPSHOT_BATCH_SIZE);
    if (batchSize !== undefined && (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 20_000)) throw new Error('SNAPSHOT_BATCH_SIZE must be an integer from 1 to 20000');
    // An idle client whose backend dies emits `error` on the pool: recorded (the `pool_errors` line below), never an uncaught exception.
    pool = attachPoolErrorHandler(new pg.Pool({ connectionString: databaseUrl, max: 2 }));
    const report = await buildGeneration({ db: pool, store: createFileStore(dir), clock: () => performance.now(), ...(batchSize === undefined ? {} : { options: { batchSize } }) });
    stdout.write(`${JSON.stringify(report)}\n`);
    return { code: 0, report };
  } catch (error) {
    const code = error instanceof SnapshotError ? `${error.code}: ` : '';
    stderr.write(`snapshot failed: ${code}${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, report: null };
  } finally {
    await pool?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  snapshot(process.env).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
