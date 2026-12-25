// The migration files and the file-level rules of the runner. No Postgres needed.

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, test } from 'vitest';
import { assertLocalDatabaseUrl, withDatabaseName } from './connection.ts';
import { listMigrations, parseArgs, runMigrate, type Connector, type MigrateClient } from './migrate.ts';
import { PGDATA_DIR } from '../scripts/local-url-guard.mjs';

const dirs: string[] = [];
function tempDir(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'jb-migrations-'));
  dirs.push(dir);
  for (const [name, body] of Object.entries(files)) writeFileSync(path.join(dir, name), body);
  return dir;
}
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe('the migration directory', () => {
  test('is contiguous from 0000 and every migration has an up and a down file', () => {
    const migrations = listMigrations();
    expect(migrations.length).toBeGreaterThanOrEqual(2);
    expect(migrations.map((migration) => migration.id.slice(0, 4))).toEqual(migrations.map((_, index) => String(index).padStart(4, '0')));
    expect(migrations[0].id).toBe('0000_init');
  });
});

describe('listMigrations rules', () => {
  test('rejects a migration without a down file', () => {
    const dir = tempDir({ '0000_a.sql': 'SELECT 1;' });
    expect(() => listMigrations(dir)).toThrow(/no down file/);
  });

  test('rejects a down file without an up file', () => {
    const dir = tempDir({ '0000_a.sql': 'SELECT 1;', '0000_a.down.sql': 'SELECT 1;', '0001_b.down.sql': 'SELECT 1;' });
    expect(() => listMigrations(dir)).toThrow(/no matching up file/);
  });

  test('rejects a gap in the numbering', () => {
    const dir = tempDir({ '0000_a.sql': '', '0000_a.down.sql': '', '0002_c.sql': '', '0002_c.down.sql': '' });
    expect(() => listMigrations(dir)).toThrow(/contiguous/);
  });

  test('rejects stray sql files and ignores other files', () => {
    const dir = tempDir({ '0000_a.sql': '', '0000_a.down.sql': '', 'notes.sql': '' });
    expect(() => listMigrations(dir)).toThrow(/Unexpected file/);
    const clean = tempDir({ '0000_a.sql': '', '0000_a.down.sql': '', 'README.md': '' });
    mkdirSync(path.join(clean, 'meta'));
    expect(listMigrations(clean).map((migration) => migration.id)).toEqual(['0000_a']);
  });
});

describe('local-only guard (Track D is local until L1)', () => {
  test.each([
    'postgres://postgres@127.0.0.1:5432/postgres',
    'postgres://localhost/jb',
    'postgresql://u@[::1]:5432/x',
  ])('accepts %s', (url) => {
    expect(() => assertLocalDatabaseUrl(url)).not.toThrow();
  });

  test.each([
    'postgres://u:p@ep-cool-123.eu-central-1.aws.neon.tech/neondb?sslmode=require',
    'postgres://db.example.com/x',
    'postgres://127.0.0.1.example.com/x',
    'https://127.0.0.1/x',
    'not a url',
  ])('refuses %s', (url) => {
    expect(() => assertLocalDatabaseUrl(url)).toThrow();
  });

  test('the host is the one the driver uses: userinfo that looks like a host does not matter', () => {
    // pg connects to localhost here (user "u@evil.example"); the guard judges the same host.
    expect(() => assertLocalDatabaseUrl('postgres://u@evil.example@localhost/db')).not.toThrow();
  });

  test('accepts a unix socket inside .pgdata/', () => {
    const socket = encodeURIComponent(path.join(PGDATA_DIR, 'sock'));
    expect(() => assertLocalDatabaseUrl(`postgres://postgres@${socket}/postgres`)).not.toThrow();
  });

  // The driver (pg, via pg-connection-string) lets a query parameter override the authority:
  // the guard must judge the host it will really use (D1a-2).
  test.each([
    'postgres://u@localhost/db?host=evil.example',
    'postgres://u@localhost/db?hostaddr=203.0.113.9',
    'postgres://u@127.0.0.1/db?host=127.0.0.1',
    'postgres://u@localhost/db?HOSTADDR=203.0.113.9',
    'postgres:///db?host=db.example.com',
    'postgres://u@localhost/db?sslrootcert=/etc/hosts',
    'postgres://localhost@db.example.com/db',
    'postgres://u@localhost,db.example.com/db',
    'postgres:///db',
    'postgres://u@/db',
    `postgres://u@${encodeURIComponent('/tmp/elsewhere')}/db`,
    `postgres://u@${encodeURIComponent(path.join(PGDATA_DIR, '..', 'elsewhere'))}/db`,
    `postgres://u@localhost/db?host=${encodeURIComponent(path.join(PGDATA_DIR, 'sock'))}`,
    ' postgres://u@localhost/db',
  ])('refuses %s', (url) => {
    expect(() => assertLocalDatabaseUrl(url)).toThrow();
  });

  test('withDatabaseName swaps only the database', () => {
    expect(withDatabaseName('postgres://postgres@127.0.0.1:5432/postgres', 'jb_test_x')).toBe('postgres://postgres@127.0.0.1:5432/jb_test_x');
  });
});

