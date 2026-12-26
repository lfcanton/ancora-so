// Row D14b-5: the publish CLI on REAL local PostgreSQL (`npm run test:db`), against loopback fakes of Redis and revalidate and a recording mock of the Blob SDK. No real Blob,
// no real Upstash, no network beyond 127.0.0.1.
//   AC-PUB-25  --dry builds and plans with no fetch, no SDK call and no adapter constructed, and writes nothing to Postgres
//   AC-PUB-26  fake tokens and secrets appear in no stdout, stderr, thrown message or JSON summary
//   a full CLI run on the real corpus (dry, then published, then a second run, then a later sweep), and the EVAL fallback path through the CLI
import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { seedGeoCities } from '../../db/seedGeo.ts';
import { loadPlaceIndex } from '../classifier-guard/placeIndex.ts';
import { rulesMapper } from '../rollout/mapper.ts';
import { sweepVersion } from '../rollout/sweep.ts';
import { insertPosting } from '../rollout/testing/db.ts';
import { realNormalizedPostings } from '../rollout/testing/realPostings.ts';
import { RULES_VERSION } from '../rollout/version.ts';
import { HOUR, LABEL, createSnapshotRig, type SnapshotRig } from '../snapshot/testing/rig.ts';
import { createPublishRig, type PublishRig } from './testing/publishRig.ts';
import { startUpstashFake, type UpstashFake } from './testing/upstash.ts';
import { publish } from '../../scripts/publish.ts';
import { report } from '../../scripts/report.ts';

const BLOB_TOKEN = 'vercel_blob_rw_RealCorpus_SUPERSECRETBLOBTOKEN0123456789';
const REDIS_TOKEN = 'redis-SUPERSECRETTOKEN0123456789';
const REVALIDATE_SECRET = 'revalidate-SUPERSECRET0123456789';
const STORE_ORIGIN = 'https://realcorpus.public.blob.vercel-storage.com';

const sdk = vi.hoisted(() => ({
  files: new Map<string, Uint8Array>(),
  puts: [] as { path: string; options: Record<string, unknown>; bytes: Uint8Array }[],
  dels: [] as { urls: string[]; options: Record<string, unknown> }[],
  lists: [] as { options: Record<string, unknown> }[],
  heads: [] as { path: string; options: Record<string, unknown> }[],
  failPut: null as null | { name: string; message: string },
  transientFails: 0,
  refuseAsExisting: false,
}));

vi.mock('@vercel/blob', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vercel/blob')>();
  return {
    ...actual,
    put: vi.fn(async (pathname: string, body: unknown, options: Record<string, unknown>) => {
      const bytes = Buffer.from(body as Uint8Array);
      sdk.puts.push({ path: pathname, options: { ...options }, bytes: new Uint8Array(bytes) });
      if (sdk.transientFails > 0) {
        sdk.transientFails -= 1;
        const error = new Error('service unavailable');
        error.name = 'BlobServiceNotAvailable';
        throw error;
      }
      if (sdk.failPut !== null) {
        const error = new Error(sdk.failPut.message);
        error.name = sdk.failPut.name;
        throw error;
      }
      if (sdk.refuseAsExisting) {
        sdk.refuseAsExisting = false;
        sdk.files.set(pathname, new Uint8Array(bytes));
        const error = new Error(`exists ${BLOB_TOKEN}`);
        error.name = 'BlobUnknownError';
        throw error;
      }
      if (sdk.files.has(pathname)) throw new actual.BlobError('already exists');
      sdk.files.set(pathname, new Uint8Array(bytes));
      return { url: `${STORE_ORIGIN}/${pathname}`, downloadUrl: '', pathname, contentType: 'application/gzip', contentDisposition: 'attachment', etag: 'etag' };
    }),
    del: vi.fn(async (urls: string | string[], options: Record<string, unknown>) => {
      const list = Array.isArray(urls) ? [...urls] : [urls];
      sdk.dels.push({ urls: list, options: { ...options } });
      for (const url of list) sdk.files.delete(url);
    }),
    list: vi.fn(async (options: Record<string, unknown>) => {
      sdk.lists.push({ options: { ...options } });
      const prefix = String(options.prefix ?? '');
      const start = typeof options.cursor === 'string' ? Number(options.cursor) : 0;
      const all = [...sdk.files.keys()].filter((value) => value.startsWith(prefix)).sort();
      const page = all.slice(start, start + 1000);
      const next = start + 1000 < all.length ? String(start + 1000) : null;
      return {
        blobs: page.map((pathname) => ({ pathname, size: sdk.files.get(pathname)?.byteLength ?? 0 })),
        cursor: next,
        hasMore: next !== null,
      };
    }),
    head: vi.fn(async (pathname: string, options: Record<string, unknown>) => {
      sdk.heads.push({ path: pathname, options: { ...options } });
      const bytes = sdk.files.get(pathname);
      if (bytes === undefined) throw new actual.BlobNotFoundError();
      return { pathname, size: bytes.byteLength };
    }),
  };
});

