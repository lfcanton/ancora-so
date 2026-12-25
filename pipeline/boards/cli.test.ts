// Row D27b, the CLI guard and the arguments of `scripts/board.ts` (no database needed): the same local-only guard as `purge`, `ingest` and `source`, refused BEFORE any connection and without echoing the
// URL, and an argument that is wrong is refused by name. The behaviour on a real PostgreSQL is `cli.db.test.ts`.
import path from 'node:path';
import pg from 'pg';
import { describe, expect, test, vi } from 'vitest';
import { PGDATA_DIR } from '../../scripts/local-url-guard.mjs';
import { checkHost } from '../../scripts/ingest.ts';
import { boardCli, knownSources, parseBoardArgs } from '../../scripts/board.ts';
import { ADAPTER_ROWS } from '../runner/registry.ts';

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

const LOCAL = ['postgres://u:pw@localhost:5432/db', 'postgres://u:pw@127.0.0.1:5432/db', 'postgres://u:pw@[::1]:5432/db', `postgres://u@${encodeURIComponent(path.join(PGDATA_DIR, 'sock'))}/db`];
const REFUSED: [string, string][] = [
  ['a Neon host', 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb'],
  ['a pooled Neon host', 'postgres://u:hunter2@ep-cool-123456-pooler.eu-central-1.aws.neon.tech/neondb'],
  ['a look-alike host', 'postgres://u:hunter2@localhost.evil.com:5432/db'],
  ['a host that ends in a local name', 'postgres://u:hunter2@evil-127.0.0.1.example.com/db'],
  ['a host override in the query', 'postgres://u:hunter2@localhost/db?host=db.example.com'],
  ['a socket outside .pgdata', `postgres://u@${encodeURIComponent('/var/run/postgresql')}/db`],
  ['an empty URL', ''],
  ['a malformed URL', 'not a url at all, password hunter2'],
  ['another scheme', 'mysql://u:hunter2@localhost/db'],
];
const COMMANDS: [string, string[]][] = [
  ['reinstate --id', ['reinstate', '--id', '7']],
  ['reinstate --ats --slug', ['reinstate', '--ats', 'workable', '--slug', 'acme']],
  ['reinstate --all-gone-of', ['reinstate', '--all-gone-of', 'workable', '--reason', 'the vendor moved its path']],
];

describe('the local-only guard (the same one as scripts/ingest.ts, purge.ts and source.ts)', () => {
  test.each(LOCAL)('%s is accepted', (url) => {
    expect(() => checkHost(url, false)).not.toThrow();
  });

  describe.each(COMMANDS)('board %s', (_name, argv) => {
    test.each(REFUSED)('%s exits 1 with one line on stderr, prints nothing, never connects, and never carries the URL or its password', async (_label, url) => {
      const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
      try {
        const stdout = sink();
        const stderr = sink();
        const result = await boardCli({ DATABASE_URL: url }, argv, { stdout, stderr });
        expect(result).toEqual({ code: 1, result: null });
        expect(stdout.chunks).toEqual([]);
        expect(stderr.chunks).toHaveLength(1);
        expect(stderr.chunks[0]?.endsWith('\n')).toBe(true);
        expect(stderr.chunks[0]).toMatch(/refusing a database that is not on this machine|DATABASE_URL is required/);
        expect(stderr.chunks[0]).not.toContain('hunter2');
        if (url !== '') expect(stderr.chunks[0]).not.toContain(url);
        expect(connect).not.toHaveBeenCalled();
      } finally {
        connect.mockRestore();
      }
    });
  });

  test('ALLOW_REMOTE_DB=1 is the one switch that lifts it (the designed D17/L1 switch): without it a remote host never reaches the driver; with it the command reaches `connect` (stubbed: nothing is dialled)', async () => {
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      const url = 'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb';
      const argv = ['reinstate', '--id', '7'];
      expect((await boardCli({ DATABASE_URL: url }, argv, { stdout: sink(), stderr: sink() })).code).toBe(1);
      expect(connect).not.toHaveBeenCalled();
      const stderr = sink();
      expect((await boardCli({ DATABASE_URL: url, ALLOW_REMOTE_DB: '1' }, argv, { stdout: sink(), stderr })).code).toBe(1); // the stub refused the dial
      expect(connect).toHaveBeenCalledTimes(1);
      expect(stderr.chunks.join('')).toContain('stubbed dial');
      expect(stderr.chunks.join('')).not.toContain('hunter2');
      const bad = sink();
      expect((await boardCli({ DATABASE_URL: url, ALLOW_REMOTE_DB: 'hunter2' }, argv, { stdout: sink(), stderr: bad })).code).toBe(1);
      expect(bad.chunks.join('')).toContain('ALLOW_REMOTE_DB');
      expect(bad.chunks.join('')).not.toContain('hunter2');
    } finally {
      connect.mockRestore();
    }
  });
});

