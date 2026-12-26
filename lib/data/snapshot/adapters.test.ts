// Row D14b-5: the web-side live read adapters (lib/data/snapshot/adapters.ts, redisPointer.ts, blobFetch.ts) against loopback servers. No real network.
import http from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { createDefaultSnapshotPorts, parseBlobOrigin } from './adapters';
import { createHttpBlobPort } from './blobFetch';
import { BlobFetchError } from './ports';
import { createRedisPointerPort } from './redisPointer';

const TOKEN = 'WEB_READONLY_SUPERSECRET_1234567890';
const ORIGIN = 'https://store.public.blob.vercel-storage.com';
const servers: http.Server[] = [];

async function serve(handler: http.RequestListener): Promise<string> {
  const instance = http.createServer(handler);
  servers.push(instance);
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
  const address = instance.address();
  if (address === null || typeof address === 'string') throw new Error('no loopback port');
  return `http://127.0.0.1:${address.port}`;
}

afterEach(async () => {
  while (servers.length > 0) {
    const instance = servers.pop() as http.Server;
    instance.closeAllConnections();
    await new Promise<void>((resolve) => instance.close(() => resolve()));
  }
});

describe('createDefaultSnapshotPorts environment', () => {
  test('unconfigured live mode is not_configured and names no secret', () => {
    for (const env of [
      {},
      { SNAPSHOT_BLOB_ORIGIN: ORIGIN },
      { SNAPSHOT_BLOB_ORIGIN: ORIGIN, KV_REST_API_URL: 'https://x.upstash.io' },
      { SNAPSHOT_BLOB_ORIGIN: ORIGIN, KV_REST_API_READ_ONLY_TOKEN: 'token-without-url' },
      { ...{ SNAPSHOT_BLOB_ORIGIN: 'http://insecure.example' }, KV_REST_API_URL: 'https://x.upstash.io', KV_REST_API_READ_ONLY_TOKEN: TOKEN },
    ]) {
      try {
        createDefaultSnapshotPorts(env);
        throw new Error('expected not_configured');
      } catch (error) {
        const message = (error as Error).message;
        expect(message).toMatch(/not_configured/);
        expect(message).not.toContain(TOKEN);
        expect(message).not.toContain('token-without-url');
      }
    }
  });

  test('row PUB-FIX1: the allow-list accepts the lowercase canonical Vercel Blob origin and refuses a non-canonical uppercase host', () => {
    const canonical = 'https://realstoreabc123.public.blob.vercel-storage.com';
    expect(parseBlobOrigin(canonical)).toBe(canonical);
    expect(parseBlobOrigin('https://RealStoreAbC123.public.blob.vercel-storage.com')).toBeNull();
  });

  test('real ports build from the env and the pointer uses HGET snapshot:current json and INCR blobget:{day}', async () => {
    const requests: { command: string[]; auth: string | undefined }[] = [];
    const url = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const command = JSON.parse(Buffer.concat(chunks).toString('utf8')) as string[];
        requests.push({ command, auth: req.headers.authorization });
        if (command[0] === 'HGET') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ result: command[1] === 'snapshot:current' && command[2] === 'json' ? '{"v":1}' : null }));
        } else {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ result: 1 }));
        }
      });
    });
    const ports = createDefaultSnapshotPorts({
      SNAPSHOT_BLOB_ORIGIN: ORIGIN,
      KV_REST_API_URL: url,
      KV_REST_API_READ_ONLY_TOKEN: TOKEN,
    });
    expect(parseBlobOrigin(ORIGIN)).toBe(ORIGIN);
    await expect(ports.pointer.read()).resolves.toBe('{"v":1}');
    await ports.pointer.countFetch('2026-12-26');
    expect(requests).toEqual([
      { command: ['HGET', 'snapshot:current', 'json'], auth: `Bearer ${TOKEN}` },
      { command: ['INCR', 'blobget:2026-12-26'], auth: `Bearer ${TOKEN}` },
    ]);
  });

  test('a failed Redis answer is fixed and carries no token or URL', async () => {
    const url = await serve((_req, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: `invalid ${TOKEN}` }));
    });
    const pointer = createRedisPointerPort({ url, token: TOKEN });
    for (const call of [() => pointer.read(), () => pointer.countFetch('2026-12-26')]) {
      let caught: unknown;
      try {
        await call();
      } catch (error) {
        caught = error;
      }
      const error = caught as Error;
      expect(error.name).toBe('SnapshotError');
      expect(error.message).toBe('pointer request failed');
      expect(error.message).not.toContain(TOKEN);
      expect(error.message).not.toContain(url);
    }
  });

  test('D14b-5-5 g: http is accepted only for loopback hosts and refused for every other host', () => {
    for (const url of ['http://127.0.0.1:8080', 'http://[::1]:8080', 'http://localhost:8080']) {
      expect(() => createRedisPointerPort({ url, token: TOKEN })).not.toThrow();
    }
    for (const url of [
      'http://example.com',
      'http://127.0.0.1.evil.example:8080',
      'http://localhost.evil.example:8080',
      'http://[::ffff:127.0.0.1]:8080',
      'http://10.0.0.1:8080',
      'http://0.0.0.0:8080',
    ]) {
      expect(() => createRedisPointerPort({ url, token: TOKEN }), url).toThrow(/https URL/);
    }
  });

  test('a pointer timeout rejects with the fixed error and no secret', async () => {
    const url = await serve(() => {
      // hangs until afterEach closeAllConnections
    });
    const pointer = createRedisPointerPort({ url, token: TOKEN, timeoutMs: 50 });
    await expect(pointer.read()).rejects.toMatchObject({ name: 'SnapshotError', kind: 'pointer_unreadable', message: 'pointer request failed' });
  });
});

