// Row D14b-5: the `@vercel/blob` adapter over a mocked SDK (AC-PUB-24, AC-PUB-26, backlog 265 e). The real SDK cannot be called in this row: every behaviour here is a table
// against the mocked functions, and real SDK/API behaviour stays unproven until staging.
import { beforeEach, describe, expect, test, vi } from 'vitest';

const sdk = vi.hoisted(() => ({
  put: vi.fn(),
  del: vi.fn(),
  list: vi.fn(),
  head: vi.fn(),
}));

vi.mock('@vercel/blob', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@vercel/blob')>();
  return { ...actual, put: sdk.put, del: sdk.del, list: sdk.list, head: sdk.head };
});

import {
  BlobAccessError,
  BlobContentTypeNotAllowedError,
  BlobFileTooLargeError,
  BlobNotFoundError,
  BlobPathnameMismatchError,
  BlobPreconditionFailedError,
  BlobRequestAbortedError,
  BlobServiceNotAvailable,
  BlobServiceRateLimited,
  BlobStoreNotFoundError,
  BlobStoreSuspendedError,
  BlobUnknownError,
} from '@vercel/blob';
import { assetUrlSchema } from '../../../lib/data/schema.ts';
import { BlobPortError, PUT_OPTIONS } from '../ports.ts';
import {
  blobPublicOriginFromToken,
  blobStoreIdFromToken,
  blobUrlOf,
  classifyBlobError,
  createBlobAdapter,
  SDK_RETRIES_ENV,
  type BlobAdapterOptions,
} from './blob.ts';

const TOKEN = 'vercel_blob_rw_TESTSTORE0123456789_SUPERSECRETTOKEN987654321';
const ORIGIN = 'https://teststore0123456789.public.blob.vercel-storage.com';
const HASH = 'a'.repeat(64);
const CORE_PATH = `s/v1/core/${HASH}.json.gz`;
const BYTES = new Uint8Array([31, 139, 8, 0, 1, 2, 3]);

beforeEach(() => {
  sdk.put.mockReset();
  sdk.del.mockReset();
  sdk.list.mockReset();
  sdk.head.mockReset();
});

function adapter(options: Partial<BlobAdapterOptions> = {}) {
  return createBlobAdapter({ token: TOKEN, ...options });
}

function sdkError(error: Error, message?: string): Error {
  if (message !== undefined) error.message = message;
  return error;
}

