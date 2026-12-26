// Row D14b-5: the Upstash Redis REST adapter against a loopback fake of the protocol (AC-PUB-15, AC-PUB-26). EVAL on Upstash Free is unverified, so BOTH the EVAL path and the
// documented read-then-conditional-HSET fallback are tested; no network leaves 127.0.0.1.
import { afterEach, describe, expect, test } from 'vitest';
import { CAS_SCRIPT } from '../casScript.ts';
import { createRedisAdapter, isScriptingUnavailable, redisConfigFromEnv, RedisAdapterError } from './redis.ts';
import { startUpstashFake, type UpstashFake } from '../testing/upstash.ts';

const TOKEN = 'UPSTASH_SUPERSECRETTOKEN_1234567890';
const servers: UpstashFake[] = [];

async function fake(options: { scriptingUnavailable?: string } = {}): Promise<UpstashFake> {
  const server = await startUpstashFake(options);
  servers.push(server);
  return server;
}

afterEach(async () => {
  while (servers.length > 0) await servers.pop()?.close();
});

function client(server: UpstashFake, timeoutMs = 1_000) {
  return createRedisAdapter({ url: server.url, token: TOKEN, timeoutMs });
}

describe('the Upstash REST protocol', () => {
  test('hget reads the snapshot:current hash fields; a missing hash is null', async () => {
    const server = await fake();
    const redis = client(server);
    await expect(redis.hget()).resolves.toBeNull();
    expect(server.requests[0]?.command).toEqual(['HMGET', 'snapshot:current', 'g', 'cut_us', 'json']);
    expect(server.requests[0]?.headers.authorization).toBe(`Bearer ${TOKEN}`);
    expect(server.requests[0]?.headers['content-type']).toBe('application/json');

    server.setHash('snapshot:current', { g: '7', cut_us: '1800000000123456', json: '{"v":1}' });
    await expect(redis.hget()).resolves.toEqual({ g: 7, cut_us: '1800000000123456', json: '{"v":1}' });
  });

  test('set and get use SET/GET command arrays and answer OK / value / null', async () => {
    const server = await fake();
    const redis = client(server);
    await expect(redis.get('snapshot:missing')).resolves.toBeNull();
    await redis.set('snapshot:intent', '{"g":1}');
    await expect(redis.get('snapshot:intent')).resolves.toBe('{"g":1}');
    expect(server.requests.map((request) => request.command[0])).toEqual(['GET', 'SET', 'GET']);
    expect(server.requests[1]?.command).toEqual(['SET', 'snapshot:intent', '{"g":1}']);
  });

  test('evalCas sends the exact CAS script of casScript.ts as one EVAL command and reports path eval', async () => {
    const server = await fake();
    const redis = client(server);
    await expect(redis.evalCas('{"v":1}', '1800000000000000', 1)).resolves.toEqual({ value: 1, path: 'eval' });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]?.command).toEqual(['EVAL', CAS_SCRIPT, '1', 'snapshot:current', '{"v":1}', '1800000000000000', '1']);
    expect(server.requests[0]?.command[1]).toBe(CAS_SCRIPT);
    expect(redis.lastCasPath).toBe('eval');
    await expect(redis.evalCas('{"v":99}', '1800000000000000', 1)).resolves.toEqual({ value: 0, path: 'eval' });
    expect(server.requests).toHaveLength(2);
  });

  const casCases: { readonly name: string; readonly current: { cut_us: string; g: string } | null; readonly proposed: [string, number]; readonly value: 0 | 1 }[] = [
    { name: 'an absent key is set', current: null, proposed: ['1800000000000000', 1], value: 1 },
    { name: 'a newer cut moves it forward', current: { cut_us: '1800000000000000', g: '5' }, proposed: ['1800000001000000', 6], value: 1 },
    { name: 'a newer cut with a lower g still moves forward', current: { cut_us: '1800000000000000', g: '9' }, proposed: ['1800000001000000', 3], value: 1 },
    { name: 'an older cut never moves it backwards', current: { cut_us: '1800000001000000', g: '5' }, proposed: ['1800000000000000', 9], value: 0 },
    { name: 'an equal cut with a lower g is refused', current: { cut_us: '1800000000000000', g: '7' }, proposed: ['1800000000000000', 6], value: 0 },
    { name: 'an equal cut with a higher g moves forward', current: { cut_us: '1800000000000000', g: '7' }, proposed: ['1800000000000000', 8], value: 1 },
  ];
  test.each(casCases)('$name ($value)', async ({ current, proposed, value }) => {
    const server = await fake();
    if (current !== null) server.setHash('snapshot:current', { ...current, json: '{"old":true}' });
    const redis = client(server);
    await expect(redis.evalCas('{"new":true}', proposed[0], proposed[1])).resolves.toEqual({ value, path: 'eval' });
    const hash = server.hashes.get('snapshot:current');
    if (value === 1) expect(hash?.get('cut_us')).toBe(proposed[0]);
    if (value === 1) expect(hash?.get('g')).toBe(String(proposed[1]));
    if (value === 0) expect(hash?.get('g')).toBe(current?.g);
  });
});