describe('command line arguments', () => {
  test('commands and targets', () => {
    expect(parseArgs([])).toEqual({ command: 'up', target: undefined, url: undefined });
    expect(parseArgs(['down', 'zero'])).toEqual({ command: 'down', target: 'zero', url: undefined });
    expect(parseArgs(['up', '0001_x', '--url', 'postgres://localhost/x'])).toEqual({
      command: 'up',
      target: '0001_x',
      url: 'postgres://localhost/x',
    });
    expect(parseArgs(['--url=postgres://localhost/x', 'status']).url).toBe('postgres://localhost/x');
  });

  test.each([['up', '--url'], ['--url'], ['up', '--url', ''], ['up', '--url', '--other'], ['up', '--url='], ['status', '--url', '--url', 'postgres://localhost/x']])(
    'a valueless --url fails (%j)',
    (...argv) => {
      expect(() => parseArgs(argv)).toThrow(/--url needs a value/);
    },
  );

  test('unknown options and extra arguments fail', () => {
    expect(() => parseArgs(['up', '--force'])).toThrow(/Unknown option/);
    expect(() => parseArgs(['up', 'a', 'b'])).toThrow(/Too many arguments/);
  });
});

type HostKind = 'loopback' | 'remote' | 'pooler';
type AllowValue = 'absent' | '0' | '1' | 'true';
type SslMode = 'absent' | 'disable' | 'require' | 'verify-full';
type Command = 'up' | 'status' | 'down';

const USER = 'matrix_owner';
const PASSWORD = 'hunter2-matrix-pw';
const HOSTS: Record<HostKind, string> = {
  loopback: '127.0.0.1:5432',
  remote: 'ep-cool-123456.eu-central-1.aws.neon.tech',
  pooler: 'ep-cool-123456-pooler.eu-central-1.aws.neon.tech',
};
const ALLOW_VALUES: AllowValue[] = ['absent', '0', '1', 'true'];
const SSL_MODES: SslMode[] = ['absent', 'disable', 'require', 'verify-full'];
const COMMANDS: Command[] = ['up', 'status', 'down'];

function matrixUrl(host: HostKind, sslmode: SslMode): string {
  const query = sslmode === 'absent' ? '' : `?sslmode=${sslmode}`;
  return `postgres://${USER}:${PASSWORD}@${HOSTS[host]}/neondb${query}`;
}

function expectedOutcome(databaseUrlSet: boolean, allow: AllowValue, host: HostKind, sslmode: SslMode, command: Command): 'accept' | 'refuse' {
  if (!databaseUrlSet) return host === 'loopback' ? 'accept' : 'refuse';
  if (host === 'loopback') return 'accept';
  if (command === 'down') return 'refuse';
  if (host === 'pooler') return 'refuse';
  if (allow !== '1') return 'refuse';
  return sslmode === 'require' || sslmode === 'verify-full' ? 'accept' : 'refuse';
}

function fakeConnector(calls: string[]): Connector {
  return (url) => {
    calls.push(url);
    return {
      connect: async () => undefined,
      end: async () => undefined,
      query: async () => ({ rows: [] }),
    } as unknown as MigrateClient;
  };
}

const MATRIX = [false, true].flatMap((databaseUrlSet) =>
  ALLOW_VALUES.flatMap((allow) =>
    (Object.keys(HOSTS) as HostKind[]).flatMap((host) =>
      SSL_MODES.flatMap((sslmode) =>
        COMMANDS.map((command) => ({
          databaseUrlSet,
          allow,
          host,
          sslmode,
          command,
          outcome: expectedOutcome(databaseUrlSet, allow, host, sslmode, command),
        })),
      ),
    ),
  ),
);

