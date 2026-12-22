// The migration files and the file-level rules of the runner. No Postgres needed.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { assertLocalDatabaseUrl, withDatabaseName } from './connection.ts';
import { listMigrations, parseArgs } from './migrate.ts';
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
