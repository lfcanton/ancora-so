// `npm run board -- reinstate (--id <n> | --ats <ats> --slug <slug> [--host <host>] | --all-gone-of <ats> --reason "<text>")` (row D27b): the human step that takes a `gone` board back. Reads DATABASE_URL
// (and ALLOW_REMOTE_DB=1) and prints ONE JSON line on stdout. A `gone` board becomes a `candidate` with its not-found and failure counts at zero, no lease and `next_due_at` = now, so the next run fetches it;
// a board that is not `gone` is a no-op that says so; an unknown board or source is refused by name. `--all-gone-of <ats>` reinstates every `gone` board of a source in ONE transaction, REQUIRES `--reason`,
// and refuses (writing nothing) more than 500. It writes `boards` and nothing else (never postings, companies or `ats_terms`) and is idempotent. The JSON line carries the previous state of every board it
// touched (there is no audit table for operator actions on boards: the line is the audit, see `pipeline/boards/reinstate.ts`).
//
// Exit code 0 when the command ran (also when it changed nothing); 1 when it could not run: a bad argument, a missing reason, an unknown board or source, a refused host, a database that cannot be reached.
// One line on stderr then, and nothing on stdout. The line never carries the DATABASE_URL.
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (the designed D17/L1 switch, same guard as scripts/ingest.ts, purge.ts and source.ts).
// This script is NOT run against any real database in the row that built it. It never reads `.env*` files: the environment is the caller's.
//
//   DATABASE_URL=postgres://… npm run board -- reinstate --ats workable --slug acme

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { checkBoardReason, reinstateBoards, type ReinstateResult, type ReinstateTarget } from '../pipeline/boards/index.ts';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import { ADAPTER_ROWS } from '../pipeline/runner/registry.ts';
import { checkHost } from './ingest.ts';

export interface BoardIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** The clock of `next_due_at`; the process passes nothing (the system clock). */
  readonly now?: () => Date;
}

export interface BoardArgs {
  readonly command: 'reinstate';
  readonly target: ReinstateTarget;
  readonly reason: string | null;
}

const USAGE = 'usage: board reinstate (--id <n> | --ats <ats> --slug <slug> [--host <host>] | --all-gone-of <ats> --reason "<text>") [--reason "<text>"]';
/** The sources the command knows: the keys of the adapter registry. */
export const knownSources = (): string[] => ADAPTER_ROWS.map((row) => row.ats);

/** A name as it may appear in an error line: short, no control characters. */
const shown = (value: string): string => JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}…` : value);

/** Parses the arguments (after `node scripts/board.ts`). Throws a `RangeError` that names the problem; a reason is never echoed. */
export function parseBoardArgs(argv: readonly string[]): BoardArgs {
  const [command, ...rest] = argv;
  if (command !== 'reinstate') throw new RangeError(command === undefined ? USAGE : `unknown command ${shown(command)} (${USAGE})`);
  const given: Record<string, string> = {};
  const FLAGS = ['--id', '--ats', '--slug', '--host', '--all-gone-of', '--reason'];
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index] as string;
    const flag = FLAGS.find((candidate) => arg === candidate || arg.startsWith(`${candidate}=`));
    if (flag === undefined) throw new RangeError(arg.startsWith('--') ? `unknown argument ${shown(arg)} (${USAGE})` : `unexpected argument ${shown(arg)} (${USAGE})`);
    if (flag in given) throw new RangeError(`${flag} given twice`);
    const value = arg === flag ? rest[(index += 1)] : arg.slice(flag.length + 1);
    if (value === undefined) throw new RangeError(`${flag} needs a value`);
    given[flag] = value;
  }
  const allGoneOf = given['--all-gone-of'];
  const id = given['--id'];
  const ats = given['--ats'];
  const slug = given['--slug'];
  const host = given['--host'];
  const modes = [allGoneOf !== undefined, id !== undefined, ats !== undefined || slug !== undefined || host !== undefined].filter(Boolean).length;
  if (modes === 0) throw new RangeError(`reinstate needs a board or --all-gone-of (${USAGE})`);
  if (modes > 1) throw new RangeError(`give ONE of --id, --ats with --slug, or --all-gone-of (${USAGE})`);
  const reason = checkBoardReason(given['--reason'], allGoneOf !== undefined);
  if (allGoneOf !== undefined) {
    if (allGoneOf === '') throw new RangeError('--all-gone-of needs a source');
    return { command, target: { kind: 'allGoneOf', ats: allGoneOf }, reason };
  }
  if (id !== undefined) {
    if (!/^[1-9][0-9]{0,15}$/.test(id)) throw new RangeError(`--id must be a board id (a positive whole number), got ${shown(id)}`);
    return { command, target: { kind: 'id', id: Number(id) }, reason };
  }
  if (ats === undefined || ats === '' || slug === undefined || slug === '') throw new RangeError(`--ats and --slug go together (${USAGE})`);
  if (host === '') throw new RangeError('--host needs a host');
  return { command, target: { kind: 'board', ats, slug, ...(host === undefined ? {} : { host }) }, reason };
}

/** Runs one command from an environment and arguments. Returns the exit code and the result; prints the one JSON line. Never throws. */
export async function boardCli(env: Readonly<Record<string, string | undefined>>, argv: readonly string[], io: BoardIo = {}): Promise<{ code: number; result: ReinstateResult | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let client: pg.Client | null = null;
  resetConnectionErrorStats();
  try {
    const args = parseBoardArgs(argv);
    const known = knownSources();
    const source = args.target.kind === 'id' ? null : args.target.ats;
    if (source !== null && !known.includes(source)) throw new RangeError(`unknown source ${shown(source)} (known: ${known.join(', ')})`);
    const databaseUrl = env.DATABASE_URL;
    if (databaseUrl === undefined || databaseUrl.trim() === '') throw new RangeError('DATABASE_URL is required');
    const allow = env.ALLOW_REMOTE_DB;
    if (allow !== undefined && allow !== '' && allow !== '0' && allow !== '1') throw new RangeError('ALLOW_REMOTE_DB must be 1 or absent');
    checkHost(databaseUrl.trim(), allow === '1');
    client = new pg.Client({ connectionString: databaseUrl.trim() });
    // a backend killed under the command would emit an unhandled `error` and crash the process: the listener records it and the running statement rejects into the catch below
    watchClient(client);
    await client.connect();
    const result = await reinstateBoards(client, { target: args.target, reason: args.reason, now: (io.now ?? (() => new Date()))() });
    stdout.write(`${JSON.stringify(result)}\n`);
    return { code: 0, result };
  } catch (error) {
    stderr.write(`board could not run: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, result: null };
  } finally {
    await client?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  boardCli(process.env, process.argv.slice(2)).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
