import { describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW, FIXTURE_SOURCE } from '@/lib/data/fixture';
import { InMemoryClickSink, type ClickSink } from '@/lib/metrics';
import { handleOutRequest, type OutDeps } from '@/lib/out/handler';
import { GET, dynamic } from './route';

const FIXED_NOW = new Date(FIXTURE_NOW);
const BROWSER_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

function request(
  path: string,
  headers: Record<string, string> = { 'user-agent': BROWSER_UA },
): Request {
  return new Request(`http://localhost${path}`, { headers });
}

function handle(
  path: string,
  id: string,
  overrides: Partial<OutDeps> = {},
): { response: Response; sink: InMemoryClickSink } {
  const sink =
    overrides.sink instanceof InMemoryClickSink
      ? overrides.sink
      : new InMemoryClickSink();
  const response = handleOutRequest(request(path), id, {
    now: () => FIXED_NOW,
    sink,
    ...overrides,
  });
  return { response, sink };
}

function expectNoCookie(response: Response) {
  expect(response.headers.get('set-cookie')).toBeNull();
}

describe('/out/[id] route configuration', () => {
  test('is force-dynamic and GET delegates to the handler', async () => {
    expect(dynamic).toBe('force-dynamic');
    const response = await GET(
      request('/out/p1?loc=0', { 'user-agent': 'curl/8.4.0' }),
      { params: Promise.resolve({ id: 'p1' }) },
    );
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      FIXTURE_SOURCE.details.p1.apply_url,
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expectNoCookie(response);
  });
});