function resetSdk(): void {
  sdk.files.clear();
  sdk.puts.length = 0;
  sdk.dels.length = 0;
  sdk.lists.length = 0;
  sdk.heads.length = 0;
  sdk.failPut = null;
  sdk.transientFails = 0;
  sdk.refuseAsExisting = false;
}

const sink = () => {
  const chunks: string[] = [];
  return { chunks, write: (text: string) => chunks.push(text) };
};

async function scratch(): Promise<string> {
  return mkdtemp(join(tmpdir(), 'jb-publish-cli-'));
}

interface RevalidateFake {
  readonly url: string;
  readonly requests: { method: string | undefined; path: string | undefined; auth: string | undefined }[];
  close(): Promise<void>;
}

async function startRevalidate(): Promise<RevalidateFake> {
  const requests: RevalidateFake['requests'] = [];
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      requests.push({ method: req.method, path: req.url, auth: req.headers.authorization });
      if (req.method === 'POST' && req.url === '/api/revalidate' && req.headers.authorization === `Bearer ${REVALIDATE_SECRET}`) {
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      } else {
        res.writeHead(401);
        res.end();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no loopback port');
  return {
    url: `http://127.0.0.1:${address.port}/api/revalidate`,
    requests,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function summaryOf(stdout: ReturnType<typeof sink>): Record<string, unknown> {
  expect(stdout.chunks).toHaveLength(1);
  const line = stdout.chunks[0] as string;
  expect(line.endsWith('\n')).toBe(true);
  expect(line.trim().split('\n')).toHaveLength(1);
  return JSON.parse(line) as Record<string, unknown>;
}

function hasText(value: string, secrets: readonly string[]): boolean {
  return secrets.some((secret) => secret !== '' && value.includes(secret));
}

const dirs: string[] = [];
afterEach(async () => {
  while (dirs.length > 0) await rm(dirs.pop() as string, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// The real corpus: --dry, then live publish, second run, and a later sweep
// ---------------------------------------------------------------------------------------------------------------------------------------

describe('publish CLI on the REAL corpus against loopback fakes', () => {
  const ATS = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;
  const T0 = '2026-12-26T02:55:00.000Z';
  let snap: SnapshotRig;
  let clockMs = Date.parse(T0);

  beforeAll(async () => {
    snap = await createSnapshotRig();
    await snap.reset();
    await snap.session.query('TRUNCATE geo_cities');
    await seedGeoCities(snap.session);
    const fresh = new Date(Date.now() - HOUR).toISOString();
    for (const [index, ats] of ATS.entries()) {
      await snap.addCompany(index + 1);
      await snap.addBoard(index + 1, index + 1, { ats, slug: `${ats}-board`, host: `${ats}.example.com`, last_healthy_fetch_at: fresh });
    }
    for (const [index, post] of realNormalizedPostings().entries()) {
      await insertPosting(snap.session, index + 1, ATS.indexOf(post.ats as (typeof ATS)[number]) + 1, post.normalized);
    }
    await sweepVersion(snap.session, { version: RULES_VERSION, places: loadPlaceIndex(), mapper: rulesMapper });
    await snap.setActive(RULES_VERSION);
  }, 240_000);

  afterAll(async () => {
    await snap?.close();
  });

  beforeEach(() => {
    resetSdk();
    clockMs = Date.parse(T0);
  });

  test('AC-PUB-25: --dry prints the plan, planned ops and governor window with NO fetch, NO SDK call, NO adapter constructed and no Postgres write', async () => {
    const summaryDir = await scratch();
    dirs.push(summaryDir);
    const before = (await snap.session.query(`SELECT last_value::text AS last_value, is_called FROM snapshot_generation_seq`)).rows[0];
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      const stdout = sink();
      const stderr = sink();
      let adapterConstructed = 0;
      const never = (): never => {
        adapterConstructed += 1;
        throw new Error('an adapter was constructed during --dry');
      };
      const env = {
        DATABASE_URL: snap.db.url,
        SNAPSHOT_DIR: summaryDir,
        BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
        KV_REST_API_URL: 'http://127.0.0.1:9',
        KV_REST_API_TOKEN: REDIS_TOKEN,
        REVALIDATE_SECRET,
        SNAPSHOT_REVALIDATE_URL: 'http://127.0.0.1:9/api/revalidate',
      };
      const result = await publish(env, ['--dry'], {
        stdout,
        stderr,
        now: () => new Date(T0),
        adapters: { blob: never, pointer: never, revalidate: never },
      });
      expect(result.code, stderr.chunks.join('')).toBe(0);
      expect(adapterConstructed).toBe(0);
      expect(stderr.chunks).toEqual([]);
      const summary = summaryOf(stdout);
      expect(summary).toMatchObject({
        outcome: 'dry_run',
        reason: null,
        exit_code: 0,
        dry: true,
        g: 1,
        window: 0,
        planned: { core: 1, packs: 1, deletes: 0, total: 2 },
        packs: 1,
        cas_path: null,
        governor: { action: 'publish', alert: false, degraded: false, hardCap: 1_600 },
      });
      expect(summary.core_hash).toMatch(/^[0-9a-f]{64}$/);
      expect(summary.cut_at).toBeTypeOf('string');
      expect(result.summary).toEqual(summary);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(sdk.puts).toEqual([]);
      expect(sdk.dels).toEqual([]);
      expect(sdk.lists).toEqual([]);
      expect(sdk.heads).toEqual([]);
      // No Postgres row or sequence move: the generation number was read without consuming it and sidecars stayed in memory.
      const after = (await snap.session.query(`SELECT last_value::text AS last_value, is_called FROM snapshot_generation_seq`)).rows[0];
      expect(after).toEqual(before);
      expect((await snap.session.query(`SELECT count(*)::int AS n FROM snapshot_generations`)).rows[0]?.n).toBe(0);
      expect((await snap.session.query(`SELECT count(*)::int AS n FROM snapshot_sidecars`)).rows[0]?.n).toBe(0);
      expect((await snap.session.query(`SELECT count(*)::int AS n FROM snapshot_blobs`)).rows[0]?.n).toBe(0);
      expect((await snap.session.query(`SELECT count(*)::int AS n FROM blob_ops`)).rows[0]?.n).toBe(0);
    } finally {
      fetchSpy.mockRestore();
    }
  }, 120_000);

  test('row PUB-FIX1: --dry with an uppercase store id token builds a core that parses (C1 canonical URL rule) and writes nothing', async () => {
    const summaryDir = await scratch();
    dirs.push(summaryDir);
    const stdout = sink();
    const stderr = sink();
    const blobToken = 'vercel_blob_rw_REALCORPUS_SUPERSECRETBLOBTOKEN0123456789';
    const result = await publish(
      {
        DATABASE_URL: snap.db.url,
        SNAPSHOT_DIR: summaryDir,
        BLOB_READ_WRITE_TOKEN: blobToken,
      },
      ['--dry'],
      { stdout, stderr, now: () => new Date(T0) },
    );
    expect(result.code, stderr.chunks.join('')).toBe(0);
    expect(stderr.chunks).toEqual([]);
    const summary = summaryOf(stdout);
    expect(summary).toMatchObject({
      outcome: 'dry_run',
      reason: null,
      exit_code: 0,
      dry: true,
      planned: { core: 1, packs: 1, deletes: 0, total: 2 },
      packs: 1,
      cas_path: null,
    });
    expect(summary.core_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stdout.chunks.join('')).not.toContain(blobToken);
  }, 120_000);

  test('published, second run, then a later sweep: 4 fenced generations bring g1 out of the last-3 protection; labels and tokens stay out of stdout/stderr', async () => {
    const dir = await scratch();
    dirs.push(dir);
    const redis: UpstashFake = await startUpstashFake();
    const revalidate = await startRevalidate();
    try {
      redis.setString('snapshot:audit', JSON.stringify({ at: T0 }));
      const env = {
        DATABASE_URL: snap.db.url,
        SNAPSHOT_DIR: dir,
        BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
        KV_REST_API_URL: redis.url,
        KV_REST_API_TOKEN: REDIS_TOKEN,
        REVALIDATE_SECRET,
        SNAPSHOT_REVALIDATE_URL: revalidate.url,
      };
      const secrets = [BLOB_TOKEN, REDIS_TOKEN, REVALIDATE_SECRET, 'SUPERSECRET'];
      const run = async () => {
        const stdout = sink();
        const stderr = sink();
        const now = () => new Date(clockMs);
        const result = await publish(env, [], { stdout, stderr, now, sleep: async () => undefined });
        for (const chunk of [...stdout.chunks, ...stderr.chunks]) expect(hasText(chunk, secrets), chunk).toBe(false);
        return { result, summary: result.summary === null ? null : summaryOf(stdout), stdout, stderr };
      };

      // 1. first publish, 02:55 UTC (before the 03:00 sweep)
      const first = await run();
      expect(first.result.code).toBe(0);
      expect(first.summary).toMatchObject({
        outcome: 'served',
        reason: null,
        exit_code: 0,
        dry: false,
        g: 1,
        window: 0,
        planned: { core: 1, packs: 1, deletes: 0, total: 2 },
        packs: 1,
        cas_path: 'eval',
        blob_calls: { put: 2, del: 0, list: 0 },
        revalidated: true,
        reported: { attempt: true, health: true },
      });
      const firstCore = `s/v1/core/${String(first.summary?.core_hash)}.json.gz`;
      expect(first.summary?.core_hash).toMatch(/^[0-9a-f]{64}$/);
      expect([...sdk.files.keys()].sort()).toContain(firstCore);
      expect(sdk.puts).toHaveLength(2);
      expect(sdk.puts.map((call) => call.path.split('/')[2])).toEqual(['pack', 'core']);
      for (const call of sdk.puts) {
        expect(call.options).toEqual({
          access: 'public',
          addRandomSuffix: false,
          allowOverwrite: false,
          contentType: 'application/gzip',
          cacheControlMaxAge: 31_536_000,
          token: BLOB_TOKEN,
        });
        expect(call.options).not.toHaveProperty('multipart');
      }
      expect(revalidate.requests).toEqual([{ method: 'POST', path: '/api/revalidate', auth: `Bearer ${REVALIDATE_SECRET}` }]);
      expect(redis.hashes.get('snapshot:current')?.get('g')).toBe('1');
      const firstPointer = JSON.parse(String(redis.hashes.get('snapshot:current')?.get('json'))) as { generation: number; core: { path: string; sha256: string; url: string } };
      expect(firstPointer.generation).toBe(1);
      expect(firstPointer.core.path).toBe(firstCore);
      expect(firstPointer.core.url).toBe(`${STORE_ORIGIN}/${firstCore}`);
      const ledger = (await snap.session.query(`SELECT g::int AS g, state, core_path FROM snapshot_generations ORDER BY g`)).rows;
      expect(ledger).toEqual([{ g: 1, state: 'served', core_path: firstCore }]);
      expect(first.summary?.retention).toMatchObject({ sweep: { status: 'skipped', reason: 'before_0300' }, audit: { status: 'skipped', reason: 'not_due' }, error: null });
      expect(sdk.lists).toEqual([]);
      expect(first.stderr.chunks.length).toBeGreaterThan(0); // publisher logs go to stderr only

      // 2. ten minutes later, same data: one new core, no pack; the 03:00 sweep runs (nothing old to delete yet)
      clockMs += 10 * 60_000;
      const second = await run();
      expect(second.result.code).toBe(0);
      expect(second.summary).toMatchObject({
        outcome: 'served',
        g: 2,
        planned: { core: 1, packs: 0, deletes: 0, total: 1 },
        packs: 0,
        cas_path: 'eval',
        blob_calls: { put: 1, del: 0, list: 0 },
      });
      expect(second.summary?.core_hash).not.toBe(first.summary?.core_hash);
      expect(sdk.puts.slice(2).map((call) => call.path.split('/')[2])).toEqual(['core']);
      expect(second.summary?.retention).toMatchObject({ sweep: { status: 'ran', candidates: 0, deleted: [], delCalls: 0 }, audit: { status: 'skipped', reason: 'not_due' } });
      expect(revalidate.requests).toHaveLength(2);

      // 3. next day 02:55 UTC: another served generation, still before the sweep hour
      clockMs += 24 * HOUR - 10 * 60_000;
      const third = await run();
      expect(third.result.code).toBe(0);
      expect(third.summary).toMatchObject({ outcome: 'served', g: 3, blob_calls: { put: 1, del: 0, list: 0 } });
      expect(third.summary?.retention).toMatchObject({ sweep: { status: 'skipped', reason: 'before_0300' } });

      // 4. next day 03:05 UTC: g1 is the 4th-last fenced generation and was superseded >24 h ago; its core is swept
      clockMs += 10 * 60_000;
      const fourth = await run();
      expect(fourth.result.code).toBe(0);
      expect(fourth.summary).toMatchObject({ outcome: 'served', g: 4, blob_calls: { put: 1, del: 0, list: 0 } });
      expect(fourth.summary?.retention).toMatchObject({
        sweep: { status: 'ran', candidates: 1, deleted: [firstCore], delCalls: 1, failed: null },
        audit: { status: 'skipped', reason: 'not_due' },
        error: null,
      });
      expect(sdk.dels).toHaveLength(1);
      expect(sdk.dels[0]?.urls).toEqual([firstCore]);
      expect(sdk.files.has(firstCore)).toBe(false);
      const rows = (await snap.session.query(`SELECT path, state FROM snapshot_blobs WHERE path = $1`, [firstCore])).rows;
      expect(rows).toEqual([{ path: firstCore, state: 'deleted' }]);
      expect(redis.hashes.get('snapshot:current')?.get('g')).toBe('4');
      // The summary line has the fields the brief names.
      for (const key of ['outcome', 'reason', 'exit_code', 'window', 'planned', 'packs', 'core_hash', 'cas_path']) {
        expect(fourth.summary).toHaveProperty(key);
      }
    } finally {
      await redis.close();
      await revalidate.close();
    }
  }, 300_000);
});

// ---------------------------------------------------------------------------------------------------------------------------------------
// Small database: the fallback CAS path and a distinct exit code on quota, still with no token printed
// ---------------------------------------------------------------------------------------------------------------------------------------

describe('publish CLI on a small database: CAS fallback, quota exit code and AC-PUB-26', () => {
  let rig: PublishRig;

  beforeAll(async () => {
    rig = await createPublishRig();
  }, 120_000);

  afterAll(async () => {
    await rig?.close();
  });

  beforeEach(async () => {
    await rig.reset();
    resetSdk();
    await rig.snap.addCompany(1);
    await rig.snap.addBoard(10, 1, { last_healthy_fetch_at: new Date(Date.now() - HOUR).toISOString() });
    await rig.snap.setActive(LABEL);
    await rig.snap.addPosting({ id: 1, boardId: 10 });
    await rig.snap.addPosting({ id: 2, boardId: 10 });
  });

  const now = () => new Date('2026-12-26T04:05:00.000Z');

  test('when EVAL is refused as scripting unavailable, the CLI serves through the HMGET/HSET fallback and prints cas_path fallback', async () => {
    const dir = await scratch();
    dirs.push(dir);
    const redis = await startUpstashFake({ scriptingUnavailable: "ERR unknown command 'EVAL'" });
    const revalidate = await startRevalidate();
    try {
      redis.setString('snapshot:audit', JSON.stringify({ at: now().toISOString() }));
      const stdout = sink();
      const stderr = sink();
      const result = await publish(
        {
          DATABASE_URL: rig.snap.db.url,
          SNAPSHOT_DIR: dir,
          BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
          KV_REST_API_URL: redis.url,
          KV_REST_API_TOKEN: REDIS_TOKEN,
          REVALIDATE_SECRET,
          SNAPSHOT_REVALIDATE_URL: revalidate.url,
        },
        [],
        { stdout, stderr, now, sleep: async () => undefined },
      );
      expect(result.code).toBe(0);
      const summary = summaryOf(stdout);
      expect(summary).toMatchObject({ outcome: 'served', exit_code: 0, cas_path: 'fallback', revalidated: true });
      expect(result.summary?.cas_path).toBe('fallback');
      expect(redis.requests.map((request) => request.command[0])).toEqual(expect.arrayContaining(['EVAL', 'HMGET', 'HSET']));
      expect(redis.requests.filter((request) => request.command[0] === 'HMGET').length).toBeGreaterThanOrEqual(1);
      expect(redis.hashes.get('snapshot:current')?.get('g')).toBe('1');
      for (const chunk of [...stdout.chunks, ...stderr.chunks]) {
        expect(hasText(chunk, [BLOB_TOKEN, REDIS_TOKEN, REVALIDATE_SECRET])).toBe(false);
      }
    } finally {
      await redis.close();
      await revalidate.close();
    }
  }, 120_000);

  test('a quota refusal is exit code 4, outcome blob_quota, one put (no retry), no further Blob call, and its SDK message text with the token never reaches stdout or stderr', async () => {
    const dir = await scratch();
    dirs.push(dir);
    const redis = await startUpstashFake();
    const revalidate = await startRevalidate();
    try {
      sdk.failPut = { name: 'BlobStoreSuspendedError', message: `Vercel Blob: store suspended for ${BLOB_TOKEN} at ${STORE_ORIGIN}` };
      const stdout = sink();
      const stderr = sink();
      const result = await publish(
        {
          DATABASE_URL: rig.snap.db.url,
          SNAPSHOT_DIR: dir,
          BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
          KV_REST_API_URL: redis.url,
          KV_REST_API_TOKEN: REDIS_TOKEN,
          REVALIDATE_SECRET,
          SNAPSHOT_REVALIDATE_URL: revalidate.url,
        },
        [],
        { stdout, stderr, now, sleep: async () => undefined },
      );
      expect(result.code).toBe(4);
      const summary = summaryOf(stdout);
      expect(summary).toMatchObject({ outcome: 'blob_quota', exit_code: 4, cas_path: null, blob_calls: { put: 1, del: 0, list: 0 } });
      const outcomeLine = stderr.chunks
        .map((chunk) => JSON.parse(chunk) as { event?: string; exit_code?: number; outcome?: string })
        .find((line) => line.event === 'outcome');
      expect(outcomeLine).toMatchObject({ outcome: 'blob_quota', exit_code: 4 });
      expect(sdk.puts).toHaveLength(1);
      expect(sdk.heads).toEqual([]);
      expect(sdk.files.size).toBe(0);
      expect(revalidate.requests).toEqual([]);
      expect(redis.hashes.get('snapshot:current')).toBeUndefined();
      const allOutput = [...stdout.chunks, ...stderr.chunks].join('');
      for (const secret of [BLOB_TOKEN, REDIS_TOKEN, REVALIDATE_SECRET, 'SUPERSECRET', 'Vercel Blob: store suspended']) {
        expect(allOutput).not.toContain(secret);
      }
    } finally {
      await redis.close();
      await revalidate.close();
    }
  }, 120_000);

  test('backlog 265 e: a refused put on a hash path is confirmed by one head recorded in blob_ops, treated as uploaded-by-name, and the run serves', async () => {
    const dir = await scratch();
    dirs.push(dir);
    const redis = await startUpstashFake();
    const revalidate = await startRevalidate();
    try {
      redis.setString('snapshot:audit', JSON.stringify({ at: now().toISOString() }));
      sdk.refuseAsExisting = true; // the first put (the pack) is refused, but its file is there with the expected size
      const stdout = sink();
      const stderr = sink();
      const result = await publish(
        {
          DATABASE_URL: rig.snap.db.url,
          SNAPSHOT_DIR: dir,
          BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
          KV_REST_API_URL: redis.url,
          KV_REST_API_TOKEN: REDIS_TOKEN,
          REVALIDATE_SECRET,
          SNAPSHOT_REVALIDATE_URL: revalidate.url,
        },
        [],
        { stdout, stderr, now, sleep: async () => undefined },
      );
      expect(result.code, stderr.chunks.join('')).toBe(0);
      const summary = summaryOf(stdout);
      expect(summary).toMatchObject({ outcome: 'served', exit_code: 0, blob_calls: { put: 2, del: 0, list: 0 } });
      const uploaded = summary.uploaded as { created: string[]; existed: string[] };
      expect(uploaded.existed).toHaveLength(1);
      expect(uploaded.existed[0]).toMatch(/^s\/v1\/pack\//);
      expect(uploaded.created).toHaveLength(1);
      expect(uploaded.created[0]).toMatch(/^s\/v1\/core\//);
      expect(sdk.heads).toHaveLength(1);
      expect(sdk.heads[0]?.path).toBe(uploaded.existed[0]);
      expect(sdk.heads[0]?.options.token).toBe(BLOB_TOKEN);
      const rows = (await rig.snap.session.query(`SELECT op, path, outcome FROM blob_ops ORDER BY id`)).rows as { op: string; path: string | null; outcome: string }[];
      expect(rows.map((row) => [row.op, row.outcome])).toEqual([
        ['put', 'exists'],
        ['head', 'ok'],
        ['put', 'ok'],
      ]);
      expect(rows[1]?.path).toBe(uploaded.existed[0]);
      expect([...stdout.chunks, ...stderr.chunks].join('')).not.toContain(BLOB_TOKEN);
    } finally {
      await redis.close();
      await revalidate.close();
    }
  }, 120_000);

  test('D14b-5-1: a mocked SDK that fails twice then would succeed is called exactly the number of puts the publisher counted (one retry, no hidden retry)', async () => {
    const dir = await scratch();
    dirs.push(dir);
    const redis = await startUpstashFake();
    const revalidate = await startRevalidate();
    try {
      sdk.transientFails = 2; // the third SDK call would succeed; the publisher must make only two counted attempts
      const stdout = sink();
      const stderr = sink();
      const result = await publish(
        {
          DATABASE_URL: rig.snap.db.url,
          SNAPSHOT_DIR: dir,
          BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
          KV_REST_API_URL: redis.url,
          KV_REST_API_TOKEN: REDIS_TOKEN,
          REVALIDATE_SECRET,
          SNAPSHOT_REVALIDATE_URL: revalidate.url,
        },
        [],
        { stdout, stderr, now, sleep: async () => undefined },
      );
      expect(result.code, stderr.chunks.join('')).toBe(8);
      const summary = summaryOf(stdout);
      expect(summary).toMatchObject({ outcome: 'upload_failed', exit_code: 8, blob_calls: { put: 2, del: 0, list: 0 } });
      expect(sdk.puts).toHaveLength(2); // exactly the publisher's two counted attempts; the third (would-succeed) call is never made
      expect(sdk.transientFails).toBe(0);
      const rows = (await rig.snap.session.query(`SELECT op, outcome FROM blob_ops ORDER BY id`)).rows;
      expect(rows).toEqual([
        { op: 'put', outcome: 'failed' },
        { op: 'put', outcome: 'failed' },
      ]);
      const outcomeLine = stderr.chunks
        .map((chunk) => JSON.parse(chunk) as { event?: string; exit_code?: number })
        .find((line) => line.event === 'outcome');
      expect(outcomeLine?.exit_code).toBe(8);
    } finally {
      await redis.close();
      await revalidate.close();
    }
  }, 120_000);

  test('D14b-5-5 a: an early-step ledger lock (snapshot_pointer held) ends busy with CLI exit code 9, not could-not-start exit 1, and writes the report keys', async () => {
    const dir = await scratch();
    dirs.push(dir);
    const redis = await startUpstashFake();
    const revalidate = await startRevalidate();
    const holder = await rig.snap.connect();
    try {
      await holder.query('BEGIN');
      await holder.query('LOCK TABLE snapshot_pointer IN ACCESS EXCLUSIVE MODE');
      const stdout = sink();
      const stderr = sink();
      const result = await publish(
        {
          DATABASE_URL: rig.snap.db.url,
          SNAPSHOT_DIR: dir,
          BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
          KV_REST_API_URL: redis.url,
          KV_REST_API_TOKEN: REDIS_TOKEN,
          REVALIDATE_SECRET,
          SNAPSHOT_REVALIDATE_URL: revalidate.url,
        },
        [],
        { stdout, stderr, now, sleep: async () => undefined },
      );
      expect(result.code, stderr.chunks.join('')).toBe(9);
      const summary = summaryOf(stdout);
      expect(summary).toMatchObject({ outcome: 'busy', reason: 'reconcile', exit_code: 9, g: null, cas_path: null });
      expect(stderr.chunks.join('')).not.toMatch(/could not start/);
      const outcomeLine = stderr.chunks
        .map((chunk) => JSON.parse(chunk) as { event?: string; exit_code?: number; outcome?: string })
        .find((line) => line.event === 'outcome');
      expect(outcomeLine).toMatchObject({ outcome: 'busy', exit_code: 9 });
      expect(JSON.parse(redis.strings.get('snapshot:attempt') as string)).toMatchObject({ outcome: 'busy', reason: 'reconcile' });
    } finally {
      await holder.query('ROLLBACK').catch(() => undefined);
      holder.release();
      await redis.close();
      await revalidate.close();
    }
  }, 120_000);

  test('D14b-5-4: scripts/report.ts runs with publication: true and prints the publication section (pinned against removing the flag)', async () => {
    const stdout = sink();
    const stderr = sink();
    const result = await report({ DATABASE_URL: rig.snap.db.url, REPORT_NOW: now().toISOString() }, ['--json'], { stdout, stderr });
    expect(result.code, stderr.chunks.join('')).toBe(0);
    const parsed = JSON.parse(stdout.chunks.join('')) as { publication?: { status?: string } };
    expect(parsed.publication).toBeDefined();
    expect(parsed.publication?.status).toBe('ok');
  }, 120_000);

  test('a failing revalidate route is logged and never fatal: outcome served, revalidated false, no secret printed', async () => {
    const dir = await scratch();
    dirs.push(dir);
    const redis = await startUpstashFake();
    const revalidate = await startRevalidate(); // expects REVALIDATE_SECRET; this run sends a different one
    try {
      redis.setString('snapshot:audit', JSON.stringify({ at: now().toISOString() }));
      const wrong = 'wrong-REVALIDATE-SECRET-55555';
      const stdout = sink();
      const stderr = sink();
      const result = await publish(
        {
          DATABASE_URL: rig.snap.db.url,
          SNAPSHOT_DIR: dir,
          BLOB_READ_WRITE_TOKEN: BLOB_TOKEN,
          KV_REST_API_URL: redis.url,
          KV_REST_API_TOKEN: REDIS_TOKEN,
          REVALIDATE_SECRET: wrong,
          SNAPSHOT_REVALIDATE_URL: revalidate.url,
        },
        [],
        { stdout, stderr, now, sleep: async () => undefined },
      );
      expect(result.code).toBe(0);
      const summary = summaryOf(stdout);
      expect(summary).toMatchObject({ outcome: 'served', exit_code: 0, revalidated: false });
      expect(stderr.chunks.join('')).toMatch(/revalidate_failed/);
      expect([...stdout.chunks, ...stderr.chunks].join('')).not.toContain(wrong);
    } finally {
      await redis.close();
      await revalidate.close();
    }
  }, 120_000);
});