describe('the arguments', () => {
  test('the sources it knows are the keys of the adapter registry, and nothing else', () => {
    expect(knownSources()).toEqual(ADAPTER_ROWS.map((row) => row.ats));
    expect(knownSources()).toContain('workable');
  });

  test('every well-formed command parses; the reason is trimmed', () => {
    expect(parseBoardArgs(['reinstate', '--id', '42'])).toEqual({ command: 'reinstate', target: { kind: 'id', id: 42 }, reason: null });
    expect(parseBoardArgs(['reinstate', '--id=42', '--reason', '  a mistake  '])).toEqual({ command: 'reinstate', target: { kind: 'id', id: 42 }, reason: 'a mistake' });
    expect(parseBoardArgs(['reinstate', '--ats', 'lever', '--slug', 'acme'])).toEqual({ command: 'reinstate', target: { kind: 'board', ats: 'lever', slug: 'acme' }, reason: null });
    expect(parseBoardArgs(['reinstate', '--slug=acme', '--ats=lever', '--host', 'api.lever.co'])).toEqual({ command: 'reinstate', target: { kind: 'board', ats: 'lever', slug: 'acme', host: 'api.lever.co' }, reason: null });
    expect(parseBoardArgs(['reinstate', '--all-gone-of', 'lever', '--reason', 'vendor moved its API'])).toEqual({ command: 'reinstate', target: { kind: 'allGoneOf', ats: 'lever' }, reason: 'vendor moved its API' });
  });

  test.each<[string, string[], RegExp]>([
    ['no command', [], /usage/],
    ['an unknown command', ['delete', '--id', '1'], /unknown command "delete"/],
    ['reinstate with nothing to reinstate', ['reinstate'], /needs a board or --all-gone-of/],
    ['an id that is not a number', ['reinstate', '--id', 'abc'], /--id must be a board id/],
    ['an id of zero', ['reinstate', '--id', '0'], /--id must be a board id/],
    ['an id that is negative', ['reinstate', '--id', '-3'], /--id must be a board id/],
    ['--ats without --slug', ['reinstate', '--ats', 'lever'], /--ats and --slug go together/],
    ['--slug without --ats', ['reinstate', '--slug', 'acme'], /--ats and --slug go together/],
    ['--host alone', ['reinstate', '--host', 'api.lever.co'], /--ats and --slug go together/],
    ['an id with a slug', ['reinstate', '--id', '3', '--ats', 'lever', '--slug', 'acme'], /give ONE of/],
    ['--all-gone-of with --ats', ['reinstate', '--all-gone-of', 'lever', '--ats', 'lever', '--slug', 'a', '--reason', 'x'], /give ONE of/],
    ['--all-gone-of without a reason', ['reinstate', '--all-gone-of', 'lever'], /--reason is required with --all-gone-of/],
    ['--all-gone-of with a blank reason', ['reinstate', '--all-gone-of', 'lever', '--reason', '   '], /--reason is required/],
    ['a reason of 501 characters', ['reinstate', '--id', '3', '--reason', 'x'.repeat(501)], /at most 500 characters \(got 501\)/],
    ['--reason with no text', ['reinstate', '--id', '3', '--reason'], /--reason needs a value/],
    ['a flag given twice', ['reinstate', '--id', '3', '--id', '4'], /--id given twice/],
    ['an unknown flag', ['reinstate', '--id', '3', '--force'], /unknown argument "--force"/],
    ['a stray word', ['reinstate', 'lever', '--id', '3'], /unexpected argument "lever"/],
  ])('%s is refused by name', (_name, argv, message) => {
    expect(() => parseBoardArgs(argv)).toThrow(message);
  });

  test('a refused argument never echoes the reason, and an unknown source is named with the known ones, before any connection', async () => {
    const stderr = sink();
    const result = await boardCli({ DATABASE_URL: 'postgres://u:pw@localhost/db' }, ['reinstate', '--id', '3', '--reason', 'x'.repeat(501)], { stdout: sink(), stderr });
    expect(result.code).toBe(1);
    expect(stderr.chunks.join('')).not.toContain('xxxxx');
    const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
    try {
      const unknown = sink();
      const second = await boardCli({ DATABASE_URL: 'postgres://u:pw@localhost/db' }, ['reinstate', '--all-gone-of', 'monster', '--reason', 'hunter2 is the reason'], { stdout: sink(), stderr: unknown });
      expect(second.code).toBe(1);
      expect(unknown.chunks.join('')).toContain('unknown source "monster"');
      expect(unknown.chunks.join('')).toContain('workable');
      expect(unknown.chunks.join('')).not.toContain('hunter2');
      expect(connect).not.toHaveBeenCalled();
    } finally {
      connect.mockRestore();
    }
  });
});
