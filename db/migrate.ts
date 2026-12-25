// Staged SQL migrations with rollback (C6). drizzle-kit generates the "up" SQL
// (npm run db:generate); each migration has a hand-written "down" file next to it. This
// runner applies them and tracks them in its own table, because drizzle-kit's migrator has
// no down. Each migration runs in one transaction together with its ledger row.
//
//   node db/migrate.ts up [id|latest] apply pending migrations up to id (default: all); id must be later than the current state
//   node db/migrate.ts down [id|zero] roll back to id (kept), or to zero; id must be earlier than the current state; default: one step
//   node db/migrate.ts status
//   local (default): add --url postgres://… (loopback only), or set JB_DATABASE_URL, or use the local server.
//   remote (L1, D29): up and status only, with the URL in the environment variable DATABASE_URL,
//   ALLOW_REMOTE_DB=1 (exact), a direct (non -pooler) host and TLS asked in the URL
//   (sslmode=require, verify-ca or verify-full; anything else or none is refused):
//
//     DATABASE_URL=postgres://…/db?sslmode=require ALLOW_REMOTE_DB=1 node --disable-warning=MODULE_TYPELESS_PACKAGE_JSON db/migrate.ts up
//
//   `down` is never allowed against a non-loopback database. Without DATABASE_URL the local-only
//   behaviour above is unchanged (`--url` and JB_DATABASE_URL always assert loopback). No message
//   prints the URL, a user name, a password or a token: at most a host name, when needed.
//
// A target in the wrong direction (`up zero`, `up <applied id>`, `down <pending id>`, `down latest`)
// is refused before any migration SQL runs (D1a-5). A target equal to the current state is a no-op.

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { checkDirect, checkHost } from '../scripts/db-guard.ts';
import { assertLocalDatabaseUrl } from '../scripts/local-url-guard.mjs';
import { url as localServerUrl } from '../scripts/pg-local.mjs';

export const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');
export const LEDGER_TABLE = 'schema_migrations';

/** Arbitrary constant: one migrator at a time per database. */
const ADVISORY_LOCK_KEY = 7_466_201;

export interface Migration {
  readonly id: string;
  readonly upPath: string;
  readonly downPath: string;
}

export type Queryable = Pick<pg.Client, 'query'>;

const UP_FILE = /^(\d{4})_([a-z0-9_]+)\.sql$/;
const DOWN_FILE = /^(\d{4})_([a-z0-9_]+)\.down\.sql$/;

/** Reads a migrations directory and checks it: contiguous numbers from 0000, one down per up. */
export function listMigrations(dir: string = MIGRATIONS_DIR): Migration[] {
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();
  const ups = new Map<string, string>();
  const downs = new Map<string, string>();
  for (const file of files) {
    const down = DOWN_FILE.exec(file);
    const up = down ? null : UP_FILE.exec(file);
    if (down) downs.set(`${down[1]}_${down[2]}`, file);
    else if (up) ups.set(`${up[1]}_${up[2]}`, file);
    else throw new Error(`Unexpected file in migrations: ${file}`);
  }
  const ids = [...ups.keys()].sort();
  ids.forEach((id, index) => {
    if (Number(id.slice(0, 4)) !== index) {
      throw new Error(`Migration numbers must be contiguous from 0000; found ${id} at position ${index}.`);
    }
    if (!downs.has(id)) throw new Error(`Migration ${id} has no down file (${id}.down.sql).`);
  });
  for (const id of downs.keys()) {
    if (!ups.has(id)) throw new Error(`Down file ${id}.down.sql has no matching up file.`);
  }
  return ids.map((id) => ({
    id,
    upPath: path.join(dir, ups.get(id) as string),
    downPath: path.join(dir, downs.get(id) as string),
  }));
}

