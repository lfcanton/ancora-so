/**
 * Shared route resolution for the roles renderer, its metadata and the API
 * route handler. Region defaults come only from the bucket slug supplied by
 * the proxy rewrite, never from request headers (AC-R4).
 */
import {
  resolveRoute,
  type Region,
  type ResolvedRoute,
  type SearchParamsInput,
} from '@/lib/filters';
import { regionFromBucketSlug } from '@/lib/region';
import {
  createRolesState,
  type RolesState,
} from '@/lib/roles-page/controller';

export type RolesSearchParams = Record<string, string | string[] | undefined>;

export function bucketRegionFromSlug(
  bucket: string | null | undefined,
): Region | null {
  if (typeof bucket !== 'string' || bucket.trim() === '') return null;
  return regionFromBucketSlug(bucket.trim()) ?? null;
}

export interface ResolvedRolesPage {
  route: ResolvedRoute;
  state: RolesState;
  /** Region derived from the bucket, or null when there is no bucket rewrite. */
  regionFromLocation: Region | null;
}

export function resolveRolesPage({
  searchParams,
  pathname = '/',
  regionBucket = null,
}: {
  searchParams: SearchParamsInput;
  pathname?: string;
  regionBucket?: string | null;
}): ResolvedRolesPage {
  const regionFromLocation = bucketRegionFromSlug(regionBucket);
  const route = resolveRoute({
    pathname,
    params: searchParams,
    regionFromLocation: regionFromLocation ?? undefined,
  });
  const state = createRolesState(route, {
    regionFromLocation: regionFromLocation ?? undefined,
  });
  return { route, state, regionFromLocation };
}
