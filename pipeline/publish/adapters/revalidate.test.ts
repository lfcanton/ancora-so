// Row D14b-5: the revalidate adapter against loopback servers (design 4.7 step 8): one authenticated POST, failures typed and free of the secret and URL.
import http from 'node:http';
import { afterEach, describe, expect, test } from 'vitest';
import { createRevalidateAdapter, RevalidateAdapterError } from './revalidate.ts';

const SECRET = 'revalidate-SUPERSECRET-987654321';
const BYPASS = 'bypass-SUPERSECRET-123456789';
const servers: http.Server[] = [];

async function server(handler: http.RequestListener): Promise<string> {
  const instance = http.createServer(handler);
  servers.push(instance);
  await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
  const address = instance.address();
  if (address === null || typeof address === 'string') throw new Error('no loopback port');
  return `http://127.0.0.1:${address.port}/api/revalidate`;
}

afterEach(async () => {
  while (servers.length > 0) {
    const instance = servers.pop() as http.Server;
    instance.closeAllConnections();
    await new Promise<void>((resolve) => instance.close(() => resolve()));
  }
});

describe('the revalidate POST', () => {
  test('posts to the configured URL with authorization: Bearer secret and no body; 204 resolves', async () => {
    const seen: { method: string | undefined; auth: string | undefined; bypass: string | undefined; path: string | undefined; body: string }[] = [];
    const url = await server((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        seen.push({
          method: req.method,
          auth: req.headers.authorization,
          bypass: req.headers['x-vercel-protection-bypass'] as string | undefined,
          path: req.url,
          body: Buffer.concat(chunks).toString('utf8'),
        });
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    });
    await createRevalidateAdapter({ url, secret: SECRET }).post();
    expect(seen).toEqual([{ method: 'POST', auth: `Bearer ${SECRET}`, bypass: undefined, path: '/api/revalidate', body: '' }]);
  });

  test('row RV1: with bypassSecret the loopback server sees both authorization and x-vercel-protection-bypass', async () => {
    const seen: http.IncomingHttpHeaders[] = [];
    const url = await server((req, res) => {
      req.resume();
      req.on('end', () => {
        seen.push(req.headers);
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    });
    await createRevalidateAdapter({ url, secret: SECRET, bypassSecret: BYPASS }).post();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.authorization).toBe(`Bearer ${SECRET}`);
    expect(seen[0]?.['x-vercel-protection-bypass']).toBe(BYPASS);
  });

  test.each([undefined, '', '  '])('row RV1: without a bypass secret (%j) the bypass header is absent', async (bypassSecret) => {
    const seen: http.IncomingHttpHeaders[] = [];
    const url = await server((req, res) => {
      req.resume();
      req.on('end', () => {
        seen.push(req.headers);
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    });
    await createRevalidateAdapter({ url, secret: SECRET, bypassSecret }).post();
    expect(seen).toHaveLength(1);
    expect(seen[0]?.authorization).toBe(`Bearer ${SECRET}`);
    expect(seen[0]?.['x-vercel-protection-bypass']).toBeUndefined();
  });

  test('row RV1 S1: a 3xx redirect is refused and no secret is sent to the redirect target', async () => {
    const targetHeaders: http.IncomingHttpHeaders[] = [];
    const targetUrl = await server((req, res) => {
      req.resume();
      req.on('end', () => {
        targetHeaders.push(req.headers);
        res.writeHead(204, { 'cache-control': 'no-store' });
        res.end();
      });
    });
    const target = new URL(targetUrl);
    const redirectingUrl = await server((_req, res) => {
      res.writeHead(307, { location: `http://localhost:${target.port}${target.pathname}` });
      res.end();
    });
    let caught: unknown;
    try {
      await createRevalidateAdapter({ url: redirectingUrl, secret: SECRET, bypassSecret: BYPASS }).post();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RevalidateAdapterError);
    expect((caught as Error).message).toBe('revalidate request refused');
    expect((caught as Error).message).not.toContain(SECRET);
    expect((caught as Error).message).not.toContain(BYPASS);
    expect(targetHeaders).toEqual([]);
    for (const headers of targetHeaders) {
      expect(headers['x-vercel-protection-bypass']).toBeUndefined();
      expect(headers.authorization).toBeUndefined();
    }
  });

  test.each([401, 404, 500, 503])('HTTP %i is a fixed RevalidateAdapterError with no secret and no URL', async (status) => {
    const url = await server((_req, res) => {
      res.writeHead(status, { 'content-type': 'text/plain' });
      res.end(`failed ${SECRET}`);
    });
    let caught: unknown;
    try {
      await createRevalidateAdapter({ url, secret: SECRET, bypassSecret: BYPASS }).post();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RevalidateAdapterError);
    const error = caught as Error;
    expect(error.message).toBe('revalidate request refused');
    expect(error.message).not.toContain(SECRET);
    expect(error.message).not.toContain(BYPASS);
    expect(error.message).not.toContain(url);
    expect(error.stack ?? '').not.toContain(SECRET);
    expect(error.stack ?? '').not.toContain(BYPASS);
  });

  test('a network failure is a fixed error, not fatal to the publisher', async () => {
    // Bind a port, close it, then call the closed port: connection refused, no internet.
    const instance = http.createServer();
    await new Promise<void>((resolve) => instance.listen(0, '127.0.0.1', resolve));
    const address = instance.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    const port = address.port;
    await new Promise<void>((resolve) => instance.close(() => resolve()));
    let caught: unknown;
    try {
      await createRevalidateAdapter({ url: `http://127.0.0.1:${port}/api/revalidate`, secret: SECRET, bypassSecret: BYPASS }).post();
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RevalidateAdapterError);
    expect((caught as Error).message).toBe('revalidate request failed');
    expect((caught as Error).message).not.toContain(SECRET);
    expect((caught as Error).message).not.toContain(BYPASS);
    expect((caught as Error).message).not.toContain(String(port));
  });

  test('a hanging server hits the timeout and rejects with the fixed error', async () => {
    const url = await server(() => {
      // never answers; closeAllConnections in afterEach ends the socket
    });
    const started = Date.now();
    await expect(createRevalidateAdapter({ url, secret: SECRET, timeoutMs: 60 }).post()).rejects.toMatchObject({ name: 'RevalidateAdapterError', message: 'revalidate request failed' });
    expect(Date.now() - started).toBeGreaterThanOrEqual(30);
  });

  test('D14b-5-5 g: http is accepted only for loopback hosts (127.0.0.1, [::1], localhost) and refused for every other host', () => {
    for (const url of ['http://127.0.0.1:8080/api/revalidate', 'http://[::1]:8080/api/revalidate', 'http://localhost:8080/api/revalidate']) {
      expect(() => createRevalidateAdapter({ url, secret: SECRET })).not.toThrow();
    }
    for (const url of [
      'http://example.com/api/revalidate',
      'http://example.com:8080/api/revalidate',
      'http://127.0.0.1.evil.example:8080/api/revalidate',
      'http://localhost.evil.example:8080/api/revalidate',
      'http://[::ffff:127.0.0.1]:8080/api/revalidate',
      'http://10.0.0.1:8080/api/revalidate',
      'http://0.0.0.0:8080/api/revalidate',
    ]) {
      expect(() => createRevalidateAdapter({ url, secret: SECRET }), url).toThrow(/https URL/);
    }
  });

  test('config errors never echo the secret or the URL and malformed URLs are refused', () => {
    for (const [url, secret, pattern] of [
      ['not a url', SECRET, /valid URL/],
      ['http://example.com/api/revalidate', SECRET, /https URL/],
      ['https://user:pw@site.example/api/revalidate', SECRET, /credentials/],
      ['https://site.example/api/revalidate', '   ', /REVALIDATE_SECRET/],
      ['https://site.example/api/revalidate', SECRET, /positive/],
    ] as const) {
      try {
        createRevalidateAdapter({ url, secret, timeoutMs: pattern.source === 'positive' ? -1 : 500 });
        throw new Error('expected a config error');
      } catch (error) {
        expect((error as Error).message).toMatch(pattern);
        expect((error as Error).message).not.toContain(SECRET);
        expect((error as Error).message).not.toContain('user:pw');
      }
    }
  });
});