describe('AC-PUB-24: the put options are exactly the design\'s and no multipart', () => {
  test('put sends public, no random suffix, no overwrite, application/gzip, one year cache, token, and nothing else', async () => {
    sdk.put.mockResolvedValue({ url: `${ORIGIN}/${CORE_PATH}`, pathname: CORE_PATH });
    const result = await adapter().put(CORE_PATH, BYTES, PUT_OPTIONS);
    expect(result).toEqual({ status: 'created', url: `${ORIGIN}/${CORE_PATH}` });
    expect(sdk.put).toHaveBeenCalledTimes(1);
    const [pathArg, bodyArg, optionsArg] = sdk.put.mock.calls[0] as [string, Buffer, Record<string, unknown>];
    expect(pathArg).toBe(CORE_PATH);
    expect(Buffer.from(bodyArg)).toEqual(Buffer.from(BYTES));
    expect(optionsArg).toEqual({
      access: 'public',
      addRandomSuffix: false,
      allowOverwrite: false,
      contentType: 'application/gzip',
      cacheControlMaxAge: 31_536_000,
      token: TOKEN,
    });
    expect(Object.keys(optionsArg).sort()).toEqual(['access', 'addRandomSuffix', 'allowOverwrite', 'cacheControlMaxAge', 'contentType', 'token']);
    expect('multipart' in optionsArg).toBe(false);
    expect(sdk.put.mock.calls[0]?.[2]).not.toHaveProperty('multipart');
  });

  test('the options passed from PUT_OPTIONS are forwarded exactly (no defaults from the SDK)', async () => {
    sdk.put.mockResolvedValue({ url: `${ORIGIN}/${CORE_PATH}` });
    await adapter().put(CORE_PATH, BYTES, { ...PUT_OPTIONS });
    expect(sdk.put.mock.calls[0]?.[2]).toMatchObject(PUT_OPTIONS);
  });

  test('blobUrlOf derives the same public origin the SDK uses from the token store id', () => {
    expect(blobStoreIdFromToken(TOKEN)).toBe('TESTSTORE0123456789');
    expect(blobPublicOriginFromToken(TOKEN)).toBe(ORIGIN);
    expect(blobUrlOf(TOKEN)(CORE_PATH)).toBe(`${ORIGIN}/${CORE_PATH}`);
    for (const bad of ['', 'not-a-token', 'vercel_blob_rw__secret', 'vercel_blob_test']) {
      let message = '';
      try {
        blobStoreIdFromToken(bad);
      } catch (error) {
        message = error instanceof Error ? error.message : String(error);
      }
      expect(message).toMatch(/malformed/);
      expect(message).not.toContain('secret');
    }
  });

  test.each([
    ['lowercase store id', 'vercel_blob_rw_teststore0123456789_secret0123456789', 'https://teststore0123456789.public.blob.vercel-storage.com'],
    ['mixed-case store id', 'vercel_blob_rw_TeStStOrE0123456789_secret0123456789', 'https://teststore0123456789.public.blob.vercel-storage.com'],
    ['upper-case store id', 'vercel_blob_rw_TESTSTORE0123456789_SECRET0123456789', 'https://teststore0123456789.public.blob.vercel-storage.com'],
    ['mixed-case letters and digits', 'vercel_blob_rw_RealStoreAbC123_secret', 'https://realstoreabc123.public.blob.vercel-storage.com'],
  ])('row PUB-FIX1: %s derives the lowercase canonical origin', (_name, token, origin) => {
    const derived = blobPublicOriginFromToken(token);
    expect(derived).toBe(origin);
    expect(derived).toBe(new URL(derived).origin);
    expect(derived).toBe(derived.toLowerCase());
  });

  test.each([
    ['lowercase store id', 'vercel_blob_rw_teststore0123456789_secret0123456789', 'https://teststore0123456789.public.blob.vercel-storage.com'],
    ['mixed-case store id', 'vercel_blob_rw_TeStStOrE0123456789_secret0123456789', 'https://teststore0123456789.public.blob.vercel-storage.com'],
    ['upper-case store id', 'vercel_blob_rw_TESTSTORE0123456789_SECRET0123456789', 'https://teststore0123456789.public.blob.vercel-storage.com'],
    ['mixed-case letters and digits', 'vercel_blob_rw_RealStoreAbC123_secret', 'https://realstoreabc123.public.blob.vercel-storage.com'],
  ])('row PUB-FIX1: %s blobUrlOf passes the C1 canonical URL rule', (_name, token, origin) => {
    const url = blobUrlOf(token)(CORE_PATH);
    expect(url).toBe(`${origin}/${CORE_PATH}`);
    expect(assetUrlSchema.safeParse(url).success).toBe(true);
    expect(new URL(url).href).toBe(url);
  });
});

describe('SDK error mapping (never exists from an unrecognised error)', () => {
  const cases: { readonly name: string; readonly error: () => Error; readonly kind: 'quota' | 'transient' | 'refused' }[] = [
    { name: 'BlobStoreSuspendedError (store over the limit)', error: () => new BlobStoreSuspendedError(), kind: 'quota' },
    { name: 'BlobServiceNotAvailable', error: () => new BlobServiceNotAvailable(), kind: 'transient' },
    { name: 'BlobServiceRateLimited', error: () => new BlobServiceRateLimited(30), kind: 'transient' },
    { name: 'BlobRequestAbortedError', error: () => new BlobRequestAbortedError(), kind: 'transient' },
    { name: 'network TypeError', error: () => new TypeError('fetch failed'), kind: 'transient' },
    { name: 'BlobUnknownError', error: () => new BlobUnknownError(), kind: 'refused' },
    { name: 'BlobAccessError', error: () => new BlobAccessError(), kind: 'refused' },
    { name: 'BlobContentTypeNotAllowedError', error: () => new BlobContentTypeNotAllowedError('text/plain'), kind: 'refused' },
    { name: 'BlobFileTooLargeError', error: () => new BlobFileTooLargeError('too big'), kind: 'refused' },
    { name: 'BlobPathnameMismatchError', error: () => new BlobPathnameMismatchError('x'), kind: 'refused' },
    { name: 'BlobStoreNotFoundError', error: () => new BlobStoreNotFoundError(), kind: 'refused' },
    { name: 'BlobPreconditionFailedError', error: () => new BlobPreconditionFailedError(), kind: 'refused' },
    { name: 'BlobNotFoundError', error: () => new BlobNotFoundError(), kind: 'refused' },
    { name: 'a plain Error', error: () => new Error('boom'), kind: 'refused' },
  ];

  test.each(cases)('put with $name -> $kind', async ({ error, kind }) => {
    sdk.put.mockRejectedValue(error());
    await expect(adapter().put('plain/file.json', BYTES, PUT_OPTIONS)).rejects.toMatchObject({ name: 'BlobPortError', kind });
    expect(sdk.head).not.toHaveBeenCalled();
    expect(classifyBlobError(error())).toBe(kind);
  });

  test.each(cases)('del with $name -> $kind', async ({ error, kind }) => {
    sdk.del.mockRejectedValue(error());
    await expect(adapter().del(['plain/file.json'])).rejects.toMatchObject({ name: 'BlobPortError', kind });
  });

  test.each(cases)('list with $name -> $kind', async ({ error, kind }) => {
    sdk.list.mockRejectedValue(error());
    await expect(adapter().list('s/v1/', null)).rejects.toMatchObject({ name: 'BlobPortError', kind });
  });

  test('a thrown non-Error value is refused, never exists', async () => {
    sdk.put.mockRejectedValue('a string');
    await expect(adapter().put('plain/file.json', BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'refused' });
  });
});

