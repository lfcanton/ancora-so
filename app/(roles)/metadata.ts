import type { Metadata } from 'next';
import { requestNow } from '@/lib/data';
import { loadResults, type LoadOptions } from '@/lib/roles-page/load';
import { scopeCopy } from '@/lib/roles-page/scopeCopy';
import type { RolesViewStatus } from '@/lib/roles-page/view';
import {
  resolveRolesPage,
  type RolesSearchParams,
} from './routeState';

/**
 * Error/unavailable SSR renders carry no indexable content: mark them noindex
 * in their metadata while keeping the response itself private and no-store.
 */
export function robotsForViewStatus(
  status: RolesViewStatus,
): Metadata['robots'] {
  return status === 'error' || status === 'unavailable'
    ? { index: false }
    : undefined;
}

export function rolesMetadata({
  searchParams,
  pathname = '/',
  regionBucket = null,
  robots,
  now,
  source,
}: {
  searchParams: RolesSearchParams;
  pathname?: string;
  regionBucket?: string | null;
  robots?: Metadata['robots'];
  /** Test seams matching RolesPage; production reads the request clock. */
  now?: string;
  source?: LoadOptions['source'];
}): Metadata {
  const { route, state, regionFromLocation } = resolveRolesPage({
    searchParams,
    pathname,
    regionBucket,
  });
  const copy = scopeCopy(route.scope);
  const view = loadResults(state, {
    now: now ?? requestNow().toISOString(),
    regionBucket: regionFromLocation,
    ...(source !== undefined ? { source } : {}),
  });
  const resolvedRobots = robotsForViewStatus(view.status) ?? robots;
  return {
    title: copy.title,
    description: copy.subline,
    ...(resolvedRobots !== undefined ? { robots: resolvedRobots } : {}),
  };
}
