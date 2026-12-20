import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { searchParamsToFilters } from './lib/filters';
import {
  bucketSlug,
  decideRegionRewrite,
  publicPathKind,
  regionFromBucketSlug,
} from './lib/region';

/**
 * Region bucket proxy (row W2b, AC-R4 / spec section 2).
 *
 * - `/` with no valid `region` parameter is rewritten internally to
 *   `/r/{bucketSlug}` keeping the original query string; the URL in the
 *   browser never changes and no cookie or device storage is set.
 * - A valid explicit `region` parameter is its own cache key and passes.
 * - Direct external requests to `/r/...` are not a public URL: they return
 *   404 with `X-Robots-Tag: noindex`. The proxy rewrite does not re-enter the
 *   proxy; the public `/` response stays indexable.
 * - `x-jb-region-bucket` exposes the bucket on `/` responses for tests.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === '/r' || pathname.startsWith('/r/')) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'X-Robots-Tag': 'noindex',
      },
    });
  }

  // R1 rewrites only the root path; field paths are reserved, never rewritten.
  if (publicPathKind(pathname) !== 'root') return NextResponse.next();

  // Keep the original query string exactly as received.
  const rawSearch = new URL(request.url).search;
  const country = request.headers.get('x-vercel-ip-country');
  const decision = decideRegionRewrite({
    pathname,
    searchParams: rawSearch,
    country,
  });

  if ('rewriteTo' in decision) {
    const [rewritePath] = decision.rewriteTo.split('?');
    const slug = rewritePath.slice('/r/'.length);
    const region = regionFromBucketSlug(slug);
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set('x-jb-region-bucket', slug);
    const response = NextResponse.rewrite(
      new URL(decision.rewriteTo, request.url),
      { request: { headers: requestHeaders } },
    );
    if (region) response.headers.set('x-jb-region-bucket', bucketSlug(region));
    return response;
  }

  // Valid explicit region: do not rewrite; still expose the bucket for tests.
  const parsed = searchParamsToFilters(new URLSearchParams(rawSearch), {
    regionFromLocation: 'all',
  });
  const response = NextResponse.next();
  response.headers.set('x-jb-region-bucket', bucketSlug(parsed.filters.region));
  return response;
}

export const config = {
  matcher: ['/', '/r/:path*'],
};
