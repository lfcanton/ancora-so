// Row D18, the CLI guard, the arguments and the file (no database needed): `scripts/import-seed.ts` refuses a database that is not on this machine BEFORE it connects (the cases of `purge`),
// refuses a bad file before it connects, and never echoes a URL or a password. The happy path on a real local PostgreSQL is `cli.db.test.ts`.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { DEFAULT_SEED_FILE, importSeedCli, parseSeedArgs } from '../../scripts/import-seed.ts';
import { PGDATA_DIR } from '../../scripts/local-url-guard.mjs';
import { DEFAULT_MAX_NEW } from './index.ts';

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

let dir: string;
let good: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'd18-cli-'));
  good = path.join(dir, 'good.json');
  writeFileSync(good, JSON.stringify({ version: 1, companies: [{ name: 'Acme', canonicalDomain: 'acme.com', country: null, boards: [{ ats: 'greenhouse', slug: 'acme', evidence: 'recorded sample', approvedBy: 'agent', approvedOn: '2026-12-24' }] }] }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LOCAL = ['postgres://u:pw@localhost:5432/db', 'postgres://u:pw@127.0.0.1:5432/db', 'postgres://u:pw@[::1]:5432/db', `postgres://u@${encodeURIComponent(path.join(PGDATA_DIR, 'sock'))}/db`];
const REFUSED: [string, string][] = [
  ['a Neon host', 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb'],
  ['a look-alike host', 'postgres://u:hunter2@localhost.evil.com:5432/db'],
  ['a host override in the query', 'postgres://u:hunter2@localhost/db?host=db.example.com'],
  ['a socket outside .pgdata', `postgres://u@${encodeURIComponent('/var/run/postgresql')}/db`],
  ['a malformed URL', 'not a url at all, password hunter2'],
  ['another scheme', 'mysql://u:hunter2@localhost/db'],
];

async function withStubbedDial<T>(work: (connect: ReturnType<typeof vi.spyOn>) => Promise<T>): Promise<T> {
  const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial') as never);
  try {
    return await work(connect as never);
  } finally {
    connect.mockRestore();
  }
}

describe('the local-only guard (the cases of scripts/purge.ts)', () => {
  test.each(LOCAL)('%s is accepted: the run reaches `connect` (stubbed: nothing is dialled)', async (url) => {
    await withStubbedDial(async (connect) => {
      const stderr = sink();
      const result = await importSeedCli({ DATABASE_URL: url }, ['--file', good], { stdout: sink(), stderr });
      expect(result.code).toBe(1);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(stderr.chunks.join('')).toContain('stubbed dial');
    });
  });

  test.each(REFUSED)('%s exits 1 with ONE line on stderr, prints nothing, never connects and never echoes the URL or its password', async (_name, url) => {
    await withStubbedDial(async (connect) => {
      const stdout = sink();
      const stderr = sink();
      const result = await importSeedCli({ DATABASE_URL: url }, ['--file', good], { stdout, stderr });
      expect(result).toEqual({ code: 1, summary: null });
      expect(connect).not.toHaveBeenCalled();
      expect(stdout.chunks).toEqual([]);
      expect(stderr.chunks).toHaveLength(1);
      expect(stderr.chunks[0]).toMatch(/refusing a database that is not on this machine/);
      expect(stderr.chunks[0]?.endsWith('\n')).toBe(true);
      expect(stderr.chunks[0]).not.toContain('hunter2');
      expect(stderr.chunks[0]).not.toContain(url);
    });
  });

  test('ALLOW_REMOTE_DB=1 is the one switch that lifts it (the designed D17/L1 switch): the run reaches `connect`', async () => {
    await withStubbedDial(async (connect) => {
      const stderr = sink();
      const result = await importSeedCli({ DATABASE_URL: 'postgres://u:hunter2@ep-x.neon.tech/db', ALLOW_REMOTE_DB: '1' }, ['--file', good], { stdout: sink(), stderr });
      expect(result.code).toBe(1);
      expect(connect).toHaveBeenCalledTimes(1);
      expect(stderr.chunks.join('')).toContain('stubbed dial');
      expect(stderr.chunks.join('')).not.toContain('hunter2');
    });
  });

  test.each([[''], ['   '], [undefined]])('an empty or missing DATABASE_URL (%j) is refused with one line', async (url) => {
    const stderr = sink();
    const result = await importSeedCli(url === undefined ? {} : { DATABASE_URL: url }, ['--file', good], { stdout: sink(), stderr });
    expect(result.code).toBe(1);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]).toContain('DATABASE_URL is required');
  });

  test('ALLOW_REMOTE_DB must be 1 or absent', async () => {
    const stderr = sink();
    const result = await importSeedCli({ DATABASE_URL: 'postgres://localhost/db', ALLOW_REMOTE_DB: 'yes' }, ['--file', good], { stdout: sink(), stderr });
    expect(result.code).toBe(1);
    expect(stderr.chunks[0]).toContain('ALLOW_REMOTE_DB');
  });
});

describe('the arguments', () => {
  test('the defaults: a real run, 50 new boards, the committed file', () => {
    expect(parseSeedArgs([])).toEqual({ dryRun: false, maxNew: DEFAULT_MAX_NEW, file: DEFAULT_SEED_FILE });
    expect(DEFAULT_SEED_FILE.endsWith(path.join('seed', 'boards.json'))).toBe(true);
  });
  test('--dry-run, --max-new n (both forms) and --file are read', () => {
    expect(parseSeedArgs(['--dry-run', '--max-new', '7', '--file', 'x.json'])).toEqual({ dryRun: true, maxNew: 7, file: path.resolve('x.json') });
    expect(parseSeedArgs(['--max-new=0']).maxNew).toBe(0);
    expect(parseSeedArgs(['--file=y.json']).file).toBe(path.resolve('y.json'));
  });
  test.each([['--max-new'], ['--max-new', 'x'], ['--max-new', '-1'], ['--max-new', '10001'], ['--max-new', '1.5'], ['--file'], ['--bogus'], ['positional']])('%j is refused', (...argv) => {
    expect(() => parseSeedArgs(argv)).toThrow(RangeError);
  });
  test('a refusal of the arguments comes before the environment and before any connection', async () => {
    const stderr = sink();
    const result = await importSeedCli({}, ['--load-test-unknown-flag'], { stdout: sink(), stderr });
    expect(result.code).toBe(1);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks[0]).toContain('unknown argument');
  });
});

