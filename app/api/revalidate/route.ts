/**
 * Snapshot revalidation route (row W10b, AC-RD-10; design 4.7 step 8).
 *
 * `POST /api/revalidate` is the publisher's authenticated signal that the
 * Redis pointer `snapshot:current` has advanced. Every other method answers
 * 405. It accepts ONLY a request whose `authorization` header is exactly
 * `Bearer <REVALIDATE_SECRET>`:
 * - `REVALIDATE_SECRET` comes from the server environment. When it is unset
 *   or empty the route answers 503 and authenticates nobody.
 * - A wrong or missing secret is 401 with an empty body and no hint. The
 *   comparison is constant-time (SHA-256 digests + `timingSafeEqual`); the
 *   header is never trimmed, parsed or logged.
 * - The response is always `Cache-Control: no-store`.
 * - The body is ignored and capped at 1 KB: a declared size over 1,024 bytes
 *   answers 413 before the stream is read, and an undeclared stream that
 *   passes the cap is cancelled and answers 413.
 *
 * Success is 204 with an empty body and does one thing: it drops the
 * in-process pointer memo of the snapshot reader (so the next request reads
 * the new pointer without waiting for the 30 s memo) and calls Next's
 * `revalidatePath('/', 'layout')`.
 *
 * Environment (documented here because README's run section names no env):
 *   `REVALIDATE_SECRET` — shared secret set on the web deployment and in the
 *   publisher workflow. Unset or empty disables this route (503).
 *
 * `proxy.ts` excludes `/api/*` in its matcher, so the proxy never intercepts
 * this route. No Next import lives in `lib/`.
 */
import { createHash, timingSafeEqual } from 'node:crypto';
import { revalidatePath } from 'next/cache';
import { invalidateDefaultSnapshotPointerMemo } from '@/lib/data/snapshot/request';

export const dynamic = 'force-dynamic';

export const MAX_REVALIDATE_BODY_BYTES = 1024;

function emptyResponse(
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(null, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function methodNotAllowed(): Response {
  return emptyResponse(405, { Allow: 'POST' });
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftDigest = createHash('sha256').update(left, 'utf8').digest();
  const rightDigest = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftDigest, rightDigest);
}

function isAuthorized(request: Request, secret: string): boolean {
  const header = request.headers.get('authorization');
  if (header === null) return false;
  return constantTimeEqual(header, `Bearer ${secret}`);
}

/**
 * True when the body is absent or within the cap. A declared Content-Length
 * over the cap returns false before the body stream is touched; an undeclared
 * stream is cancelled as soon as it passes the cap.
 */
async function bodyWithinCap(request: Request): Promise<boolean> {
  const declared = request.headers.get('content-length');
  if (declared !== null) {
    const trimmed = declared.trim();
    if (/^\d+$/.test(trimmed)) {
      const size = Number(trimmed);
      if (Number.isFinite(size) && size > MAX_REVALIDATE_BODY_BYTES) {
        return false;
      }
    }
  }
  const body = request.body;
  if (body === null) return true;
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return true;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > MAX_REVALIDATE_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return false;
      }
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return false;
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowed();

  const secret = process.env.REVALIDATE_SECRET;
  if (typeof secret !== 'string' || secret.length === 0) {
    return emptyResponse(503);
  }
  if (!isAuthorized(request, secret)) return emptyResponse(401);
  if (!(await bodyWithinCap(request))) return emptyResponse(413);

  try {
    invalidateDefaultSnapshotPointerMemo();
    revalidatePath('/', 'layout');
  } catch {
    return emptyResponse(500);
  }
  return emptyResponse(204);
}

export function GET(): Response {
  return methodNotAllowed();
}

export function HEAD(): Response {
  return methodNotAllowed();
}

export function PUT(): Response {
  return methodNotAllowed();
}

export function PATCH(): Response {
  return methodNotAllowed();
}

export function DELETE(): Response {
  return methodNotAllowed();
}

export function OPTIONS(): Response {
  return methodNotAllowed();
}