describe('the EVAL fallback when scripting is unavailable (Upstash Free unproven)', () => {
  const unavailableMessages = [
    "ERR unknown command 'EVAL'",
    'ERR EVAL is not supported on the Free plan',
    'ERR scripting is disabled for this database',
    'NOPERM this user has no permissions to run the eval command',
  ];
  test.each(unavailableMessages)('recognises %s', (message) => {
    expect(isScriptingUnavailable(message)).toBe(true);
  });
  test.each(['ERR wrong number of arguments for eval', 'WRONGPASS invalid token', 'ERR syntax error', 'Connection reset by peer', 'OOM command not allowed'])('does not treat %s as scripting unavailable', (message) => {
    expect(isScriptingUnavailable(message)).toBe(false);
  });

  test('fallback path: EVAL refused -> HMGET then HSET, result says path fallback', async () => {
    const server = await fake({ scriptingUnavailable: "ERR unknown command 'EVAL'" });
    const redis = client(server);
    await expect(redis.evalCas('{"new":true}', '1800000000000000', 4)).resolves.toEqual({ value: 1, path: 'fallback' });
    expect(server.requests.map((request) => request.command[0])).toEqual(['EVAL', 'HMGET', 'HSET']);
    expect(server.requests[1]?.command).toEqual(['HMGET', 'snapshot:current', 'cut_us', 'g']);
    expect(server.requests[2]?.command).toEqual(['HSET', 'snapshot:current', 'cut_us', '1800000000000000', 'g', '4', 'json', '{"new":true}']);
    expect(server.hashes.get('snapshot:current')?.get('g')).toBe('4');
    expect(server.hashes.get('snapshot:current')?.get('json')).toBe('{"new":true}');
    expect(redis.lastCasPath).toBe('fallback');
  });

  test('fallback path refuses a newer pointer and does not write HSET', async () => {
    const server = await fake({ scriptingUnavailable: 'ERR scripting is disabled for this database' });
    server.setHash('snapshot:current', { cut_us: '1800000000000000', g: '7', json: '{"old":true}' });
    const redis = client(server);
    await expect(redis.evalCas('{"new":true}', '1800000000000000', 6)).resolves.toEqual({ value: 0, path: 'fallback' });
    expect(server.requests.map((request) => request.command[0])).toEqual(['EVAL', 'HMGET']);
    expect(server.hashes.get('snapshot:current')?.get('json')).toBe('{"old":true}');
  });

  test('fallback path with an equal cut and higher g moves forward', async () => {
    const server = await fake({ scriptingUnavailable: 'ERR scripting is disabled for this database' });
    server.setHash('snapshot:current', { cut_us: '1800000000000000', g: '7', json: '{"old":true}' });
    const redis = client(server);
    await expect(redis.evalCas('{"new":true}', '1800000000000000', 8)).resolves.toEqual({ value: 1, path: 'fallback' });
    expect(server.requests.map((request) => request.command[0])).toEqual(['EVAL', 'HMGET', 'HSET']);
  });

  test('D14b-5-2: fallback path refuses a strictly newer Redis cut_us and never moves the pointer backwards (no HSET)', async () => {
    const server = await fake({ scriptingUnavailable: 'ERR scripting is disabled for this database' });
    server.setHash('snapshot:current', { cut_us: '1800000001000000', g: '5', json: '{"newer":true}' });
    const redis = client(server);
    // Proposed cut is OLDER, proposed g is HIGHER: the cut wins, so the answer is 0 and the stored pointer stays exactly as it was.
    await expect(redis.evalCas('{"stale":true}', '1800000000000000', 9)).resolves.toEqual({ value: 0, path: 'fallback' });
    expect(server.requests.map((request) => request.command[0])).toEqual(['EVAL', 'HMGET']);
    expect(server.requests.some((request) => request.command[0] === 'HSET')).toBe(false);
    expect(server.hashes.get('snapshot:current')).toEqual(new Map([['cut_us', '1800000001000000'], ['g', '5'], ['json', '{"newer":true}']]));
    expect(redis.lastCasPath).toBe('fallback');
  });

  test('D14b-5-2: fallback path refuses an equal cut_us and equal g (no HSET)', async () => {
    const server = await fake({ scriptingUnavailable: 'ERR scripting is disabled for this database' });
    server.setHash('snapshot:current', { cut_us: '1800000000000000', g: '7', json: '{"old":true}' });
    const redis = client(server);
    await expect(redis.evalCas('{"same":true}', '1800000000000000', 7)).resolves.toEqual({ value: 0, path: 'fallback' });
    expect(server.requests.map((request) => request.command[0])).toEqual(['EVAL', 'HMGET']);
    expect(server.hashes.get('snapshot:current')?.get('json')).toBe('{"old":true}');
  });

  test('an unrelated EVAL error does not fall back (no HMGET follows)', async () => {
    const server = await fake({ scriptingUnavailable: 'ERR script killed the server' });
    const redis = client(server);
    await expect(redis.evalCas('{"new":true}', '1800000000000000', 1)).rejects.toMatchObject({ name: 'RedisAdapterError', kind: 'http' });
    expect(server.requests.map((request) => request.command[0])).toEqual(['EVAL']);
  });
});

