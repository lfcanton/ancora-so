import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import { openRequestSnapshot } from '@/lib/data/snapshot/request';
import { InMemoryPointerPort } from '@/lib/data/snapshot/testing/fakes';
import {
  installTestSnapshotPorts,
  resetTestSnapshotSeams,
} from '@/lib/data/snapshot/testing/registry';
import {
  FAKE_LIVE_ORIGIN,
  buildFixtureLivePublication,
  loadPublicationIntoBlobs,
} from '@/tests/__tests__/liveSnapshot';

const revalidatePathMock = vi.hoisted(() =>
  vi.fn<(path: string, type?: 'page' | 'layout') => void>(),
);

vi.mock('next/cache', () => ({
  revalidatePath: revalidatePathMock,
}));

import {
  DELETE,
  GET,
  HEAD,
  OPTIONS,
  PATCH,
  POST,
  PUT,
  MAX_REVALIDATE_BODY_BYTES,
  dynamic,
} from './route';

const SECRET = 'revalidate-test-secret-0123456789abcdef';
const ENDPOINT = 'http://localhost/api/revalidate';

interface RequestOptions {
  method?: string;
  authorization?: string | null;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  stream?: ReadableStream<Uint8Array>;
}

function makeRequest(options: RequestOptions = {}): Request {
  const headers = new Headers(options.headers ?? {});
  if (options.authorization !== undefined && options.authorization !== null) {
    headers.set('authorization', options.authorization);
  }
  const init: RequestInit = {
    method: options.method ?? 'POST',
    headers,
  };
  if (options.stream !== undefined) {
    Object.assign(init, { body: options.stream, duplex: 'half' });
  } else if (options.body !== undefined) {
    init.body = options.body;
  }
  return new Request(ENDPOINT, init);
}

/**
 * A minimal Request stand-in whose headers are not normalized by fetch (real
 * HTTP trims leading/trailing OWS; a raw caller must still be rejected) and
 * whose body access/read can be observed.
 */
function rawRequest(options: {
  method?: string;
  authorization?: string | null;
  contentLength?: string;
  onBodyAccess?: () => void;
  onRead?: () => void;
} = {}): Request {
  const headers: Record<string, string> = {};
  if (options.authorization !== undefined && options.authorization !== null) {
    headers.authorization = options.authorization;
  }
  if (options.contentLength !== undefined) {
    headers['content-length'] = options.contentLength;
  }
  return {
    method: options.method ?? 'POST',
    headers: {
      get: (name: string) => headers[name.toLowerCase()] ?? null,
    },
    get body() {
      options.onBodyAccess?.();
      return {
        getReader() {
          options.onRead?.();
          throw new Error('body must not be read');
        },
      };
    },
  } as unknown as Request;
}

function validRequest(overrides: RequestOptions = {}): Request {
  return makeRequest({
    authorization: `Bearer ${SECRET}`,
    ...overrides,
  });
}

beforeEach(() => {
  vi.stubEnv('REVALIDATE_SECRET', SECRET);
  revalidatePathMock.mockReset();
});

