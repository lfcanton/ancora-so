import { afterEach, describe, expect, test, vi } from 'vitest';
import { GET } from './route';
import {
  CLOSED_RENDER_HEADER,
  CLOSED_REWRITE_HEADER,
  internalSecret,
} from '@/lib/internalToken';

const BASE = 'http://localhost:3100';

function call(
  idslug: string,
  headers: Record<string, string> = {},
  search = '',
): Promise<Response> {
  return GET(
    new Request(`${BASE}/job-closed/${idslug}${search}`, {
      headers: {
        [CLOSED_REWRITE_HEADER]: internalSecret(),
        ...headers,
      },
    }),
    { params: Promise.resolve({ idslug }) },
  );
}

function closedHtml() {
  return '<html><body><div data-job-state="closed">Closed</div></body></html>';
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('job-closed response wrapper', () => {
  test('direct access without the internal rewrite secret is 404 + noindex', async () => {
    const missing = await GET(
      new Request(`${BASE}/job-closed/p99-senior-product-designer-checkout`),
      {
        params: Promise.resolve({
          idslug: 'p99-senior-product-designer-checkout',
        }),
      },
    );
    expect(missing.status).toBe(404);
    expect(missing.headers.get('x-robots-tag')).toBe('noindex');

    const forged = await GET(
      new Request(`${BASE}/job-closed/p99-senior-product-designer-checkout`, {
        headers: { [CLOSED_REWRITE_HEADER]: '1' },
      }),
      {
        params: Promise.resolve({
          idslug: 'p99-senior-product-designer-checkout',
        }),
      },
    );
    expect(forged.status).toBe(404);
  });

  test('closed role renders HTML with 410, dynamic max-age <= 300 and noindex', async () => {
    const fetchMock = vi.fn(async () => new Response(closedHtml(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await call('p99-senior-product-designer-checkout');
    expect(response.status).toBe(410);
    expect(response.headers.get('x-robots-tag')).toBe('noindex');
    const cacheControl = response.headers.get('cache-control') ?? '';
    expect(cacheControl).toMatch(/^public, max-age=\d+$/);
    const maxAge = Number(/max-age=(\d+)/.exec(cacheControl)?.[1]);
    expect(maxAge).toBeGreaterThanOrEqual(0);
    expect(maxAge).toBeLessThanOrEqual(300);
    expect(await response.text()).toBe(closedHtml());

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [
      URL,
      RequestInit,
    ];
    expect(String(url)).toBe(
      `${BASE}/jobs/p99-senior-product-designer-checkout`,
    );
    expect((init.headers as Record<string, string>)[CLOSED_RENDER_HEADER]).toBe(
      internalSecret(),
    );
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  test('encoded-hyphen idslug gives the same 410 without double encoding the id', async () => {
    const fetchMock = vi.fn(async () => new Response(closedHtml(), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const plain = await call('p99-senior-product-designer-checkout');
    const encoded = await call('p99%2Dsenior-product-designer-checkout');
    expect(plain.status).toBe(410);
    expect(encoded.status).toBe(410);
    const [url] = fetchMock.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe(
      `${BASE}/jobs/p99-senior-product-designer-checkout`,
    );
    expect(String(url)).not.toContain('%25');
  });

  test('a rendered non-closed page is never returned as 410 (W4b-5)', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            '<html><body><div data-job-state="open">Open</div></body></html>',
            { status: 200 },
          ),
      ),
    );
    const response = await call('p99-senior-product-designer-checkout');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('x-robots-tag')).toBeNull();
    expect(await response.text()).toContain('data-job-state="open"');
  });

  test('loopback timeout or failure answers 503 no-store', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
      }),
    );
    const response = await call('p99-senior-product-designer-checkout');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('error', { status: 500 })),
    );
    const failed = await call('p99-senior-product-designer-checkout');
    expect(failed.status).toBe(503);
    expect(failed.headers.get('cache-control')).toBe('no-store');
  });

  test('not-closed roles redirect to the normal job page and malformed ids 404', async () => {
    const reopened = await call('p17-packaging-product-designer');
    expect(reopened.status).toBe(307);
    expect(reopened.headers.get('location')).toContain(
      '/jobs/p17-packaging-product-designer',
    );

    const malformed = await call('p1');
    expect(malformed.status).toBe(404);
    expect(malformed.headers.get('x-robots-tag')).toBe('noindex');
  });
});