describe('the file is checked before any connection is opened', () => {
  async function refuse(file: string, expected: RegExp): Promise<void> {
    await withStubbedDial(async (connect) => {
      const stdout = sink();
      const stderr = sink();
      const result = await importSeedCli({ DATABASE_URL: 'postgres://u:pw@127.0.0.1:5432/db' }, ['--file', file], { stdout, stderr });
      expect(result).toEqual({ code: 1, summary: null });
      expect(connect).not.toHaveBeenCalled();
      expect(stdout.chunks).toEqual([]);
      expect(stderr.chunks).toHaveLength(1);
      expect(stderr.chunks[0]).toMatch(expected);
    });
  }
  const write = (name: string, content: string): string => {
    const file = path.join(dir, name);
    writeFileSync(file, content);
    return file;
  };

  test('a file that does not exist, and a file that is not JSON', async () => {
    await refuse(path.join(dir, 'missing.json'), /cannot read the seed file missing\.json/);
    await refuse(write('broken.json', '{ "version": 1, '), /broken\.json is not valid JSON/);
  });
  test('a file that does not validate: the typed issue is on the line, the evidence text is not', async () => {
    const linkedin = write('linkedin.json', JSON.stringify({ version: 1, companies: [{ name: 'Acme', canonicalDomain: 'acme.com', country: null, boards: [{ ats: 'greenhouse', slug: 'acme', evidence: 'https://www.linkedin.com/company/acme', approvedBy: 'agent', approvedOn: '2026-12-24' }] }] }));
    await refuse(linkedin, /\[linkedin\]/);
    const future = write('future.json', JSON.stringify({ version: 1, companies: [{ name: 'Acme', canonicalDomain: 'acme.com', country: null, boards: [{ ats: 'greenhouse', slug: 'acme', evidence: 'x', approvedBy: 'agent', approvedOn: '2999-01-01' }] }] }));
    await refuse(future, /\[bad_approved_on\]/);
    await refuse(write('empty-object.json', '{}'), /\[missing_key\]/);
  });
});
