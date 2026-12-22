'use client';

import NextLink from 'next/link';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Page } from '@/components/primitives/Page';
import { TextLink } from '@/components/primitives/TextLink';
import { SiteFooter } from '@/components/product/SiteFooter';
import { SiteHeader } from '@/components/product/SiteHeader';
import {
  UNAVAILABLE_TITLE,
  unavailableLastCheckedLine,
} from '@/lib/job-page/format';
import { useAnchoredNow } from './useAnchoredNow';

export interface UnavailableJobClientProps {
  /** Request time the server rendered with (ISO); the client anchors its clock here. */
  serverNow: string;
  /** Last healthy check (ISO), or null when unknown. */
  timestamp: string | null;
  /** False for a transient error: no "Last checked" line at all (W4b-10). */
  showCheckTime?: boolean;
  /** "See all roles" target; R1 is "/". */
  allRolesHref?: string;
}

/**
 * Expired-but-known posting (contracts C1): HTTP 200, noindex, no Apply and a
 * receipt that never shows a fresh dot. SSR prints the neutral absolute UTC
 * check time; the client swaps to "Last checked {age} ago" from the anchored
 * clock without ever printing a relative age on the server.
 */
export function UnavailableJobClient({
  serverNow,
  timestamp,
  showCheckTime = true,
  allRolesHref = '/',
}: UnavailableJobClientProps) {
  const anchoredNowMs = useAnchoredNow(serverNow);
  const description = showCheckTime
    ? unavailableLastCheckedLine(
        timestamp,
        Number.isFinite(anchoredNowMs) ? anchoredNowMs : undefined,
      )
    : undefined;

  return (
    <div
      data-job-page=""
      data-job-state="unavailable"
      className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary"
    >
      <SiteHeader current={null} LinkComponent={NextLink} />
      <Page width="reading" aria-label="Role unavailable">
        <EmptyState
          kind="gone"
          icon="rotate-cw"
          title={UNAVAILABLE_TITLE}
          description={description}
          actions={<TextLink href={allRolesHref}>see all roles</TextLink>}
        />
      </Page>
      <SiteFooter LinkComponent={NextLink} current={null} />
    </div>
  );
}

export default UnavailableJobClient;
