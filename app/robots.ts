import type { MetadataRoute } from 'next';
import { absoluteUrl } from '@/lib/site';

/**
 * robots.txt (row W9, spec §2 "Indexing"): only `/`, the facts pages of open
 * jobs, `/companies` and `/about` are indexable. APIs, redirects, the internal
 * region bucket and the 410 route are disallowed; every URL with a query
 * string is disallowed (`/*?`, the Gate C amendment that reverses this is
 * signed at J17, backlog).
 */
export const ROBOTS_DISALLOW = [
  '/api/',
  '/out/',
  '/r/',
  '/job-closed/',
  '/*?',
] as const;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [...ROBOTS_DISALLOW],
    },
    sitemap: absoluteUrl('/sitemap.xml'),
  };
}
