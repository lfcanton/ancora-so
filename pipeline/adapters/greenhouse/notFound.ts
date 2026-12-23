/**
 * `isDefinitiveNotFound` for Greenhouse (D7b, contracts C2 "404/410 on the board URL"). The Job
 * Board API answers a board that does not exist, and a job that does not, with the SAME body:
 * `404 application/json {"status":404,"error":"Job not found"}` (captured 2026-12-22). Only that
 * shape counts toward `gone`; a 404 from a proxy (an HTML page, an empty body, any other JSON) is
 * a wrong path or an outage, not the ATS saying the board is gone. A 410 is never definitive here:
 * the API has not been seen to send one (unverified), so it stays on the ladder.
 */
import type { NotFoundProbe } from '../../core/adapter.ts';

/**
 * An error body of at most this many characters is probed; a longer one is NOT definitive (D7b-1):
 * the probe never judges half a body. The adapter also requires the answer to come from the index URL.
 */
export const PROBE_BODY_LIMIT = 2_000;

/**
 * The media type of a `Content-Type` header: the type token only, lower-case, parameters (`; charset=utf-8`) dropped.
 * A value containing a comma is a LIST of types (`application/json; charset=utf-8, text/html`), not one: it has no
 * media type here (D8c-2), so it never equals the one the rule asks for.
 */
function mediaType(contentType: string): string {
  if (contentType.includes(',')) return '';
  return (contentType.split(';', 1)[0] ?? '').trim().toLowerCase();
}

export function isDefinitiveNotFound(probe: NotFoundProbe): boolean {
  if (probe.status !== 404) return false;
  if (probe.contentType === null || mediaType(probe.contentType) !== 'application/json') return false;
  if (probe.bodyText === null) return false;
  let body: unknown;
  try {
    body = JSON.parse(probe.bodyText);
  } catch {
    return false;
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return false;
  const { status, error } = body as { status?: unknown; error?: unknown };
  return status === 404 && error === 'Job not found';
}
