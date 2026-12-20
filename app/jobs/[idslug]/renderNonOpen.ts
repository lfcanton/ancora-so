/**
 * One seam for every non-open /jobs/{id}-{slug} state (W4a).
 *
 * W4a renders open jobs only: closed (410), unavailable (200 nope), unknown
 * (404) and error all fall through to notFound() here. W4b replaces this one
 * switch with each state's response and metadata; the `never` check keeps the
 * union exhaustive when the data result grows.
 */
import { notFound } from 'next/navigation';
import type { DataResult, JobPayload } from '@/lib/data';

export type NonOpenJobResult = Exclude<DataResult<JobPayload>, { status: 'ok' }>;

export function renderNonOpen(result: NonOpenJobResult): never {
  switch (result.status) {
    case 'unavailable':
    case 'closed':
    case 'notFound':
    case 'error':
      return notFound();
  }
  const exhaustive: never = result;
  return exhaustive;
}
