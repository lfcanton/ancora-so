// `npm run freshness` (row D22, AC-F5): ONE automated freshness sample. Reads DATABASE_URL (and ALLOW_REMOTE_DB=1, FRESHNESS_NOW, FRESHNESS_SEED), draws 50 visible postings in ONE read-only
// REPEATABLE READ transaction, checks each against its ATS and writes the result as ONE JSON line (stdout, or `--out <file>`), optionally its Markdown (`--markdown <file>`), and the human
// spot-check checklist (`--checklist <file>`, default freshness-checklist.md). It writes NOTHING to the database or the pipeline's tables.
//
// WITHOUT `--live` THIS CLI MAKES NO REQUEST AT ALL: it refuses ("dry mode: pass --live (workflow only)", exit code 2) and prints only the plan (which postings, which method each would use,
// how many requests) on stdout. `--live` is what lets it use the real network, and only the weekly workflow (D17) passes it, after the founder's keys and a robots/terms check of every
// host. Exit code 0 when a result was written; 1 when the run could not start (a bad environment or argument, a refused host, a database that is not reachable); 2 for the dry refusal.
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (same guard as scripts/ingest.ts, purge.ts and report.ts; the designed
// D17/L1 switch). It needs one session for one transaction, so a transaction-mode pooler works too. It never reads `.env*` files: the environment is the caller's.
//
//   DATABASE_URL=postgres://… npm run freshness                         (dry: the plan only)
//   DATABASE_URL=postgres://… npm run freshness -- --live --out freshness.json --markdown freshness.md

import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import type { FetchLike } from '../pipeline/core/adapter.ts';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import { realTimers } from '../pipeline/etiquette/realTimers.ts';
import { loadSample, parseFreshnessEnv, planChecks, renderChecklist, renderFreshnessMarkdown, renderPlan, runFreshnessSample, type FreshnessRun } from '../pipeline/freshness/index.ts';
import { checkHost } from './ingest.ts';

export const DRY_MESSAGE = 'dry mode: pass --live (workflow only)';

export interface FreshnessIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** The clock when `FRESHNESS_NOW` is absent; the process passes nothing (the system clock). */
  readonly now?: () => Date;
  /** The network with `--live`; the process passes nothing (the global `fetch`). A test passes a fake. */
  readonly fetch?: FetchLike;
  /** An external abort (SIGTERM, SIGINT): the postings not reached are `unverifiable: aborted`. */
  readonly signal?: AbortSignal;
  /** Where a file goes; the process passes nothing (`fs.writeFile`). A test passes a recorder. */
  readonly writeFile?: (file: string, text: string) => Promise<void>;
}

/** Runs one sample from an environment and the arguments. Returns the exit code; never throws: a run that could not start is exit code 1 with one line on stderr. */
export async function freshness(env: Readonly<Record<string, string | undefined>>, args: readonly string[] = [], io: FreshnessIo = {}): Promise<{ code: number; run: FreshnessRun | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  const write = io.writeFile ?? ((file: string, text: string) => writeFile(file, text, 'utf8'));
  let client: pg.Client | null = null;
  resetConnectionErrorStats();
  try {
    const config = parseFreshnessEnv(env, args);
    checkHost(config.databaseUrl, config.allowRemote);
    client = new pg.Client({ connectionString: config.databaseUrl });
    // A backend killed while idle would otherwise emit an unhandled `error`; the next query surfaces it, and the listener records it (the `pool_errors` line).
    watchClient(client);
    await client.connect();
    const system = io.now ?? (() => new Date());
    const pinned = config.now;
    const now = pinned === null ? system : () => pinned;
    const seed = config.seed === null ? {} : { seed: config.seed };

    if (!config.live) {
      const sample = await loadSample(client, { now: now(), ...seed });
      stdout.write(renderPlan(planChecks(sample.rows)));
      stderr.write(`${DRY_MESSAGE}\n`);
      return { code: 2, run: null };
    }

    const run = await runFreshnessSample({
      client,
      fetchImpl: io.fetch ?? ((input, init) => fetch(input, init)),
      now,
      timers: realTimers,
      ...seed,
      ...(io.signal === undefined ? {} : { signal: io.signal }),
    });
    const json = `${JSON.stringify(run.result)}\n`;
    if (config.out === null) stdout.write(json);
    else await write(config.out, json);
    if (config.markdown !== null) await write(config.markdown, renderFreshnessMarkdown(run.result));
    await write(config.checklist, renderChecklist({ sample: run.sample, seed: run.result.seed, week: run.result.week, generatedAt: run.result.generatedAt }));
    return { code: 0, run };
  } catch (error) {
    stderr.write(`freshness could not start: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, run: null };
  } finally {
    await client?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => controller.abort());
  freshness(process.env, process.argv.slice(2), { signal: controller.signal }).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
