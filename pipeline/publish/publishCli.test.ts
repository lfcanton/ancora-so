// Row D14b-5: the publish CLI surface that needs no database (argument table, distinct exit codes, env/DB guards, secret-free errors, report wiring).
import { readFileSync } from 'node:fs';
import net from 'node:net';
import { describe, expect, test } from 'vitest';
import { PUBLISH_OUTCOMES, type PublishResult } from './publish.ts';
import {
  PUBLISH_EXIT_CODES,
  exitCodeFor,
  parsePublishArgs,
  parsePublishEnv,
  publish,
  type PublishCliSummary,
} from '../../scripts/publish.ts';

const SECRET = 'vercel_blob_rw_TEST_STORE_SUPERSECRET0123456789';
const REDIS_SECRET = 'REDIS-SUPERSECRET-0123456789';
const REVAL_SECRET = 'REVAL-SUPERSECRET-0123456789';
const BYPASS_SECRET = 'BYPASS-SUPERSECRET-0123456789';

const LIVE_ENV = {
  DATABASE_URL: 'postgres://u:pw@127.0.0.1:5432/ancora',
  SNAPSHOT_DIR: '/tmp/ancora-snapshot-test',
  BLOB_READ_WRITE_TOKEN: SECRET,
  KV_REST_API_URL: 'https://example.upstash.io',
  KV_REST_API_TOKEN: REDIS_SECRET,
  REVALIDATE_SECRET: REVAL_SECRET,
  SNAPSHOT_REVALIDATE_URL: 'https://ancora.example/api/revalidate',
};

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

async function closedLoopbackPort(): Promise<number> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no loopback port');
  const port = address.port;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return port;
}

