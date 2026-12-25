// Row D27a, the CLI guard and the arguments of `scripts/source.ts` (no database needed): the same local-only guard as `purge` and `ingest`, refused BEFORE any connection and without echoing the
// URL, and an argument that is wrong is refused by name. The behaviour on a real PostgreSQL is `cli.db.test.ts`.
import path from 'node:path';
import pg from 'pg';
import { describe, expect, test, vi } from 'vitest';
import { PGDATA_DIR } from '../../scripts/local-url-guard.mjs';
import { checkHost } from '../../scripts/ingest.ts';
import { knownSources, parseSourceArgs, sourceCli } from '../../scripts/source.ts';
import { ADAPTER_ROWS } from '../runner/registry.ts';
import { checkReason, DISABLED_REASON_MAX } from './switch.ts';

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
  ['list', ['list']],
  ['disable', ['disable', 'workday', '--reason', 'terms question']],
  ['enable', ['enable', 'workday']],
];

describe('the local-only guard (the same one as scripts/ingest.ts and purge.ts)', () => {
  test.each(LOCAL)('%s is accepted', (url) => {
    expect(() => checkHost(url, false)).not.toThrow();
  });

  describe.each(COMMANDS)('source %s', (_name, argv) => {
    test.each(REFUSED)('%s exits 1 with one line on stderr, prints nothing, never connects, and never carries the URL or its password', async (_label, url) => {
      const connect = vi.spyOn(pg.Client.prototype, 'connect').mockRejectedValue(new Error('stubbed dial'));
      try {
        const stdout = sink();
        const stderr = sink();
        const result = await sourceCli({ DATABASE_URL: url }, argv, { stdout, stderr });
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
      expect((await sourceCli({ DATABASE_URL: url }, ['list'], { stdout: sink(), stderr: sink() })).code).toBe(1);
      expect(connect).not.toHaveBeenCalled();
      const stderr = sink();
      expect((await sourceCli({ DATABASE_URL: url, ALLOW_REMOTE_DB: '1' }, ['list'], { stdout: sink(), stderr })).code).toBe(1); // the stub refused the dial
      expect(connect).toHaveBeenCalledTimes(1);
      expect(stderr.chunks.join('')).toContain('stubbed dial');
      expect(stderr.chunks.join('')).not.toContain('hunter2');
      // a value other than 1 or absent is a bad environment, named, never echoed
      const bad = sink();
      expect((await sourceCli({ DATABASE_URL: url, ALLOW_REMOTE_DB: 'hunter2' }, ['list'], { stdout: sink(), stderr: bad })).code).toBe(1);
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
    expect(knownSources()).toContain('workday');
  });

  test('every well-formed command parses; the reason is trimmed and kept as one argument', () => {
    expect(parseSourceArgs(['list'])).toEqual({ command: 'list' });
    expect(parseSourceArgs(['enable', 'lever'])).toEqual({ command: 'enable', ats: 'lever' });
    expect(parseSourceArgs(['disable', 'lever', '--reason', '  an employer asked  '])).toEqual({ command: 'disable', ats: 'lever', reason: 'an employer asked' });
    expect(parseSourceArgs(['disable', '--reason=with = sign', 'lever'])).toEqual({ command: 'disable', ats: 'lever', reason: 'with = sign' });
  });

  test.each<[string, string[], RegExp]>([
    ['no command', [], /usage/],
    ['an unknown command', ['delete', 'lever'], /unknown command "delete"/],
    ['list with an argument', ['list', 'lever'], /list takes no argument/],
    ['disable with no source', ['disable', '--reason', 'x'], /disable needs a source/],
    ['enable with no source', ['enable'], /enable needs a source/],
    ['disable with no reason', ['disable', 'lever'], /--reason is required/],
    ['disable with a blank reason', ['disable', 'lever', '--reason', '   '], /--reason is required/],
    ['disable with an empty reason', ['disable', 'lever', '--reason='], /--reason is required/],
    ['disable with a reason flag and no text', ['disable', 'lever', '--reason'], /--reason needs a text/],
    ['a reason of 501 characters', ['disable', 'lever', '--reason', 'x'.repeat(501)], /at most 500 characters \(got 501\)/],
    ['two sources', ['disable', 'lever', 'ashby', '--reason', 'x'], /only one source at a time/],
    ['a reason given twice', ['disable', 'lever', '--reason', 'a', '--reason', 'b'], /given twice/],
    ['a reason on enable', ['enable', 'lever', '--reason', 'x'], /enable takes no --reason/],
    ['an unknown flag', ['enable', 'lever', '--force'], /unknown argument "--force"/],
  ])('%s is refused by name', (_name, argv, message) => {
    expect(() => parseSourceArgs(argv)).toThrow(message);
  });

  test('a reason of exactly 500 characters, counted as characters and not bytes, is accepted; 501 is not', () => {
    expect(DISABLED_REASON_MAX).toBe(500);
    expect(checkReason('\u{1d11e}'.repeat(500))).toHaveLength(1000); // UTF-16 length: 500 characters
    expect(() => checkReason('\u{1d11e}'.repeat(501))).toThrow(RangeError);
    expect(() => checkReason(undefined)).toThrow(RangeError);
    expect(() => checkReason(' 　')).toThrow(/required/);
  });

  // row D27c (backlog 253 c): a reason is one line of plain words; the report prints it in a bullet and the CLI in one JSON line
  test.each<[string, string]>([
    ['a line feed', 'first\nsecond'],
    ['a carriage return', 'first\rsecond'],
    ['CRLF', 'first\r\nsecond'],
    ['a tab inside', 'first\tsecond'],
    ['a NUL', 'first\u0000second'],
    ['a C0 control (escape)', 'first\u001bsecond'],
    ['DEL', 'first\u007fsecond'],
    ['a C1 control (NEL)', 'first\u0085second'],
    ['a C1 control (U+009F)', 'first\u009fsecond'],
    ['ZWSP inside', 'first\u200bsecond'],
    ['ZWNJ inside', 'first\u200csecond'],
    ['ZWJ inside', 'first\u200dsecond'],
    ['a word joiner inside', 'first\u2060second'],
    ['a BOM inside', 'first\ufeffsecond'],
    ['only zero-width characters', '\u200b\u200c\u200d\u2060'],
    ['zero-width characters around real words', '\u200bterms question\u200b'],
  ])('a reason with %s is refused by name, and the text is never echoed', (_name, reason) => {
    expect(() => checkReason(reason)).toThrow(RangeError);
    expect(() => checkReason(reason)).toThrow(/--reason must not contain a line break, a control character or a zero-width character/);
    expect(() => checkReason(reason)).not.toThrow(/first|second|terms/);
    expect(() => parseSourceArgs(['disable', 'lever', '--reason', reason])).toThrow(/must not contain a line break/);
  });

  test.each<[string, string, string]>([
    ['blank', '   ', 'required'],
    ['only a newline', '\n', 'required'],
    ['only a tab and spaces', ' \t ', 'required'],
  ])('a reason that is %s is blank after trimming and is refused as required', (_name, reason, word) => {
    expect(() => checkReason(reason)).toThrow(new RegExp(word));
  });

  test('the edges are trimmed (a trailing newline from a shell included), the text inside is kept as written', () => {
    expect(checkReason('  an employer asked  ')).toBe('an employer asked');
    expect(checkReason('an employer asked\n')).toBe('an employer asked');
    expect(checkReason('\t\tan employer asked\r\n')).toBe('an employer asked');
    expect(checkReason('terms: no scraping \u2014 see policy')).toBe('terms: no scraping \u2014 see policy');
  });

  test('a refused argument never echoes the reason, and names an unknown source with the known ones', async () => {
    const stderr = sink();
    const result = await sourceCli({ DATABASE_URL: 'postgres://u:pw@localhost/db' }, ['disable', 'lever', '--reason', 'x'.repeat(501)], { stdout: sink(), stderr });
    expect(result.code).toBe(1);
    expect(stderr.chunks.join('')).not.toContain('xxxxx');
    const unknown = sink();
    const second = await sourceCli({ DATABASE_URL: 'postgres://u:pw@localhost/db' }, ['disable', 'monster', '--reason', 'hunter2 is the reason'], { stdout: sink(), stderr: unknown });
    expect(second.code).toBe(1);
    expect(unknown.chunks.join('')).toContain('unknown source "monster"');
    expect(unknown.chunks.join('')).toContain('workday');
    expect(unknown.chunks.join('')).not.toContain('hunter2');
  });
});
