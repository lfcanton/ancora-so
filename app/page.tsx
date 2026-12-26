import type { Metadata } from 'next';
import RolesPage from './(roles)/RolesPage';
import { rolesMetadataForRequest } from './(roles)/metadata';
import type { RolesSearchParams } from './(roles)/routeState';

// Never cached or prerendered: the page renders request-time data and must
// stay private, no-store at the framework level.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<RolesSearchParams>;
}): Promise<Metadata> {
  return rolesMetadataForRequest({
    searchParams: await searchParams,
    pathname: '/',
    regionBucket: null,
  });
}

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<RolesSearchParams>;
}) {
  return await RolesPage({
    searchParams: await searchParams,
    pathname: '/',
    regionBucket: null,
  });
}
