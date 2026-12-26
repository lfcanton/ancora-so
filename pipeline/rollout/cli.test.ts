// Row L1-ACT: `scripts/rollout.ts` without a database: the arguments (a table), the evidence the command line may build, the D29/D30 remote rules (the matrix of `db/seed.test.ts`), the
// guarantee that nothing printed holds the URL, the user or the password, and the plain `node` spawn that refuses a remote URL before it connects. The flow on a real local PostgreSQL is
// `cli.db.test.ts`.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { LAUNCH_BLOCKED, buildActivationEvidence, effectiveFieldPolicy, mergeSweeps, parseRolloutArgs, runRollout, type RolloutCliClient, type RolloutConnector, type SweepCountsLine } from '../../scripts/rollout.ts';
import { MAX_WAIVER_REASON, RolloutError } from './index.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

let dir: string;
beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'l1act-cli-'));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const throws = (argv: string[]): string => {
  try {
    parseRolloutArgs(argv);
  } catch (error) {
    expect(error).toBeInstanceOf(RangeError);
    return (error as Error).message;
  }
  throw new Error(`expected ${argv.join(' ')} to be refused`);
};

describe('parseRolloutArgs', () => {
  test.each([
    [['status'], { command: 'status', maxPasses: 1 }],
    [['status', '--url', 'postgres://u@localhost/db'], { command: 'status', url: 'postgres://u@localhost/db' }],
    [['sweep'], { command: 'sweep', maxPasses: 1 }],
    [['sweep', '--batch-size', '200', '--max-passes=3'], { command: 'sweep', batchSize: 200, maxPasses: 3 }],
    [['validate'], { command: 'validate' }],
    [['activate'], { command: 'activate' }],
    [['activate', '--expected-active', 'v1', '--staging-waiver', 'staging behind SSO'], { command: 'activate', expectedActive: 'v1', stagingWaiver: 'staging behind SSO' }],
    [['activate', '--eval-evidence-file', 'e.json'], { command: 'activate', evalEvidenceFile: 'e.json' }],
    [['activate', '--staging-waiver', 'x'.repeat(MAX_WAIVER_REASON)], { command: 'activate' }],
    [['rollback', '--to', 'v1', '--expected-active', 'v2'], { command: 'rollback', to: 'v1', expectedActive: 'v2' }],
    [['field-policy', '--field', 'salary', '--off'], { command: 'field-policy', field: 'salary', enabled: false }],
    [['field-policy', '--field=summary', '--on'], { command: 'field-policy', field: 'summary', enabled: true }],
  ])('accepts %j', (argv, expected) => {
    expect(parseRolloutArgs(argv)).toMatchObject(expected);
  });

  test.each([
    ['no command', [], /unknown command/],
    ['an unknown command', ['migrate'], /^unknown command \(use/],
    ['the load-test flag as a command (scripts-load.test.ts)', ['--load-test-unknown-flag'], /unknown command/],
    ['an unknown option', ['status', '--verbose'], /unknown option or argument for status/],
    ['an option of another command', ['status', '--batch-size', '5'], /unknown option or argument for status/],
    ['a positional argument', ['status', 'extra'], /unknown option or argument for status/],
    ['a valueless option at the end', ['sweep', '--batch-size'], /--batch-size needs a value/],
    ['a valueless option before another option', ['activate', '--staging-waiver', '--expected-active', 'v1'], /--staging-waiver needs a value/],
    ['an empty value', ['rollback', '--to=', '--expected-active', 'v1'], /--to needs a value/],
    ['an option given twice', ['sweep', '--batch-size', '1', '--batch-size', '2'], /--batch-size is given twice/],
    ['a batch size of 0', ['sweep', '--batch-size', '0'], /--batch-size must be a whole number from 1 to 5000/],
    ['a batch size over the limit', ['sweep', '--batch-size', '5001'], /from 1 to 5000/],
    ['a batch size that is not a number', ['sweep', '--batch-size', '10x'], /whole number/],
    ['max passes of 0', ['sweep', '--max-passes', '0'], /--max-passes must be a whole number from 1 to 10/],
    ['max passes over the limit', ['sweep', '--max-passes', '11'], /from 1 to 10/],
    ['both kinds of evidence', ['activate', '--eval-evidence-file', 'e.json', '--staging-waiver', 'why'], /exclude each other/],
    ['a blank waiver reason', ['activate', '--staging-waiver', '   '], /needs a reason/],
    ['a waiver reason over the limit', ['activate', '--staging-waiver', 'x'.repeat(MAX_WAIVER_REASON + 1)], /longer than 300 characters/],
    ['a waiver reason with a line break', ['activate', '--staging-waiver', 'one\ntwo'], /one line of plain text/],
    ['a waiver reason with a NUL', ['activate', '--staging-waiver', 'one\u0000two'], /one line of plain text/],
    ['a waiver reason with U+2028', ['activate', '--staging-waiver', 'one\u2028two'], /one line of plain text/],
    ['a rollback without --to', ['rollback', '--expected-active', 'v1'], /rollback needs --to/],
    ['a rollback without --expected-active', ['rollback', '--to', 'v1'], /rollback needs --expected-active/],
    ['a field policy without a field', ['field-policy', '--on'], /needs --field/],
    ['a field outside the closed list', ['field-policy', '--field', 'title', '--on'], /--field must be one of/],
    ['a field policy without on or off', ['field-policy', '--field', 'salary'], /needs --on or --off/],
    ['both on and off', ['field-policy', '--field', 'salary', '--on', '--off'], /exclude each other/],
    ['a switch given a value', ['field-policy', '--field', 'salary', '--on=1'], /--on takes no value/],
  ])('refuses %s', (_name, argv, message) => {
    expect(throws(argv)).toMatch(message);
  });

  test('a message never echoes a value: a URL or a reason in a refused position', () => {
    const secret = 'postgres://user:hunter2@host/db';
    for (const argv of [['status', secret], ['status', `--url=${secret}`, '--bogus=hunter2'], [secret], ['activate', '--staging-waiver', 'hunter2 reason', '--staging-waiver', 'again']]) {
      let message = '';
      try {
        parseRolloutArgs(argv);
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message, argv.join(' ')).not.toMatch(/hunter2|postgres:\/\//);
    }
  });
});

describe('buildActivationEvidence: the only door to the waiver (J184 O1)', () => {
  const args = (argv: string[]) => parseRolloutArgs(['activate', ...argv]);

  test('the flag AND ALLOW_STAGING_ACTIVATION=1 build a waiver and grant the option; the reason is NOT altered (no trim), only refused when invalid (L1ACT-1)', () => {
    const built = buildActivationEvidence(args(['--staging-waiver', '  staging behind SSO  ']), { ALLOW_STAGING_ACTIVATION: '1' });
    expect(built).toEqual({ evidence: { waiver: { kind: 'staging_waiver', reason: '  staging behind SSO  ', by: 'founder' } }, allowStagingWaiver: true });
  });

  test.each([
    ['absent', undefined],
    ['empty', ''],
    ['0', '0'],
    ['true', 'true'],
    ['yes', 'yes'],
    ['1 with a space', '1 '],
  ])('the flag without the variable (%s) is refused', (_name, value) => {
    expect(() => buildActivationEvidence(args(['--staging-waiver', 'why']), { ALLOW_STAGING_ACTIVATION: value })).toThrow(/ALLOW_STAGING_ACTIVATION=1/);
  });

  test('the variable without the flag grants nothing: no evidence at all is missing_evidence', () => {
    try {
      buildActivationEvidence(args([]), { ALLOW_STAGING_ACTIVATION: '1' });
      throw new Error('expected a refusal');
    } catch (error) {
      expect(error).toBeInstanceOf(RolloutError);
      expect((error as RolloutError).code).toBe('missing_evidence');
    }
  });

  test('an evaluation file holds the D11b object itself, is wrapped as evidence.eval, never grants the option, and can never carry a waiver', () => {
    const good = path.join(dir, 'eval.json');
    const evaluation = { passed: true, goldSet: 'gold-1', split: 'held-out', version: 'v1' };
    writeFileSync(good, JSON.stringify(evaluation));
    expect(buildActivationEvidence(args(['--eval-evidence-file', good]), { ALLOW_STAGING_ACTIVATION: '1' })).toEqual({ evidence: { eval: evaluation }, allowStagingWaiver: false });
    const smuggled = path.join(dir, 'smuggled.json');
    writeFileSync(smuggled, JSON.stringify({ waiver: { kind: 'staging_waiver', reason: 'x', by: 'founder' } }));
    expect(buildActivationEvidence(args(['--eval-evidence-file', smuggled]), {})).toEqual({ evidence: { eval: { waiver: { kind: 'staging_waiver', reason: 'x', by: 'founder' } } }, allowStagingWaiver: false });
  });

  test.each([
    ['a missing file', () => path.join(dir, 'nope.json'), /^cannot read the evidence file$/],
    ['a file that is not JSON', () => write('bad.json', 'not json hunter2'), /^the evidence file is not valid JSON$/],
    ['an array', () => write('array.json', '[1]'), /must hold one JSON object/],
    ['a string', () => write('string.json', '"x"'), /must hold one JSON object/],
    ['a file over 64 KiB', () => write('big.json', JSON.stringify({ pad: 'x'.repeat(70_000) })), /^the evidence file is larger than 65536 bytes$/],
  ])('%s is refused without echoing its content', (_name, make, message) => {
    const file = make();
    let text = '';
    try {
      buildActivationEvidence(args(['--eval-evidence-file', file]), {});
    } catch (error) {
      text = (error as Error).message;
    }
    expect(text).toMatch(message);
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain(path.basename(file)); // no file name, no path
    expect(text).not.toContain(dir);
  });

  function write(name: string, content: string): string {
    const file = path.join(dir, name);
    writeFileSync(file, content);
    return file;
  }
});

describe('mergeSweeps (--max-passes: a second run after an incomplete one)', () => {
  const run = (over: Partial<SweepCountsLine>): SweepCountsLine => ({ seen: 0, classified: 0, pending: 0, negative: 0, unchanged: 0, vanished: 0, skippedLocked: 0, role: {}, completed: false, passes: 0, uncoveredAfter: 0, retries: 0, deadlineReached: false, ...over });
  test('the counts and the roles add up, the end state is the later run\'s', () => {
    const merged = mergeSweeps(run({ seen: 10, classified: 3, negative: 7, skippedLocked: 2, role: { product: 3 }, uncoveredAfter: 2, passes: 3 }), run({ seen: 4, classified: 1, unchanged: 2, negative: 1, role: { product: 1, uxui: 1 }, completed: true, uncoveredAfter: 0, passes: 1, retries: 1 }));
    expect(merged).toEqual(run({ seen: 14, classified: 4, negative: 8, unchanged: 2, skippedLocked: 2, retries: 1, role: { product: 4, uxui: 1 }, completed: true, passes: 1, uncoveredAfter: 0 }));
  });
});

describe('effectiveFieldPolicy reads the flags the way the snapshot builder does (C6)', () => {
  test('an absent flag is on for the rules fields and off for summary; only exactly true is on', () => {
    expect(effectiveFieldPolicy({})).toEqual({ seniority: true, track: true, employment_type: true, work_mode: true, remote_regions: true, remote_countries: true, countries: true, city_ids: true, salary: true, summary: false });
    expect(effectiveFieldPolicy({ salary: false, summary: true, track: 'yes' })).toMatchObject({ salary: false, summary: true, track: false, seniority: true });
  });
});

// The D29/D30 matrix (db/seed.test.ts), for the command line. A fake connector records the URL it is given and then refuses to connect, so no database or network is touched.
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
const matrixUrl = (host: HostKind, sslmode: SslMode): string => `postgres://${USER}:${PASSWORD}@${HOSTS[host]}/neondb${sslmode === 'absent' ? '' : `?sslmode=${sslmode}`}`;
function expectedOutcome(databaseUrlSet: boolean, allow: AllowValue, host: HostKind, sslmode: SslMode): 'accept' | 'refuse' {
  if (!databaseUrlSet) return host === 'loopback' ? 'accept' : 'refuse';
  if (host === 'loopback') return 'accept';
  if (host === 'pooler') return 'refuse';
  if (allow !== '1') return 'refuse';
  return sslmode === 'require' || sslmode === 'verify-full' ? 'accept' : 'refuse';
}
/** A connector that records the URL and fails to connect, with a message that WOULD leak the URL, the user and the password if it were printed raw. */
function failingConnector(calls: string[]): RolloutConnector {
  return (url) => {
    calls.push(url);
    return {
      connect: async () => {
        throw new Error(`connect failed for ${url} (user ${USER}, password ${PASSWORD})`);
      },
      end: async () => undefined,
      query: async () => ({ rows: [], rowCount: 0 }),
    } satisfies RolloutCliClient;
  };
}
async function run(argv: string[], env: Record<string, string>) {
  const calls: string[] = [];
  const stdout: string[] = [];
  const stderr: string[] = [];
  const code = await runRollout(argv, { env, connector: failingConnector(calls), stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line), places: {} as never });
  return { code, calls, stdout, stderr, printed: [...stdout, ...stderr].join('\n') };
}

const ALLOW_VALUES: AllowValue[] = ['absent', '0', '1', 'true'];
const SSL_MODES: SslMode[] = ['absent', 'disable', 'require', 'verify-full'];
const MATRIX = [false, true].flatMap((databaseUrlSet) =>
  ALLOW_VALUES.flatMap((allow) => (Object.keys(HOSTS) as HostKind[]).flatMap((host) => SSL_MODES.map((sslmode) => ({ databaseUrlSet, allow, host, sslmode, outcome: expectedOutcome(databaseUrlSet, allow, host, sslmode) })))),
);

describe('D29/D30 remote database rules for scripts/rollout.ts (every combination)', () => {
  test.each(MATRIX)('status: DATABASE_URL set=$databaseUrlSet allow=$allow host=$host sslmode=$sslmode => $outcome', async ({ databaseUrlSet, allow, host, sslmode, outcome }) => {
    const url = matrixUrl(host, sslmode);
    const env: Record<string, string> = databaseUrlSet ? { DATABASE_URL: url } : { JB_DATABASE_URL: url };
    if (allow !== 'absent') env.ALLOW_REMOTE_DB = allow;
    const result = await run(['status'], env);
    expect(result.printed).not.toContain(PASSWORD);
    expect(result.printed).not.toContain(USER);
    expect(result.printed).not.toContain('postgres://');
    expect(result.code).toBe(1);
    expect(result.stdout).toEqual([]);
    expect(result.stderr).toHaveLength(1);
    if (outcome === 'accept') {
      expect(result.calls).toEqual([url]); // it got as far as the connection, which the double refuses
      expect(result.stderr[0]).toMatch(/connect failed/);
    } else {
      expect(result.calls).toEqual([]); // refused BEFORE any connection
      expect(result.stderr[0]).not.toMatch(/connect failed/);
    }
  });

  const POOLER = matrixUrl('pooler', 'require');
  const ARGS: [string, string[]][] = [
    ['status', ['status']],
    ['sweep', ['sweep']],
    ['validate', ['validate']],
    ['activate', ['activate', '--staging-waiver', 'staging']],
    ['rollback', ['rollback', '--to', 'v1', '--expected-active', 'v2']],
    ['field-policy', ['field-policy', '--field', 'salary', '--off']],
  ];
  test.each(ARGS)('%s on a -pooler host is refused before any connection (the sweep and the switches hold session state)', async (_name, argv) => {
    const result = await run(argv, { DATABASE_URL: POOLER, ALLOW_REMOTE_DB: '1', ALLOW_STAGING_ACTIVATION: '1' });
    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.stderr).toHaveLength(1);
    expect(result.stderr[0]).toMatch(/pooled connection/);
    expect(result.stderr[0]).toMatch(/direct DATABASE_URL/);
    expect(result.printed).not.toContain(PASSWORD);
  });

  test.each(ARGS)('%s on a direct remote host with ALLOW_REMOTE_DB=1 and TLS reaches the connection, and its error is redacted', async (_name, argv) => {
    const url = matrixUrl('remote', 'require');
    const result = await run(argv, { DATABASE_URL: url, ALLOW_REMOTE_DB: '1', ALLOW_STAGING_ACTIVATION: '1' });
    expect(result.calls).toEqual([url]);
    expect(result.code).toBe(1);
    expect(result.stderr.join('\n')).toMatch(/connect failed/);
    expect(result.printed).not.toContain(PASSWORD);
    expect(result.printed).not.toContain(USER);
    expect(result.printed).not.toContain('neon.tech/neondb');
  });

  test('--url is local only: a remote --url is refused even with every switch on', async () => {
    const result = await run(['status', '--url', matrixUrl('remote', 'require')], { ALLOW_REMOTE_DB: '1' });
    expect(result.code).toBe(1);
    expect(result.calls).toEqual([]);
    expect(result.printed).not.toContain(PASSWORD);
  });

  test('a bad argument, a missing grant or a missing evidence is refused BEFORE any connection, with the local URL accepted', async () => {
    const env = { DATABASE_URL: matrixUrl('loopback', 'absent') };
    for (const [argv, message] of [
      [['activate', '--staging-waiver', 'why'], /ALLOW_STAGING_ACTIVATION=1/],
      [['activate'], /missing_evidence: activation needs --eval-evidence-file/],
      [['activate', '--eval-evidence-file', path.join(dir, 'nope.json')], /cannot read the evidence file/],
      [['sweep', '--batch-size', '0'], /whole number/],
      [['field-policy', '--field', 'salary'], /needs --on or --off/],
    ] as const) {
      const result = await run([...argv], env);
      expect(result.code, argv.join(' ')).toBe(1);
      expect(result.calls, argv.join(' ')).toEqual([]);
      expect(result.stderr.join('\n'), argv.join(' ')).toMatch(message);
      expect(result.printed).not.toContain(PASSWORD);
    }
  });

  test('ALLOW_STAGING_ACTIVATION=1 with the flag reaches the connection (the grant is the pair)', async () => {
    const url = matrixUrl('loopback', 'absent');
    const result = await run(['activate', '--staging-waiver', 'why'], { DATABASE_URL: url, ALLOW_STAGING_ACTIVATION: '1' });
    expect(result.calls).toEqual([url]);
    expect(result.stderr[0]).toMatch(/connect failed/);
  });
});

