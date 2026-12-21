import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { requestNow } from '@/lib/data';
import { MAX_REQUEST_BODY_BYTES, utcDay } from '@/lib/requests/http';
import {
  InMemoryRecheckSink,
  createDefaultRecheckSink,
  resetRecheckSink,
  setRecheckSink,
  type RecheckResult,
  type RecheckSink,
} from '@/lib/requests/recheck';
import {
  DELETE,
  GET,
  HEAD,
  OPTIONS,
  PATCH,
  POST,
  PUT,
  dynamic,
} from './route';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const FIXED_NOW = Date.parse('2026-12-20T12:00:00.000Z');

function browserRequest(
  body: string,
  options: {
    contentType?: string | null;
    userAgent?: string | null;
    method?: string;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers = new Headers(options.headers ?? {});
  if (options.contentType !== null) {
    headers.set('content-type', options.contentType ?? 'application/json');
  }
  if (options.userAgent !== null) {
    headers.set('user-agent', options.userAgent ?? BROWSER_UA);
  }
  const method = options.method ?? 'POST';
  const init: RequestInit = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    init.body =
      options.contentType === null ? new TextEncoder().encode(body) : body;
  }
  return new Request('http://localhost/api/report-closed', init);
}

function ipHeaders(ip: string, extra: Record<string, string> = {}) {
  return { 'x-forwarded-for': ip, ...extra };
}

let sink: InMemoryRecheckSink;
let sinkNow = FIXED_NOW;

beforeEach(() => {
  sinkNow = FIXED_NOW;
  sink = new InMemoryRecheckSink({ now: () => sinkNow });
  setRecheckSink(sink);
});

afterEach(() => {
  resetRecheckSink();
  vi.restoreAllMocks();
});

describe('/api/report-closed route configuration', () => {
  test('is force-dynamic and POST delegates to the handler', async () => {
    expect(dynamic).toBe('force-dynamic');
    const response = await POST(
      browserRequest(JSON.stringify({ id: 'p1' }), {
        headers: ipHeaders('203.0.113.1'),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"status":"sent"}');
  });

  test('every method other than POST answers 405 with no-store and stores nothing', async () => {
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
      expect(response.headers.get('set-cookie'), name).toBeNull();
      expect(await response.json(), name).toEqual({ status: 'error' });
    }
    const methodMismatch = await POST(
      browserRequest(JSON.stringify({ id: 'p1' }), {
        method: 'GET',
        headers: ipHeaders('203.0.113.1'),
      }),
    );
    expect(methodMismatch.status).toBe(405);
    expect(sink.size).toBe(0);
  });
});

describe('/api/report-closed accepted reports (AC-D4)', () => {
  test('an open id answers sent, stores the day/posting/ip hash and no raw IP', async () => {
    const response = await POST(
      browserRequest(JSON.stringify({ id: 'p1' }), {
        headers: ipHeaders('203.0.113.9'),
      }),
    );
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('{"status":"sent"}');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(sink.size).toBe(1);
    const entry = sink.entries()[0];
    expect(entry.day).toBe(utcDay(requestNow()));
    expect(entry.posting).toBe('p1');
    expect(entry.ipHash).toMatch(/^[0-9a-f]{16}$/);
    const serialised = JSON.stringify(sink.entries());
    expect(serialised).not.toContain('203.0.113.9');
    expect(serialised).not.toContain(BROWSER_UA);
  });

  test('an unavailable or expired member of the snapshot is accepted', async () => {
    for (const id of ['p18', 'p98']) {
      const response = await POST(
        browserRequest(JSON.stringify({ id }), {
          headers: ipHeaders(`203.0.113.${id === 'p18' ? '20' : '21'}`),
        }),
      );
      expect(response.status, id).toBe(200);
      expect(await response.json(), id).toEqual({ status: 'sent' });
    }
    expect(sink.size).toBe(2);
  });

  test('a closed or unknown id answers ignored and stores nothing', async () => {
    for (const [id, ip] of [
      ['p99', '203.0.113.30'],
      ['p-unknown', '203.0.113.31'],
      ['not-in-snapshot', '203.0.113.32'],
    ] as const) {
      const response = await POST(
        browserRequest(JSON.stringify({ id }), { headers: ipHeaders(ip) }),
      );
      expect(response.status, id).toBe(200);
      expect(await response.text(), id).toBe('{"status":"ignored"}');
      expect(response.headers.get('cache-control'), id).toBe('no-store');
    }
    expect(sink.size).toBe(0);
  });

  test('duplicates within one hour merge (answer sent, count once) and merge again after an hour', async () => {
    const first = await POST(
      browserRequest(JSON.stringify({ id: 'p2' }), {
        headers: ipHeaders('203.0.113.40'),
      }),
    );
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: 'sent' });
    const second = await POST(
      browserRequest(JSON.stringify({ id: 'p2' }), {
        headers: ipHeaders('203.0.113.41'),
      }),
    );
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: 'sent' });
    expect(sink.size).toBe(1);

    sinkNow += 60 * 60 * 1000;
    const third = await POST(
      browserRequest(JSON.stringify({ id: 'p2' }), {
        headers: ipHeaders('203.0.113.41'),
      }),
    );
    expect(third.status).toBe(200);
    expect(await third.json()).toEqual({ status: 'sent' });
    expect(sink.size).toBe(2);
  });

  test('the 11th report for one IP hash in a day is limited with HTTP 429 and Retry-After', async () => {
    for (let index = 0; index < 10; index += 1) {
      const response = await POST(
        browserRequest(JSON.stringify({ id: `p${index + 1}` }), {
          headers: ipHeaders('203.0.113.50'),
        }),
      );
      expect(response.status, `${index}`).toBe(200);
      expect(await response.json()).toEqual({ status: 'sent' });
    }
    const limited = await POST(
      browserRequest(JSON.stringify({ id: 'p11' }), {
        headers: ipHeaders('203.0.113.50'),
      }),
    );
    expect(limited.status).toBe(429);
    expect(await limited.text()).toBe('{"status":"limited"}');
    expect(limited.headers.get('cache-control')).toBe('no-store');
    const retryAfter = limited.headers.get('retry-after');
    expect(retryAfter).toMatch(/^\d+$/);
    expect(Number(retryAfter)).toBeGreaterThan(0);
    expect(sink.size).toBe(10);

    // A different IP hash is not limited.
    const other = await POST(
      browserRequest(JSON.stringify({ id: 'p11' }), {
        headers: ipHeaders('203.0.113.51'),
      }),
    );
    expect(other.status).toBe(200);
    expect(await other.json()).toEqual({ status: 'sent' });
  });
});