describe('/out/[id] status mapping (AC-M1)', () => {
  test('ok redirects 302 to the posting apply_url, with or without loc; every loc index resolves to the same URL', () => {
    const p1Url = FIXTURE_SOURCE.details.p1.apply_url;
    expect(p1Url).toBe('https://careers.lumenhealth.example/jobs/p1');
    for (const path of ['/out/p1?loc=0', '/out/p1']) {
      const { response: p1 } = handle(path, 'p1');
      expect(p1.status, path).toBe(302);
      expect(p1.headers.get('location'), path).toBe(p1Url);
      expect(p1.headers.get('cache-control')).toBe('no-store');
      expect(p1.headers.get('referrer-policy')).toBe('no-referrer');
      expect(p1.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expectNoCookie(p1);
    }

    const p22Url = FIXTURE_SOURCE.details.p22.apply_url;
    expect(p22Url).toBe('https://careers.fjordpay.example/jobs/p22');
    for (const index of [0, 1, 2]) {
      const { response } = handle(`/out/p22?loc=${index}`, 'p22');
      expect(response.status, `loc=${index}`).toBe(302);
      expect(response.headers.get('location'), `loc=${index}`).toBe(p22Url);
      expectNoCookie(response);
    }
    const { response: noLoc } = handle('/out/p22', 'p22');
    expect(noLoc.status).toBe(302);
    expect(noLoc.headers.get('location')).toBe(p22Url);
  });

  test('a one-location posting redirects to the posting apply_url for any valid loc including 1', () => {
    const p5Url = FIXTURE_SOURCE.details.p5.apply_url;
    for (const index of [0, 1]) {
      const { response } = handle(`/out/p5?loc=${index}`, 'p5');
      expect(response.status, `loc=${index}`).toBe(302);
      expect(response.headers.get('location'), `loc=${index}`).toBe(p5Url);
    }
  });

  test('a posting with no location answers only without loc; loc on it is notFound', () => {
    const p31Url = FIXTURE_SOURCE.details.p31.apply_url;
    expect(FIXTURE_SOURCE.details.p31.locations).toEqual([]);
    const { response } = handle('/out/p31', 'p31');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(p31Url);
    const withLoc = handle('/out/p31?loc=0', 'p31');
    expect(withLoc.response.status).toBe(404);
    expect(withLoc.response.headers.get('location')).toBeNull();
    expect(withLoc.sink.size).toBe(0);
  });

  test('out-of-range index is notFound (404, no-store, noindex)', async () => {
    for (const [id, path] of [
      ['p5', '/out/p5?loc=3'],
      ['p22', '/out/p22?loc=3'],
    ] as const) {
      const { response, sink } = handle(path, id);
      expect(response.status).toBe(404);
      expect(response.headers.get('location')).toBeNull();
      expect(await response.text()).toBe('Not Found');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(response.headers.get('x-robots-tag')).toBe('noindex');
      expectNoCookie(response);
      expect(sink.size).toBe(0);
    }
  });

  test('expired member redirects 302 to its canonical facts page, never an apply_url', () => {
    const withLoc = handle('/out/p18?loc=0', 'p18');
    expect(withLoc.response.status).toBe(302);
    expect(withLoc.response.headers.get('location')).toBe(
      '/jobs/p18-senior-product-designer',
    );
    expect(withLoc.response.headers.get('location')).not.toContain('https://');
    expect(withLoc.response.headers.get('cache-control')).toBe('no-store');
    expect(withLoc.response.headers.get('referrer-policy')).toBe('no-referrer');
    expectNoCookie(withLoc.response);
    expect(withLoc.sink.size).toBe(0);

    // The optional loc may also be omitted on an expired member.
    const noLoc = handle('/out/p18', 'p18');
    expect(noLoc.response.status).toBe(302);
    expect(noLoc.response.headers.get('location')).toBe(
      '/jobs/p18-senior-product-designer',
    );
    expect(noLoc.sink.size).toBe(0);

    // Even an expired member keeps the out-of-range rule: no facts page guess.
    const outOfRange = handle('/out/p18?loc=1', 'p18');
    expect(outOfRange.response.status).toBe(404);
  });

  test('closed id redirects 302 to its canonical facts page', () => {
    const { response, sink } = handle('/out/p99?loc=0', 'p99');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      '/jobs/p99-senior-product-designer-checkout',
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('location')).not.toContain('https://');
    expectNoCookie(response);
    expect(sink.size).toBe(0);
  });

  test('unknown id is a plain 404 and echoes no input', () => {
    const { response, sink } = handle('/out/p404-missing?loc=0', 'p404-missing');
    expect(response.status).toBe(404);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('content-type')).toBe(
      'text/plain; charset=utf-8',
    );
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expectNoCookie(response);
    expect(sink.size).toBe(0);
  });

  test('a reopened id is open again and redirects to its apply_url', () => {
    const { response } = handle('/out/p17?loc=0', 'p17');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      FIXTURE_SOURCE.details.p17.apply_url,
    );
    expect(response.headers.get('location')).not.toMatch(/^\/jobs\//);
  });

  test('an unavailable known id without a readable title redirects to /', () => {
    const { response } = handle('/out/p98?loc=0', 'p98');
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  test('resolveOut error is a generic 503 with no internals leaked', async () => {
    const { response, sink } = handle('/out/p1?loc=0', 'p1', {
      now: () => new Date('invalid'),
    });
    expect(response.status).toBe(503);
    expect(response.headers.get('location')).toBeNull();
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expectNoCookie(response);
    const body = await response.text();
    expect(body).toBe('Service Unavailable');
    expect(body).not.toContain('Invalid');
    expect(body).not.toContain('error');
    expect(sink.size).toBe(0);
  });
});

describe('/out/[id] loc parsing and privacy', () => {
  test.each([
    ['loc=-1', '/out/p22?loc=-1'],
    ['loc=1.5', '/out/p22?loc=1.5'],
    ['loc=abc', '/out/p22?loc=abc'],
    ['leading zero', '/out/p22?loc=01'],
    ['duplicate loc', '/out/p22?loc=0&loc=1'],
    ['empty loc', '/out/p22?loc='],
  ])('invalid %s returns 404 without calling resolveOut or counting', (_label, path) => {
    const resolveSpy = vi.fn();
    const sink = new InMemoryClickSink();
    const response = handleOutRequest(request(path), 'p22', {
      now: () => FIXED_NOW,
      sink,
      resolveOut: resolveSpy,
    });
    expect(response.status).toBe(404);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    expectNoCookie(response);
    expect(resolveSpy).not.toHaveBeenCalled();
    expect(sink.size).toBe(0);
  });

  test('omitted loc calls resolveOut with undefined and redirects to the posting apply_url', () => {
    const resolveSpy = vi.fn(
      (id: string, loc: unknown, options: { now: unknown }) => {
        void id;
        void loc;
        void options;
        return {
          status: 'ok' as const,
          data: {
            url: 'https://careers.fjordpay.example/jobs/p22',
            location_index: 0,
            company: 'Fjordpay',
            field: 'design',
          },
        };
      },
    );
    const response = handleOutRequest(request('/out/p22?other=x'), 'p22', {
      now: () => FIXED_NOW,
      resolveOut: resolveSpy,
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe(
      'https://careers.fjordpay.example/jobs/p22',
    );
    expect(resolveSpy).toHaveBeenCalledTimes(1);
    expect(resolveSpy.mock.calls[0][1]).toBeUndefined();
  });

  test('a non-https apply_url is refused (503), never redirected to or echoed', async () => {
    for (const badUrl of [
      'http://careers.example.com/jobs/p1',
      'javascript:alert(1)',
      'https://user:pass@careers.example.com/jobs/p1',
      '//careers.example.com/jobs/p1',
      'not a url',
    ]) {
      const sink = new InMemoryClickSink();
      const response = handleOutRequest(request('/out/p1?loc=0'), 'p1', {
        now: () => FIXED_NOW,
        sink,
        resolveOut: () => ({
          status: 'ok',
          data: {
            url: badUrl,
            location_index: 0,
            company: 'Lumen Health',
            field: 'product',
          },
        }),
      });
      expect(response.status, badUrl).toBe(503);
      expect(response.headers.get('location'), badUrl).toBeNull();
      expect(response.headers.get('cache-control'), badUrl).toBe('no-store');
      const body = await response.text();
      expect(body).toBe('Service Unavailable');
      expect(body).not.toContain(badUrl);
      expect(sink.size).toBe(0);
    }
  });

  test('a failing sink (sync throw or rejected promise) does not change the response', async () => {
    const syncFail: ClickSink = {
      recordClick: () => {
        throw new Error('sink down');
      },
    };
    const syncResult = handle('/out/p1?loc=0', 'p1', { sink: syncFail });
    expect(syncResult.response.status).toBe(302);
    expect(syncResult.response.headers.get('location')).toBe(
      'https://careers.lumenhealth.example/jobs/p1',
    );
    expect(syncResult.response.headers.get('cache-control')).toBe('no-store');
    expect(syncResult.response.headers.get('referrer-policy')).toBe(
      'no-referrer',
    );

    const asyncSink: ClickSink = {
      recordClick: () => Promise.reject(new Error('redis down')),
    };
    const asyncResult = handle('/out/p1?loc=0', 'p1', { sink: asyncSink });
    expect(asyncResult.response.status).toBe(302);
    expect(asyncResult.response.headers.get('location')).toBe(
      'https://careers.lumenhealth.example/jobs/p1',
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  test('a click is counted only on ok and only for non-bot user agents', () => {
    const sink = new InMemoryClickSink();
    const ok = handleOutRequest(request('/out/p1?loc=0'), 'p1', {
      now: () => FIXED_NOW,
      sink,
    });
    expect(ok.status).toBe(302);
    expect(sink.count('2026-12-20', 'p1')).toBe(1);
    expect(sink.entries()).toEqual([
      { day: '2026-12-20', posting: 'p1', count: 1 },
    ]);

    const botResponse = handleOutRequest(
      request('/out/p1?loc=0', { 'user-agent': 'Googlebot/2.1' }),
      'p1',
      { now: () => FIXED_NOW, sink },
    );
    expect(botResponse.status).toBe(302);
    expect(botResponse.headers.get('location')).toBe(
      'https://careers.lumenhealth.example/jobs/p1',
    );
    expect(sink.count('2026-12-20', 'p1')).toBe(1);

    const noUaResponse = handleOutRequest(
      request('/out/p1?loc=0', {}),
      'p1',
      { now: () => FIXED_NOW, sink },
    );
    expect(noUaResponse.status).toBe(302);
    expect(sink.count('2026-12-20', 'p1')).toBe(1);
  });

  test('non-ok responses never count a click', () => {
    for (const [path, id] of [
      ['/out/p18?loc=0', 'p18'],
      ['/out/p99?loc=0', 'p99'],
      ['/out/p404-missing?loc=0', 'p404-missing'],
      ['/out/p22?loc=3', 'p22'],
    ] as const) {
      const sink = new InMemoryClickSink();
      handleOutRequest(request(path), id, { now: () => FIXED_NOW, sink });
      expect(sink.size, path).toBe(0);
    }
  });

  test('the click day is UTC from the server clock, never the client', () => {
    const sink = new InMemoryClickSink();
    // 2026-12-21 00:30 +02:00 is still 2026-12-20 in UTC.
    const response = handleOutRequest(request('/out/p1?loc=0'), 'p1', {
      now: () => new Date('2026-12-21T00:30:00+02:00'),
      sink,
      resolveOut: () => ({
        status: 'ok',
        data: {
          url: 'https://careers.lumenhealth.example/jobs/p1',
          location_index: 0,
          company: 'Lumen Health',
          field: 'product',
        },
      }),
    });
    expect(response.status).toBe(302);
    expect(sink.count('2026-12-20', 'p1')).toBe(1);
    expect(sink.count('2026-12-21', 'p1')).toBe(0);
  });

  test('no IP, user agent, cookie or other identifier is stored', () => {
    const sink = new InMemoryClickSink();
    const secretUa = 'Mozilla/5.0 UniqueBrowserMarker/9.9';
    const secretCookie = 'sid=super-secret-cookie';
    const secretIp = '203.0.113.77';
    const req = new Request('http://localhost/out/p1?loc=0', {
      headers: {
        'user-agent': secretUa,
        cookie: secretCookie,
        'x-forwarded-for': secretIp,
        'x-real-ip': secretIp,
      },
    });
    const response = handleOutRequest(req, 'p1', {
      now: () => FIXED_NOW,
      sink,
    });
    expect(response.status).toBe(302);
    expect(response.headers.get('set-cookie')).toBeNull();
    const stored = JSON.stringify(sink.entries());
    expect(stored).toBe(
      JSON.stringify([{ day: '2026-12-20', posting: 'p1', count: 1 }]),
    );
    for (const identifier of [secretUa, secretCookie, secretIp, 'UniqueBrowserMarker']) {
      expect(stored).not.toContain(identifier);
    }
  });
});
