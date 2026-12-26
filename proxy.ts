import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getJob, requestNow } from './lib/data';
import { jobDetailIds, openRequestSnapshot } from './lib/data/snapshot/request';
import { isFixtureSource } from './lib/data/snapshot/adapters';
import { searchParamsToFilters } from './lib/filters';
import { jobPageStatus } from './lib/job-page/status';
import { decodeJobPathSegment, parseJobIdSlug } from './lib/job-page/slug';
import {
  CLOSED_RENDER_HEADER,
  CLOSED_REWRITE_HEADER,
  internalSecret,
  matchesInternalToken,
  stripInternalHeaders,
} from './lib/internalToken';
import {
  bucketSlug,
  decideRegionRewrite,
  publicPathKind,
  regionFromBucketSlug,
} from './lib/region';
import { isHiddenRouteGroupPath } from './lib/routeGroupPath';

function hiddenNotFound(): NextResponse {
  return new NextResponse('Not Found', {
    status: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'X-Robots-Tag': 'noindex',
    },
  });
}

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
 *
 * Row W4b:
 * - Route-group/interception paths (`/(.)jobs/...`, encoded variants) are
 *   never public URLs: 404 + noindex before anything else.
 * - Confirmed closures really return HTTP 410 (AC-D2). A server component
 *   cannot set the response status and Next dev forces Cache-Control no-store
 *   on page renders, so a closed document request is rewritten to the
 *   `/job-closed/[idslug]` route handler: it renders the same job page route
 *   (same UI and metadata) and wraps the HTML with status 410 and the closed
 *   cache policy. Next strips the flight headers (rsc, ...) before the proxy
 *   runs, so a soft navigation to a closed id is rewritten the same way, gets
 *   HTML and falls back to the full 410 page (W4b-3).
 * - The internal render/rewrite markers carry a per-process secret and any
 *   inbound copy is stripped, so a forged header has no effect (W4b-1).
 */
function rewriteClosedJob(
  request: NextRequest,
  raw: string,
  headers: Headers,
): NextResponse {
  const decoded = decodeJobPathSegment(raw);
  const destination = new URL(
    `/job-closed/${encodeURIComponent(decoded ?? raw)}`,
    request.url,
  );
  destination.search = request.nextUrl.search;
  headers.set(CLOSED_REWRITE_HEADER, internalSecret());
  return NextResponse.rewrite(destination, {
    request: { headers },
  });
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const rawPath = (() => {
    try {
      return new URL(request.url).pathname;
    } catch {
      return pathname;
    }
  })();

  if (
    isHiddenRouteGroupPath(rawPath) ||
    isHiddenRouteGroupPath(pathname)
  ) {
    return hiddenNotFound();
  }

  const hasMarkerHeaders =
    request.headers.has(CLOSED_RENDER_HEADER) ||
    request.headers.has(CLOSED_REWRITE_HEADER);
  const headers = stripInternalHeaders(request.headers);
  // Next strips the flight headers (rsc, next-router-state-tree, ...) from the
  // request it hands to the proxy and restores them afterwards only when the
  // response carries request-header overrides. Passing an override on every
  // pass-through would therefore drop the navigation protocol, so only strip
  // markers with an override when the inbound request actually carried one.
  const passThrough = () =>
    hasMarkerHeaders
      ? NextResponse.next({ request: { headers } })
      : NextResponse.next();
  const trustedRender = matchesInternalToken(
    request.headers.get(CLOSED_RENDER_HEADER),
  );
  const trustedRewrite = matchesInternalToken(
    request.headers.get(CLOSED_REWRITE_HEADER),
  );

  if (pathname.startsWith('/jobs/')) {
    if (trustedRender) {
      return passThrough();
    }
    const raw = pathname.slice('/jobs/'.length);
    const parsed = parseJobIdSlug(raw);
    if (parsed) {
      if (isFixtureSource()) {
        const result = getJob(parsed.id, {
          now: requestNow().toISOString(),
        });
        if (jobPageStatus(result) === 'closed') {
          return rewriteClosedJob(request, raw, headers);
        }
      } else {
        // Live source: the proxy runs outside the render request's React
        // cache, so it opens its own snapshot for the closed-job rewrite
        // only; the page re-renders and verifies the closed marker itself.
        // Next awaits an async proxy return; the fixture path stays
        // synchronous for existing callers and tests.
        return (async () => {
          const opened = await openRequestSnapshot();
          if (opened.ok) {
            await opened.ensureDetails(jobDetailIds(opened.source, parsed.id));
            const result = getJob(parsed.id, {
              now: requestNow().toISOString(),
              source: opened.source,
            });
            if (jobPageStatus(result) === 'closed') {
              return rewriteClosedJob(request, raw, headers);
            }
          }
          return passThrough();
        })() as unknown as NextResponse;
      }
    }
    return passThrough();
  }

  if (pathname === '/job-closed' || pathname.startsWith('/job-closed/')) {
    if (trustedRewrite) {
      return NextResponse.next();
    }
    return hiddenNotFound();
  }

  if (pathname === '/r' || pathname.startsWith('/r/')) {
    return hiddenNotFound();
  }

  // R1 rewrites only the root path; field paths are reserved, never rewritten.
  if (publicPathKind(pathname) !== 'root') {
    return passThrough();
  }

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
    const requestHeaders = new Headers(headers);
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
  const response = passThrough();
  response.headers.set('x-jb-region-bucket', bucketSlug(parsed.filters.region));
  return response;
}

export const config = {
  // Run on every document path (except APIs and Next assets) so encoded or
  // route-group-shaped paths such as `/(.)jobs/...` and `/@peek/...` cannot
  // slip past the proxy matcher. Unmatched paths fall through with next().
  matcher: ['/((?!api|_next|favicon.ico).*)'],
};
