import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { requestNow } from '@/lib/data';
import {
  InMemoryBeaconSink,
  beaconUtcDay,
  resetBeaconSink,
  setBeaconSink,
  type BeaconSink,
} from '@/lib/metrics';
import { handleBeaconRequest, MAX_BEACON_BODY_BYTES } from '@/lib/metrics/beaconHandler';
import { REGION_BUCKETS } from '@/lib/region';
import { DELETE, GET, HEAD, OPTIONS, PATCH, POST, PUT, dynamic } from './route';

const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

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
    // A string body makes Node Fetch add text/plain automatically; bytes keep
    // a missing content type truly absent for the rejection test.
    init.body =
      options.contentType === null ? new TextEncoder().encode(body) : body;
  }
  return new Request('http://localhost/api/beacon', init);
}

function today(): string {
  return beaconUtcDay(requestNow()) as string;
}

let sink: InMemoryBeaconSink;

beforeEach(() => {
  sink = new InMemoryBeaconSink();
  setBeaconSink(sink);
});

afterEach(() => {
  resetBeaconSink();
  vi.restoreAllMocks();
});

describe('/api/beacon route configuration', () => {
  test('is force-dynamic and POST delegates to the handler', async () => {
    expect(dynamic).toBe('force-dynamic');
    const response = await POST(
      browserRequest(JSON.stringify({ k: 'view', region: 'Europe' })),
    );
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  test('every method other than POST answers 405 with no-store and counts nothing', async () => {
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
    const methodMismatch = await POST(
      browserRequest(
        JSON.stringify({ k: 'view', region: 'Europe' }),
        { method: 'GET' },
      ),
    );
    expect(methodMismatch.status).toBe(405);
    expect(sink.size).toBe(0);
  });
});

describe('/api/beacon accepted shapes (AC-M2, AC-M3)', () => {
  test('accepts every one of the six view regions and counts per (day, region)', async () => {
    expect(REGION_BUCKETS).toHaveLength(6);
    for (const region of REGION_BUCKETS) {
      const response = await POST(
        browserRequest(JSON.stringify({ k: 'view', region })),
      );
      expect(response.status, region).toBe(204);
      expect(await response.text(), region).toBe('');
      expect(response.headers.get('cache-control'), region).toBe('no-store');
      expect(response.headers.get('set-cookie'), region).toBeNull();
      expect(sink.viewCount(today(), region), region).toBe(1);
    }
    await POST(browserRequest(JSON.stringify({ k: 'view', region: 'Europe' })));
    expect(sink.viewCount(today(), 'Europe')).toBe(2);
    expect(sink.entries().views).toHaveLength(6);
  });

  test('accepts a 16 lowercase hex alert hash and counts per (day, hash)', async () => {
    for (const hash of ['0123456789abcdef', '0000000000000000']) {
      const response = await POST(
        browserRequest(JSON.stringify({ k: 'alert', h: hash })),
      );
      expect(response.status, hash).toBe(204);
      expect(await response.text(), hash).toBe('');
      expect(response.headers.get('cache-control'), hash).toBe('no-store');
      expect(sink.alertCount(today(), hash), hash).toBe(1);
    }
    await POST(
      browserRequest(JSON.stringify({ k: 'alert', h: '0123456789abcdef' })),
    );
    expect(sink.alertCount(today(), '0123456789abcdef')).toBe(2);
    expect(sink.entries().alerts).toHaveLength(2);
  });

  test('accepts text/plain (sendBeacon) and application/json with charset', async () => {
    const plain = await POST(
      browserRequest(JSON.stringify({ k: 'view', region: 'Europe' }), {
        contentType: 'text/plain',
      }),
    );
    expect(plain.status).toBe(204);
    expect(sink.viewCount(today(), 'Europe')).toBe(1);

    const charset = await POST(
      browserRequest(JSON.stringify({ k: 'alert', h: 'abcdef0123456789' }), {
        contentType: 'application/json; charset=utf-8',
      }),
    );
    expect(charset.status).toBe(204);
    expect(sink.alertCount(today(), 'abcdef0123456789')).toBe(1);
  });
});

describe('/api/beacon rejections (all 204, nothing counted, nothing echoed)', () => {
  test('drops unknown k, extra fields, wrong types, unknown region and bad hashes', async () => {
    const badBodies = [
      '',
      '   ',
      'not json',
      'null',
      '[]',
      '"view"',
      '42',
      '{}',
      '{"k":"view"}',
      '{"k":"alert"}',
      '{"k":"unknown","region":"Europe"}',
      '{"k":"view","region":"Europe","extra":true}',
      '{"k":"view","region":"Europe","ip":"203.0.113.9"}',
      '{"k":"alert","h":"0123456789abcdef","q":"secret"}',
      '{"k":"view","region":"Mars"}',
      '{"k":"view","region":"europe"}',
      '{"k":"view","region":"Worldwide"}',
      '{"k":"view","region":1}',
      '{"k":"view","region":null}',
      '{"k":"view","region":["Europe"]}',
      '{"k":"alert","h":"0123456789ABCDEF"}',
      '{"k":"alert","h":"0123456789abcde"}',
      '{"k":"alert","h":"0123456789abcdef0"}',
      '{"k":"alert","h":"zzzzzzzzzzzzzzzz"}',
      '{"k":"alert","h":"0123456789abcde "}',
      '{"k":"alert","h":1234567890123456}',
      '{"k":"alert","h":null}',
    ];
    for (const body of badBodies) {
      const response = await POST(browserRequest(body));
      expect(response.status, body).toBe(204);
      expect(await response.text(), body).toBe('');
      expect(response.headers.get('cache-control'), body).toBe('no-store');
      expect(response.headers.get('set-cookie'), body).toBeNull();
    }
    expect(sink.size).toBe(0);
    expect(sink.entries()).toEqual({ views: [], alerts: [] });
  });

  test('drops unsupported or missing content types', async () => {
    const body = JSON.stringify({ k: 'view', region: 'Europe' });
    for (const contentType of [
      'text/html',
      'application/x-www-form-urlencoded',
      'application/json+ld',
      '',
    ]) {
      const response = await POST(browserRequest(body, { contentType }));
      expect(response.status, contentType || 'empty').toBe(204);
      expect(sink.size, contentType || 'empty').toBe(0);
    }
    const missing = await POST(browserRequest(body, { contentType: null }));
    expect(missing.status).toBe(204);
    expect(sink.size).toBe(0);
  });

  test('drops an oversized body over 1 KB', async () => {
    const valid = JSON.stringify({ k: 'view', region: 'Europe' });
    const oversized = `${valid}${' '.repeat(MAX_BEACON_BODY_BYTES)}`;
    expect(new TextEncoder().encode(oversized).byteLength).toBeGreaterThan(
      MAX_BEACON_BODY_BYTES,
    );
    const response = await POST(browserRequest(oversized));
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(sink.size).toBe(0);
  });

  test('cancels a chunked oversized body as soon as the 1 KB cap is exceeded', async () => {
    const chunkSize = 512;
    const chunk = new Uint8Array(chunkSize).fill(0x20);
    let chunksPulled = 0;
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(chunk.slice());
      },
      cancel() {
        cancelled = true;
      },
    });
    const init = {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': BROWSER_UA,
      },
      body: stream,
      duplex: 'half',
    } as RequestInit;
    const request = new Request('http://localhost/api/beacon', init);
    expect(request.headers.get('content-length')).toBeNull();
    const response = await POST(request);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(cancelled).toBe(true);
    expect(chunksPulled).toBeLessThanOrEqual(
      Math.ceil(MAX_BEACON_BODY_BYTES / chunkSize) + 1,
    );
    expect(sink.size).toBe(0);
  });

  test('a request with no body answers 204 and counts nothing', async () => {
    const request = new Request('http://localhost/api/beacon', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'user-agent': BROWSER_UA,
      },
    });
    expect(request.body).toBeNull();
    const response = await POST(request);
    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(sink.size).toBe(0);
  });
});