async function ensureLedger(client: Queryable): Promise<void> {
  await client.query(
    `CREATE TABLE IF NOT EXISTS ${LEDGER_TABLE} (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
  );
}

export async function appliedIds(client: Queryable): Promise<string[]> {
  await ensureLedger(client);
  const result = await client.query<{ id: string }>(`SELECT id FROM ${LEDGER_TABLE} ORDER BY id`);
  return result.rows.map((row) => row.id);
}

async function runInTransaction(client: Queryable, sqlText: string, ledger: string, ledgerValues: string[]): Promise<void> {
  await client.query('BEGIN');
  try {
    await client.query(sqlText);
    await client.query(ledger, ledgerValues);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export interface MigrateOptions {
  /** Migration files; default is db/migrations. */
  dir?: string;
  /**
   * The direction the caller asked for (`up` or `down` on the command line). With it, a target
   * in the other direction is refused before any migration SQL runs. Without it the target decides.
   */
  direction?: 'up' | 'down';
}

/**
 * Moves the database to `target`: a migration id (that migration is the last one applied),
 * `'zero'` (nothing applied) or `'latest'`. Applies or rolls back one migration at a time.
 * Returns the ids it applied (`up`) and rolled back (`down`).
 */
export async function migrateTo(
  client: Queryable,
  target: string,
  options: MigrateOptions = {},
): Promise<{ up: string[]; down: string[] }> {
  const { dir = MIGRATIONS_DIR, direction } = options;
  const migrations = listMigrations(dir);
  const ids = migrations.map((migration) => migration.id);
  const targetIndex = target === 'zero' ? -1 : target === 'latest' ? ids.length - 1 : ids.indexOf(target);
  if (targetIndex === -1 && target !== 'zero') throw new Error(`Unknown migration "${target}".`);

  await client.query('SELECT pg_advisory_lock($1)', [ADVISORY_LOCK_KEY]);
  try {
    const applied = await appliedIds(client);
    applied.forEach((id, index) => {
      if (ids[index] !== id) {
        throw new Error(`Applied migrations (${applied.join(', ')}) are not a prefix of the migration files.`);
      }
    });
    if (direction !== undefined) checkDirection(direction, target, targetIndex, applied.length - 1, applied);
    const result = { up: [] as string[], down: [] as string[] };

    for (let index = applied.length - 1; index > targetIndex; index -= 1) {
      const migration = migrations[index];
      await runInTransaction(
        client,
        readFileSync(migration.downPath, 'utf8'),
        `DELETE FROM ${LEDGER_TABLE} WHERE id = $1`,
        [migration.id],
      );
      result.down.push(migration.id);
    }
    for (let index = applied.length; index <= targetIndex; index += 1) {
      const migration = migrations[index];
      await runInTransaction(
        client,
        readFileSync(migration.upPath, 'utf8'),
        `INSERT INTO ${LEDGER_TABLE} (id) VALUES ($1)`,
        [migration.id],
      );
      result.up.push(migration.id);
    }
    return result;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [ADVISORY_LOCK_KEY]);
  }
}

export const migrateUp = (client: Queryable, dir?: string) => migrateTo(client, 'latest', { dir });

/**
 * `up` only moves forward and `down` only moves back. `currentIndex` is the index of the last
 * applied migration (-1 when none). Equal to the current state is a no-op, not an error.
 */
function checkDirection(
  direction: 'up' | 'down',
  target: string,
  targetIndex: number,
  currentIndex: number,
  applied: string[],
): void {
  const state = applied.length === 0 ? 'nothing applied' : `applied up to ${applied[currentIndex]}`;
  if (direction === 'up') {
    if (target === 'zero') {
      throw new Error(`Refusing "up zero": "zero" is a rollback target (${state}). Use "down zero" to roll everything back.`);
    }
    if (targetIndex < currentIndex) {
      throw new Error(`Refusing "up ${target}": it is earlier than the current state (${state}). Use "down ${target}" to roll back to it.`);
    }
  } else {
    if (target === 'latest') {
      throw new Error(`Refusing "down latest": "latest" is a roll-forward target (${state}). Use "up latest".`);
    }
    if (targetIndex > currentIndex) {
      throw new Error(`Refusing "down ${target}": it is later than the current state (${state}), so it is still pending. Use "up ${target}" to apply it.`);
    }
  }
}

export interface ParsedArgs {
  command: string;
  target?: string;
  url?: string;
}

/** Command line: `<command> [target] [--url <postgres url>]`. Strict: a valueless `--url` is an error. */
export function parseArgs(argv: string[]): ParsedArgs {
  const rest: string[] = [];
  let url: string | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--url' || argument.startsWith('--url=')) {
      const value = argument === '--url' ? argv[index + 1] : argument.slice('--url='.length);
      if (value === undefined || value === '' || value.startsWith('--')) {
        throw new Error('--url needs a value: --url postgres://user@127.0.0.1:port/database');
      }
      url = value;
      if (argument === '--url') index += 1;
    } else if (argument.startsWith('--')) {
      throw new Error(`Unknown option ${argument}. Usage: node db/migrate.ts up [id] | down [id|zero] | status [--url postgres://…]`);
    } else {
      rest.push(argument);
    }
  }
  if (rest.length > 2) {
    throw new Error(`Too many arguments: ${rest.slice(2).join(' ')}.`);
  }
  return { command: rest[0] ?? 'up', target: rest[1], url };
}

const USAGE = 'Usage: node db/migrate.ts up [id] | down [id|zero] | status [--url postgres://…]';

const TLS_SSLMODES = new Set(['require', 'verify-full', 'verify-ca']);

/** Remote path (D29): a real host (no unix socket, no host override) and TLS asked with an accepted sslmode. */
export function assertRemoteTls(databaseUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('Database URL is not a valid URL.');
  }
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'hostaddr') {
      throw new Error(`Refusing a database URL with a "${key}" query parameter on the remote path: the host must be in the URL authority.`);
    }
  }
  let host = parsed.hostname;
  try {
    host = decodeURIComponent(host);
  } catch {
    // keep the raw hostname; the checks below still judge it
  }
  if (host === '' || host.startsWith('/')) {
    throw new Error('Refusing a non-loopback database URL without a network host.');
  }
  const modes = parsed.searchParams.getAll('sslmode');
  const sslmode = modes[modes.length - 1];
  if (sslmode === undefined || !TLS_SSLMODES.has(sslmode)) {
    throw new Error('Refusing a non-loopback database URL that does not ask for TLS: set sslmode to require, verify-ca or verify-full.');
  }
}

