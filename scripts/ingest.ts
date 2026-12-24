// `npm run ingest` (row D15a): ONE ingest shard. Reads DATABASE_URL, RUN_ID, SHARD_INDEX and SHARD_COUNT (and ALLOW_REMOTE_DB=1), runs `runShard` and prints the run
// summary (AC-P5) as ONE JSON line on stdout. Exit code 0 unless the run itself could not start (a bad environment, a database that is not reachable, a refused host):
// a board that failed is in the summary, not in the exit code.
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1. This script is NOT run against any real database in the
// row that built it (D15a); the D15b/D17 workflow is what will run it. It needs a DIRECT connection (the scoped sweep holds a session advisory lock), never a
// transaction-mode pooler. It never reads `.env*` files: the environment is the caller's.
//
//   DATABASE_URL=postgres://… RUN_ID=run-1 SHARD_INDEX=0 SHARD_COUNT=4 node scripts/ingest.ts

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { loadPlaceIndex } from '../pipeline/classifier-guard/placeIndex.ts';
import type { FetchLike } from '../pipeline/core/adapter.ts';
import { attachPoolErrorHandler, connectionErrorLine, resetConnectionErrorStats } from '../pipeline/core/checkout.ts';
import { createProductionDeps, parseIngestEnv, runShard, type RunSummary } from '../pipeline/runner/index.ts';
import { assertLocalDatabaseUrl } from './local-url-guard.mjs';

/** What the caller may replace (a test passes a fake `fetch` and a stream; the process passes nothing). */
export interface IngestIo {
  readonly fetch?: FetchLike;
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** An external abort (SIGTERM, SIGINT): the shard stops starting boards, aborts running fetches and releases its leases. */
  readonly signal?: AbortSignal;
}

/**
 * Track D is local-only until L1: a database whose host is not this machine is refused unless `ALLOW_REMOTE_DB=1`. The message names the refused host and never the URL
 * (it may hold a password). `assertLocal` is the guard of the other entry points (`scripts/local-url-guard.mjs`); a test passes a stub.
 */
export function checkHost(databaseUrl: string, allowRemote: boolean, assertLocal: (url: string) => void = assertLocalDatabaseUrl): void {
  try {
    assertLocal(databaseUrl);
  } catch (error) {
    if (!allowRemote) {
      throw new Error(`refusing a database that is not on this machine (${error instanceof Error ? error.message.split(':')[0] : 'not local'}): Track D is local-only until L1; set ALLOW_REMOTE_DB=1 to override`);
    }
  }
}

/** Runs one shard from an environment. Returns the exit code; prints the summary line. Never throws: a run that could not start is exit code 1 with one line on stderr. */
export async function ingest(env: Readonly<Record<string, string | undefined>>, io: IngestIo = {}): Promise<{ code: number; summary: RunSummary | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let pool: pg.Pool | null = null;
  resetConnectionErrorStats();
  try {
    const config = parseIngestEnv(env);
    checkHost(config.databaseUrl, config.allowRemote);
    // An idle client whose backend dies emits `error` on the pool: recorded (the `pool_errors` line below), never an uncaught exception that would lose every board in flight.
    pool = attachPoolErrorHandler(new pg.Pool({ connectionString: config.databaseUrl, max: 10 }));
    const deps = createProductionDeps({ pool: pool as never, fetch: io.fetch ?? ((input, init) => fetch(input, init)), places: loadPlaceIndex() });
    const summary = await runShard(deps, { runId: config.runId, shardIndex: config.shardIndex, shardCount: config.shardCount, ...(io.signal === undefined ? {} : { signal: io.signal }) });
    stdout.write(`${JSON.stringify(summary)}\n`);
    return { code: 0, summary };
  } catch (error) {
    stderr.write(`ingest could not start: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, summary: null };
  } finally {
    await pool?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort());
  ingest(process.env, { signal: controller.signal }).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
