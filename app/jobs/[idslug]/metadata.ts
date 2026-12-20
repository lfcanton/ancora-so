import type { Metadata } from 'next';
import { getJob, requestNow, type ReadOptions } from '@/lib/data';
import {
  canonicalJobPath,
  jobMetaDescription,
  jobMetaTitle,
  parseJobIdSlug,
  toJobFacts,
} from '@/lib/job-page';

export interface JobMetadataInput {
  idslug: string;
  /** Test seam: request time as ISO; production reads the request clock. */
  now?: string;
  /** Test seam: snapshot source; production reads the default fixture source. */
  source?: ReadOptions['source'];
}

/**
 * Metadata for an open job facts page (spec §2 indexing, AC-K23): canonical
 * clean URL, index/follow and a description built from the facts only.
 * Non-open states are W4b; for now they return the not-found metadata.
 */
export function jobMetadata({
  idslug,
  now,
  source,
}: JobMetadataInput): Metadata {
  const parsed = parseJobIdSlug(idslug);
  if (!parsed) {
    return { title: 'Not found · Job Board', robots: { index: false } };
  }
  const result = getJob(parsed.id, {
    now: now ?? requestNow().toISOString(),
    ...(source !== undefined ? { source } : {}),
  });
  if (result.status !== 'ok') {
    return { title: 'Not found · Job Board', robots: { index: false } };
  }
  const facts = toJobFacts(result.data);
  const title = jobMetaTitle(facts);
  const description = jobMetaDescription(facts);
  const canonical = canonicalJobPath(result.data.job.id, result.data.job.title);
  return {
    title,
    description,
    alternates: { canonical },
    robots: { index: true, follow: true },
    openGraph: {
      title,
      description,
      type: 'website',
      url: canonical,
    },
  };
}