describe('backlog 271 a: overlapping calls keep every attempt at zero SDK retries', () => {
  test('two overlapping puts: the first ending while the second is in flight does not clear the variable; both SDK attempts read 0, and it stays 0 after both settle', async () => {
    process.env[SDK_RETRIES_ENV] = '9'; // a caller's value is overridden once at construction and left set for the process
    const seen: (string | undefined)[] = [];
    const releases: (() => void)[] = [];
    sdk.put.mockImplementation((path: string) => {
      seen.push(process.env[SDK_RETRIES_ENV]);
      return new Promise((resolve) => {
        releases.push(() => resolve({ url: `${ORIGIN}/${path}`, pathname: path }));
      });
    });
    const blob = adapter();
    const otherPath = `s/v1/core/${'c'.repeat(64)}.json.gz`;
    const first = blob.put(CORE_PATH, BYTES, PUT_OPTIONS);
    const second = blob.put(otherPath, BYTES, PUT_OPTIONS);
    expect(seen).toEqual(['0', '0']);

    releases[0]?.();
    await expect(first).resolves.toEqual({ status: 'created', url: `${ORIGIN}/${CORE_PATH}` });
    // While the second call is still in flight: the old per-call restore deleted the variable here, so its next SDK request would use the default 10 retries.
    expect(process.env[SDK_RETRIES_ENV]).toBe('0');
    expect(seen).toEqual(['0', '0']);

    releases[1]?.();
    await expect(second).resolves.toEqual({ status: 'created', url: `${ORIGIN}/${otherPath}` });
    expect(seen).toEqual(['0', '0']);
    expect(process.env[SDK_RETRIES_ENV]).toBe('0');
  });
});

describe('backlog 265 e: a refused put of a content-addressed path is confirmed with head (expected size only)', () => {
  test('refused put + head of the expected size -> BlobPortError exists; head is recorded before and finished after', async () => {
    const order: string[] = [];
    const recorder = {
      async begin(path: string): Promise<number> {
        order.push(`begin:${path}`);
        return 41;
      },
      async end(id: number, outcome: 'ok' | 'failed'): Promise<void> {
        order.push(`end:${id}:${outcome}`);
      },
    };
    sdk.put.mockRejectedValue(new BlobUnknownError());
    sdk.head.mockImplementation(async (path: string) => {
      order.push(`head:${path}`);
      return { pathname: path, size: BYTES.byteLength };
    });
    await expect(adapter({ recordHead: recorder }).put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'exists' });
    expect(sdk.head).toHaveBeenCalledTimes(1);
    expect(sdk.head).toHaveBeenCalledWith(CORE_PATH, { token: TOKEN });
    expect(order).toEqual([`begin:${CORE_PATH}`, `head:${CORE_PATH}`, 'end:41:ok']);
  });

  test('refused put + head of a different size -> refused, never exists', async () => {
    sdk.put.mockRejectedValue(new Error('refused by the service'));
    sdk.head.mockResolvedValue({ size: BYTES.byteLength + 1 });
    await expect(adapter().put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'refused' });
    expect(sdk.head).toHaveBeenCalledTimes(1);
  });

  test('refused put + head says missing -> refused; the head row is finished failed', async () => {
    const finish: [number, string][] = [];
    const recorder = {
      async begin(): Promise<number> {
        return 9;
      },
      async end(id: number, outcome: 'ok' | 'failed'): Promise<void> {
        finish.push([id, outcome]);
      },
    };
    sdk.put.mockRejectedValue(new Error('refused'));
    sdk.head.mockRejectedValue(new BlobNotFoundError());
    await expect(adapter({ recordHead: recorder }).put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'refused' });
    expect(finish).toEqual([[9, 'failed']]);
  });

  test('refused put + head quota -> quota; head transient -> transient', async () => {
    sdk.put.mockRejectedValue(new Error('refused'));
    sdk.head.mockRejectedValueOnce(new BlobStoreSuspendedError());
    await expect(adapter().put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'quota' });
    sdk.head.mockRejectedValueOnce(new BlobServiceNotAvailable());
    await expect(adapter().put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'transient' });
  });

  test('a quota or transient put error is never confirmed with head (quota stops every Blob call)', async () => {
    sdk.put.mockRejectedValueOnce(new BlobStoreSuspendedError());
    await expect(adapter().put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'quota' });
    sdk.put.mockRejectedValueOnce(new BlobServiceNotAvailable());
    await expect(adapter().put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'transient' });
    expect(sdk.head).not.toHaveBeenCalled();
  });

  test('a refused put of a non-content-addressed path never calls head', async () => {
    sdk.put.mockRejectedValue(new BlobUnknownError());
    await expect(adapter().put('g1/manifest.candidate.json', BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'refused' });
    expect(sdk.head).not.toHaveBeenCalled();
  });

  test('the optional exists seam answers true/false from one head', async () => {
    sdk.head.mockResolvedValueOnce({ size: 3 });
    await expect(adapter().exists(CORE_PATH)).resolves.toBe(true);
    sdk.head.mockRejectedValueOnce(new BlobNotFoundError());
    await expect(adapter().exists(CORE_PATH)).resolves.toBe(false);
    sdk.head.mockRejectedValueOnce(new BlobStoreSuspendedError());
    await expect(adapter().exists(CORE_PATH)).rejects.toMatchObject({ kind: 'quota' });
  });
});