/**
 * Chooses the database URL of the command line. Local sources (`--url`, then JB_DATABASE_URL,
 * then the local server when DATABASE_URL is not set) always assert loopback. A non-loopback
 * URL is allowed only from DATABASE_URL, with ALLOW_REMOTE_DB=1, a direct host, TLS in the
 * URL, and never for `down` (D29).
 */
export function resolveMigrateDatabase(
  explicitUrl: string | undefined,
  command: 'up' | 'down' | 'status',
  env: Readonly<Record<string, string | undefined>>,
): string {
  if (explicitUrl !== undefined) {
    assertLocalDatabaseUrl(explicitUrl);
    return explicitUrl;
  }
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl === '') {
    const value = env.JB_DATABASE_URL ?? localServerUrl();
    if (!value) throw new Error('No local Postgres is running. Start it with: npm run db:start');
    assertLocalDatabaseUrl(value);
    return value;
  }
  try {
    assertLocalDatabaseUrl(databaseUrl);
    return databaseUrl;
  } catch {
    // Not a local URL: apply the remote rules below.
  }
  if (command === 'down') {
    throw new Error('Refusing "down" against a non-loopback database: down is never allowed against a remote database.');
  }
  checkHost(databaseUrl, env.ALLOW_REMOTE_DB === '1');
  checkDirect(databaseUrl, 'the migration runner');
  assertRemoteTls(databaseUrl);
  return databaseUrl;
}

/** Removes every URL, user name, password and token form from a message before it is printed. */
export function redactSecrets(message: string, databaseUrl: string | null): string {
  let safe = message;
  const secrets = new Set<string>();
  const users = new Set<string>();
  const decode = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  if (databaseUrl) {
    secrets.add(databaseUrl);
    try {
      const parsed = new URL(databaseUrl);
      for (const rawUser of [parsed.username, decode(parsed.username)]) {
        if (rawUser) users.add(rawUser);
      }
      for (const rawPassword of [parsed.password, decode(parsed.password)]) {
        if (rawPassword) secrets.add(rawPassword);
      }
      for (const [key, value] of parsed.searchParams.entries()) {
        if (value !== '' && /pass|secret|token|key|auth/i.test(key)) {
          secrets.add(value);
          secrets.add(encodeURIComponent(value));
        }
      }
    } catch {
      // an unparsable URL is still removed as text below
    }
  }
  for (const secret of [...secrets].sort((left, right) => right.length - left.length)) {
    if (secret) safe = safe.split(secret).join('[redacted]');
  }
  for (const user of [...users].sort((left, right) => right.length - left.length)) {
    const escaped = user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    safe = safe.replace(new RegExp(`(?<![\\w])${escaped}(?![\\w])`, 'g'), '[redacted]');
  }
  return safe.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgres://[redacted]');
}

export type MigrateClient = Queryable & Pick<pg.Client, 'connect' | 'end'>;
export type Connector = (url: string) => MigrateClient;

export interface MigrateCliIo {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly connector?: Connector;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
}

/** The command line as a function: returns the exit code, never throws, prints one line per error. */
export async function runMigrate(argv: string[], io: MigrateCliIo = {}): Promise<number> {
  const env = io.env ?? process.env;
  const stdout = io.stdout ?? ((line: string) => console.log(line));
  const stderr = io.stderr ?? ((line: string) => console.error(line));
  const connector = io.connector ?? ((url: string) => new pg.Client({ connectionString: url }));
  let client: MigrateClient | null = null;
  let attemptedUrl: string | null = null;
  let credentialsInUse = false;
  try {
    const { command, target, url: explicitUrl } = parseArgs(argv);
    if (command !== 'up' && command !== 'down' && command !== 'status') throw new Error(USAGE);
    const databaseUrl = env.DATABASE_URL;
    attemptedUrl = explicitUrl ?? (databaseUrl !== undefined && databaseUrl !== '' ? databaseUrl : env.JB_DATABASE_URL ?? null);
    const resolved = resolveMigrateDatabase(explicitUrl, command, env);
    attemptedUrl = resolved;
    credentialsInUse = true;
    client = connector(resolved);
    await client.connect();
    const migrations = listMigrations();
    const before = await appliedIds(client);
    if (command === 'status') {
      for (const migration of migrations) {
        stdout(`${before.includes(migration.id) ? 'applied ' : 'pending '} ${migration.id}`);
      }
      return 0;
    }
    const goal =
      command === 'up'
        ? (target ?? 'latest')
        : (target ?? (before.length > 1 ? before[before.length - 2] : 'zero'));
    const { up, down } = await migrateTo(client, goal, { direction: command });
    for (const id of down) stdout(`rolled back ${id}`);
    for (const id of up) stdout(`applied ${id}`);
    if (up.length === 0 && down.length === 0) stdout('nothing to do');
    return 0;
  } catch (error) {
    const message = redactSecrets(error instanceof Error ? error.message : String(error), credentialsInUse ? attemptedUrl : null);
    stderr(message);
    return 1;
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        // closing a failed connection must not hide the real error or change the exit code
      }
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runMigrate(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
