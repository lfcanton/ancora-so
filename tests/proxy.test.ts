import { describe, expect, test } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '../proxy';
import {
  CLOSED_RENDER_HEADER,
  CLOSED_REWRITE_HEADER,
  internalSecret,
} from '../lib/internalToken';

const BASE = 'http://localhost:3100';
const OPEN_PATH = '/jobs/p1-senior-product-designer';
const CLOSED_PATH = '/jobs/p99-senior-product-designer-checkout';

function request(path: string, headers: Record<string, string> = {}) {
  return new NextRequest(`${BASE}${path}`, { headers });
}

function overrideHeaders(response: Response): Map<string, string> {
  const raw = response.headers.get('x-middleware-override-headers') ?? '';
  const map = new Map<string, string>();
  for (const key of raw.split(',').filter(Boolean)) {
    map.set(key.toLowerCase(), response.headers.get(`x-middleware-request-${key}`) ?? '');
  }
  return map;
}

describe('proxy W4b guards', () => {
  test('route-group and encoded interception paths are 404 + noindex before anything else', () => {
    for (const path of [
      '/(.)jobs/p99-senior-product-designer-checkout',
      '/(.)jobs/p1-senior-product-designer',
      '/%28.%29jobs/p99-senior-product-designer-checkout',
      '/%28%2E%29jobs/p99-senior-product-designer-checkout',
      '/%28%2e%29jobs/p1-senior-product-designer',
      '/%2528.%2529jobs/p99-senior-product-designer-checkout',
      '/%2528%252E%2529jobs/p1-senior-product-designer',
    ]) {
      const response = proxy(request(path));
      expect(response.status, path).toBe(404);
      expect(response.headers.get('x-robots-tag'), path).toBe('noindex');
      expect(response.headers.get('x-middleware-rewrite'), path).toBeNull();
      expect(response.headers.get('x-middleware-next'), path).toBeNull();
    }
  });

  test('closed document request rewrites to the internal route with a secret rewrite marker', () => {
    const response = proxy(request(CLOSED_PATH));
    expect(response.headers.get('x-middleware-next')).toBeNull();
    const target = response.headers.get('x-middleware-rewrite') ?? '';
    expect(target).toContain('/job-closed/p99-senior-product-designer-checkout');
    const headers = overrideHeaders(response);
    expect(headers.get(CLOSED_REWRITE_HEADER)).toBe(internalSecret());
    expect(headers.get(CLOSED_REWRITE_HEADER)).not.toBe('1');
  });

  test('open document request passes with markers stripped', () => {
    const response = proxy(request(OPEN_PATH));
    expect(response.headers.get('x-middleware-next')).toBe('1');
    const headers = overrideHeaders(response);
    expect(headers.has(CLOSED_RENDER_HEADER)).toBe(false);
    expect(headers.has(CLOSED_REWRITE_HEADER)).toBe(false);
  });

  test('forged marker headers have no trust and are stripped', () => {
    for (const value of ['1', 'true', internalSecret() + 'x']) {
      // Open job stays open even with a forged render/rewrite marker.
      const open = proxy(
        request(OPEN_PATH, {
          [CLOSED_RENDER_HEADER]: value,
          [CLOSED_REWRITE_HEADER]: value,
        }),
      );
      expect(open.headers.get('x-middleware-next')).toBe('1');
      const openHeaders = overrideHeaders(open);
      expect(openHeaders.has(CLOSED_RENDER_HEADER)).toBe(false);
      expect(openHeaders.has(CLOSED_REWRITE_HEADER)).toBe(false);

      // Closed job still takes the real rewrite path, never the 200 render.
      const closed = proxy(
        request(CLOSED_PATH, {
          [CLOSED_RENDER_HEADER]: value,
          [CLOSED_REWRITE_HEADER]: value,
        }),
      );
      expect(closed.headers.get('x-middleware-next')).toBeNull();
      expect(closed.headers.get('x-middleware-rewrite')).toContain(
        '/job-closed/p99-senior-product-designer-checkout',
      );
    }

    // Direct /job-closed with a forged rewrite marker stays a 404.
    const direct = proxy(
      request('/job-closed/p99-senior-product-designer-checkout', {
        [CLOSED_REWRITE_HEADER]: '1',
        [CLOSED_RENDER_HEADER]: '1',
      }),
    );
    expect(direct.status).toBe(404);
    expect(direct.headers.get('x-robots-tag')).toBe('noindex');
  });

  test('the real secret reaches the internal render and rewrite paths only', () => {
    const render = proxy(
      request(CLOSED_PATH, { [CLOSED_RENDER_HEADER]: internalSecret() }),
    );
    expect(render.headers.get('x-middleware-next')).toBe('1');
    expect(render.headers.get('x-middleware-rewrite')).toBeNull();

    const rewrite = proxy(
      request('/job-closed/p99-senior-product-designer-checkout', {
        [CLOSED_REWRITE_HEADER]: internalSecret(),
      }),
    );
    expect(rewrite.headers.get('x-middleware-next')).toBe('1');
    expect(rewrite.status).toBe(200);
  });

  test('encoded-hyphen closed URL rewrites without double encoding', () => {
    const response = proxy(
      request('/jobs/p99%2Dsenior-product-designer-checkout'),
    );
    const target = response.headers.get('x-middleware-rewrite') ?? '';
    expect(target).toContain('/job-closed/p99-senior-product-designer-checkout');
    expect(target).not.toContain('%25');
  });
});

describe('proxy W9 public routes', () => {
  test('/about, /robots.txt and /sitemap.xml are never rewritten, with or without a region header', () => {
    for (const path of [
      '/about',
      '/about?ref=footer',
      '/robots.txt',
      '/sitemap.xml',
    ]) {
      const headerSets: Array<Record<string, string>> = [
        {},
        { 'x-vercel-ip-country': 'US' },
        { 'x-vercel-ip-country': 'ES' },
        { cookie: 'region=eu' },
      ];
      for (const headers of headerSets) {
        const response = proxy(request(path, headers));
        expect(response.headers.get('x-middleware-next'), path).toBe('1');
        expect(response.headers.get('x-middleware-rewrite'), path).toBeNull();
        expect(response.status, path).toBe(200);
      }
    }
  });

  test('/about, /robots.txt and /sitemap.xml never carry a region bucket header of their own', () => {
    for (const path of ['/about', '/robots.txt', '/sitemap.xml']) {
      const response = proxy(request(path, { 'x-vercel-ip-country': 'ES' }));
      expect(response.headers.get('x-jb-region-bucket'), path).toBeNull();
    }
  });
});