afterEach(() => {
  resetTestSnapshotSeams();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('/api/revalidate route configuration', () => {
  test('is force-dynamic and every method other than POST is 405 no-store empty', async () => {
    expect(dynamic).toBe('force-dynamic');
    for (const [name, handler] of [
      ['GET', GET],
      ['HEAD', HEAD],
      ['PUT', PUT],
      ['PATCH', PATCH],
      ['DELETE', DELETE],
      ['OPTIONS', OPTIONS],
    ] as const) {
      const response = handler();
      expect(response.status, name).toBe(405);
      expect(response.headers.get('allow'), name).toBe('POST');
      expect(response.headers.get('cache-control'), name).toBe('no-store');
      expect(await response.text(), name).toBe('');
      expect(response.headers.get('set-cookie'), name).toBeNull();
    }
    for (const method of ['GET', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
      const response = await POST(
        makeRequest({ method, authorization: `Bearer ${SECRET}` }),
      );
      expect(response.status, method).toBe(405);
      expect(response.headers.get('cache-control'), method).toBe('no-store');
      expect(await response.text(), method).toBe('');
    }
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});

describe('/api/revalidate authorization (AC-RD-10)', () => {
  const cases: Array<{
    name: string;
    authorization: string | null;
    status: number;
  }> = [
    { name: 'matching Bearer secret', authorization: `Bearer ${SECRET}`, status: 204 },
    {
      name: 'secret mismatch by one character',
      authorization: `Bearer ${SECRET.slice(0, -1)}X`,
      status: 401,
    },
    { name: 'missing authorization header', authorization: null, status: 401 },
    { name: 'empty authorization header', authorization: '', status: 401 },
    { name: 'wrong scheme Basic', authorization: `Basic ${SECRET}`, status: 401 },
    { name: 'wrong scheme lowercase bearer', authorization: `bearer ${SECRET}`, status: 401 },
    { name: 'wrong scheme Token', authorization: `Token ${SECRET}`, status: 401 },
    { name: 'Bearer without a token', authorization: 'Bearer', status: 401 },
    { name: 'two spaces after scheme', authorization: `Bearer  ${SECRET}`, status: 401 },
    { name: 'tab after scheme', authorization: `Bearer\t${SECRET}`, status: 401 },
    { name: 'secret prefix only', authorization: `Bearer ${SECRET.slice(0, -1)}`, status: 401 },
    { name: 'secret with one extra character', authorization: `Bearer ${SECRET}x`, status: 401 },
    { name: 'secret without scheme', authorization: SECRET, status: 401 },
  ];

  const rawCases: Array<{
    name: string;
    authorization: string;
    status: number;
  }> = [
    { name: 'leading space before scheme', authorization: ` Bearer ${SECRET}`, status: 401 },
    { name: 'trailing space after secret', authorization: `Bearer ${SECRET} `, status: 401 },
    { name: 'trailing newline after secret', authorization: `Bearer ${SECRET}\n`, status: 401 },
  ];

  test.each(cases)('$name answers $status with an empty no-store body', async ({ authorization, status }) => {
    const response = await POST(makeRequest({ authorization }));
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(response.headers.get('www-authenticate')).toBeNull();
    if (status === 204) {
      expect(revalidatePathMock).toHaveBeenCalledTimes(1);
      expect(revalidatePathMock).toHaveBeenCalledWith('/', 'layout');
    } else {
      expect(revalidatePathMock).not.toHaveBeenCalled();
    }
  });

  test.each(rawCases)('$name answers $status without trimming the header', async ({ authorization, status }) => {
    const response = await POST(rawRequest({ authorization }));
    expect(response.status).toBe(status);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  test('unset or empty REVALIDATE_SECRET answers 503 and authenticates nobody', async () => {
    vi.stubEnv('REVALIDATE_SECRET', '');
    for (const authorization of [
      `Bearer ${SECRET}`,
      'Bearer ',
      'Bearer undefined',
      null,
    ]) {
      const response = await POST(makeRequest({ authorization }));
      expect(response.status, String(authorization)).toBe(503);
      expect(response.headers.get('cache-control'), String(authorization)).toBe('no-store');
      expect(await response.text(), String(authorization)).toBe('');
    }
    delete process.env.REVALIDATE_SECRET;
    for (const authorization of [`Bearer ${SECRET}`, 'Bearer ', null]) {
      const response = await POST(makeRequest({ authorization }));
      expect(response.status, String(authorization)).toBe(503);
      expect(response.headers.get('cache-control'), String(authorization)).toBe('no-store');
      expect(await response.text(), String(authorization)).toBe('');
    }
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  test('compares in constant time with timingSafeEqual (never string equality)', () => {
    const source = readFileSync(new URL('./route.ts', import.meta.url), 'utf8');
    expect(source).toContain('timingSafeEqual(');
    expect(source).toMatch(/createHash\('sha256'\)/);
    expect(source).toMatch(/constantTimeEqual\(header,/);
    expect(source).not.toMatch(/header\s*===\s*[`'"](?!null)/);
    expect(source).not.toMatch(/===\s*`Bearer/);
  });

  test('never logs the authorization header or secret', async () => {
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(() => undefined),
      vi.spyOn(console, 'error').mockImplementation(() => undefined),
      vi.spyOn(console, 'warn').mockImplementation(() => undefined),
      vi.spyOn(console, 'info').mockImplementation(() => undefined),
      vi.spyOn(console, 'debug').mockImplementation(() => undefined),
    ];
    await POST(validRequest());
    await POST(makeRequest({ authorization: 'Bearer wrong' }));
    await POST(makeRequest({ authorization: null }));
    for (const spy of spies) {
      expect(spy).not.toHaveBeenCalled();
      expect(spy.mock.calls.flat().join(' ')).not.toContain(SECRET);
      spy.mockRestore();
    }
  });
});

describe('/api/revalidate body cap (AC-RD-10)', () => {
  test('body is ignored: any small body or content type answers 204', async () => {
    for (const body of ['', 'not json', '{"anything":true}', 'x'.repeat(MAX_REVALIDATE_BODY_BYTES)]) {
      const response = await POST(
        validRequest({
          body,
          headers: { 'content-type': 'text/plain' },
        }),
      );
      expect(response.status, `body length ${body.length}`).toBe(204);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(await response.text()).toBe('');
    }
  });

  test('declared Content-Length over 1 KB answers 413 before the stream is read', async () => {
    let bodyAccessed = false;
    let read = false;
    const response = await POST(
      rawRequest({
        authorization: `Bearer ${SECRET}`,
        contentLength: String(MAX_REVALIDATE_BODY_BYTES + 1),
        onBodyAccess: () => {
          bodyAccessed = true;
        },
        onRead: () => {
          read = true;
        },
      }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    expect(read).toBe(false);
    expect(bodyAccessed).toBe(false);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });

  test('undeclared body over 1 KB answers 413 and is cancelled past the cap', async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(600));
        controller.enqueue(new Uint8Array(600));
        controller.close();
      },
    });
    const response = await POST(
      makeRequest({
        authorization: `Bearer ${SECRET}`,
        stream,
      }),
    );
    expect(response.status).toBe(413);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('');
    expect(revalidatePathMock).not.toHaveBeenCalled();

    const exact = await POST(
      validRequest({
        body: 'a'.repeat(MAX_REVALIDATE_BODY_BYTES),
      }),
    );
    expect(exact.status).toBe(204);
  });

  test('an unauthorized over-size body answers 401 without reading the body', async () => {
    let bodyAccessed = false;
    let read = false;
    const response = await POST(
      rawRequest({
        authorization: 'Bearer wrong',
        contentLength: '2048',
        onBodyAccess: () => {
          bodyAccessed = true;
        },
        onRead: () => {
          read = true;
        },
      }),
    );
    expect(response.status).toBe(401);
    expect(read).toBe(false);
    expect(bodyAccessed).toBe(false);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});

describe('/api/revalidate success invalidates the default reader pointer memo (AC-RD-10)', () => {
  test('a changed pointer is seen on the next request inside the 30 s memo', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXTURE_NOW));
    vi.stubEnv('SNAPSHOT_SOURCE', 'live');
    vi.stubEnv('SNAPSHOT_BLOB_ORIGIN', FAKE_LIVE_ORIGIN);

    const firstPublication = buildFixtureLivePublication({ generation: 1 });
    const secondPublication = buildFixtureLivePublication({ generation: 2 });
    const pointer = new InMemoryPointerPort(firstPublication.pointerJson);
    const blobs = loadPublicationIntoBlobs(firstPublication);
    installTestSnapshotPorts(() => ({ pointer, blobs }));

    const first = await openRequestSnapshot();
    expect(first.ok).toBe(true);
    if (first.ok) expect(first.generation).toBe(1);
    expect(pointer.reads).toHaveLength(1);

    // The publisher advances the pointer; the 30 s memo still holds the old one.
    loadPublicationIntoBlobs(secondPublication, blobs);
    pointer.setPointer(secondPublication.pointerJson);
    const memoised = await openRequestSnapshot();
    expect(memoised.ok).toBe(true);
    if (memoised.ok) expect(memoised.generation).toBe(1);
    expect(pointer.reads).toHaveLength(1);

    const response = await POST(validRequest());
    expect(response.status).toBe(204);
    expect(revalidatePathMock).toHaveBeenCalledTimes(1);
    expect(revalidatePathMock).toHaveBeenCalledWith('/', 'layout');

    const after = await openRequestSnapshot();
    expect(after.ok).toBe(true);
    if (after.ok) expect(after.generation).toBe(2);
    expect(pointer.reads).toHaveLength(2);
  });

  test('a rejected request never invalidates the pointer memo', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(FIXTURE_NOW));
    vi.stubEnv('SNAPSHOT_SOURCE', 'live');
    vi.stubEnv('SNAPSHOT_BLOB_ORIGIN', FAKE_LIVE_ORIGIN);
    const publication = buildFixtureLivePublication({ generation: 1 });
    const pointer = new InMemoryPointerPort(publication.pointerJson);
    const blobs = loadPublicationIntoBlobs(publication);
    installTestSnapshotPorts(() => ({ pointer, blobs }));

    const first = await openRequestSnapshot();
    expect(first.ok).toBe(true);
    expect(pointer.reads).toHaveLength(1);

    const rejected = await POST(makeRequest({ authorization: 'Bearer wrong' }));
    expect(rejected.status).toBe(401);
    pointer.setPointer(
      buildFixtureLivePublication({ generation: 2 }).pointerJson,
    );
    const stillMemoised = await openRequestSnapshot();
    expect(stillMemoised.ok).toBe(true);
    if (stillMemoised.ok) expect(stillMemoised.generation).toBe(1);
    expect(pointer.reads).toHaveLength(1);
    expect(revalidatePathMock).not.toHaveBeenCalled();
  });
});