describe('/api/report-closed rejections, bots, production and failure', () => {
  test('invalid input answers 400 {status:error}, stores nothing and never echoes input', async () => {
    const badBodies = [
      '',
      '   ',
      'not json',
      'null',
      '[]',
      '"p1"',
      '42',
      '{}',
      '{"id":1}',
      '{"id":null}',
      '{"id":""}',
      '{"id":"p 1"}',
      '{"id":"p1\\u0000"}',
      `{"id":"${'a'.repeat(200)}"}`,
      '{"id":"p1","extra":true}',
      '{"id":"<script>alert(1)</script>"}',
      `{"id":"p1"}${' '.repeat(MAX_REQUEST_BODY_BYTES)}`,
    ];
    for (const body of badBodies) {
      const response = await POST(
        browserRequest(body, { headers: ipHeaders('203.0.113.60') }),
      );
      expect(response.status, body.slice(0, 40)).toBe(400);
      expect(await response.text(), body.slice(0, 40)).toBe(
        '{"status":"error"}',
      );
      expect(response.headers.get('cache-control'), body.slice(0, 40)).toBe(
        'no-store',
      );
      expect(response.headers.get('set-cookie'), body.slice(0, 40)).toBeNull();
    }
    expect(sink.size).toBe(0);
  });

  test('drops unsupported or missing content types and cancels a chunked oversized body', async () => {
    for (const contentType of ['text/plain', 'text/html', '', null]) {
      const response = await POST(
        browserRequest(JSON.stringify({ id: 'p1' }), {
          contentType,
          headers: ipHeaders('203.0.113.61'),
        }),
      );
      expect(response.status, contentType ?? 'missing').toBe(400);
      expect(await response.json()).toEqual({ status: 'error' });
    }
    expect(sink.size).toBe(0);

    const chunk = new Uint8Array(512).fill(0x20);
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(chunk.slice());
      },
      cancel() {
        cancelled = true;
      },
    });
    const request = new Request('http://localhost/api/report-closed', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': BROWSER_UA,
        ...ipHeaders('203.0.113.62'),
      },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const response = await POST(request);
    expect(response.status).toBe(400);
    expect(cancelled).toBe(true);
    expect(sink.size).toBe(0);
  });

  test('known bots and a missing user agent are not stored and answer ignored', async () => {
    for (const userAgent of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'curl/8.4.0',
      'HeadlessChrome/131.0.0.0',
      null,
    ]) {
      const response = await POST(
        browserRequest(JSON.stringify({ id: 'p3' }), {
          userAgent,
          headers: ipHeaders('203.0.113.70'),
        }),
      );
      expect(response.status, String(userAgent)).toBe(200);
      expect(await response.json(), String(userAgent)).toEqual({
        status: 'ignored',
      });
    }
    expect(sink.size).toBe(0);
  });

  test('the production default answers unavailable (503) and stores nothing, never sent', async () => {
    setRecheckSink(createDefaultRecheckSink('production'));
    const response = await POST(
      browserRequest(JSON.stringify({ id: 'p1' }), {
        headers: ipHeaders('203.0.113.80'),
      }),
    );
    expect(response.status).toBe(503);
    expect(await response.text()).toBe('{"status":"unavailable"}');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  test('a failing sink answers 500 error without echoing input', async () => {
    const failing: RecheckSink = {
      recordRecheck: vi.fn((): RecheckResult => {
        throw new Error('redis down <script>');
      }),
    };
    setRecheckSink(failing);
    const response = await POST(
      browserRequest(JSON.stringify({ id: 'p1' }), {
        headers: ipHeaders('203.0.113.90'),
      }),
    );
    expect(response.status).toBe(500);
    expect(await response.text()).toBe('{"status":"error"}');
    expect(failing.recordRecheck).toHaveBeenCalledTimes(1);
  });
});
