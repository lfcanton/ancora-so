import type { Metadata } from 'next';
import { requestNow } from '@/lib/data';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import { TAXONOMY } from '@/lib/taxonomy';
import {
  loadResults,
  loadUnavailableView,
  type LoadOptions,
} from '@/lib/roles-page/load';
import { scopeCopy } from '@/lib/roles-page/scopeCopy';
import type { RolesViewModel, RolesViewStatus } from '@/lib/roles-page/view';
import {
  resolveRolesPage,
  type RolesSearchParams,
} from './routeState';

/**
 * Error/unavailable SSR renders carry no indexable content: mark them noindex
 * in their metadata while keeping the response itself private and no-store.
 * A delayed empty result (every member expired) is the same kind of state:
 * it says why no roles can be confirmed, never a bare zero count for crawlers.
 */
export function robotsForViewStatus(
  status: RolesViewStatus,
  delayed = false,
): Metadata['robots'] {
  return status === 'error' ||
    status === 'unavailable' ||
    (status === 'empty' && delayed)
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
  view,
}: {
  searchParams: RolesSearchParams;
  pathname?: string;
  regionBucket?: string | null;
  robots?: Metadata['robots'];
  /** Test seams matching RolesPage; production reads the request clock. */
  now?: string;
  source?: LoadOptions['source'];
  /** Preloaded view model (the async route wrapper passes the pinned view). */
  view?: RolesViewModel;
}): Metadata {
  const { route, state, regionFromLocation } = resolveRolesPage({
    searchParams,
    pathname,
    regionBucket,
  });
  const copy = scopeCopy(route.scope);
  const resolvedView =
    view ??
    loadResults(state, {
      now: now ?? requestNow().toISOString(),
      regionBucket: regionFromLocation,
      ...(source !== undefined ? { source } : {}),
    });
  const resolvedRobots =
    robotsForViewStatus(resolvedView.status, resolvedView.delayed) ?? robots;
  return {
    title: copy.title,
    description: copy.subline,
    ...(resolvedRobots !== undefined ? { robots: resolvedRobots } : {}),
  };
}

/**
 * Route metadata loader (row W10a): opens the request snapshot once and uses
 * the same unavailable/noindex view the page renders when the core cannot
 * load (AC-RD-9). Fixture mode keeps the synchronous `rolesMetadata` path for
 * existing tests.
 */
export async function rolesMetadataForRequest(args: {
  searchParams: RolesSearchParams;
  pathname?: string;
  regionBucket?: string | null;
  robots?: Metadata['robots'];
  now?: string;
}): Promise<Metadata> {
  const now = args.now ?? requestNow().toISOString();
  const { state, regionFromLocation } = resolveRolesPage({
    searchParams: args.searchParams,
    pathname: args.pathname ?? '/',
    regionBucket: args.regionBucket ?? null,
  });
  const opened = await getRequestSnapshot();
  const view = opened.ok
    ? loadResults(state, {
        now,
        regionBucket: regionFromLocation,
        source: opened.source,
      })
    : loadUnavailableView({
        now,
        cutAt: opened.cutAt,
        taxonomy: TAXONOMY,
      });
  return rolesMetadata({
    searchParams: args.searchParams,
    pathname: args.pathname,
    regionBucket: args.regionBucket,
    robots: args.robots,
    now,
    view,
  });
}