describe('the HTTP Blob read port', () => {
  test('fetches an allowed URL once and returns its bytes', async () => {
    const seen: { path: string | undefined; method: string | undefined }[] = [];
    const origin = await serve((req, res) => {
      seen.push({ path: req.url, method: req.method });
      res.writeHead(200, { 'content-type': 'application/gzip' });
      res.end(Buffer.from([1, 2, 3, 4]));
    });
    const port = createHttpBlobPort({ allowedOrigin: origin });
    await expect(port.fetch(`${origin}/s/v1/core/a.json.gz`)).resolves.toEqual(new Uint8Array([1, 2, 3, 4]));
    expect(seen).toEqual([{ path: '/s/v1/core/a.json.gz', method: 'GET' }]);
  });

  test('refuses an origin outside the exact allow-list before any request', async () => {
    const origin = await serve((_req, res) => res.end('should not be requested'));
    const port = createHttpBlobPort({ allowedOrigin: origin });
    for (const url of [
      'https://evil.example/core.json.gz',
      `${origin}.evil.example/core.json.gz`,
      'http://user:pw@127.0.0.1:1/core.json.gz',
      'not a url',
    ]) {
      await expect(port.fetch(url)).rejects.toMatchObject({ name: 'BlobFetchError', kind: 'refused' });
    }
  });

  test('never follows a redirect (one request only) and maps not_found, http_error, too_large, network', async () => {
    const hits: string[] = [];
    const origin = await serve((req, res) => {
      hits.push(req.url ?? '');
      if (req.url === '/redirect.gz') {
        res.writeHead(302, { location: '/target.gz' });
        res.end();
        return;
      }
      if (req.url === '/missing.gz') {
        res.writeHead(404);
        res.end();
        return;
      }
      if (req.url === '/error.gz') {
        res.writeHead(500);
        res.end(`error ${TOKEN}`);
        return;
      }
      if (req.url === '/large.gz') {
        res.writeHead(200, { 'content-length': '99' });
        res.end(Buffer.alloc(4));
        return;
      }
      res.writeHead(200);
      res.end(Buffer.alloc(4));
    });
    const port = createHttpBlobPort({ allowedOrigin: origin, maxBytes: 10 });
    const cases: [string, string][] = [
      ['/redirect.gz', 'redirect'],
      ['/missing.gz', 'not_found'],
      ['/error.gz', 'http_error'],
      ['/large.gz', 'too_large'],
    ];
    for (const [path, kind] of cases) {
      let caught: unknown;
      try {
        await port.fetch(`${origin}${path}`);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(BlobFetchError);
      const error = caught as Error;
      expect((error as BlobFetchError).kind).toBe(kind);
      expect(error.message).not.toContain(TOKEN);
      expect(error.message).not.toContain(origin);
    }
    expect(hits).toEqual(['/redirect.gz', '/missing.gz', '/error.gz', '/large.gz']);
  });

  test('D14b-5-5 d: with no content-length the body is streamed with a running byte count and stopped at the cap (never read whole)', async () => {
    let pulls = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        if (pulls > 8) {
          controller.close();
          return;
        }
        controller.enqueue(new Uint8Array(4));
      },
      cancel() {
        cancelled = true;
      },
    });
    const response = new Response(stream, { status: 200 });
    expect(response.headers.get('content-length')).toBeNull();
    const port = createHttpBlobPort({
      allowedOrigin: ORIGIN,
      maxBytes: 10,
      fetch: async () => response,
    });
    await expect(port.fetch(`${ORIGIN}/streamed.gz`)).rejects.toMatchObject({ name: 'BlobFetchError', kind: 'too_large' });
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThan(8); // the whole 32-byte body would take 8 pulls; the stream is cancelled as soon as 12 bytes cross the cap of 10
  });

  test('D14b-5-5 d: a streamed body without content-length under the cap is returned exactly', async () => {
    const chunks = [new Uint8Array([1, 2, 3]), new Uint8Array([4, 5]), new Uint8Array([6])];
    let index = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index >= chunks.length) {
          controller.close();
          return;
        }
        controller.enqueue(chunks[index]);
        index += 1;
      },
    });
    const port = createHttpBlobPort({
      allowedOrigin: ORIGIN,
      maxBytes: 6,
      fetch: async () => new Response(stream, { status: 200 }),
    });
    await expect(port.fetch(`${ORIGIN}/small.gz`)).resolves.toEqual(new Uint8Array([1, 2, 3, 4, 5, 6]));
  });

  test('a body over the cap and a network failure are typed fixed errors', async () => {
    const origin = await serve((_req, res) => {
      res.writeHead(200);
      res.end(Buffer.alloc(20));
    });
    await expect(createHttpBlobPort({ allowedOrigin: origin, maxBytes: 10 }).fetch(`${origin}/big.gz`)).rejects.toMatchObject({ name: 'BlobFetchError', kind: 'too_large' });
    const closed = http.createServer();
    await new Promise<void>((resolve) => closed.listen(0, '127.0.0.1', resolve));
    const closedAddress = closed.address();
    if (closedAddress === null || typeof closedAddress === 'string') throw new Error('no port');
    const closedOrigin = `http://127.0.0.1:${closedAddress.port}`;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const port = createHttpBlobPort({ allowedOrigin: closedOrigin, timeoutMs: 500 });
    await expect(port.fetch(`${closedOrigin}/x.gz`)).rejects.toMatchObject({ name: 'BlobFetchError', kind: 'network' });
  });
});
