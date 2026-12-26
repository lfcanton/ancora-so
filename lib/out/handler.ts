/**
 * `/out/{id}?loc={n}` response logic (W5, AC-M1), kept out of `next/*`.
 *
 * Resolves the original apply URL from the pinned snapshot for one request,
 * answers 302 when allowed, and never caches or guesses a URL. Non-ok states
 * redirect to the posting's facts page (uncached) when the id is known, or
 * answer 404/503 without echoing input or internals.
 */
import {
  getJob,
  requestNow,
  resolveOut,
  type DataResult,
  type JobPayload,
  type ResolveOutPayload,
  type TimeInput,
} from '../data';
import { canonicalJobPath } from '../job-page/slug';
import {
  dispatchClick,
  getClickSink,
  isKnownBot,
  type ClickSink,
} from '../metrics';
import { parseOptionalLocFromParams } from './loc';

export interface OutDeps {
  now: () => Date;
  resolveOut: (id: string, loc: unknown, options: { now: TimeInput }) => DataResult<ResolveOutPayload>;
  getJob: (id: string, options: { now: TimeInput }) => DataResult<JobPayload>;
  sink: ClickSink;
  isBot: (userAgent: string | null) => boolean;
}

function defaultDeps(): OutDeps {
  return {
    now: requestNow,
    resolveOut,
    getJob,
    sink: getClickSink(),
    isBot: isKnownBot,
  };
}

const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  'Cache-Control': 'no-store',
};

function textResponse(
  status: 404 | 503,
  body: string,
  extraHeaders: Readonly<Record<string, string>>,
): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      ...NO_STORE_HEADERS,
      'X-Robots-Tag': 'noindex',
      ...extraHeaders,
    },
  });
}

function redirectResponse(
  location: string,
  headers: Readonly<Record<string, string>>,
): Response {
  return new Response(null, {
    status: 302,
    headers: {
      Location: location,
      ...NO_STORE_HEADERS,
      ...headers,
    },
  });
}

function applyRedirect(url: string): Response {
  return redirectResponse(url, {
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
  });
}

function factsRedirect(path: string): Response {
  return redirectResponse(path, {
    'Referrer-Policy': 'no-referrer',
    'X-Robots-Tag': 'noindex, nofollow',
  });
}

/** Defence in depth: only a plain absolute https URL without credentials may be redirected to. */
export function isAllowedApplyUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length === 0) return false;
  if (/[\s\u0000-\u001f\u007f\\]/.test(value)) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:') return false;
  if (parsed.hostname === '') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;
  return true;
}

/** UTC calendar day for the click key; never the client clock or a local zone. */
export function utcDay(date: Date): string | null {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

function factsPathFor(
  id: string,
  now: TimeInput,
  deps: OutDeps,
): string {
  let title: string | null = null;
  const job = deps.getJob(id, { now });
  if (job.status === 'ok') {
    title = job.data.job.title;
  } else if (job.status === 'closed') {
    title = job.tombstone.title;
  } else if (job.status === 'unavailable' && typeof job.title === 'string') {
    title = job.title;
  }
  if (typeof title !== 'string' || title.trim() === '') return '/';
  return canonicalJobPath(id, title);
}

/** Generic 503 used when the pinned snapshot or a detail pack cannot load. */
export function outUnavailableResponse(): Response {
  return textResponse(503, 'Service Unavailable', {});
}

export function handleOutRequest(
  request: Request,
  id: string,
  overrides?: Partial<OutDeps>,
): Response {
  try {
    const deps: OutDeps = { ...defaultDeps(), ...overrides };
    const url = new URL(request.url);
    const loc = parseOptionalLocFromParams(url.searchParams);
    if (loc.present && loc.value === null) {
      return textResponse(404, 'Not Found', {});
    }

    const now = deps.now();
    const result = deps.resolveOut(id, loc.value, { now });

    switch (result.status) {
      case 'ok': {
        const target = result.data.url;
        if (!isAllowedApplyUrl(target)) {
          // Never echo or redirect to a URL that failed the https check.
          return textResponse(503, 'Service Unavailable', {});
        }
        if (!deps.isBot(request.headers.get('user-agent'))) {
          const day = utcDay(now);
          if (day !== null) {
            dispatchClick(deps.sink, { day, posting: id });
          }
        }
        return applyRedirect(target);
      }
      case 'unavailable':
      case 'closed':
        return factsRedirect(factsPathFor(id, now, deps));
      case 'notFound':
        return textResponse(404, 'Not Found', {});
      case 'error':
        return textResponse(503, 'Service Unavailable', {});
    }
  } catch {
    return textResponse(503, 'Service Unavailable', {});
  }
}