describe('/api/beacon bots, clock, failure and privacy', () => {
  test('known bots and a missing user agent are not counted but still get 204', async () => {
    const body = JSON.stringify({ k: 'view', region: 'Europe' });
    for (const userAgent of [
      'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      'curl/8.4.0',
      'HeadlessChrome/131.0.0.0',
    ]) {
      const response = await POST(browserRequest(body, { userAgent }));
      expect(response.status, userAgent).toBe(204);
      expect(sink.size, userAgent).toBe(0);
    }
    const missingUa = await POST(browserRequest(body, { userAgent: null }));
    expect(missingUa.status).toBe(204);
    expect(sink.size).toBe(0);

    const person = await POST(browserRequest(body));
    expect(person.status).toBe(204);
    expect(sink.viewCount(today(), 'Europe')).toBe(1);
  });

  test('the day is UTC from the server clock, never the client', async () => {
    const response = await handleBeaconRequest(
      browserRequest(JSON.stringify({ k: 'view', region: 'Europe' })),
      {
        sink,
        // 2026-12-21 00:30 +02:00 is still 2026-12-20 in UTC.
        now: () => new Date('2026-12-21T00:30:00+02:00'),
      },
    );
    expect(response.status).toBe(204);
    expect(sink.viewCount('2026-12-20', 'Europe')).toBe(1);
    expect(sink.viewCount('2026-12-21', 'Europe')).toBe(0);
    expect(sink.entries().views).toEqual([
      { day: '2026-12-20', region: 'Europe', count: 1 },
    ]);

    const alertResponse = await handleBeaconRequest(
      browserRequest(JSON.stringify({ k: 'alert', h: '0123456789abcdef' })),
      {
        sink,
        now: () => new Date('2026-12-21T00:00:00Z'),
      },
    );
    expect(alertResponse.status).toBe(204);
    expect(sink.alertCount('2026-12-21', '0123456789abcdef')).toBe(1);
  });

  test('a failing sink (sync throw or rejected promise) does not change the response', async () => {
    const syncFail: BeaconSink = {
      recordView: () => {
        throw new Error('sink down');
      },
      recordAlert: () => {
        throw new Error('sink down');
      },
    };
    setBeaconSink(syncFail);
    const syncView = await POST(
      browserRequest(JSON.stringify({ k: 'view', region: 'Europe' })),
    );
    expect(syncView.status).toBe(204);
    expect(await syncView.text()).toBe('');
    expect(syncView.headers.get('cache-control')).toBe('no-store');
    const syncAlert = await POST(
      browserRequest(JSON.stringify({ k: 'alert', h: '0123456789abcdef' })),
    );
    expect(syncAlert.status).toBe(204);
    expect(syncAlert.headers.get('cache-control')).toBe('no-store');

    const asyncFail: BeaconSink = {
      recordView: () => Promise.reject(new Error('redis down')),
      recordAlert: () => Promise.reject(new Error('redis down')),
    };
    setBeaconSink(asyncFail);
    const asyncView = await POST(
      browserRequest(JSON.stringify({ k: 'view', region: 'Europe' })),
    );
    expect(asyncView.status).toBe(204);
    expect(asyncView.headers.get('cache-control')).toBe('no-store');
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  test('no IP, user agent, cookie, referrer or identifier is stored or logged', async () => {
    const logs = [
      vi.spyOn(console, 'log'),
      vi.spyOn(console, 'info'),
      vi.spyOn(console, 'warn'),
      vi.spyOn(console, 'error'),
      vi.spyOn(console, 'debug'),
    ];
    const secretUa = 'Mozilla/5.0 UniqueBrowserMarker/9.9';
    const secretCookie = 'sid=super-secret-cookie';
    const secretIp = '203.0.113.77';
    const secretReferrer = 'https://example.test/secret-referrer';
    const request = browserRequest(
      JSON.stringify({ k: 'view', region: 'Europe' }),
      {
        userAgent: secretUa,
        headers: {
          cookie: secretCookie,
          referer: secretReferrer,
          'x-forwarded-for': secretIp,
          'x-real-ip': secretIp,
        },
      },
    );
    const response = await POST(request);
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toBeNull();
    expect(await response.text()).toBe('');
    const stored = JSON.stringify(sink.entries());
    expect(stored).toBe(
      JSON.stringify({
        views: [{ day: today(), region: 'Europe', count: 1 }],
        alerts: [],
      }),
    );
    for (const identifier of [
      secretUa,
      secretCookie,
      secretIp,
      secretReferrer,
      'UniqueBrowserMarker',
    ]) {
      expect(stored).not.toContain(identifier);
    }
    for (const spy of logs) expect(spy).not.toHaveBeenCalled();
  });
});
