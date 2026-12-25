'use client';

import { Fragment } from 'react';
import { Button } from '../../primitives/Button';
import { TextLink } from '../../primitives/TextLink';
import { ReportClosed } from './ReportClosed';
import type { JobLocation, ReportState } from './types';

export interface ActionsRowProps {
  jobId: string;
  companyName: string;
  locations: readonly JobLocation[];
  reportState?: ReportState;
  onReportClosed?: () => void;
  className?: string;
}

// On phones the primary keeps its 28 px look while its hit area grows to 44 px
// and takes its own full-width row, as in the AlertCard (AC-K28 §1 rule 2).
const PRIMARY_TOUCH_CLASSES = [
  'jb:max-[760px]:w-full',
  'jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-[""]',
  'jb:max-[760px]:after:left-[0px] jb:max-[760px]:after:right-[0px]',
  'jb:max-[760px]:after:-top-8 jb:max-[760px]:after:-bottom-8',
].join(' ');

interface IndexedLocation extends JobLocation {
  index: number;
}

/** Filter-matched locations first, preserving each location's original /out index. */
export function orderLocationsWithIndex(
  locations: readonly JobLocation[],
): IndexedLocation[] {
  return locations
    .map((location, index) => ({ ...location, index }))
    .sort((a, b) => Number(Boolean(b.matched)) - Number(Boolean(a.matched)));
}

/**
 * AC-K12 (J68, J69): one primary for the filter-matched location first, the
 * remaining locations as outward links, then the tertiary line with the quiet
 * Report as closed link. Primary is first in DOM order and visually.
 */
export function ActionsRow({
  jobId,
  companyName,
  locations,
  reportState = 'idle',
  onReportClosed,
  className,
}: ActionsRowProps) {
  const ordered = orderLocationsWithIndex(locations);
  const first = ordered[0];
  const others = ordered.slice(1);
  const primaryLabel =
    ordered.length > 1 && first?.city
      ? `Open posting · ${first.city}`
      : 'Open posting';
  const primaryHref =
    ordered.length === 0 ? `/out/${jobId}` : `/out/${jobId}?loc=${first?.index ?? 0}`;

  return (
    <div
      data-actions-row=""
      className={[className].filter(Boolean).join(' ')}
    >
      <div
        data-acts-row=""
        className="jb:mt-(--jb-stack-block) jb:flex jb:flex-wrap jb:items-center jb:gap-(--jb-stack-related)"
      >
        <Button
          variant="primary"
          href={primaryHref}
          rel="nofollow noopener"
          className={PRIMARY_TOUCH_CLASSES}
        >
          {primaryLabel}
        </Button>
      </div>

      {others.length > 0 ? (
        <p
          data-also=""
          className="jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-button-label jb:text-text-secondary"
        >
          Also in{' '}
          {others.map((location, position) => (
            <Fragment key={`${location.city}-${location.index}`}>
              {position > 0 ? ', ' : null}
              <TextLink
                leaves
                href={`/out/${jobId}?loc=${location.index}`}
                rel="nofollow"
              >
                {location.city}
              </TextLink>
            </Fragment>
          ))}
        </p>
      ) : null}

      <ReportClosed
        companyName={companyName}
        state={reportState}
        onReport={onReportClosed}
      />
    </div>
  );
}
