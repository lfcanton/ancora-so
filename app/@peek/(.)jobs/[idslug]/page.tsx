import type { Metadata } from 'next';
import { notFound, permanentRedirect } from 'next/navigation';
import { getJob, requestNow } from '@/lib/data';
import {
  canonicalJobRedirect,
  parseJobIdSlug,
  slugifyJobTitle,
  toJobFacts,
  unavailableTimestamp,
} from '@/lib/job-page';
import { jobMetadata } from '../../../jobs/[idslug]/metadata';
import PeekRouteClient, { type PeekRouteUnavailable } from './PeekRouteClient';

export const dynamic = 'force-dynamic';

interface PeekPageProps {
  params: Promise<{ idslug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({
  params,
}: Pick<PeekPageProps, 'params'>): Promise<Metadata> {
  const { idslug } = await params;
  return jobMetadata({ idslug });
}

export default async function PeekPage({
  params,
  searchParams,
}: PeekPageProps) {
  const { idslug } = await params;
  const parsed = parseJobIdSlug(idslug);
  if (!parsed) notFound();

  const now = requestNow().toISOString();
  const result = getJob(parsed.id, { now });
  if (result.status === 'notFound') {
    notFound();
  }

  if (result.status === 'unavailable' || result.status === 'error') {
    const unavailable: PeekRouteUnavailable = {
      timestamp:
        result.status === 'unavailable' ? unavailableTimestamp(result) : null,
      noTime: result.status === 'error',
    };
    return (
      <PeekRouteClient
        jobId={parsed.id}
        unavailable={unavailable}
        serverNow={now}
      />
    );
  }

  // Closed jobs never reach the intercepted peek route: the proxy strips the
  // flight headers before it runs, so a soft navigation to a closed id gets
  // the `/job-closed/...` HTML and the client falls back to the full 410 page
  // (W4b-3). Only open and unavailable jobs render in the panel.
  if (result.status !== 'ok') notFound();

  const { job } = result.data;
  if (parsed.slug !== slugifyJobTitle(job.title)) {
    permanentRedirect(
      canonicalJobRedirect(job.id, job.title, await searchParams),
    );
  }
  const facts = toJobFacts(result.data);
  return (
    <PeekRouteClient
      jobId={facts.id}
      job={facts}
      verifiedAt={result.data.receipt.verified_at}
      serverNow={now}
    />
  );
}
