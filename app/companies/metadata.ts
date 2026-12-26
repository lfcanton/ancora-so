import type { Metadata } from 'next';
import { PRODUCT_NAME } from '@/lib/brand';
import { absoluteUrl } from '@/lib/site';

/** Companies page metadata (row W8, spec §Indexing: `/companies` is indexable). */
export const COMPANIES_TITLE = `Companies we check · ${PRODUCT_NAME}`;
export const COMPANIES_DESCRIPTION =
  'Every company we follow, where its roles come from and when we last read them.';
export const COMPANIES_CANONICAL = '/companies';

export function companiesMetadata(
  options: { unavailable?: boolean } = {},
): Metadata {
  const canonical = absoluteUrl(COMPANIES_CANONICAL);
  return {
    title: COMPANIES_TITLE,
    description: COMPANIES_DESCRIPTION,
    // Absolute origin from lib/site.ts (W9, backlog 100).
    alternates: { canonical },
    // Same rule as Roles: an outage page (core could not load) is noindex.
    robots: options.unavailable
      ? { index: false }
      : { index: true, follow: true },
    openGraph: {
      title: COMPANIES_TITLE,
      description: COMPANIES_DESCRIPTION,
      type: 'website',
      url: canonical,
    },
  };
}
