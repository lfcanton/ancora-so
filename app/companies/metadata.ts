import type { Metadata } from 'next';

/** Companies page metadata (row W8, spec §Indexing: `/companies` is indexable). */
export const COMPANIES_TITLE = 'Companies we check · Job Board';
export const COMPANIES_DESCRIPTION =
  'Every company we follow, where its roles come from and when we last read them.';
export const COMPANIES_CANONICAL = '/companies';

export function companiesMetadata(): Metadata {
  return {
    title: COMPANIES_TITLE,
    description: COMPANIES_DESCRIPTION,
    // Relative until the site origin is decided (backlog 100 / W9).
    alternates: { canonical: COMPANIES_CANONICAL },
    robots: { index: true, follow: true },
    openGraph: {
      title: COMPANIES_TITLE,
      description: COMPANIES_DESCRIPTION,
      type: 'website',
      url: COMPANIES_CANONICAL,
    },
  };
}
