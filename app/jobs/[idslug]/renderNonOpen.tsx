/**
 * One seam for every non-open /jobs/{id}-{slug} state (W4a/W4b): closed,
 * unavailable, unknown and error. Open jobs are rendered by the page above;
 * this switch keeps the union exhaustive and picks each state's UI.
 */
import type { ReactElement } from 'react';
import { notFound } from 'next/navigation';
import type { DataResult, JobPayload } from '@/lib/data';
import {
  allRolesHrefForField,
  canonicalJobPath,
  closedJobField,
  toClosedJobFacts,
  unavailableTimestamp,
} from '@/lib/job-page';
import JobPageClient from './JobPageClient';
import UnavailableJobClient from './UnavailableJobClient';

export type NonOpenJobResult = Exclude<DataResult<JobPayload>, { status: 'ok' }>;

export interface RenderNonOpenContext {
  /** Request time (ISO) used for the client-anchored clock. */
  now: string;
}

export function renderNonOpen(
  result: NonOpenJobResult,
  context: RenderNonOpenContext,
): ReactElement {
  switch (result.status) {
    case 'closed': {
      const facts = toClosedJobFacts(result);
      const canonicalPath = canonicalJobPath(facts.id, facts.title);
      const allRolesHref = allRolesHrefForField(closedJobField(result));
      return (
        <JobPageClient
          facts={facts}
          serverNow={context.now}
          verifiedAt={result.tombstone.closed_at}
          allRolesHref={allRolesHref}
          canonicalPath={canonicalPath}
        />
      );
    }
    case 'unavailable': {
      const timestamp = unavailableTimestamp(result);
      return (
        <UnavailableJobClient
          serverNow={context.now}
          timestamp={timestamp}
        />
      );
    }
    case 'error':
      // W4b-10: a transient getJob error fails closed to unavailable with no
      // check time (never a permanent 404 for a crawler).
      return (
        <UnavailableJobClient
          serverNow={context.now}
          timestamp={null}
          showCheckTime={false}
        />
      );
    case 'notFound':
      return notFound();
  }
  const exhaustive: never = result;
  return exhaustive;
}
