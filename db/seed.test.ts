// Row D30: the reference-data seed's remote guard, the same matrix as D29 with a fake
// connector. No database or network connection is made, including the spawn case (a remote
// URL without ALLOW_REMOTE_DB=1 is refused before any connection is opened).

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { ROLES } from '../lib/taxonomy.ts';
import { parseSeedArgs, runSeed, SEEDED_SOURCES, type SeedClient, type SeedConnector } from './seed.ts';

type HostKind = 'loopback' | 'remote' | 'pooler';
type AllowValue = 'absent' | '0' | '1' | 'true';
type SslMode = 'absent' | 'disable' | 'require' | 'verify-full';

const USER = 'matrix_owner';
const PASSWORD = 'hunter2-matrix-pw';
const HOSTS: Record<HostKind, string> = {
  loopback: '127.0.0.1:5432',
  remote: 'ep-cool-123456.eu-central-1.aws.neon.tech',
  pooler: 'ep-cool-123456-pooler.eu-central-1.aws.neon.tech',
};
const ALLOW_VALUES: AllowValue[] = ['absent', '0', '1', 'true'];
const SSL_MODES: SslMode[] = ['absent', 'disable', 'require', 'verify-full'];

function matrixUrl(host: HostKind, sslmode: SslMode): string {
  const query = sslmode === 'absent' ? '' : `?sslmode=${sslmode}`;
  return `postgres://${USER}:${PASSWORD}@${HOSTS[host]}/neondb${query}`;
}

function expectedOutcome(databaseUrlSet: boolean, allow: AllowValue, host: HostKind, sslmode: SslMode): 'accept' | 'refuse' {
  if (!databaseUrlSet) return host === 'loopback' ? 'accept' : 'refuse';
  if (host === 'loopback') return 'accept';
  if (host === 'pooler') return 'refuse';
  if (allow !== '1') return 'refuse';
  return sslmode === 'require' || sslmode === 'verify-full' ? 'accept' : 'refuse';
}

function fakeConnector(calls: string[]): SeedConnector {
  return (url) => {
    calls.push(url);
    return {
      connect: async () => undefined,
      end: async () => undefined,
      query: async () => ({ rowCount: 1, rows: [] }),
    } as unknown as SeedClient;
  };
}

const COUNTS_LINE = `seeded ${ROLES.length} role(s), ${SEEDED_SOURCES.length} source(s), 34306 geonames city row(s)`;

const MATRIX = [false, true].flatMap((databaseUrlSet) =>
  ALLOW_VALUES.flatMap((allow) =>
    (Object.keys(HOSTS) as HostKind[]).flatMap((host) =>
      SSL_MODES.map((sslmode) => ({
        databaseUrlSet,
        allow,
        host,
        sslmode,
        outcome: expectedOutcome(databaseUrlSet, allow, host, sslmode),
      })),
    ),
  ),
);

