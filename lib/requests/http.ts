/**
 * Shared HTTP helpers for the two request-writing routes (W7).
 *
 * Both routes accept only a small JSON object (report-closed at most 1 KB,
 * suggest-company at most 4 KB so a 500-character multibyte note fits), answer
 * with a small JSON body `{ status }` that never echoes input, and always send
 * `Cache-Control: no-store`. No identifier is logged.
 */

import type { RequestStatus } from './status';

export const MAX_REQUEST_BODY_BYTES = 1024;
export const MAX_SUGGEST_REQUEST_BODY_BYTES = 4096;

function mediaType(header: string | null): string {
  if (typeof header !== 'string') return '';
  return header.split(';')[0].trim().toLowerCase();
}

/**
 * Read the body stream with a hard byte cap. As soon as the accumulated bytes
 * exceed `maxBytes` the stream is cancelled and nothing is kept, so a chunked
 * body with no Content-Length cannot buffer unbounded memory. Returns null
 * when over the cap or when the stream fails.
 */
async function readBoundedBody(
  request: Request,
  maxBytes: number,
): Promise<string | null> {
  if (request.body === null) return '';
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value === undefined) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return null;
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export type JsonObjectResult =
  | { ok: true; value: Record<string, unknown> }
  | { ok: false };

/**
 * Parse a JSON object body of at most `maxBytes`, requiring
 * `Content-Type: application/json`. Never throws and never echoes the input.
 */
export async function readJsonObject(
  request: Request,
  maxBytes: number = MAX_REQUEST_BODY_BYTES,
): Promise<JsonObjectResult> {
  try {
    if (mediaType(request.headers.get('content-type')) !== 'application/json') {
      return { ok: false };
    }
    const declared = request.headers.get('content-length');
    if (declared !== null) {
      const size = Number(declared);
      if (Number.isFinite(size) && size > maxBytes) return { ok: false };
    }
    const raw = await readBoundedBody(request, maxBytes);
    if (raw === null) return { ok: false };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return { ok: false };
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ok: false };
    }
    return { ok: true, value: parsed as Record<string, unknown> };
  } catch {
    return { ok: false };
  }
}

/** Small JSON response with no-store and no cookie; never includes input. */
export function statusResponse(
  httpStatus: number,
  status: RequestStatus,
  extraHeaders?: Record<string, string>,
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  };
  return new Response(JSON.stringify({ status }), {
    status: httpStatus,
    headers,
  });
}

/** 405 for every method other than POST. */
export function methodNotAllowedResponse(): Response {
  return statusResponse(405, 'error', { Allow: 'POST' });
}

/** Seconds until the next UTC midnight, at least 1, for Retry-After. */
export function retryAfterSeconds(now: Date): string {
  const ms = now.getTime();
  if (!Number.isFinite(ms)) return '86400';
  const midnight = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate() + 1,
  );
  return String(Math.max(1, Math.ceil((midnight - ms) / 1000)));
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function isValidDay(day: unknown): day is string {
  return typeof day === 'string' && DAY_PATTERN.test(day);
}

/** UTC calendar day `YYYY-MM-DD`, or null for an invalid date. */
export function utcDay(date: Date): string | null {
  if (!(date instanceof Date) || !Number.isFinite(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
}

/** Control characters (C0, DEL, C1) stripped from text fields. */
export function stripControlChars(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, '');
}

export const MAX_JOB_ID_LENGTH = 128;

/** Job ids are short opaque tokens from the snapshot; no whitespace/control. */
export function isValidJobId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_JOB_ID_LENGTH &&
    /^[A-Za-z0-9][A-Za-z0-9._:-]*$/.test(value)
  );
}
