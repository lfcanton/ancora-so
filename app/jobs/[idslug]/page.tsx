import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getJob, requestNow } from '@/lib/data';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import { jobDetailIds } from '@/lib/data/snapshot/request';
import {
  allRolesHrefForField,
  canonicalJobPath,
  canonicalJobRedirect,
  parseJobIdSlug,
  slugifyJobTitle,
  toJobFacts,
} from '@/lib/job-page';
import JobPageClient from './JobPageClient';
import { jobMetadataForRequest } from './metadata';
import { renderNonOpen } from './renderNonOpen';
import type { SearchQueryInput } from '@/lib/job-page/slug';

// Never cached or prerendered: the page renders request-time data and must
// stay private, no-store at the framework level.
export const dynamic = 'force-dynamic';

interface JobPageProps {
  params: Promise<{ idslug: string }>;
  searchParams: Promise<SearchQueryInput>;
}

export async function generateMetadata({
  params,
}: Pick<JobPageProps, 'params'>): Promise<Metadata> {
  const { idslug } = await params;
  return jobMetadataForRequest({ idslug });
}

export default async function Page({ params, searchParams }: JobPageProps) {
  const { idslug } = await params;
  const parsed = parseJobIdSlug(idslug);
  if (!parsed) notFound();

  const now = requestNow().toISOString();
  const opened = await getRequestSnapshot();
  if (!opened.ok) {
    return renderNonOpen(
      { status: 'error', message: opened.error.message },
      { now },
    );
  }
  await opened.ensureDetails(jobDetailIds(opened.source, parsed.id));
  const result = getJob(parsed.id, { now, source: opened.source });
  if (result.status !== 'ok') return renderNonOpen(result, { now });

  const { job } = result.data;
  if (parsed.slug !== slugifyJobTitle(job.title)) {
    permanentRedirect(
      canonicalJobRedirect(job.id, job.title, await searchParams),
    );
  }

  const facts = toJobFacts(result.data);
  const canonicalPath = canonicalJobPath(job.id, job.title);
  const allRolesHref = allRolesHrefForField(job.field);
  return (
    <JobPageClient
      facts={facts}
      serverNow={now}
      verifiedAt={result.data.receipt.verified_at}
      allRolesHref={allRolesHref}
      canonicalPath={canonicalPath}
    />
  );
}
