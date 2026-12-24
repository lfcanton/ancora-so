// `npm run purge` (row D19, AC-P9): ONE retention purge. Reads DATABASE_URL (and ALLOW_REMOTE_DB=1, PURGE_BATCH_SIZE, PURGE_MAX_BATCHES, PURGE_BUDGET_MS), runs `runPurge` and prints its
// summary (counts only: no id, no hash, no URL) as ONE JSON line on stdout. Exit code 0 unless the run itself could not start (a bad environment, a database that is not reachable, a
// refused host): a rule that stopped or failed is in the summary (`errors`, `stopped`), not in the exit code. It is what D17's `purge` workflow calls.
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (same guard as scripts/ingest.ts). This script is NOT run against any real
// database in the row that built it. It needs ONE DIRECT session (each batch is a transaction on it, and the whole run holds a session advisory lock: never a transaction-mode pooler). It
// never reads `.env*` files: the environment is the caller's. A second purge that finds the purge lock taken prints a summary with `skipped: 'already_running'` and exits 0.
//
//   DATABASE_URL=postgres://… npm run purge

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import { parsePurgeEnv, runPurge, type PurgeSummary } from '../pipeline/retention/index.ts';
import { checkHost } from './ingest.ts';

/**
 * `runPurge` holds a SESSION advisory lock for the whole run (one purge at a time), which a transaction-mode pooler would leave on a pooled server connection. A Neon pooled endpoint
 * names itself `-pooler` in its host: refused, with the host and never the URL in the message. (A heuristic on Neon's naming; D17 must hand the purge the direct URL.)
 */
export function checkDirect(databaseUrl: string): void {
  let host = '';
  try {
    host = new URL(databaseUrl).hostname;
  } catch {
    return; // an unparsable URL is the guard's to refuse
  }
  if (/-pooler(\.|$)/i.test(host)) throw new Error(`refusing a pooled connection (${host}): the purge holds a session advisory lock and needs a direct DATABASE_URL`);
}

export interface PurgeIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** An external abort (SIGTERM, SIGINT): the purge starts no further batch and returns what it did. */
  readonly signal?: AbortSignal;
  /** The clock of every age; the process passes nothing (the system clock). */
  readonly now?: () => Date;
}

/** Runs one purge from an environment. Returns the exit code; prints the summary line. Never throws: a run that could not start is exit code 1 with one line on stderr. */
export async function purge(env: Readonly<Record<string, string | undefined>>, io: PurgeIo = {}): Promise<{ code: number; summary: PurgeSummary | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let client: pg.Client | null = null;
  resetConnectionErrorStats();
  try {
    const config = parsePurgeEnv(env);
    checkHost(config.databaseUrl, config.allowRemote);
    checkDirect(config.databaseUrl);
    client = new pg.Client({ connectionString: config.databaseUrl });
    // A backend killed under the purge (it holds a session advisory lock across batches) would emit an unhandled `error` and crash the process: the listener records it, and the
    // statement that was running (or the next one) rejects into the catch below, so the exit code is 1 and the line on stderr says so.
    watchClient(client);
    await client.connect();
    const summary = await runPurge({
      client,
      now: io.now ?? (() => new Date()),
      budgetMs: config.budgetMs,
      ...(config.batchSize === undefined ? {} : { batchSize: config.batchSize }),
      ...(config.maxBatches === undefined ? {} : { maxBatches: config.maxBatches }),
      ...(io.signal === undefined ? {} : { signal: io.signal }),
    });
    stdout.write(`${JSON.stringify(summary)}\n`);
    return { code: 0, summary };
  } catch (error) {
    stderr.write(`purge could not start: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, summary: null };
  } finally {
    await client?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort());
  purge(process.env, { signal: controller.signal }).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
