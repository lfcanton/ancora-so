import type { Metadata } from 'next';
import RolesPage from './(roles)/RolesPage';
import { rolesMetadata } from './(roles)/metadata';
import type { RolesSearchParams } from './(roles)/routeState';

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<RolesSearchParams>;
}): Promise<Metadata> {
  return rolesMetadata({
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
  return (
    <RolesPage
      searchParams={await searchParams}
      pathname="/"
      regionBucket={null}
    />
  );
}
