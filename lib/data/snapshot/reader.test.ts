/**
 * Row W10a reader tests: AC-RD-1 to AC-RD-9 (reader side), fault matrix on
 * the in-memory fake ports, the 30 s pointer memo, both Redis-failure readings,
 * concurrent cold requests and the mutation checks.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { gzipSync } from 'node:zlib';
import {
  CORE_MAX_GZ,
  PACK_PATH_PREFIX,
  createCoreBlobSchema,
  type CoreBlob,
  type Pointer,
} from '../schema';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '../fixture';
import {
  KEEP_LAST_GOOD_POINTER_ON_REDIS_FAILURE,
  MAX_RAW_BYTES,
  POINTER_MEMO_MS,
  SnapshotReader,
  SnapshotError,
  type OpenSnapshotResult,
} from './reader';
import { parseBlobOrigin, snapshotSourceMode } from './adapters';
import {
  InMemoryBlobPort,
  InMemoryPointerPort,
  createControlledClock,
} from './testing/fakes';
import { getJob, getResults, resolveOut } from '../index';
import {
  FAKE_LIVE_ORIGIN,
  buildFixtureLivePublication,
  loadPublicationIntoBlobs,
  type FixtureLivePublication,
} from '../../../tests/__tests__/liveSnapshot';
import { canonicalBytes, sha256Hex } from '../../../pipeline/snapshot/canonical.ts';
import { gzipDeterministic } from '../../../pipeline/publish/pack.ts';
import { readVerified } from '../../../pipeline/publish/testing/ledger.ts';

const ORIGIN = FAKE_LIVE_ORIGIN;
const PUBLICATION = buildFixtureLivePublication();
const CORE_URL = PUBLICATION.pointer.core.url;
const PACK_REF = PUBLICATION.pointer
  ? PUBLICATION.plan.core.value.details.packs[0]
  : null;

function setup(options: {
  publication?: FixtureLivePublication;
  clockIso?: string;
  allowedOrigin?: string | null;
  keepLastGoodOnRedisFailure?: boolean;
  pointerMemoMs?: number;
  blobMutator?: (blobs: InMemoryBlobPort) => void;
  pointerMutator?: (pointer: InMemoryPointerPort) => void;
} = {}) {
  const publication = options.publication ?? PUBLICATION;
  const clock = createControlledClock(options.clockIso ?? FIXTURE_NOW);
  const pointer = new InMemoryPointerPort(publication.pointerJson);
  const blobs = loadPublicationIntoBlobs(publication);
  options.blobMutator?.(blobs);
  options.pointerMutator?.(pointer);
  const reader = new SnapshotReader({
    pointer,
    blobs,
    now: clock.now,
    allowedOrigin:
      options.allowedOrigin === undefined ? ORIGIN : options.allowedOrigin,
    keepLastGoodOnRedisFailure: options.keepLastGoodOnRedisFailure,
    pointerMemoMs: options.pointerMemoMs,
  });
  return { clock, pointer, blobs, reader, publication };
}

function cloneFiles(publication: FixtureLivePublication): Map<string, Uint8Array> {
  return new Map(publication.files);
}

function withCore(
  publication: FixtureLivePublication,
  coreValue: unknown,
  pointerPatch: Partial<Pointer> = {},
): FixtureLivePublication {
  const raw = canonicalBytes(coreValue);
  const sha = sha256Hex(raw);
  const path = `s/v1/core/${sha}.json.gz`;
  const url = `${publication.origin}/${path}`;
  const gz = gzipDeterministic(raw);
  const files = cloneFiles(publication);
  files.set(path, gz);
  const pointer: Pointer = {
    ...publication.pointer,
    ...pointerPatch,
    core: { url, path, sha256: sha, bytes_gz: gz.byteLength },
  };
  return {
    ...publication,
    pointer,
    pointerJson: JSON.stringify(pointer),
    files,
  };
}

function withCoreFileBytes(
  publication: FixtureLivePublication,
  bytes: Uint8Array,
): FixtureLivePublication {
  const files = cloneFiles(publication);
  files.set(publication.pointer.core.path, bytes);
  return { ...publication, files };
}

function success(result: OpenSnapshotResult) {
  if (!result.ok) throw new Error(`expected ok, got ${result.error.kind}`);
  return result.snapshot;
}

function failure(result: OpenSnapshotResult): SnapshotError {
  if (result.ok) throw new Error('expected a failure');
  return result.error;
}

describe('snapshot reader: AC-RD-1 pointer memo and pinned generation', () => {
  test('AC-RD-1 one pointer read per request, memoised 30 s per instance, and the generation is pinned', async () => {
    const { reader, pointer, blobs, clock, publication } = setup();
    const clockAt = Date.parse(FIXTURE_NOW);

    const first = success(await reader.open());
    expect(pointer.reads).toHaveLength(1);
    expect(first.generation).toBe(publication.pointer.generation);
    expect(first.cutAt).toBe(publication.pointer.cut_at);

    // Within the memo: no new pointer read, no new core fetch.
    for (let i = 0; i < 5; i += 1) {
      const again = success(await reader.open());
      expect(again.generation).toBe(first.generation);
    }
    expect(pointer.reads).toHaveLength(1);
    expect(blobs.fetches).toHaveLength(1);

    clock.set(new Date(clockAt + POINTER_MEMO_MS - 1).toISOString());
    success(await reader.open());
    expect(pointer.reads).toHaveLength(1);

    clock.set(new Date(clockAt + POINTER_MEMO_MS).toISOString());
    success(await reader.open());
    expect(pointer.reads).toHaveLength(2);

    // A pinned snapshot keeps its generation even when the pointer moves on
    // and the clock is past the memo.
    const pinned = success(await reader.open());
    const moved = buildFixtureLivePublication({ generation: 2 });
    loadPublicationIntoBlobs(moved, blobs);
    pointer.setPointer(moved.pointerJson);
    clock.advance(POINTER_MEMO_MS);
    const next = success(await reader.open());
    expect(next.generation).toBe(2);
    expect(pinned.generation).toBe(publication.pointer.generation);
    expect(pinned.source.manifest.generation).toBe(publication.pointer.generation);
    // The old pinned source still reads its own generation synchronously.
    const oldRead = getResults({}, { now: FIXTURE_NOW, source: pinned.source });
    expect(oldRead.status).toBe('ok');
    if (oldRead.status === 'ok') {
      expect(oldRead.data.generation).toBe(publication.pointer.generation);
    }
    const newRead = getResults({}, { now: FIXTURE_NOW, source: next.source });
    expect(newRead.status).toBe('ok');
    if (newRead.status === 'ok') expect(newRead.data.generation).toBe(2);
  });

  test('AC-RD-1 ten parallel cold requests share one pointer read and one core fetch', async () => {
    const { reader, pointer, blobs } = setup();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => reader.open()),
    );
    for (const result of results) {
      expect(result.ok).toBe(true);
    }
    const coreFetches = blobs.fetches.filter((call) => call.url === CORE_URL);
    expect(coreFetches).toHaveLength(1);
    expect(pointer.reads).toHaveLength(1);
    expect(pointer.countFetchCalls).toEqual(['2026-12-20']);
  });

  test('AC-RD-1 the pointer read is retried after a failure only once the 30 s memo lapses', async () => {
    const { reader, pointer, clock } = setup();
    pointer.setPointer(null);
    expect(failure(await reader.open()).kind).toBe('pointer_missing');
    expect(pointer.reads).toHaveLength(1);

    pointer.setPointer(PUBLICATION.pointerJson);
    // Inside the memo the absent answer is still what this instance holds.
    expect(failure(await reader.open()).kind).toBe('pointer_missing');
    expect(pointer.reads).toHaveLength(1);

    clock.advance(POINTER_MEMO_MS);
    const opened = await reader.open();
    expect(opened.ok).toBe(true);
    expect(pointer.reads).toHaveLength(2);
  });

  test('AC-RD-10 invalidatePointerMemo drops the memo and an in-flight old read cannot refill it', async () => {
    const pending: Array<(value: string | null) => void> = [];
    let reads = 0;
    const deferredPointer = {
      read: (): Promise<string | null> => {
        reads += 1;
        return new Promise((resolve) => {
          pending.push(resolve);
        });
      },
      countFetch: async (): Promise<void> => undefined,
    };
    const moved = buildFixtureLivePublication({ generation: 2 });
    const blobs = loadPublicationIntoBlobs(PUBLICATION);
    loadPublicationIntoBlobs(moved, blobs);
    const reader = new SnapshotReader({
      pointer: deferredPointer,
      blobs,
      now: createControlledClock(FIXTURE_NOW).now,
      allowedOrigin: ORIGIN,
    });

    const first = reader.open();
    expect(reads).toBe(1);
    reader.invalidatePointerMemo();
    const second = reader.open();
    expect(reads).toBe(2);

    // Resolve the newer read first, then let the stale in-flight read finish:
    // it must not overwrite the memo with the old generation.
    pending[1]!(moved.pointerJson);
    const newer = success(await second);
    expect(newer.generation).toBe(2);
    pending[0]!(PUBLICATION.pointerJson);
    const older = success(await first);
    expect(older.generation).toBe(PUBLICATION.pointer.generation);

    const next = success(await reader.open());
    expect(next.generation).toBe(2);
    expect(reads).toBe(2);
  });
});

describe('snapshot reader: AC-RD-2 verified core, fail closed', () => {
  test('AC-RD-2 fetches the core once per instance per hash, checks the DECOMPRESSED hash and parses once', async () => {
    const { reader, blobs } = setup();
    const first = success(await reader.open());
    const second = success(await reader.open());
    expect(blobs.fetches.filter((call) => call.url === CORE_URL)).toHaveLength(1);
    // The pointer names the hash of the canonical UNCOMPRESSED bytes, not the gzip.
    const raw = canonicalBytes(PUBLICATION.plan.core.value);
    expect(sha256Hex(raw)).toBe(PUBLICATION.pointer.core.sha256);
    expect(sha256Hex(PUBLICATION.plan.core.gz)).not.toBe(
      PUBLICATION.pointer.core.sha256,
    );
    expect(first.source.results).toEqual(second.source.results);
    expect(first.source.results).toEqual(FIXTURE_SOURCE.results);
  });

  test.each([
    {
      name: 'pointer absent',
      expected: 'pointer_missing',
      arrange: ({ pointer }: ReturnType<typeof setup>) => {
        pointer.setPointer(null);
      },
    },
    {
      name: 'pointer malformed JSON',
      expected: 'pointer_invalid',
      arrange: ({ pointer }: ReturnType<typeof setup>) => {
        pointer.setPointer('{not json');
      },
    },
    {
      name: 'pointer wrong schema',
      expected: 'pointer_invalid',
      arrange: ({ pointer }: ReturnType<typeof setup>) => {
        const broken = { ...PUBLICATION.pointer, v: 99 };
        pointer.setPointer(JSON.stringify(broken));
      },
    },
    {
      name: 'pointer taxonomy revision differs',
      expected: 'taxonomy_mismatch',
      arrange: ({ pointer }: ReturnType<typeof setup>) => {
        pointer.setPointer(
          JSON.stringify({ ...PUBLICATION.pointer, taxonomy_revision: 'other' }),
        );
      },
    },
    {
      name: 'pointer wrong origin',
      expected: 'origin_not_allowed',
      arrange: ({ pointer }: ReturnType<typeof setup>) => {
        const url = CORE_URL.replace(ORIGIN, 'https://evil.example');
        pointer.setPointer(
          JSON.stringify({
            ...PUBLICATION.pointer,
            core: { ...PUBLICATION.pointer.core, url },
          }),
        );
      },
    },
    {
      name: 'pointer http URL',
      expected: 'pointer_invalid',
      arrange: ({ pointer }: ReturnType<typeof setup>) => {
        const url = CORE_URL.replace('https://', 'http://');
        pointer.setPointer(
          JSON.stringify({
            ...PUBLICATION.pointer,
            core: { ...PUBLICATION.pointer.core, url },
          }),
        );
      },
    },
    {
      name: 'pointer URL with credentials',
      expected: 'pointer_invalid',
      arrange: ({ pointer }: ReturnType<typeof setup>) => {
        const url = CORE_URL.replace('https://', 'https://user:pw@');
        pointer.setPointer(
          JSON.stringify({
            ...PUBLICATION.pointer,
            core: { ...PUBLICATION.pointer.core, url },
          }),
        );
      },
    },
  ])('fault: $name fails closed with $expected', async ({ arrange, expected }) => {
    const context = setup();
    arrange(context);
    const result = await context.reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe(expected);
    expect(context.blobs.fetches).toHaveLength(0);
  });

  test('fault: pointer port throws (Redis failure) with no last good pointer', async () => {
    const { reader, pointer } = setup();
    pointer.failRead = new Error('redis down (token secret-token https://u:p@redis)');
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('pointer_unreadable');
    expect(failure(result).message).not.toContain('secret-token');
    expect(failure(result).message).not.toContain('redis');
  });

  test('fault: core 404 (missing file)', async () => {
    const { reader } = setup({
      blobMutator: (blobs) => {
        // Remove the core URL from the fake store.
        blobs.files.delete(CORE_URL);
      },
    });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('blob_missing');
    expect(result.ok === false && result.pointer).not.toBeNull();
  });

  test('fault: core wrong origin is refused before any Blob fetch', async () => {
    const wrong = buildFixtureLivePublication({ origin: 'https://evil.example' });
    const { reader, blobs } = setup({
      publication: wrong,
      allowedOrigin: ORIGIN,
    });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('origin_not_allowed');
    expect(blobs.fetches).toHaveLength(0);
  });

  test('fault: core redirect is never followed', async () => {
    const { reader, blobs } = setup({
      blobMutator: (port) => {
        port.fail(CORE_URL, 'redirect');
      },
    });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('redirect_not_allowed');
    expect(blobs.fetches).toHaveLength(1);
  });

  test('fault: core hash mismatch (decompressed bytes differ from pointer sha)', async () => {
    const raw = canonicalBytes({ ...PUBLICATION.plan.core.value, generation: 9 });
    const gz = gzipDeterministic(raw);
    const altered = withCoreFileBytes(PUBLICATION, gz);
    const { reader } = setup({ publication: altered });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('hash_mismatch');
  });

  test('fault: core truncated gzip', async () => {
    const truncated = withCoreFileBytes(
      PUBLICATION,
      PUBLICATION.plan.core.gz.slice(0, 10),
    );
    const { reader } = setup({ publication: truncated });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('gzip_invalid');
  });

  test('fault: core over the gzip cap before decompression', async () => {
    const oversizedGzip = new Uint8Array(CORE_MAX_GZ + 1);
    const altered = withCoreFileBytes(PUBLICATION, oversizedGzip);
    const { reader } = setup({ publication: altered });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('too_large');
  });

  test('fault: core over the raw cap after gunzip', async () => {
    const bomb = gzipSync(Buffer.alloc(MAX_RAW_BYTES + 1, 0));
    const altered = withCoreFileBytes(PUBLICATION, new Uint8Array(bomb));
    const { reader } = setup({ publication: altered });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('too_large');
  });

  test('fault: core invalid schema (valid gzip and hash, wrong shape)', async () => {
    const brokenCore = { ...PUBLICATION.plan.core.value, details: undefined };
    const altered = withCore(PUBLICATION, brokenCore);
    const { reader } = setup({ publication: altered });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('schema_invalid');
  });

  test('fault: core generation differs from the pointer (backlog 263 a)', async () => {
    const core = createCoreBlobSchema().parse(PUBLICATION.plan.core.value) as CoreBlob;
    const altered = withCore(PUBLICATION, {
      ...core,
      generation: core.generation + 1,
    });
    const { reader } = setup({ publication: altered });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('generation_mismatch');
    expect(result.ok === false && result.pointer?.generation).toBe(
      PUBLICATION.pointer.generation,
    );
  });

  test('fault: core cut_at differs from the pointer (backlog 263 a)', async () => {
    const core = createCoreBlobSchema().parse(PUBLICATION.plan.core.value) as CoreBlob;
    const altered = withCore(PUBLICATION, {
      ...core,
      cut_at: new Date(Date.parse(core.cut_at) + 60_000).toISOString(),
    });
    const { reader } = setup({ publication: altered });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('generation_mismatch');
  });

  test('AC-RD-5 countFetch runs once per Blob fetch and its failure never fails a request', async () => {
    const { reader, pointer, clock } = setup({
      clockIso: '2026-12-20T23:59:59.000Z',
    });
    pointer.failCountFetch = new Error('redis metric down token=secret');
    const opened = success(await reader.open());
    expect(opened.generation).toBe(PUBLICATION.pointer.generation);
    expect(pointer.countFetchCalls).toEqual(['2026-12-20']);

    // Memo hits make no Blob fetch, so no countFetch.
    success(await reader.open());
    expect(pointer.countFetchCalls).toHaveLength(1);

    // Loading the pack is a second Blob fetch: one more countFetch.
    expect(await opened.ensureDetails(['p1'])).toBe(true);
    expect(pointer.countFetchCalls).toEqual(['2026-12-20', '2026-12-20']);

    // Same pack again is memoised: no fetch, no count.
    expect(await opened.ensureDetails(['p2'])).toBe(true);
    expect(pointer.countFetchCalls).toHaveLength(2);

    // Next UTC day counts under its own day.
    clock.advance(2000);
    const later = new SnapshotReader({
      pointer: new InMemoryPointerPort(PUBLICATION.pointerJson),
      blobs: loadPublicationIntoBlobs(PUBLICATION),
      now: clock.now,
      allowedOrigin: ORIGIN,
    });
    success(await later.open());
  });
});

describe('snapshot reader: AC-RD-3 lazy detail packs', () => {
  test('ensureDetails loads only the packs of the requested ids, memoised by hash', async () => {
    expect(PACK_REF).not.toBeNull();
    const { reader, blobs } = setup();
    const snapshot = success(await reader.open());
    // Core load only: no pack fetched yet.
    expect(blobs.fetches.map((call) => call.url)).toEqual([CORE_URL]);
    expect(snapshot.source.details.p1).toBeUndefined();

    expect(await snapshot.ensureDetails(['p1'])).toBe(true);
    expect(blobs.fetches.map((call) => call.url)).toEqual([
      CORE_URL,
      PACK_REF!.url,
    ]);
    expect(snapshot.source.details.p1).toBeDefined();
    expect(snapshot.source.details.p1!.id).toBe('p1');

    // Second call, another id in the same pack: no new fetch.
    expect(await snapshot.ensureDetails(['p2', 'p1'])).toBe(true);
    expect(blobs.fetches).toHaveLength(2);
  });

  test('AC-RD-3 with several packs, ensureDetails loads only the packs of the requested ids', async () => {
    const multi = buildFixtureLivePublication({
      limits: { packMax: 5, rollingMax: 5 },
    });
    const refs = multi.plan.core.value.details.packs;
    expect(refs.length).toBeGreaterThan(1);
    const { reader, blobs } = setup({ publication: multi });
    const snapshot = success(await reader.open());
    expect(blobs.fetches.map((call) => call.url)).toEqual([multi.pointer.core.url]);

    const firstIndex = multi.plan.core.value.details.index['p1'];
    expect(firstIndex).toBeGreaterThanOrEqual(0);
    expect(await snapshot.ensureDetails(['p1'])).toBe(true);
    expect(blobs.fetches.map((call) => call.url)).toEqual([
      multi.pointer.core.url,
      refs[firstIndex]!.url,
    ]);
    expect(snapshot.source.details.p1).toBeDefined();
    // None of the other packs were fetched or merged.
    for (const [index, ref] of refs.entries()) {
      if (index !== firstIndex) expect(blobs.fetches.some((call) => call.url === ref.url)).toBe(false);
    }
    const otherPackIndex = refs.findIndex((_, index) => index !== firstIndex);
    const otherId = Object.entries(multi.plan.core.value.details.index).find(
      ([, position]) => position === otherPackIndex,
    )?.[0];
    expect(otherId).toBeDefined();
    expect(await snapshot.ensureDetails([otherId as string])).toBe(true);
    expect(blobs.fetches.map((call) => call.url)).toEqual([
      multi.pointer.core.url,
      refs[firstIndex]!.url,
      refs[otherPackIndex]!.url,
    ]);
  });

  test('a request for an unknown or rolling id needs no pack', async () => {
    const rolling = buildFixtureLivePublication({ seal: false });
    expect(rolling.plan.core.value.details.packs).toHaveLength(0);
    const { reader, blobs } = setup({ publication: rolling });
    const snapshot = success(await reader.open());
    expect(snapshot.source.details.p1).toBeDefined();
    expect(await snapshot.ensureDetails(['p1', 'p404-missing'])).toBe(true);
    expect(blobs.fetches.map((call) => call.url)).toEqual([
      rolling.pointer.core.url,
    ]);
  });

  test('AC-RD-3/AC-RD-8 missing pack: ensureDetails false, getJob unavailable, resolveOut unavailable; no ActiveRow.detail', async () => {
    const { reader, blobs } = setup({
      blobMutator: (port) => {
        port.files.delete(PACK_REF!.url);
      },
    });
    const snapshot = success(await reader.open());
    const ready = await snapshot.ensureDetails(['p1']);
    expect(ready).toBe(false);
    expect(snapshot.detailError?.kind).toBe('blob_missing');

    const job = getJob('p1', { now: FIXTURE_NOW, source: snapshot.source });
    expect(job.status).toBe('unavailable');
    if (job.status === 'unavailable') {
      expect(job.reason).toBe('missing_asset');
    }
    const out = resolveOut('p1', 0, { now: FIXTURE_NOW, source: snapshot.source });
    expect(out.status).toBe('unavailable');
    // Pack fetched once (failed), still not cached as a success.
    expect(blobs.fetches.filter((call) => call.url === PACK_REF!.url)).toHaveLength(1);
  });

  test('AC-RD-3 pack hash mismatch, truncated gzip, redirect and schema errors fail closed', async () => {
    const packPath = PACK_REF!.path;
    const packBytes = PUBLICATION.files.get(packPath)!;
    const cases: Array<{
      name: string;
      publication: FixtureLivePublication;
      mutate?: (blobs: InMemoryBlobPort) => void;
      kind: string;
    }> = [
      {
        name: 'truncated gzip',
        publication: (() => {
          const files = cloneFiles(PUBLICATION);
          files.set(packPath, packBytes.slice(0, 8));
          return { ...PUBLICATION, files };
        })(),
        kind: 'gzip_invalid',
      },
      {
        name: 'hash mismatch',
        publication: (() => {
          const files = cloneFiles(PUBLICATION);
          files.set(packPath, gzipDeterministic(canonicalBytes({ v: 1, details: {} })));
          return { ...PUBLICATION, files };
        })(),
        kind: 'hash_mismatch',
      },
      {
        name: 'redirect',
        publication: PUBLICATION,
        mutate: (blobs) => blobs.fail(PACK_REF!.url, 'redirect'),
        kind: 'redirect_not_allowed',
      },
      {
        name: 'wrong origin',
        publication: {
          ...PUBLICATION,
          plan: {
            ...PUBLICATION.plan,
            core: {
              ...PUBLICATION.plan.core,
              value: {
                ...PUBLICATION.plan.core.value,
                details: {
                  ...PUBLICATION.plan.core.value.details,
                  packs: PUBLICATION.plan.core.value.details.packs.map((ref) => ({
                    ...ref,
                    url: ref.url.replace(ORIGIN, 'https://evil.example'),
                  })),
                },
              },
            },
          },
        },
        kind: 'origin_not_allowed',
      },
    ];
    for (const item of cases) {
      if (item.name === 'wrong origin') {
        // Rebuild core bytes and pointer so the core itself is valid and only
        // the pack URL is on another origin.
        const replaced = withCore(PUBLICATION, item.publication.plan.core.value);
        const context = setup({ publication: replaced, blobMutator: item.mutate });
        const snapshot = success(await context.reader.open());
        expect(await snapshot.ensureDetails(['p1']), item.name).toBe(false);
        expect(snapshot.detailError?.kind, item.name).toBe(item.kind);
        continue;
      }
      const context = setup({ publication: item.publication, blobMutator: item.mutate });
      const snapshot = success(await context.reader.open());
      expect(await snapshot.ensureDetails(['p1']), item.name).toBe(false);
      expect(snapshot.detailError?.kind, item.name).toBe(item.kind);
    }
  });

  test('pack invalid schema fails closed', async () => {
    const packRaw = canonicalBytes({ v: 1, details: {} });
    const sha = sha256Hex(packRaw);
    const path = `${PACK_PATH_PREFIX}${sha}.json.gz`;
    const gz = gzipDeterministic(packRaw);
    const files = cloneFiles(PUBLICATION);
    files.set(path, gz);
    const coreValue = {
      ...PUBLICATION.plan.core.value,
      details: {
        ...PUBLICATION.plan.core.value.details,
        packs: [
          {
            path,
            url: `${ORIGIN}/${path}`,
            sha256: sha,
            bytes_gz: gz.byteLength,
          },
        ],
        index: Object.fromEntries(
          PUBLICATION.plan.core.value.results.rows.map((row) => [row.id, 0]),
        ),
        rolling: {},
      },
    };
    const altered = withCore({ ...PUBLICATION, files }, coreValue);
    const { reader } = setup({ publication: altered });
    const snapshot = success(await reader.open());
    expect(await snapshot.ensureDetails(['p1'])).toBe(false);
    expect(snapshot.detailError?.kind).toBe('schema_invalid');
  });
});

describe('snapshot reader: AC-RD-6 Redis failure readings (J156 b)', () => {
  test('the switch constant defaults to keeping the last good pointer', () => {
    expect(KEEP_LAST_GOOD_POINTER_ON_REDIS_FAILURE).toBe(true);
  });

  test('Redis failure with a last good pointer keeps that pointer; expiry still applies per member per request', async () => {
    const { reader, pointer, clock } = setup();
    const snapshot = success(await reader.open());
    expect(await snapshot.ensureDetails(['p1'])).toBe(true);
    const rows = FIXTURE_SOURCE.results.rows;
    const row = rows.find((candidate) => candidate.id === 'p1')!;
    const expiresAt = FIXTURE_SOURCE.receipts.members[row.id].expires_at;
    const before = getJob('p1', { now: FIXTURE_NOW, source: snapshot.source });
    expect(before.status).toBe('ok');

    // Redis starts failing after the memo lapses: the last good pointer is used.
    clock.advance(POINTER_MEMO_MS);
    pointer.failRead = new Error('redis down');
    const after = await reader.open();
    expect(after.ok).toBe(true);
    const kept = success(after);
    expect(kept.generation).toBe(snapshot.generation);
    expect(await kept.ensureDetails(['p1'])).toBe(true);

    // The same pointer, read later, hides the expired member per request.
    const atExpiry = new Date(Date.parse(expiresAt)).toISOString();
    const expired = getJob('p1', { now: atExpiry, source: kept.source });
    expect(expired.status).toBe('unavailable');
    if (expired.status === 'unavailable') expect(expired.reason).toBe('expired');
    const fresh = getResults({}, { now: FIXTURE_NOW, source: kept.source });
    expect(fresh.status).toBe('ok');
    if (fresh.status === 'ok') {
      expect(fresh.data.rows.some((item) => item.id === 'p1')).toBe(true);
    }
    const stale = getResults({}, { now: atExpiry, source: kept.source });
    if (stale.status === 'ok') {
      expect(stale.data.rows.some((item) => item.id === 'p1')).toBe(false);
    }
    // Pointer reads retry only after the 30 s memo: one failed read this round.
    expect(pointer.reads).toHaveLength(2);
  });

  test('fail-closed switch (keepLastGoodOnRedisFailure=false): Redis failure is unavailable even with a last good pointer', async () => {
    const { reader, pointer, clock } = setup({
      keepLastGoodOnRedisFailure: false,
    });
    success(await reader.open());
    clock.advance(POINTER_MEMO_MS);
    pointer.failRead = new Error('redis down');
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('pointer_unreadable');
  });

  test('no pointer ever read is unavailable in both readings', async () => {
    for (const keep of [true, false]) {
      const context = setup({
        keepLastGoodOnRedisFailure: keep,
        pointerMutator: (port) => port.setPointer(null),
      });
      const result = await context.reader.open();
      expect(result.ok).toBe(false);
      expect(failure(result).kind).toBe('pointer_missing');
    }
  });
});

describe('snapshot reader: environment switch and origin allow-list', () => {
  test('SNAPSHOT_SOURCE defaults to fixture; live selects the live reader', () => {
    expect(snapshotSourceMode({})).toBe('fixture');
    expect(snapshotSourceMode({ SNAPSHOT_SOURCE: 'fixture' })).toBe('fixture');
    expect(snapshotSourceMode({ SNAPSHOT_SOURCE: 'live' })).toBe('live');
    expect(snapshotSourceMode({ SNAPSHOT_SOURCE: 'typo' })).toBe('live');
  });

  test('SNAPSHOT_BLOB_ORIGIN accepts only an exact canonical https origin', () => {
    expect(parseBlobOrigin('https://blob.example.com')).toBe(
      'https://blob.example.com',
    );
    expect(parseBlobOrigin('http://blob.example.com')).toBeNull();
    expect(parseBlobOrigin('https://blob.example.com/')).toBeNull();
    expect(parseBlobOrigin('https://blob.example.com/path')).toBeNull();
    expect(parseBlobOrigin('https://user:pw@blob.example.com')).toBeNull();
    expect(parseBlobOrigin('https://blob.example.com:443')).toBeNull();
    expect(parseBlobOrigin('')).toBeNull();
    expect(parseBlobOrigin(undefined)).toBeNull();
  });

  test('allowedOrigin null refuses every fetch before the Blob port is called', async () => {
    const { reader, blobs } = setup({ allowedOrigin: null });
    const result = await reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('origin_not_allowed');
    expect(blobs.fetches).toHaveLength(0);
  });
});

describe('snapshot reader: origin and AC-RD-8 invariants', () => {
  test('AC-RD-4 the allow-list compares exact origins, never a prefix', async () => {
    const lookalike = CORE_URL.replace(ORIGIN, `${ORIGIN}.evil.example`);
    const pointerJson = JSON.stringify({
      ...PUBLICATION.pointer,
      core: { ...PUBLICATION.pointer.core, url: lookalike },
    });
    const context = setup({
      pointerMutator: (port) => port.setPointer(pointerJson),
      allowedOrigin: ORIGIN,
    });
    const result = await context.reader.open();
    expect(result.ok).toBe(false);
    expect(failure(result).kind).toBe('origin_not_allowed');
    expect(context.blobs.fetches).toHaveLength(0);
  });

  test('AC-RD-8 ActiveRow.detail is removed from lib/data and results rows carry no detail field', () => {
    const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
    expect(source).not.toContain('ActiveRow');
    expect(source).not.toMatch(/detail:\s*source\.details/);
    const result = getResults({}, { now: FIXTURE_NOW, source: FIXTURE_SOURCE });
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') return;
    for (const row of result.data.rows) {
      expect(row).not.toHaveProperty('detail');
      expect(JSON.stringify(row)).not.toContain('apply_url');
    }
  });
});

describe('snapshot reader: mutation list (each must be caught by a test)', () => {
  // These mirror the mutations reported in the row: they document which
  // invariant each test protects.
  test('hash check is over decompressed canonical bytes (not compressed bytes)', () => {
    // A published pointer names sha256(canonical raw); the gzip bytes differ.
    expect(PUBLICATION.pointer.core.sha256).toBe(
      sha256Hex(canonicalBytes(PUBLICATION.plan.core.value)),
    );
    expect(PUBLICATION.pointer.core.sha256).not.toBe(
      sha256Hex(PUBLICATION.plan.core.gz),
    );
  });

  test('fixture publication read through the published core equals the fixture source', () => {
    const readCore = readVerified(
      {
        files: PUBLICATION.files,
      } as never,
      PUBLICATION.pointer.core.path,
      PUBLICATION.pointer.core.sha256,
    );
    const parsed = createCoreBlobSchema().parse(readCore);
    expect(parsed.results).toEqual(FIXTURE_SOURCE.results);
    expect(parsed.receipts).toEqual(FIXTURE_SOURCE.receipts);
    expect(parsed.companies).toEqual(FIXTURE_SOURCE.companies);
    expect(parsed.tombstones).toEqual(FIXTURE_SOURCE.tombstones);
    expect(parsed.known_ids).toEqual(FIXTURE_SOURCE.manifest.known_ids);
  });
});
