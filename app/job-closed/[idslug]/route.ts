/**
 * Closed job response wrapper (W4b, AC-D2).
 *
 * Next 16 server components cannot set an HTTP status, and Next dev forces
 * Cache-Control: no-store on page renders. This route handler is the internal
 * target of the proxy rewrite for a confirmed closure: it renders the normal
 * `/jobs/{id}-{slug}` page (same mapper, metadata and UI) and returns that
 * HTML with a real 410, a closed cache policy bounded by the earliest expiry
 * of the similar roles shown (at most 300 s, W4b-6) and `X-Robots-Tag:
 * noindex`. Direct public access is blocked by the proxy and the rewrite
 * marker is a per-process secret (W4b-1).
 */
import { NextResponse } from 'next/server';
import { getJob, requestNow } from '@/lib/data';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import { jobDetailIds } from '@/lib/data/snapshot/request';
import {
  closedCacheControl,
  decodeJobPathSegment,
  parseJobIdSlug,
} from '@/lib/job-page';
import {
  CLOSED_RENDER_HEADER,
  CLOSED_REWRITE_HEADER,
  internalSecret,
  matchesInternalToken,
} from '@/lib/internalToken';

export const dynamic = 'force-dynamic';

const NOT_FOUND_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'X-Robots-Tag': 'noindex',
};

const SERVICE_UNAVAILABLE_HEADERS = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'no-store',
};

const RENDER_TIMEOUT_MS = 5000;

export async function GET(
  request: Request,
  context: { params: Promise<{ idslug: string }> },
): Promise<Response> {
  if (!matchesInternalToken(request.headers.get(CLOSED_REWRITE_HEADER))) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: NOT_FOUND_HEADERS,
    });
  }
  const { idslug } = await context.params;
  const decodedIds = decodeJobPathSegment(idslug);
  const parsed = decodedIds === null ? null : parseJobIdSlug(decodedIds);
  if (!parsed || decodedIds === null) {
    return new NextResponse('Not Found', {
      status: 404,
      headers: NOT_FOUND_HEADERS,
    });
  }
  const nowIso = requestNow().toISOString();
  const opened = await getRequestSnapshot();
  let result;
  if (!opened.ok) {
    result = { status: 'error' as const, message: opened.error.message };
  } else {
    await opened.ensureDetails(jobDetailIds(opened.source, parsed.id));
    result = getJob(parsed.id, { now: nowIso, source: opened.source });
  }
  const requestUrl = new URL(request.url);
  const canonicalSegment = encodeURIComponent(decodedIds);
  if (result.status !== 'closed') {
    return NextResponse.redirect(
      new URL(`/jobs/${canonicalSegment}${requestUrl.search}`, request.url),
      307,
    );
  }

  const renderUrl = new URL(`/jobs/${canonicalSegment}`, request.url);
  renderUrl.search = requestUrl.search;
  let rendered: Response;
  try {
    rendered = await fetch(renderUrl, {
      headers: {
        Accept: 'text/html',
        [CLOSED_RENDER_HEADER]: internalSecret(),
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(RENDER_TIMEOUT_MS),
    });
  } catch {
    return new NextResponse('Service Unavailable', {
      status: 503,
      headers: SERVICE_UNAVAILABLE_HEADERS,
    });
  }
  if (!rendered.ok) {
    return new NextResponse('Service Unavailable', {
      status: 503,
      headers: SERVICE_UNAVAILABLE_HEADERS,
    });
  }
  const html = await rendered.text();
  if (!/data-job-state="closed"/.test(html)) {
    // The role stopped being closed between the two checks (W4b-5): never
    // serve an open page as a 410. Return the rendered page as-is instead.
    return new NextResponse(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
      },
    });
  }
  return new NextResponse(html, {
    status: 410,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': closedCacheControl(result, nowIso),
      'X-Robots-Tag': 'noindex',
    },
  });
}
