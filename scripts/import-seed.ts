// `npm run seed:boards` (row D18, architecture §4.8): imports `seed/boards.json` (or `--file <path>`) into `companies` and `boards` as CANDIDATE boards that were never scheduled. It makes NO network
// request and calls no model: it only reads the file and writes the database. Reads DATABASE_URL (and ALLOW_REMOTE_DB=1), prints ONE JSON line on stdout (the summary: counts, terms per source,
// failures and conflicts; no URL, no evidence text) and, on a failure, ONE line on stderr and exit code 1.
//
//   DATABASE_URL=postgres://… npm run seed:boards -- [--dry-run] [--max-new 50] [--file seed/boards.json]
//
//   --dry-run   validates, reads the database inside a READ ONLY transaction, prints the plan (what it WOULD do, company by company) and writes nothing.
//   --max-new   the most NEW boards one run creates (default 50, 0 to 10000): the throttle that keeps an operator from flooding the scheduler (backlog 192). The rest are "deferredByCap".
//
// Exit code 1: bad arguments or environment, a database that is not on this machine, a seed file that is not valid, a source with no `ats_terms` row (nothing is written), a database that
// cannot be reached, or at least one company whose transaction failed (the others are imported and the summary says which failed).
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (the designed D17/L1 switch, same guard as scripts/ingest.ts and purge). This
// script is NOT run against any real database in the row that built it. It never reads `.env*` files: the environment is the caller's.

import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import { DEFAULT_MAX_NEW, importSeed, MAX_MAX_NEW, SeedTermsError, SeedValidationError, type ImportSummary } from '../pipeline/seed/importSeed.ts';
import { describeIssues, validateSeed } from '../pipeline/seed/schema.ts';
import { checkHost } from './ingest.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DEFAULT_SEED_FILE = path.join(ROOT, 'seed', 'boards.json');
/** A seed file is a reviewed list, not a dump: a file past this is a mistake. */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

export interface ImportSeedIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
}

export interface SeedArgs {
  readonly dryRun: boolean;
  readonly maxNew: number;
  readonly file: string;
}

/** Parses the arguments (after `node scripts/import-seed.ts`). Throws a `RangeError` that names the argument, never a value that could be a secret. */
export function parseSeedArgs(argv: readonly string[]): SeedArgs {
  let dryRun = false;
  let maxNew = DEFAULT_MAX_NEW;
  let file = DEFAULT_SEED_FILE;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--dry-run') dryRun = true;
    else if (arg === '--max-new' || arg.startsWith('--max-new=')) {
      const raw = arg === '--max-new' ? argv[(index += 1)] : arg.slice('--max-new='.length);
      if (raw === undefined || !/^[0-9]{1,6}$/.test(raw) || Number(raw) > MAX_MAX_NEW) throw new RangeError(`--max-new must be a whole number from 0 to ${MAX_MAX_NEW}`);
      maxNew = Number(raw);
    } else if (arg === '--file' || arg.startsWith('--file=')) {
      const raw = arg === '--file' ? argv[(index += 1)] : arg.slice('--file='.length);
      if (raw === undefined || raw.trim() === '') throw new RangeError('--file needs a path');
      file = path.resolve(raw);
    } else throw new RangeError(`unknown argument "${arg.slice(0, 40)}" (use --dry-run, --max-new <n>, --file <path>)`);
  }
  return { dryRun, maxNew, file };
}

/** Reads and parses the seed file. Throws one plain error per failure, naming the file and never its content. */
function readSeedFile(file: string): unknown {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    throw new Error(`cannot read the seed file ${path.basename(file)}`);
  }
  if (size > MAX_FILE_BYTES) throw new Error(`the seed file ${path.basename(file)} is larger than ${MAX_FILE_BYTES} bytes`);
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    throw new Error(`the seed file ${path.basename(file)} is not valid JSON`);
  }
}

/** Runs one import from an environment and arguments. Returns the exit code; prints the summary line. Never throws: a run that could not start is exit code 1 with one line on stderr. */
export async function importSeedCli(env: Readonly<Record<string, string | undefined>>, argv: readonly string[], io: ImportSeedIo = {}): Promise<{ code: number; summary: ImportSummary | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let client: pg.Client | null = null;
  resetConnectionErrorStats();
  try {
    const args = parseSeedArgs(argv);
    const databaseUrl = env.DATABASE_URL;
    if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
    const allow = env.ALLOW_REMOTE_DB;
    if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');
    checkHost(databaseUrl.trim(), allow === '1');
    // the file is validated before any connection is opened: a bad file never reaches the database
    const checked = validateSeed(readSeedFile(args.file), { today: new Date() });
    if (!checked.ok) throw new SeedValidationError(checked.issues);
    client = new pg.Client({ connectionString: databaseUrl.trim() });
    // a backend killed under the import would emit an unhandled `error` and crash the process: the listener records it and the running statement rejects into the catch below
    watchClient(client);
    await client.connect();
    const summary = await importSeed(client, checked.seed, { dryRun: args.dryRun, maxNew: args.maxNew });
    stdout.write(`${JSON.stringify(summary)}\n`);
    if (summary.failures.length > 0) {
      stderr.write(`seed import: ${summary.companies.failed} company(ies) failed and were rolled back (${summary.failures.map((failure) => `${failure.canonicalDomain}: ${failure.error}`).join(', ')}); the others were imported\n`);
      return { code: 1, summary };
    }
    return { code: 0, summary };
  } catch (error) {
    const message =
      error instanceof SeedValidationError ? `the seed file is not valid: ${describeIssues(error.issues)}` : error instanceof SeedTermsError ? error.message : error instanceof Error ? error.message : 'unknown error';
    stderr.write(`seed import could not run: ${message}\n`);
    return { code: 1, summary: null };
  } finally {
    await client?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  importSeedCli(process.env, process.argv.slice(2)).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
