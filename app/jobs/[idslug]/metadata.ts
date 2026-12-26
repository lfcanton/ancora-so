import type { Metadata } from 'next';
import { PRODUCT_NAME } from '@/lib/brand';
import { getJob, requestNow, type ReadOptions } from '@/lib/data';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import { jobDetailIds } from '@/lib/data/snapshot/request';
import {
  canonicalJobPath,
  jobMetaDescription,
  jobMetaTitle,
  parseJobIdSlug,
  toClosedJobFacts,
  toJobFacts,
} from '@/lib/job-page';
import { absoluteUrl } from '@/lib/site';

export interface JobMetadataInput {
  idslug: string;
  /** Test seam: request time as ISO; production reads the request clock. */
  now?: string;
  /** Test seam: snapshot source; production reads the default fixture source. */
  source?: ReadOptions['source'];
}

/**
 * Metadata for a job facts page (spec §2 indexing, AC-K23): open jobs get the
 * canonical clean URL, index/follow and a description built from the facts
 * only. Closed (410) and unavailable (200) states are noindex; unknown ids
 * and malformed paths get the not-found metadata (also noindex).
 */
export function jobMetadata({
  idslug,
  now,
  source,
}: JobMetadataInput): Metadata {
  const parsed = parseJobIdSlug(idslug);
  if (!parsed) {
    return { title: `Not found · ${PRODUCT_NAME}`, robots: { index: false } };
  }
  const result = getJob(parsed.id, {
    now: now ?? requestNow().toISOString(),
    ...(source !== undefined ? { source } : {}),
  });
  if (result.status === 'closed') {
    const facts = toClosedJobFacts(result);
    return {
      title: jobMetaTitle(facts),
      robots: { index: false },
    };
  }
  if (result.status === 'unavailable' || result.status === 'error') {
    return {
      title: `Role unavailable · ${PRODUCT_NAME}`,
      robots: { index: false },
    };
  }
  if (result.status !== 'ok') {
    return { title: `Not found · ${PRODUCT_NAME}`, robots: { index: false } };
  }
  const facts = toJobFacts(result.data);
  const title = jobMetaTitle(facts);
  const description = jobMetaDescription(facts);
  const canonical = absoluteUrl(
    canonicalJobPath(result.data.job.id, result.data.job.title),
  );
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

/**
 * Request-time job metadata loader (row W10a): opens the pinned snapshot and
 * makes the job's details ready before the synchronous `getJob`. A core or
 * pack failure yields the unavailable noindex metadata, never partial facts.
 */
export async function jobMetadataForRequest({
  idslug,
}: {
  idslug: string;
}): Promise<Metadata> {
  const parsed = parseJobIdSlug(idslug);
  if (!parsed) {
    return { title: `Not found · ${PRODUCT_NAME}`, robots: { index: false } };
  }
  const now = requestNow().toISOString();
  const opened = await getRequestSnapshot();
  if (!opened.ok) {
    return {
      title: `Role unavailable · ${PRODUCT_NAME}`,
      robots: { index: false },
    };
  }
  await opened.ensureDetails(jobDetailIds(opened.source, parsed.id));
  return jobMetadata({ idslug, now, source: opened.source });
}
