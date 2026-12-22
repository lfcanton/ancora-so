import NextLink from 'next/link';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Page } from '@/components/primitives/Page';
import { TextLink } from '@/components/primitives/TextLink';
import { SiteFooter } from '@/components/product/SiteFooter';
import { SiteHeader } from '@/components/product/SiteHeader';

/**
 * Unknown or malformed job URL (AC-D3): a real 404 with a helpful page and a
 * link back to the Roles list. Metadata is noindex (jobMetadata + notFound).
 * A server component cannot pass the NextLink component function across the
 * client boundary, so the header uses its default anchor links here; the
 * server-rendered SiteFooter aliases NextLink itself.
 */
export default function JobNotFound() {
  return (
    <div
      data-job-page=""
      data-job-state="not-found"
      className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary"
    >
      <SiteHeader current={null} />
      <Page width="reading" aria-label="Role not found">
        <EmptyState
          kind="gone"
          icon="search"
          title="Role not found"
          description="This role is not listed, or the link may be wrong. It may have closed more than a week ago."
          actions={<TextLink href="/">see all roles</TextLink>}
        />
      </Page>
      <SiteFooter LinkComponent={NextLink} current={null} />
    </div>
  );
}
