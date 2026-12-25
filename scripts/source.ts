// `npm run source -- list | disable <ats> --reason "<text>" | enable <ats>` (row D27a, J134 c): the per-source OFF switch (`ats_terms.enabled`). Reads DATABASE_URL (and ALLOW_REMOTE_DB=1) and
// prints ONE JSON line on stdout. `list` shows every source of the adapter registry (enabled, allow_summary, since when and why it is off, boards, visible postings); `disable` switches a
// source off (its boards are never claimed, planned or priced, and `visible_postings` hides every one of its postings at once) with a REQUIRED reason of at most 500 characters, which is the
// audit trail; `enable` switches it on again (its boards come back in the normal due order, nothing is reset or refetched). Both are idempotent, one transaction each, and write only
// `ats_terms`. An unknown source (not in the registry) is refused by name; a source with no `ats_terms` row gets one on `disable`.
//
// Exit code 0 when the command ran (also when it changed nothing); 1 when it could not run: a bad argument, a missing reason, an unknown source, a refused host, a database that cannot be
// reached. One line on stderr then, and nothing on stdout. The line never carries the DATABASE_URL.
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (the designed D17/L1 switch, same guard as scripts/ingest.ts and purge.ts).
// This script is NOT run against any real database in the row that built it. It never reads `.env*` files: the environment is the caller's.
//
//   DATABASE_URL=postgres://… npm run source -- disable workday --reason "terms question open"

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import { ADAPTER_ROWS } from '../pipeline/runner/registry.ts';
import { checkReason, disableSource, enableSource, listSources, type SourceLine, type SwitchResult } from '../pipeline/sources/index.ts';
import { checkHost } from './ingest.ts';

export interface SourceIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** The clock of `disabled_at`; the process passes nothing (the system clock). */
  readonly now?: () => Date;
}

export type SourceArgs =
  | { readonly command: 'list' }
  | { readonly command: 'disable'; readonly ats: string; readonly reason: string }
  | { readonly command: 'enable'; readonly ats: string };

const USAGE = 'usage: source list | source disable <ats> --reason "<text>" | source enable <ats>';
/** The sources the switch knows: the keys of the adapter registry. */
export const knownSources = (): string[] => ADAPTER_ROWS.map((row) => row.ats);

/** A name as it may appear in an error line: short, no control characters. */
const shown = (value: string): string => JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);

/** Parses the arguments (after `node scripts/source.ts`). Throws a `RangeError` that names the problem; a reason is never echoed. */
export function parseSourceArgs(argv: readonly string[]): SourceArgs {
  const [command, ...rest] = argv;
  if (command === 'list') {
    if (rest.length > 0) throw new RangeError(`list takes no argument (${USAGE})`);
    return { command: 'list' };
  }
  if (command !== 'disable' && command !== 'enable') throw new RangeError(command === undefined ? USAGE : `unknown command ${shown(command)} (${USAGE})`);
  let ats: string | undefined;
  let reason: string | undefined;
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] as string;
    if (arg === '--reason' || arg.startsWith('--reason=')) {
      if (command === 'enable') throw new RangeError('enable takes no --reason');
      if (reason !== undefined) throw new RangeError('--reason given twice');
      const value = arg === '--reason' ? rest[(index += 1)] : arg.slice('--reason='.length);
      if (value === undefined) throw new RangeError('--reason needs a text');
      reason = value;
    } else if (arg.startsWith('--')) throw new RangeError(`unknown argument ${shown(arg)} (${USAGE})`);
    else if (ats === undefined) ats = arg;
    else throw new RangeError(`only one source at a time (${USAGE})`);
  }
  if (ats === undefined) throw new RangeError(`${command} needs a source (${USAGE})`);
  if (command === 'enable') return { command, ats };
  return { command, ats, reason: checkReason(reason) };
}

/** Runs one command from an environment and arguments. Returns the exit code and the result; prints the one JSON line. Never throws. */
export async function sourceCli(
  env: Readonly<Record<string, string | undefined>>,
  argv: readonly string[],
  io: SourceIo = {},
): Promise<{ code: number; result: { readonly command: string; readonly sources: readonly SourceLine[] } | SwitchResult | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let client: pg.Client | null = null;
  resetConnectionErrorStats();
  try {
    const args = parseSourceArgs(argv);
    const known = knownSources();
    if (args.command !== 'list' && !known.includes(args.ats)) throw new RangeError(`unknown source ${shown(args.ats)} (known: ${known.join(', ')})`);
    const databaseUrl = env.DATABASE_URL;
    if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
    const allow = env.ALLOW_REMOTE_DB;
    if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');
    checkHost(databaseUrl.trim(), allow === '1');
    client = new pg.Client({ connectionString: databaseUrl.trim() });
    // a backend killed under the command would emit an unhandled `error` and crash the process: the listener records it and the running statement rejects into the catch below
    watchClient(client);
    await client.connect();
    let result: { readonly command: string; readonly sources: readonly SourceLine[] } | SwitchResult;
    if (args.command === 'list') {
      // READ ONLY: a listing writes nothing, and the database says so
      await client.query('BEGIN READ ONLY');
      try {
        result = { command: 'list', sources: await listSources(client, known) };
      } finally {
        await client.query('ROLLBACK').catch(() => undefined);
      }
    } else if (args.command === 'disable') result = await disableSource(client, { ats: args.ats, reason: args.reason, now: (io.now ?? (() => new Date()))() });
    else result = await enableSource(client, { ats: args.ats });
    stdout.write(`${JSON.stringify(result)}\n`);
    return { code: 0, result };
  } catch (error) {
    stderr.write(`source could not run: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, result: null };
  } finally {
    await client?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  sourceCli(process.env, process.argv.slice(2)).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
