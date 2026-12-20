import type { Metadata } from 'next';
import { scopeCopy } from '@/lib/roles-page/scopeCopy';
import {
  resolveRolesPage,
  type RolesSearchParams,
} from './routeState';

export function rolesMetadata({
  searchParams,
  pathname = '/',
  regionBucket = null,
  robots,
}: {
  searchParams: RolesSearchParams;
  pathname?: string;
  regionBucket?: string | null;
  robots?: Metadata['robots'];
}): Metadata {
  const { route } = resolveRolesPage({ searchParams, pathname, regionBucket });
  const copy = scopeCopy(route.scope);
  return {
    title: copy.title,
    description: copy.subline,
    ...(robots !== undefined ? { robots } : {}),
  };
}