describe('HTTP failures, no retries and the request timeout', () => {
  test.each([
    [401, 'WRONGPASS invalid token'],
    [429, 'rate limited'],
    [500, 'internal error'],
  ] as const)('%i is one fixed error, one request (no retry), no token or body text', async (status, errorText) => {
    const server = await fake();
    server.queueError(status, `${errorText} ${TOKEN}`);
    const redis = client(server);
    let caught: unknown;
    try {
      await redis.get('k');
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(RedisAdapterError);
    const error = caught as Error;
    expect(error.message).toBe('redis returned an error');
    expect(error.message).not.toContain(TOKEN);
    expect(error.message).not.toContain('rate limited');
    expect(error.stack ?? '').not.toContain(TOKEN);
    expect(server.requests).toHaveLength(1);
  });

  test('a 200 answer with an error object is an error, never a result', async () => {
    const server = await fake();
    server.queueError(200, 'ERR something');
    await expect(client(server).get('k')).rejects.toMatchObject({ kind: 'http' });
    expect(server.requests).toHaveLength(1);
  });

  test.each([201, 202, 400, 500] as const)('D14b-5-5 c: HTTP %i carrying {result} is rejected, never accepted as a result', async (status) => {
    const server = await fake();
    server.queueReply(status, { result: 'OK' });
    await expect(client(server).get('k')).rejects.toMatchObject({ name: 'RedisAdapterError', kind: 'http', message: 'redis returned an error' });
    expect(server.requests).toHaveLength(1);
  });

  test('a hanging server hits the adapter timeout and makes no second request', async () => {
    const server = await fake();
    server.hangNext(1);
    const redis = client(server, 60);
    const started = Date.now();
    await expect(redis.get('k')).rejects.toMatchObject({ name: 'RedisAdapterError', kind: 'timeout', message: 'redis request failed' });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(30);
    expect(elapsed).toBeLessThan(2_000);
    expect(server.requests).toHaveLength(1);
  });

  test('a non-JSON response is a protocol error and never echoes its text', async () => {
    const server = await fake();
    // drive the fake's normal path but point the adapter at a tiny loopback server that returns HTML
    const http = await import('node:http');
    const plain = http.createServer((_req, res) => {
      res.writeHead(502, { 'content-type': 'text/html' });
      res.end(`<html>${TOKEN}</html>`);
    });
    await new Promise<void>((resolve) => plain.listen(0, '127.0.0.1', resolve));
    const address = plain.address();
    if (address === null || typeof address === 'string') throw new Error('no port');
    try {
      const redis = createRedisAdapter({ url: `http://127.0.0.1:${address.port}`, token: TOKEN, timeoutMs: 500 });
      await expect(redis.get('k')).rejects.toMatchObject({ name: 'RedisAdapterError', kind: 'protocol', message: 'redis returned a non-JSON response' });
    } finally {
      plain.closeAllConnections();
      await new Promise<void>((resolve) => plain.close(() => resolve()));
    }
    expect(server.requests).toHaveLength(0);
  });
});

describe('configuration and credentials', () => {
  test('redisConfigFromEnv reads exactly KV_REST_API_URL and KV_REST_API_TOKEN and names missing variables without echoing', () => {
    expect(redisConfigFromEnv({ KV_REST_API_URL: 'https://x.upstash.io', KV_REST_API_TOKEN: 'tok', KV_REST_API_READ_ONLY_TOKEN: 'other' })).toEqual({ url: 'https://x.upstash.io', token: 'tok' });
    for (const env of [{}, { KV_REST_API_URL: 'https://x.upstash.io' }, { KV_REST_API_TOKEN: 'tok' }]) {
      expect(() => redisConfigFromEnv(env)).toThrow(/KV_REST_API_/);
      try {
        redisConfigFromEnv(env);
      } catch (error) {
        expect((error as Error).message).not.toContain('tok');
      }
    }
  });

  test('D14b-5-5 g: http is accepted only for loopback hosts (127.0.0.1, [::1], localhost) and refused for every other host', () => {
    for (const url of ['http://127.0.0.1:8080', 'http://[::1]:8080', 'http://localhost:8080']) {
      expect(() => createRedisAdapter({ url, token: TOKEN })).not.toThrow();
    }
    for (const url of [
      'http://example.com',
      'http://example.com:8080',
      'http://127.0.0.1.evil.example:8080',
      'http://localhost.evil.example:8080',
      'http://[::ffff:127.0.0.1]:8080',
      'http://10.0.0.1:8080',
      'http://0.0.0.0:8080',
    ]) {
      expect(() => createRedisAdapter({ url, token: TOKEN }), url).toThrow(/https URL/);
    }
  });

  test('bad URL and empty token are fixed config errors with no secret in them', () => {
    for (const [url, token, pattern] of [
      ['not a url', TOKEN, /valid URL/],
      ['http://example.com', TOKEN, /https URL/],
      ['https://user:pw@x.upstash.io', TOKEN, /credentials/],
      ['https://x.upstash.io', '  ', /KV_REST_API_TOKEN/],
      ['https://x.upstash.io', TOKEN, /positive/],
    ] as const) {
      try {
        createRedisAdapter({ url, token, timeoutMs: pattern.source === 'positive' ? 0 : 500 });
        throw new Error('expected a config error');
      } catch (error) {
        expect((error as Error).message).toMatch(pattern);
        expect((error as Error).message).not.toContain(TOKEN);
        expect((error as Error).message).not.toContain('user:pw');
      }
    }
  });
});
