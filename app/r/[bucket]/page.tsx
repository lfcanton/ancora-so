import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import RolesPage from '../../(roles)/RolesPage';
import { rolesMetadataForRequest } from '../../(roles)/metadata';
import type { RolesSearchParams } from '../../(roles)/routeState';
import { PRODUCT_NAME } from '@/lib/brand';
import { regionFromBucketSlug } from '@/lib/region';

// Never cached or prerendered: the page renders request-time data and must
// stay private, no-store at the framework level.
export const dynamic = 'force-dynamic';

interface BucketPageProps {
  params: Promise<{ bucket: string }>;
  searchParams: Promise<RolesSearchParams>;
}

export async function generateMetadata({
  params,
  searchParams,
}: BucketPageProps): Promise<Metadata> {
  const { bucket } = await params;
  if (!regionFromBucketSlug(bucket)) {
    return { title: `Not found · ${PRODUCT_NAME}`, robots: { index: false } };
  }
  // Internal proxy rewrites of `/` keep the public root indexable; any
  // direct bucket response stays noindex (and the proxy also 404s it).
  const internalRewrite = Boolean(
    (await headers()).get('x-jb-region-bucket'),
  );
  return rolesMetadataForRequest({
    searchParams: await searchParams,
    pathname: '/',
    regionBucket: bucket,
    robots: internalRewrite ? undefined : { index: false },
  });
}

export default async function Page({
  params,
  searchParams,
}: BucketPageProps) {
  const { bucket } = await params;
  if (!regionFromBucketSlug(bucket)) notFound();
  return await RolesPage({
    searchParams: await searchParams,
    pathname: '/',
    regionBucket: bucket,
  });
}