describe('del and list', () => {
  test('del batches in calls of at most 100 URLs', async () => {
    sdk.del.mockResolvedValue(undefined);
    const paths = Array.from({ length: 250 }, (_, index) => `s/v1/pack/${String(index).padStart(64, '0')}.json.gz`);
    await adapter().del(paths);
    expect(sdk.del).toHaveBeenCalledTimes(3);
    expect((sdk.del.mock.calls[0]?.[0] as string[]).length).toBe(100);
    expect((sdk.del.mock.calls[1]?.[0] as string[]).length).toBe(100);
    expect((sdk.del.mock.calls[2]?.[0] as string[]).length).toBe(50);
    expect(sdk.del.mock.calls.every((call) => call[1] !== null && typeof call[1] === 'object')).toBe(true);
    expect((sdk.del.mock.calls[0]?.[1] as Record<string, unknown>).token).toBe(TOKEN);
  });

  test('del with no paths makes no SDK call', async () => {
    await adapter().del([]);
    expect(sdk.del).not.toHaveBeenCalled();
  });

  test('list sends the prefix and cursor, omits cursor when null, and maps paths, sizes and the next cursor', async () => {
    sdk.list.mockResolvedValueOnce({
      hasMore: true,
      cursor: 'next-page',
      blobs: [
        { pathname: 's/v1/core/one.json.gz', size: 10 },
        { pathname: 's/v1/pack/two.json.gz', size: 20 },
      ],
    });
    const first = await adapter().list('s/v1/', null);
    expect(sdk.list).toHaveBeenCalledWith({ prefix: 's/v1/', token: TOKEN });
    expect(first).toEqual({ paths: ['s/v1/core/one.json.gz', 's/v1/pack/two.json.gz'], sizes: { 's/v1/core/one.json.gz': 10, 's/v1/pack/two.json.gz': 20 }, cursor: 'next-page' });

    sdk.list.mockResolvedValueOnce({ hasMore: false, cursor: null, blobs: [] });
    const second = await adapter().list('s/v1/', 'next-page');
    expect(sdk.list).toHaveBeenLastCalledWith({ prefix: 's/v1/', cursor: 'next-page', token: TOKEN });
    expect(second).toEqual({ paths: [], sizes: {}, cursor: null });
  });

  test('list with hasMore and no cursor is refused', async () => {
    sdk.list.mockResolvedValue({ hasMore: true, cursor: null, blobs: [] });
    await expect(adapter().list('s/v1/', null)).rejects.toMatchObject({ kind: 'refused' });
  });
});

