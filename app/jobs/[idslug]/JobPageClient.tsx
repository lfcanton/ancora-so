'use client';

import NextLink from 'next/link';
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Page } from '@/components/primitives/Page';
import { TextLink } from '@/components/primitives/TextLink';
import { FactsBody, type JobFacts } from '@/components/product/FactsBody';
import { SiteHeader } from '@/components/product/SiteHeader';
import { ageMinutesSince } from '@/lib/job-page/format';
import { breadcrumbJsonLd } from '@/lib/job-page/seo';

function subscribeHydration() {
  return () => {};
}

function getHydratedClientSnapshot() {
  return true;
}

function getHydratedServerSnapshot() {
  return false;
}

export interface JobPageClientProps {
  facts: JobFacts;
  /** Request time the server rendered with (ISO); the client anchors its clock here. */
  serverNow: string;
  /** Last healthy check for this member (ISO); the client derives the receipt age. */
  verifiedAt: string;
  /** "See all roles" target built from the job's field (R1: "/"). */
  allRolesHref: string;
  /** Canonical clean facts URL used by the breadcrumb structured data. */
  canonicalPath: string;
}

/**
 * Full job facts page (W4a): AppShell-less reading layout, SiteHeader with no
 * current tab, breadcrumb + matching BreadcrumbList JSON-LD, and FactsBody
 * headingLevel="h1" inside Page's single main.
 *
 * The receipt age is never printed in the server HTML: `facts.receipt` starts
 * with checkedAgeMinutes null and the absolute UTC fallback. After hydration
 * the age is recomputed from `verifiedAt` against a clock anchored at
 * `serverNow` (the W3a2 pattern), refreshed every 60 s.
 */
export function JobPageClient({
  facts,
  serverNow,
  verifiedAt,
  allRolesHref,
  canonicalPath,
}: JobPageClientProps) {
  const clockKey = `${serverNow}|${verifiedAt}`;
  const hydrated = useSyncExternalStore(
    subscribeHydration,
    getHydratedClientSnapshot,
    getHydratedServerSnapshot,
  );
  const [clientClock, setClientClock] = useState(() => {
    const anchorMs = Date.now();
    return { key: clockKey, anchorMs, nowMs: anchorMs };
  });

  useEffect(() => {
    const anchorMs = Date.now();
    const interval = window.setInterval(() => {
      setClientClock({
        key: `${serverNow}|${verifiedAt}`,
        anchorMs,
        nowMs: Date.now(),
      });
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [serverNow, verifiedAt]);

  const serverNowMs = Date.parse(serverNow);
  const elapsedMs =
    clientClock.key === clockKey
      ? Math.max(0, clientClock.nowMs - clientClock.anchorMs)
      : 0;
  const anchoredNowMs = hydrated && Number.isFinite(serverNowMs)
    ? serverNowMs + elapsedMs
    : Number.NaN;

  const displayJob = useMemo<JobFacts>(
    () => ({
      ...facts,
      receipt: {
        ...facts.receipt,
        checkedAgeMinutes:
          Number.isFinite(anchoredNowMs)
            ? ageMinutesSince(verifiedAt, anchoredNowMs)
            : null,
      },
    }),
    [facts, verifiedAt, anchoredNowMs],
  );

  const structuredData = useMemo(
    () =>
      JSON.stringify(
        breadcrumbJsonLd({ title: facts.title, allRolesHref, canonicalPath }),
      ).replace(/</g, '\\u003c'),
    [facts.title, allRolesHref, canonicalPath],
  );

  return (
    <div
      data-job-page=""
      className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary"
    >
      <SiteHeader current={null} LinkComponent={NextLink} />
      <Page width="reading" aria-label={facts.title}>
        <nav
          data-breadcrumb=""
          aria-label="Breadcrumb"
          className="jb:mb-(--jb-stack-block) jb:flex jb:min-w-[0px] jb:flex-wrap jb:items-center jb:gap-(--jb-inline-icon) jb:text-button-label jb:text-text-secondary"
        >
          <TextLink href={allRolesHref}>Roles</TextLink>
          <span aria-hidden="true" className="jb:text-text-placeholder">
            /
          </span>
          <span
            aria-current="page"
            className="jb:min-w-[0px] jb:break-words jb:font-medium jb:text-text-primary"
          >
            {facts.title}
          </span>
        </nav>
        <FactsBody job={displayJob} headingLevel="h1" allRolesHref={allRolesHref} />
      </Page>
      <script
        type="application/ld+json"
        data-breadcrumb-jsonld=""
        dangerouslySetInnerHTML={{ __html: structuredData }}
      />
    </div>
  );
}

export default JobPageClient;
