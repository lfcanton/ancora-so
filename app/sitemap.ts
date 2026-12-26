import type { MetadataRoute } from 'next';
import { getResults, requestNow, type ReadOptions } from '@/lib/data';
import { isFixtureSource } from '@/lib/data/snapshot/adapters';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import { canonicalJobPath } from '@/lib/job-page/slug';
import { absoluteUrl } from '@/lib/site';

// Generated per request: the sitemap reflects the current clock (expiry at
// request time) instead of a build-time snapshot.
export const dynamic = 'force-dynamic';

const STATIC_PATHS = ['/', '/companies', '/about'] as const;

export interface SitemapOptions {
  /** Test seam: request time; production reads the request clock. */
  now?: string | number | Date;
  /** Test seam: snapshot source; production reads the default fixture source. */
  source?: ReadOptions['source'];
}

function nowMillis(now: string | number | Date): number {
  if (now instanceof Date) return now.getTime();
  if (typeof now === 'number') return now;
  return Date.parse(now);
}

/**
 * A lastModified timestamp is emitted only when it is a real time: a valid
 * date at or before the request clock. Missing, invalid or future values are
 * omitted rather than shown as a false fact (principle 1).
 */
function realLastModified(
  verifiedAt: string | null | undefined,
  nowMs: number,
): Date | undefined {
  if (typeof verifiedAt !== 'string' || verifiedAt.trim() === '') return undefined;
  const ms = Date.parse(verifiedAt);
  if (!Number.isFinite(ms)) return undefined;
  if (!Number.isFinite(nowMs) || ms > nowMs) return undefined;
  return new Date(ms);
}

/**
 * Build the sitemap for `options.now` from the snapshot read through
 * `lib/data` only (principle 6). Static pages are always listed. Open jobs
 * come from `getResults` at request time, so expired, unavailable, closed and
 * unknown ids never appear and a posting that expires between two requests
 * disappears from the next one. On a data error the job list fails closed to
 * the static pages.
 */
export function buildSitemap(
  options: SitemapOptions = {},
): MetadataRoute.Sitemap {
  const now = options.now ?? requestNow().toISOString();
  const readOptions: ReadOptions = {
    now,
    ...(options.source !== undefined ? { source: options.source } : {}),
  };
  const entries: MetadataRoute.Sitemap = STATIC_PATHS.map((path) => ({
    url: absoluteUrl(path),
  }));

  const result = getResults({}, readOptions);
  if (result.status !== 'ok') return entries;

  const nowMs = nowMillis(now);
  const seenIds = new Set<string>();
  for (const row of result.data.rows) {
    if (seenIds.has(row.id)) continue;
    seenIds.add(row.id);
    const lastModified = realLastModified(row.verified_at, nowMs);
    entries.push({
      url: absoluteUrl(canonicalJobPath(row.id, row.title)),
      ...(lastModified !== undefined ? { lastModified } : {}),
    });
  }
  return entries;
}

export default function sitemap(): MetadataRoute.Sitemap {
  const now = requestNow().toISOString();
  if (isFixtureSource()) return buildSitemap({ now });
  // Next awaits an async sitemap return; the fixture path stays synchronous.
  return getRequestSnapshot().then((opened) =>
    opened.ok
      ? buildSitemap({ now, source: opened.source })
      : STATIC_PATHS.map((path) => ({ url: absoluteUrl(path) })),
  ) as unknown as MetadataRoute.Sitemap;
}