describe('D14b-5-1 (backlog 269 a, 271 a): the SDK never retries inside itself; every attempt reaches the publisher', () => {
  test('construction sets VERCEL_BLOB_RETRIES=0 once; every SDK call sees 0 and it stays 0 for the process (no per-call restore)', async () => {
    const seen: (string | undefined)[] = [];
    const record = async (value: unknown): Promise<never> => {
      seen.push(process.env.VERCEL_BLOB_RETRIES);
      if (value instanceof Error) throw value;
      return value as never;
    };
    sdk.put.mockImplementation(async () => {
      seen.push(process.env.VERCEL_BLOB_RETRIES);
      return { url: `${ORIGIN}/${CORE_PATH}` };
    });
    sdk.del.mockImplementation(async () => record(undefined));
    sdk.list.mockImplementation(async () => record({ blobs: [], hasMore: false }));
    sdk.head.mockImplementation(async () => record({ size: 3 }));
    const previous = process.env.VERCEL_BLOB_RETRIES;
    process.env.VERCEL_BLOB_RETRIES = '7'; // a caller's value is overridden once, at construction, and left set
    try {
      const blob = adapter();
      expect(process.env.VERCEL_BLOB_RETRIES).toBe('0');
      await blob.put(CORE_PATH, BYTES, PUT_OPTIONS);
      expect(seen.at(-1)).toBe('0');
      expect(process.env.VERCEL_BLOB_RETRIES).toBe('0');
      await blob.del(['x']);
      expect(seen.at(-1)).toBe('0');
      expect(process.env.VERCEL_BLOB_RETRIES).toBe('0');
      await blob.list('s/v1/', null);
      expect(seen.at(-1)).toBe('0');
      expect(process.env.VERCEL_BLOB_RETRIES).toBe('0');
      await blob.exists(CORE_PATH);
      expect(seen.at(-1)).toBe('0');
      expect(process.env.VERCEL_BLOB_RETRIES).toBe('0');

      sdk.put.mockRejectedValueOnce(new BlobServiceNotAvailable());
      await expect(blob.put(CORE_PATH, BYTES, PUT_OPTIONS)).rejects.toMatchObject({ kind: 'transient' });
      expect(process.env.VERCEL_BLOB_RETRIES).toBe('0');
    } finally {
      if (previous === undefined) delete process.env.VERCEL_BLOB_RETRIES;
      else process.env.VERCEL_BLOB_RETRIES = previous;
    }
    expect(seen.length).toBe(4);
    expect(seen.every((value) => value === '0')).toBe(true);
  });
});

describe('AC-PUB-26: no adapter message carries the token', () => {
  test('every thrown message from every SDK failure path has no token, URL credentials or raw SDK text', async () => {
    const failures = [
      () => sdkError(new BlobStoreSuspendedError(), `suspended ${TOKEN}`),
      () => sdkError(new BlobServiceNotAvailable(), `unavailable ${TOKEN}`),
      () => sdkError(new BlobServiceRateLimited(1), `limited ${TOKEN}`),
      () => sdkError(new BlobRequestAbortedError(), `aborted ${TOKEN}`),
      () => sdkError(new TypeError('fetch failed'), `network ${TOKEN}`),
      () => sdkError(new BlobUnknownError(), `unknown ${TOKEN}`),
      () => sdkError(new Error(`raw error ${TOKEN}`), `raw ${TOKEN}`),
    ];
    const messages: string[] = [];
    for (const failure of failures) {
      sdk.put.mockRejectedValueOnce(failure());
      sdk.del.mockRejectedValueOnce(failure());
      sdk.list.mockRejectedValueOnce(failure());
      sdk.head.mockRejectedValueOnce(failure());
      const blob = adapter();
      for (const call of [
        () => blob.put('plain/file.json', BYTES, PUT_OPTIONS),
        () => blob.put(CORE_PATH, BYTES, PUT_OPTIONS),
        () => blob.del(['x']),
        () => blob.list('s/v1/', null),
        () => blob.exists(CORE_PATH),
      ]) {
        try {
          await call();
        } catch (error) {
          expect(error).toBeInstanceOf(Error);
          const thrown = error as Error;
          messages.push(`${thrown.name}: ${thrown.message}\n${thrown.stack ?? ''}\n${JSON.stringify(thrown)}`);
        }
      }
    }
    expect(messages.length).toBeGreaterThan(10);
    for (const message of messages) {
      expect(message).not.toContain(TOKEN);
      expect(message).not.toContain('SUPERSECRETTOKEN');
      expect(message).not.toContain('raw error');
      expect(message).not.toContain('user:pw');
      expect(message).not.toContain('https://');
    }
  });

  test('BlobPortError produced by the adapter is only the fixed message for its kind', async () => {
    sdk.put.mockRejectedValue(new Error(`secret ${TOKEN}`));
    await expect(adapter().put('plain/file.json', BYTES, PUT_OPTIONS)).rejects.toThrow(new BlobPortError('refused', 'blob put refused'));
  });
});