describe('D30 remote database rules for db/seed.ts (every combination)', () => {
  test.each(MATRIX)(
    'DATABASE_URL set=$databaseUrlSet allow=$allow host=$host sslmode=$sslmode => $outcome',
    async ({ databaseUrlSet, allow, host, sslmode, outcome }) => {
      const url = matrixUrl(host, sslmode);
      const env: Record<string, string> = {};
      if (allow !== 'absent') env.ALLOW_REMOTE_DB = allow;
      if (databaseUrlSet) env.DATABASE_URL = url;
      else env.JB_DATABASE_URL = url;
      const calls: string[] = [];
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runSeed([], {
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
        expect(stdout).toEqual([COUNTS_LINE]);
      } else {
        expect(code).toBe(1);
        expect(calls).toEqual([]);
        expect(stdout).toEqual([]);
        expect(stderr).toHaveLength(1);
      }
    },
    60_000,
  );

  test('sslmode=verify-ca is accepted from DATABASE_URL with ALLOW_REMOTE_DB=1', async () => {
    const url = `postgres://${USER}:${PASSWORD}@${HOSTS.remote}/neondb?sslmode=verify-ca`;
    const calls: string[] = [];
    const stdout: string[] = [];
    const stderr: string[] = [];
    const code = await runSeed([], {
      env: { DATABASE_URL: url, ALLOW_REMOTE_DB: '1' },
      connector: fakeConnector(calls),
      stdout: (line) => stdout.push(line),
      stderr: (line) => stderr.push(line),
    });
    expect(code).toBe(0);
    expect(calls).toEqual([url]);
    expect(stderr).toEqual([]);
    expect(stdout).toEqual([COUNTS_LINE]);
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
    const code = await runSeed([], {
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
    const run = async (env: Record<string, string>) => {
      const calls: string[] = [];
      const stderr: string[] = [];
      const code = await runSeed([], { env, connector: fakeConnector(calls), stdout: () => undefined, stderr: (line) => stderr.push(line) });
      return { code, calls, message: stderr.join('\n') };
    };
    const noSwitch = await run({ DATABASE_URL: remote });
    expect(noSwitch.code).toBe(1);
    expect(noSwitch.calls).toEqual([]);
    expect(noSwitch.message).toMatch(/not on this machine/);
    expect(noSwitch.message).toMatch(/ALLOW_REMOTE_DB=1/);

    const pooler = await run({ DATABASE_URL: matrixUrl('pooler', 'require'), ALLOW_REMOTE_DB: '1' });
    expect(pooler.code).toBe(1);
    expect(pooler.calls).toEqual([]);
    expect(pooler.message).toMatch(/pooled connection/);
    expect(pooler.message).toMatch(/direct DATABASE_URL/);
    expect(pooler.message).not.toMatch(/advisory lock/);

    const noTls = await run({ DATABASE_URL: matrixUrl('remote', 'absent'), ALLOW_REMOTE_DB: '1' });
    expect(noTls.code).toBe(1);
    expect(noTls.calls).toEqual([]);
    expect(noTls.message).toMatch(/does not ask for TLS/);

    for (const message of [noSwitch.message, pooler.message, noTls.message]) {
      expect(message).not.toContain(PASSWORD);
      expect(message).not.toContain(USER);
      expect(message).not.toContain('postgres://');
    }
  });

  test('--url with a remote host is refused even when DATABASE_URL is allowed to reach a remote database', async () => {
    const calls: string[] = [];
    const stderr: string[] = [];
    const code = await runSeed(['--url', matrixUrl('remote', 'require')], {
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
    expect(stderr.join('\n')).not.toContain(USER);
    expect(stderr.join('\n')).not.toContain('postgres://');
  });

  test('--url with a loopback host still wins and needs no switch', async () => {
    const calls: string[] = [];
    const local = matrixUrl('loopback', 'absent');
    const stdout: string[] = [];
    const code = await runSeed(['--url', local], {
      env: { DATABASE_URL: matrixUrl('remote', 'require'), ALLOW_REMOTE_DB: '1' },
      connector: fakeConnector(calls),
      stdout: (line) => stdout.push(line),
      stderr: () => undefined,
    });
    expect(code).toBe(0);
    expect(calls).toEqual([local]);
    expect(stdout).toEqual([COUNTS_LINE]);
  });

  test('a host override query parameter is refused on the remote path', async () => {
    for (const query of [`?host=${HOSTS.pooler}&sslmode=require`, `?hostaddr=203.0.113.9&sslmode=require`]) {
      const calls: string[] = [];
      const stderr: string[] = [];
      const code = await runSeed([], {
        env: { DATABASE_URL: `postgres://${USER}:${PASSWORD}@${HOSTS.remote}/neondb${query}`, ALLOW_REMOTE_DB: '1' },
        connector: fakeConnector(calls),
        stdout: () => undefined,
        stderr: (line) => stderr.push(line),
      });
      expect(code).toBe(1);
      expect(calls).toEqual([]);
      expect(stderr.join('\n')).not.toContain(PASSWORD);
      expect(stderr.join('\n')).not.toContain(USER);
      expect(stderr.join('\n')).not.toContain('postgres://');
    }
  });

  test('an error thrown by the connector is scrubbed of the URL, user name, password and token', async () => {
    const url = `${matrixUrl('remote', 'require')}&token=matrix-token-123`;
    const stderr: string[] = [];
    const code = await runSeed([], {
      env: { DATABASE_URL: url, ALLOW_REMOTE_DB: '1' },
      connector: () =>
        ({
          connect: async () => {
            throw new Error(`connect failed for ${url} as user ${USER} with password ${PASSWORD} token matrix-token-123`);
          },
          end: async () => undefined,
          query: async () => ({ rows: [] }),
        }) as unknown as SeedClient,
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

  test('parseSeedArgs is strict about --url and unknown options', () => {
    expect(parseSeedArgs([])).toEqual({ url: undefined });
    expect(parseSeedArgs(['--url', 'postgres://127.0.0.1/x'])).toEqual({ url: 'postgres://127.0.0.1/x' });
    expect(parseSeedArgs(['--url=postgres://127.0.0.1/x'])).toEqual({ url: 'postgres://127.0.0.1/x' });
    for (const argv of [['--url'], ['--url='], ['--url', '--other'], ['--url'], ['--unknown'], ['extra']]) {
      expect(() => parseSeedArgs(argv)).toThrow();
    }
  });
});

describe('the db/seed.ts process', () => {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const spawnCli = (args: string[], env: Record<string, string>) =>
    spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', path.join('db', 'seed.ts'), ...args], {
      cwd: ROOT,
      env: env as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 15_000,
    });

  test('loads and refuses a remote URL without ALLOW_REMOTE_DB=1 before connecting', () => {
    const remote = matrixUrl('remote', 'require');
    const result = spawnCli([], { DATABASE_URL: remote });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/not on this machine/);
    expect(result.stderr).toMatch(/ALLOW_REMOTE_DB=1/);
    expect(result.stderr).not.toContain(PASSWORD);
    expect(result.stderr).not.toContain(USER);
    expect(result.stderr).not.toContain('postgres://');
  });
});