describe('D29 remote database rules (every combination)', () => {
  test.each(MATRIX)(
    'DATABASE_URL set=$databaseUrlSet allow=$allow host=$host sslmode=$sslmode $command => $outcome',
    async ({ databaseUrlSet, allow, host, sslmode, command, outcome }) => {
      const url = matrixUrl(host, sslmode);
      const env: Record<string, string> = {};
      if (allow !== 'absent') env.ALLOW_REMOTE_DB = allow;
      if (databaseUrlSet) env.DATABASE_URL = url;
      else env.JB_DATABASE_URL = url;
      const calls: string[] = [];
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runMigrate([command], {
        env,
        connector: fakeConnector(calls),
        stdout: (line) => stdout.push(line),
        stderr: (line) => stderr.push(line),
      });
      const printed = [...stdout, ...stderr].join('\n');
      expect(printed).not.toContain(PASSWORD);
      expect(printed).not.toContain(USER);
      expect(printed).not.toContain('postgres://');
      if (outcome === 'accept') {
        expect(code).toBe(0);
        expect(calls).toEqual([url]);
        expect(stderr).toEqual([]);
        expect(stdout.length).toBeGreaterThan(0);
      } else {
        expect(code).toBe(1);
        expect(calls).toEqual([]);
        expect(stdout).toEqual([]);
        expect(stderr).toHaveLength(1);
      }
    },
  );

  test.each(['up', 'status'] as const)('sslmode=verify-ca is accepted from DATABASE_URL with ALLOW_REMOTE_DB=1 (%s)', async (command) => {
    const url = `postgres://${USER}:${PASSWORD}@${HOSTS.remote}/neondb?sslmode=verify-ca`;
    const calls: string[] = [];
    const stderr: string[] = [];
    const code = await runMigrate([command], {
      env: { DATABASE_URL: url, ALLOW_REMOTE_DB: '1' },
      connector: fakeConnector(calls),
      stdout: () => undefined,
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(0);
    expect(calls).toEqual([url]);
    expect(stderr).toEqual([]);
  });

  test.each([
    ['sslmode=prefer', '?sslmode=prefer'],
    ['sslmode=no-verify', '?sslmode=no-verify'],
    ['ssl=true without sslmode', '?ssl=true'],
    ['sslmode=require then disable', '?sslmode=require&sslmode=disable'],
    ['sslmode=require then empty', '?sslmode=require&sslmode='],
    ['an uppercase key', '?SSLMODE=require'],
  ])('%s is refused as not asking for TLS', async (_name, query) => {
    const url = `postgres://${USER}:${PASSWORD}@${HOSTS.remote}/neondb${query}`;
    const calls: string[] = [];
    const stderr: string[] = [];
    const code = await runMigrate(['status'], {
      env: { DATABASE_URL: url, ALLOW_REMOTE_DB: '1' },
      connector: fakeConnector(calls),
      stdout: () => undefined,
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(1);
    expect(calls).toEqual([]);
    expect(stderr.join('\n')).toMatch(/does not ask for TLS/);
    expect(stderr.join('\n')).not.toContain(PASSWORD);
  });

  test('refusal messages name the rules and never the URL, user or password', async () => {
    const remote = matrixUrl('remote', 'require');
    const run = async (argv: string[], env: Record<string, string>) => {
      const calls: string[] = [];
      const stderr: string[] = [];
      const code = await runMigrate(argv, { env, connector: fakeConnector(calls), stdout: () => undefined, stderr: (line) => stderr.push(line) });
      return { code, calls, message: stderr.join('\n') };
    };
    const noSwitch = await run(['status'], { DATABASE_URL: remote });
    expect(noSwitch.code).toBe(1);
    expect(noSwitch.calls).toEqual([]);
    expect(noSwitch.message).toMatch(/not on this machine/);
    expect(noSwitch.message).toMatch(/ALLOW_REMOTE_DB=1/);

    const down = await run(['down'], { DATABASE_URL: remote, ALLOW_REMOTE_DB: '1' });
    expect(down.code).toBe(1);
    expect(down.calls).toEqual([]);
    expect(down.message).toMatch(/Refusing "down" against a non-loopback database/);
    expect(down.message).toMatch(/never allowed/);

    const pooler = await run(['up'], { DATABASE_URL: matrixUrl('pooler', 'require'), ALLOW_REMOTE_DB: '1' });
    expect(pooler.code).toBe(1);
    expect(pooler.calls).toEqual([]);
    expect(pooler.message).toMatch(/pooled connection/);
    expect(pooler.message).toMatch(/direct DATABASE_URL/);

    const noTls = await run(['up'], { DATABASE_URL: matrixUrl('remote', 'absent'), ALLOW_REMOTE_DB: '1' });
    expect(noTls.code).toBe(1);
    expect(noTls.calls).toEqual([]);
    expect(noTls.message).toMatch(/does not ask for TLS/);

    for (const message of [noSwitch.message, down.message, pooler.message, noTls.message]) {
      expect(message).not.toContain(PASSWORD);
      expect(message).not.toContain(USER);
      expect(message).not.toContain('postgres://');
    }
  });

  test('--url with a remote host is refused even when DATABASE_URL is allowed to reach a remote database', async () => {
    const calls: string[] = [];
    const stderr: string[] = [];
    const code = await runMigrate(['status', '--url', matrixUrl('remote', 'require')], {
      env: { DATABASE_URL: matrixUrl('remote', 'require'), ALLOW_REMOTE_DB: '1' },
      connector: fakeConnector(calls),
      stdout: () => undefined,
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(1);
    expect(calls).toEqual([]);
    expect(stderr.join('\n')).toMatch(/Refusing to use database host/);
    expect(stderr.join('\n')).toMatch(/loopback only/);
    expect(stderr.join('\n')).not.toContain(PASSWORD);
  });

  test('--url with a loopback host still wins and needs no switch', async () => {
    const calls: string[] = [];
    const local = matrixUrl('loopback', 'absent');
    const code = await runMigrate(['status', '--url', local], {
      env: { DATABASE_URL: matrixUrl('remote', 'require'), ALLOW_REMOTE_DB: '1' },
      connector: fakeConnector(calls),
      stdout: () => undefined,
      stderr: () => undefined,
    });
    expect(code).toBe(0);
    expect(calls).toEqual([local]);
  });

  test('a host override query parameter is refused on the remote path', async () => {
    for (const query of [`?host=${HOSTS.pooler}&sslmode=require`, `?hostaddr=203.0.113.9&sslmode=require`]) {
      const calls: string[] = [];
      const stderr: string[] = [];
      const code = await runMigrate(['status'], {
        env: { DATABASE_URL: `postgres://${USER}:${PASSWORD}@${HOSTS.remote}/neondb${query}`, ALLOW_REMOTE_DB: '1' },
        connector: fakeConnector(calls),
        stdout: () => undefined,
        stderr: (line) => stderr.push(line),
      });
      expect(code).toBe(1);
      expect(calls).toEqual([]);
      expect(stderr.join('\n')).not.toContain(PASSWORD);
    }
  });

  test('an error thrown by the connector is scrubbed of the URL, user name, password and token', async () => {
    const url = `${matrixUrl('remote', 'require')}&token=matrix-token-123`;
    const stderr: string[] = [];
    const code = await runMigrate(['status'], {
      env: { DATABASE_URL: url, ALLOW_REMOTE_DB: '1' },
      connector: () =>
        ({
          connect: async () => {
            throw new Error(`connect failed for ${url} as user ${USER} with password ${PASSWORD} token matrix-token-123`);
          },
          end: async () => undefined,
          query: async () => ({ rows: [] }),
        }) as unknown as MigrateClient,
      stdout: () => undefined,
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(1);
    const message = stderr.join('\n');
    expect(message).toMatch(/connect failed/);
    expect(message).not.toContain(PASSWORD);
    expect(message).not.toContain(USER);
    expect(message).not.toContain('matrix-token-123');
    expect(message).not.toContain('postgres://');
  });
});

describe('the db/migrate.ts process', () => {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const spawnCli = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', path.join('db', 'migrate.ts'), ...args], {
      cwd: ROOT,
      env: env as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 15_000,
    });

  test('loads status and refuses down against a remote URL without connecting', () => {
    const remote = matrixUrl('remote', 'require');
    const status = spawnCli(['status'], { DATABASE_URL: remote });
    expect(status.error).toBeUndefined();
    expect(status.status).toBe(1);
    expect(status.stdout).toBe('');
    expect(status.stderr).toMatch(/not on this machine/);
    expect(status.stderr).not.toContain(PASSWORD);
    expect(status.stderr).not.toContain(USER);
    expect(status.stderr).not.toContain('postgres://');

    const down = spawnCli(['down'], { DATABASE_URL: remote, ALLOW_REMOTE_DB: '1' });
    expect(down.error).toBeUndefined();
    expect(down.status).toBe(1);
    expect(down.stdout).toBe('');
    expect(down.stderr).toMatch(/Refusing "down" against a non-loopback database/);
    expect(down.stderr).not.toContain(PASSWORD);
    expect(down.stderr).not.toContain(USER);
    expect(down.stderr).not.toContain('postgres://');
  });
});