describe('plain node: a remote URL without ALLOW_REMOTE_DB=1 is refused before it connects', () => {
  test('node scripts/rollout.ts status', () => {
    const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/rollout.ts', 'status'], {
      cwd: root,
      env: { PATH: process.env.PATH ?? '', DATABASE_URL: matrixUrl('remote', 'require') } as unknown as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status).toBe(1);
    expect(result.stdout).toBe('');
    expect(result.stderr).toMatch(/not on this machine/);
    expect(result.stderr).toMatch(/ALLOW_REMOTE_DB=1/);
    expect(result.stderr).not.toMatch(/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|getaddrinfo/); // it never tried to reach the host
    expect(result.stderr).not.toContain(PASSWORD);
    expect(result.stderr).not.toContain(USER);
    expect(result.stderr).not.toContain('postgres://');
  }, 60_000);

  test('a waiver without ALLOW_STAGING_ACTIVATION=1 is refused by the process too, and the sentence of the launch block is the one the brief names', () => {
    const result = spawnSync(process.execPath, ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', 'scripts/rollout.ts', 'activate', '--staging-waiver', 'why'], {
      cwd: root,
      env: { PATH: process.env.PATH ?? '', DATABASE_URL: matrixUrl('loopback', 'absent') } as unknown as NodeJS.ProcessEnv,
      encoding: 'utf8',
      timeout: 30_000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/ALLOW_STAGING_ACTIVATION=1/);
    expect(LAUNCH_BLOCKED).toBe('public launch blocked until real evidence (D11b, L4)');
  }, 60_000);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Fix round L1ACT-2: nothing the caller typed reaches stdout, stderr or a thrown message, in EVERY input position, and every error is exactly ONE physical line.
// ---------------------------------------------------------------------------------------------------------------------------------------
const S = {
  user: 'sec_user_9134',
  password: 'sec_pw_9134',
  queryUser: 'sec_quser_9134',
  queryPassword: 'sec_qpw_9134',
  token: 'sec_token_9134',
  title: 'Secret Title Designer 9134',
  file: 'sec-file-9134.json',
  label: 'sec-label-9134',
  reason: 'sec-reason-9134',
  field: 'sec-field-9134',
  option: 'sec-option-9134',
  positional: 'sec-positional-9134',
  newline: 'sec-after-newline-9134',
};
/** The driver's own second line: not caller text, so it may appear (flattened) in the one stderr line. */
const DRIVER_LINE = 'driver-second-line-9134';
const ALL_SECRETS = Object.values(S);
const LOCAL_SECRET_URL = `postgres://${S.user}:${S.password}@127.0.0.1:5432/db?user=${S.queryUser}&password=${S.queryPassword}&token=${S.token}`;
const REMOTE_SECRET_URL = `postgres://${S.user}:${S.password}@ep-leak-1.eu-central-1.aws.neon.tech/db?user=${S.queryUser}&password=${S.queryPassword}&token=${S.token}&sslmode=require`;
const PHYSICAL_LINE_BREAK = /[\n\r\u2028\u2029\u0085\u000b\u000c]/;

/** A connector that fails to connect with a message that echoes EVERYTHING a hostile or careless driver could: the URL, the users, the password, the token, the caller's values, and line breaks. */
const echoingConnector =
  (url: string, extra: string[]): RolloutConnector =>
  () => ({
    connect: async () => {
      throw new Error(`connect ECONNREFUSED for ${url}\nrole "${S.user}" and "${S.queryUser}" password ${S.password} ${S.queryPassword} token ${S.token} ${extra.join(' ')}\r\n${DRIVER_LINE}`);
    },
    end: async () => undefined,
    query: async () => ({ rows: [], rowCount: 0 }),
  });

async function leakRun(argv: string[], env: Record<string, string>, connectorUrl = LOCAL_SECRET_URL) {
  const stdout: string[] = [];
  const stderr: string[] = [];
  const thrown: string[] = [];
  let code = -1;
  try {
    code = await runRollout(argv, { env, connector: echoingConnector(connectorUrl, argv), stdout: (line) => stdout.push(line), stderr: (line) => stderr.push(line), places: {} as never });
  } catch (error) {
    thrown.push((error as Error).message);
  }
  return { code, stdout, stderr, thrown, printed: [...stdout, ...stderr, ...thrown].join('\n') };
}

describe('nothing typed reaches the output, and every error is ONE physical line (L1ACT-2)', () => {
  const POSITIONS: [string, string[], Record<string, string>, string?][] = [
    ['DATABASE_URL (local, with query user, password and token)', ['status'], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['JB_DATABASE_URL', ['status'], { JB_DATABASE_URL: LOCAL_SECRET_URL }],
    ['--url', ['status', '--url', LOCAL_SECRET_URL], {}],
    ['--url=', ['validate', `--url=${LOCAL_SECRET_URL}`], {}],
    ['a remote DATABASE_URL that is allowed (the driver error echoes it)', ['sweep'], { DATABASE_URL: REMOTE_SECRET_URL, ALLOW_REMOTE_DB: '1' }, REMOTE_SECRET_URL],
    ['a remote DATABASE_URL that is refused', ['status'], { DATABASE_URL: REMOTE_SECRET_URL }],
    ['a pooled remote DATABASE_URL', ['status'], { DATABASE_URL: REMOTE_SECRET_URL.replace('ep-leak-1', 'ep-leak-1-pooler'), ALLOW_REMOTE_DB: '1' }],
    ['--staging-waiver reason (valid), the connection fails', ['activate', '--staging-waiver', S.reason], { DATABASE_URL: LOCAL_SECRET_URL, ALLOW_STAGING_ACTIVATION: '1' }],
    ['--staging-waiver reason with a line break', ['activate', '--staging-waiver', `${S.reason}\n${S.newline}`], { DATABASE_URL: LOCAL_SECRET_URL, ALLOW_STAGING_ACTIVATION: '1' }],
    ['--staging-waiver reason with U+2028', ['activate', '--staging-waiver', `${S.reason}\u2028${S.newline}`], { DATABASE_URL: LOCAL_SECRET_URL, ALLOW_STAGING_ACTIVATION: '1' }],
    ['--staging-waiver reason without the grant', ['activate', '--staging-waiver', S.reason], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['--staging-waiver reason over the limit', ['activate', '--staging-waiver', S.reason.padEnd(400, 'x')], { DATABASE_URL: LOCAL_SECRET_URL, ALLOW_STAGING_ACTIVATION: '1' }],
    ['--expected-active', ['activate', '--expected-active', S.label, '--staging-waiver', 'a reason'], { DATABASE_URL: LOCAL_SECRET_URL, ALLOW_STAGING_ACTIVATION: '1' }],
    ['rollback --to and --expected-active', ['rollback', '--to', S.label, '--expected-active', `${S.label}-2`], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['--field', ['field-policy', '--field', S.field, '--on'], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['--batch-size', ['sweep', '--batch-size', `${S.option}`], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['--max-passes', ['sweep', '--max-passes', `${S.option}`], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['an unknown option', ['status', `--${S.option}`], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['an unknown option with a value', ['status', `--${S.option}=${S.token}`], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['a positional argument', ['status', S.positional], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['an unknown command', [S.positional], { DATABASE_URL: LOCAL_SECRET_URL }],
    ['a valueless option followed by a secret-looking one', ['activate', '--staging-waiver', `--${S.token}`], { DATABASE_URL: LOCAL_SECRET_URL }],
  ];

  test.each(POSITIONS)('%s', async (_name, argv, env, connectorUrl) => {
    const run = await leakRun(argv, env, connectorUrl);
    for (const secret of ALL_SECRETS) expect(run.printed, `secret "${secret}" in the output`).not.toContain(secret);
    expect(run.printed).not.toMatch(/postgres(?:ql)?:\/\/\S/);
    expect(run.code === 1 || run.code === 0).toBe(true);
    expect(run.thrown).toEqual([]);
    for (const line of run.stderr) expect(line, 'one physical line').not.toMatch(PHYSICAL_LINE_BREAK);
    if (run.code === 1) expect(run.stderr.length, 'exactly one stderr line').toBe(1);
  });

  test('the evidence file in every state: missing, not JSON, an array, too large, a directory: no file name, no path, no content', async () => {
    const secretDir = path.join(dir, S.positional);
    const named = (name: string, content: string) => {
      const file = path.join(dir, name);
      writeFileSync(file, content);
      return file;
    };
    for (const file of [
      path.join(dir, S.file),
      named(`bad-${S.file}`, `not json ${S.title} ${S.token}`),
      named(`arr-${S.file}`, JSON.stringify([S.title])),
      named(`big-${S.file}`, JSON.stringify({ pad: S.title.padEnd(70_000, 'x') })),
      dir,
      secretDir,
    ]) {
      const run = await leakRun(['activate', '--eval-evidence-file', file], { DATABASE_URL: LOCAL_SECRET_URL });
      for (const secret of [...ALL_SECRETS, dir, path.basename(file)]) expect(run.printed, `"${secret}" printed for ${path.basename(file)}`).not.toContain(secret);
      expect(run.code).toBe(1);
      expect(run.stderr).toHaveLength(1);
      expect(run.stderr[0]).not.toMatch(PHYSICAL_LINE_BREAK);
    }
  });

  test('a driver error is flattened to one line even when it carries every kind of line break', async () => {
    const run = await leakRun(['status'], { DATABASE_URL: LOCAL_SECRET_URL });
    expect(run.code).toBe(1);
    expect(run.stderr).toHaveLength(1);
    expect(run.stderr[0]).toMatch(/^rollout status: /);
    expect(run.stderr[0]).not.toMatch(PHYSICAL_LINE_BREAK);
    expect(run.stderr[0]).toContain(DRIVER_LINE);
    expect(run.stderr[0]).toContain('[redacted]'); // the URL, the users and the password were replaced, not dropped silently
  });

  test('the stale-environment case: a pg-style message about a role from the query is redacted', async () => {
    const run = await leakRun(['status'], { DATABASE_URL: `postgres://127.0.0.1:5432/db?user=${S.queryUser}` });
    expect(run.printed).not.toContain(S.queryUser);
  });
});