describe('arguments and environment guards', () => {
  test('only --dry is accepted; --sweep-only/--audit are not publisher selectors', () => {
    expect(parsePublishArgs([])).toEqual({ dry: false });
    expect(parsePublishArgs(['--dry'])).toEqual({ dry: true });
    for (const arg of ['--sweep-only', '--audit', '--unknown', 'dry']) {
      expect(() => parsePublishArgs([arg])).toThrow(/Unknown option/);
    }
  });

  test('a non-loopback database is refused without ALLOW_REMOTE_DB=1 and the error carries no password or URL', () => {
    for (const url of [
      'postgres://u:hunter2@db.example.com:5432/x',
      'postgres://u:hunter2@ep-cool-123456.eu-central-1.aws.neon.tech/neondb?sslmode=require',
    ]) {
      let message = '';
      try {
        parsePublishEnv({ ...LIVE_ENV, DATABASE_URL: url });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(/not on this machine/);
      expect(message).not.toContain('hunter2');
      expect(message).not.toContain(url);
    }
  });

  test('with ALLOW_REMOTE_DB=1 a pooled host or a URL without TLS is refused (D29 pattern)', () => {
    const cases: [string, RegExp][] = [
      ['postgres://u:hunter2@ep-x-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require', /pooled connection/],
      ['postgres://u:hunter2@ep-x.eu-central-1.aws.neon.tech/neondb', /does not ask for TLS/],
      ['postgres://u:hunter2@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=disable', /does not ask for TLS/],
    ];
    for (const [url, pattern] of cases) {
      let message = '';
      try {
        parsePublishEnv({ ...LIVE_ENV, DATABASE_URL: url, ALLOW_REMOTE_DB: '1' });
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(pattern);
      expect(message).not.toContain('hunter2');
      expect(message).not.toContain(url);
    }
    const direct = parsePublishEnv({
      ...LIVE_ENV,
      DATABASE_URL: 'postgres://u:hunter2@ep-x.eu-central-1.aws.neon.tech/neondb?sslmode=require',
      ALLOW_REMOTE_DB: '1',
    });
    expect(direct.allowRemote).toBe(true);
    expect(direct.databaseUrl).toContain('ep-x.eu-central-1.aws.neon.tech');
  });

  test('ALLOW_REMOTE_DB has only 1 or absent/0/empty, and DATABASE_URL and SNAPSHOT_DIR are required', () => {
    expect(() => parsePublishEnv({ ...LIVE_ENV, ALLOW_REMOTE_DB: 'yes' })).toThrow(/ALLOW_REMOTE_DB/);
    expect(() => parsePublishEnv({ ...LIVE_ENV, DATABASE_URL: '' })).toThrow(/DATABASE_URL is required/);
    expect(() => parsePublishEnv({ ...LIVE_ENV, SNAPSHOT_DIR: '' })).toThrow(/SNAPSHOT_DIR is required/);
  });

  test.each([
    'BLOB_READ_WRITE_TOKEN',
    'KV_REST_API_URL',
    'KV_REST_API_TOKEN',
    'REVALIDATE_SECRET',
    'SNAPSHOT_REVALIDATE_URL',
  ])('live mode requires %s, names it and never echoes another secret', (name) => {
    const env = { ...LIVE_ENV } as Record<string, string | undefined>;
    delete env[name];
    let message = '';
    try {
      parsePublishEnv(env);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(name);
    expect(message).not.toContain(SECRET);
    expect(message).not.toContain(REDIS_SECRET);
    expect(message).not.toContain(REVAL_SECRET);
  });

  test('--dry needs only DATABASE_URL and SNAPSHOT_DIR (no adapter token or URL)', () => {
    const config = parsePublishEnv({ DATABASE_URL: LIVE_ENV.DATABASE_URL, SNAPSHOT_DIR: LIVE_ENV.SNAPSHOT_DIR }, ['--dry']);
    expect(config).toMatchObject({ dry: true, databaseUrl: LIVE_ENV.DATABASE_URL, snapshotDir: LIVE_ENV.SNAPSHOT_DIR });
    expect(config.blobToken).toBeNull();
    expect(config.redisUrl).toBeNull();
    expect(config.revalidateSecret).toBeNull();
    expect(config.bypassSecret).toBeNull();
    expect(() => parsePublishEnv({ DATABASE_URL: LIVE_ENV.DATABASE_URL }, ['--dry'])).toThrow(/SNAPSHOT_DIR is required/);
  });

  test('row RV1: VERCEL_AUTOMATION_BYPASS_SECRET is optional, passed to the revalidate adapter and never printed', async () => {
    const port = await closedLoopbackPort();
    const baseEnv = {
      ...LIVE_ENV,
      DATABASE_URL: `postgres://u:pw@127.0.0.1:${port}/ancora`,
    };
    expect(parsePublishEnv({ ...baseEnv, VERCEL_AUTOMATION_BYPASS_SECRET: BYPASS_SECRET }).bypassSecret).toBe(BYPASS_SECRET);
    expect(parsePublishEnv({ ...baseEnv, VERCEL_AUTOMATION_BYPASS_SECRET: '   ' }).bypassSecret).toBeNull();

    const seen: (string | undefined)[] = [];
    const run = async (env: Record<string, string>) => {
      const stdout = sink();
      const stderr = sink();
      const result = await publish(env, [], {
        stdout,
        stderr,
        adapters: {
          revalidate: (options) => {
            seen.push(options.bypassSecret);
            return { post: async () => undefined };
          },
        },
      });
      const output = [...stdout.chunks, ...stderr.chunks].join('');
      expect(output).not.toContain(BYPASS_SECRET);
      expect(output).not.toContain(REVAL_SECRET);
      if (result.summary !== null) expect(JSON.stringify(result.summary)).not.toContain(BYPASS_SECRET);
    };

    await run({ ...baseEnv, VERCEL_AUTOMATION_BYPASS_SECRET: BYPASS_SECRET });
    await run(baseEnv);
    expect(seen).toEqual([BYPASS_SECRET, undefined]);
  });

  test('a CLI that cannot start is exit code 1, one stderr line, nothing on stdout, no secret or URL', async () => {
    const stdout = sink();
    const stderr = sink();
    const env = { ...LIVE_ENV, DATABASE_URL: 'postgres://u:hunter2@db.example.com:5432/x' };
    const result = await publish(env, [], { stdout, stderr });
    expect(result).toEqual({ code: 1, summary: null });
    expect(stdout.chunks).toEqual([]);
    expect(stderr.chunks).toHaveLength(1);
    expect(stderr.chunks.join('')).toMatch(/^publish could not start:/);
    for (const secret of ['hunter2', SECRET, REDIS_SECRET, REVAL_SECRET, 'db.example.com:5432/x']) {
      expect(stderr.chunks.join('')).not.toContain(secret);
    }
  });
});

describe('the exit-code table', () => {
  const cases: { readonly outcome: PublishResult['outcome']; readonly reason: string | null; readonly resultExit: number; readonly expected: number }[] = [
    { outcome: 'served', reason: null, resultExit: 0, expected: 0 },
    { outcome: 'served', reason: null, resultExit: 1, expected: 1 }, // audit incident
    { outcome: 'reconciled', reason: null, resultExit: 0, expected: 0 },
    { outcome: 'budget_stop', reason: 'cadence', resultExit: 0, expected: 0 },
    { outcome: 'budget_stop', reason: 'hard_cap', resultExit: 3, expected: 3 },
    { outcome: 'blob_quota', reason: 'pack', resultExit: 1, expected: 4 },
    { outcome: 'core_too_large', reason: null, resultExit: 1, expected: 5 },
    { outcome: 'redis_unavailable', reason: 'cas', resultExit: 1, expected: 6 },
    { outcome: 'redis_ahead', reason: 'reconcile', resultExit: 1, expected: 7 },
    { outcome: 'upload_failed', reason: 'core', resultExit: 1, expected: 8 },
    { outcome: 'busy', reason: 'fence', resultExit: 1, expected: 9 },
    { outcome: 'abandoned', reason: 'policy_moved', resultExit: 0, expected: 10 },
    { outcome: 'abandoned', reason: 'lost', resultExit: 0, expected: 10 },
    { outcome: 'policy_moved', reason: 'build', resultExit: 0, expected: 11 },
  ];
  test.each(cases)('$outcome/$reason (publisher exit $resultExit) -> CLI $expected', ({ outcome, reason, resultExit, expected }) => {
    expect(exitCodeFor({ outcome, reason, exitCode: resultExit })).toBe(expected);
  });

  test('every outcome is covered and all failure codes are distinct and non-zero', () => {
    expect(new Set(cases.map((entry) => entry.outcome))).toEqual(new Set(PUBLISH_OUTCOMES));
    const failureCodes = [
      PUBLISH_EXIT_CODES.blobQuota,
      PUBLISH_EXIT_CODES.coreTooLarge,
      PUBLISH_EXIT_CODES.redisUnavailable,
      PUBLISH_EXIT_CODES.redisAhead,
      PUBLISH_EXIT_CODES.uploadFailed,
      PUBLISH_EXIT_CODES.busy,
      PUBLISH_EXIT_CODES.abandoned,
      PUBLISH_EXIT_CODES.policyMoved,
    ];
    expect(failureCodes.every((code) => Number.isInteger(code) && code > 0)).toBe(true);
    expect(new Set(failureCodes).size).toBe(failureCodes.length);
    expect(failureCodes).not.toContain(PUBLISH_EXIT_CODES.hardCap);
    expect([PUBLISH_EXIT_CODES.served, PUBLISH_EXIT_CODES.reconciled, PUBLISH_EXIT_CODES.cadenceWait]).toEqual([0, 0, 0]);
  });

  test('the summary shape carries the brief\'s fields (type-level compile check)', () => {
    const summary: PublishCliSummary = {
      outcome: 'served',
      reason: null,
      exit_code: 0,
      dry: false,
      g: 1,
      cut_at: '2026-12-26T00:00:00.000Z',
      window: 0,
      planned: { core: 1, packs: 0, deletes: 0, total: 1 },
      packs: 0,
      core_hash: 'a'.repeat(64),
      cas_path: 'eval',
      governor: null,
      reconcile: { kind: 'none' },
      blob_calls: { put: 1, del: 0, list: 0 },
      uploaded: { created: [], existed: [] },
      revalidated: true,
      reported: { attempt: true, health: true },
      retention: null,
    };
    expect(Object.keys(summary)).toEqual(expect.arrayContaining(['outcome', 'reason', 'exit_code', 'window', 'planned', 'packs', 'core_hash', 'cas_path']));
  });
});

describe('scripts/report.ts and scripts/publish.ts wiring (D14b-5-4)', () => {
  test('the report CLI passes LoadOptions.publication = true (backlog 266 d)', () => {
    const source = readFileSync(new URL('../../scripts/report.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/generateReport\(client,\s*\{[\s\S]*?publication:\s*true[\s\S]*?\}\s*\)/);
  });

  test('the publish CLI turns the publisher retention steps on with options.retention = true (backlog 266 d)', () => {
    const source = readFileSync(new URL('../../scripts/publish.ts', import.meta.url), 'utf8');
    expect(source).toMatch(/publishGeneration\(\{[\s\S]*?options:\s*\{\s*retention:\s*true\s*\},[\s\S]*?\}\)/);
  });
});
