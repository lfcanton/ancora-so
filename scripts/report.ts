// `npm run report` (row D20, AC-M4, AC-P5): ONE weekly report. Reads DATABASE_URL (and ALLOW_REMOTE_DB=1, REPORT_NOW, REPORT_MONTHLY_COST_EUR), reads the database in ONE read-only
// REPEATABLE READ transaction and prints the report as Markdown on stdout (or as ONE JSON line with `--json`). It writes nothing to the database and calls no network service. Exit code
// 0 when a report was printed (a section that could not be read is `error: <code>` inside it, not an exit code); 1 when the run could not start (a bad environment or argument, a
// refused host, a database that is not reachable).
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (same guard as scripts/ingest.ts and scripts/purge.ts; the designed
// D17/L1 switch). This script is NOT run against any real database in the row that built it. It needs one session for one transaction, so a transaction-mode pooler works too. It never
// reads `.env*` files: the environment is the caller's.
//
//   DATABASE_URL=postgres://… npm run report            (Markdown)
//   DATABASE_URL=postgres://… npm run report -- --json  (JSON)
//   DATABASE_URL=postgres://… npm run report -- --freshness freshness.json   (adds the freshness sample of `npm run freshness`, row D22: a stale, malformed or unreadable file reads
//                                                                             "unavailable" with its reason, never a figure)

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import { generateReport, parseReportEnv, renderMarkdown, type FreshnessInput, type WeeklyReport } from '../pipeline/report/index.ts';
import { checkHost } from './ingest.ts';

export interface ReportIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** The clock of the report when `REPORT_NOW` is absent; the process passes nothing (the system clock). */
  readonly now?: () => Date;
  /** Reads the `--freshness` file; the process passes nothing (`fs.readFile`). A test passes a fake. */
  readonly readFile?: (file: string) => Promise<string>;
}

/** A freshness result is a few kilobytes (50 postings, no text): a file past this is not one. */
export const FRESHNESS_FILE_MAX_CHARS = 1_048_576;

/** Builds one report from an environment and the arguments. Returns the exit code; prints the report. Never throws: a run that could not start is exit code 1 with one line on stderr. */
export async function report(env: Readonly<Record<string, string | undefined>>, args: readonly string[] = [], io: ReportIo = {}): Promise<{ code: number; report: WeeklyReport | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let client: pg.Client | null = null;
  resetConnectionErrorStats();
  try {
    const config = parseReportEnv(env, args);
    checkHost(config.databaseUrl, config.allowRemote);
    client = new pg.Client({ connectionString: config.databaseUrl });
    // A backend killed while idle would otherwise emit an unhandled `error`; the next query surfaces it, and the listener records it (the `pool_errors` line).
    watchClient(client);
    await client.connect();
    let freshness: FreshnessInput | undefined;
    if (config.freshnessFile !== null) {
      // A file that cannot be read, is too big or is not JSON is "unreadable": the report says the sample is unavailable, and never stops (the other sections do not depend on it).
      try {
        const raw = await (io.readFile ?? ((file: string) => readFile(file, 'utf8')))(config.freshnessFile);
        freshness = raw.length > FRESHNESS_FILE_MAX_CHARS ? { state: 'unreadable' } : { state: 'given', value: JSON.parse(raw) };
      } catch {
        freshness = { state: 'unreadable' };
      }
    }
    const built = await generateReport(client, { now: config.now ?? (io.now ?? (() => new Date()))(), monthlyCostEur: config.monthlyCostEur, publication: true, ...(freshness === undefined ? {} : { freshness }) });
    stdout.write(config.json ? `${JSON.stringify(built)}\n` : renderMarkdown(built));
    return { code: 0, report: built };
  } catch (error) {
    stderr.write(`report could not start: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, report: null };
  } finally {
    await client?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  report(process.env, process.argv.slice(2)).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
