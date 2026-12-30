'use client';

import type { MouseEvent as ReactMouseEvent, Ref } from 'react';
import { orderPlaceCities, placeText } from '../../../lib/place';
import { FOCUS_VISIBLE_RING } from '../../primitives/focusRing';
import { Mark } from '../../primitives/Mark';
import { Row, RowRaised } from '../../primitives/Row';
import { Tag } from '../../primitives/Tag';
import { Tooltip } from '../../primitives/Tooltip';
import { Fuse } from '../Fuse';

export type WorkMode = 'onsite' | 'hybrid' | 'remote';

export interface RoleRow {
  id: string;
  title: string;
  company: string;
  /** Logo URL served from our storage; null or missing falls back to initials (AC-K26). */
  logo: string | null;
  /** City names; the filter-matched one is put first in the row (AC-R6, R14). */
  locations: string[];
  workMode: WorkMode | null;
  remoteFrom: string | null;
  /** ISO alpha-2 remote-eligibility countries, sorted (C1 amendment `ca`). */
  remoteCountries: string[];
  /** ISO alpha-2 country-only place codes, sorted (LOC2, J207 O2). */
  placeCountries: string[];
  level: string | null;
  /** Already formatted for display, for example "€75k–90k / year". */
  salary: string | null;
  /** ISO date the employer posted, or null when the employer gave no date. */
  postedAt: string | null;
  /** ISO date we first saw the posting; shown as the date and "First seen" line when postedAt is null. */
  firstSeenAt: string;
  /** Minutes since the last healthy check, or null until computed client-side. */
  checkedAgeMinutes: number | null;
  /** Absolute time label for the SSR fallback (for example "Dec 20, 10:42"). */
  checkedFallback?: string;
  href: string;
}

export interface JobRowProps {
  row: RoleRow;
  /** City that matched the active filter; it comes first in the location summary. */
  matchedLocation?: string;
  selected?: boolean;
  /** Unmodified primary click on the stretched title link; call preventDefault to open the peek in place. */
  onOpen?: (row: RoleRow, event: ReactMouseEvent<HTMLElement>) => void;
  /** The stretched title link, for focus return from the peek (R11). */
  linkRef?: Ref<HTMLAnchorElement>;
  /** Reference clock for the "Posted 60+ days ago" line; required so nothing reads the system clock. */
  now: string | number | Date;
}

const FIRST_SEEN_EXPLANATION =
  "The employer didn't give a date; this is when we first saw it";
const OVERDUE_AFTER_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

const WORK_MODE_LABELS: Record<WorkMode, string> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

/** Short absolute date in rows, for example "Dec 18" (spec §4.1 as amended). */
export function formatShortDate(value: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

function nowToMs(now: string | number | Date | undefined): number {
  if (now === undefined) return NaN;
  if (typeof now === 'number') return now;
  if (now instanceof Date) return now.getTime();
  return new Date(now).getTime();
}

export function isPostedOverdue(
  dateValue: string | null,
  now?: string | number | Date,
): boolean {
  if (!dateValue) return false;
  const date = new Date(dateValue).getTime();
  if (Number.isNaN(date)) return false;
  const nowMs = nowToMs(now);
  if (!Number.isFinite(nowMs)) return false;
  return nowMs - date >= OVERDUE_AFTER_DAYS * DAY_MS;
}

export function orderLocations(
  locations: readonly string[],
  matchedLocation?: string,
): string[] {
  return orderPlaceCities(locations, matchedLocation);
}

export function locationSummary(
  locations: readonly string[],
  matchedLocation?: string,
): string {
  return (
    placeText(
      { cities: locations },
      { maxCities: 2, matchedCity: matchedLocation },
    ) ?? ''
  );
}

function remoteLine(row: RoleRow, hasCities: boolean): { text: string; unknown: boolean } {
  if (row.workMode === 'remote') {
    // Remote-only rows already show "Remote · <where>" as their place text;
    // keep the second line to the work mode so the region is never repeated.
    if (!hasCities) {
      return { text: WORK_MODE_LABELS.remote, unknown: false };
    }
    const from = row.remoteFrom?.trim();
    if (!from || from === 'Not stated') {
      return { text: 'Remote · eligibility not stated', unknown: true };
    }
    if (from === 'Anywhere') {
      return { text: 'Remote · anywhere', unknown: false };
    }
    return { text: `Remote · from ${from}`, unknown: false };
  }
  if (row.workMode === 'onsite' || row.workMode === 'hybrid') {
    return { text: WORK_MODE_LABELS[row.workMode], unknown: false };
  }
  return { text: 'Work mode not stated', unknown: true };
}

function FirstSeenTrigger({
  label,
  compact = false,
}: {
  label: string;
  compact?: boolean;
}) {
  return (
    <RowRaised>
      <Tooltip content={FIRST_SEEN_EXPLANATION}>
        <button
          type="button"
          data-first-seen=""
          className={[
            'jb:relative jb:cursor-pointer jb:rounded-tooltip jb:border-0 jb:bg-transparent',
            'jb:p-[0px] jb:text-text-secondary jb:hover:text-text-primary',
            compact ? 'jb:font-regular' : 'jb:text-xs jb:font-medium',
            FOCUS_VISIBLE_RING,
          ].join(' ')}
        >
          {label}
        </button>
      </Tooltip>
    </RowRaised>
  );
}

export function JobRow({
  row,
  matchedLocation,
  selected = false,
  onOpen,
  linkRef,
  now,
}: JobRowProps) {
  const company = row.company.trim() || 'Company not stated';
  const companyUnknown = company === 'Company not stated';
  const title = row.title.trim() || 'Role title not stated';
  const places = placeText(
    {
      cities: row.locations,
      workMode: row.workMode,
      remoteFrom: row.remoteFrom,
      remoteCountries: row.remoteCountries,
      placeCountries: row.placeCountries,
    },
    { maxCities: 2, matchedCity: matchedLocation },
  );
  const placesUnknown = places === null;
  const hasCities = orderPlaceCities(row.locations).length > 0;
  const remote = remoteLine(row, hasCities);
  const level = row.level?.trim() ? row.level.trim() : '';
  const levelUnknown = level.length === 0;
  const salary = row.salary?.trim() ? row.salary.trim() : '';
  const salaryUnknown = salary.length === 0;

  const effectiveDate = row.postedAt ?? row.firstSeenAt;
  const dateLabel = formatShortDate(effectiveDate);
  const dateUnknown = dateLabel.length === 0;
  const needsFirstSeen = row.postedAt === null;
  const firstSeenLabel = formatShortDate(row.firstSeenAt) || 'date not stated';
  const overdue = isPostedOverdue(effectiveDate, now);

  const locationsText = placesUnknown ? 'Location not stated' : places;
  const levelText = levelUnknown ? 'Level not stated' : level;
  const salaryText = salaryUnknown ? 'Salary not stated' : salary;
  const postedText = dateUnknown ? 'Posted not stated' : dateLabel;
  const remoteText = remote.text;

  const titleNode = <>{title}</>;
  const checkedAge =
    row.checkedAgeMinutes === null
      ? null
      : row.checkedAgeMinutes / 60;

  const subtitleNode = (
    <span data-job-subtitle-block="" className="jb:flex jb:min-w-0 jb:flex-col jb:gap-2">
      <span data-job-subline="" className="jb:block">
        <span
          data-job-company=""
          className={companyUnknown ? 'jb:text-text-tertiary' : undefined}
        >
          {company}
        </span>{' '}
        <span
          data-job-inline="level"
          className={levelUnknown ? 'jb:text-text-tertiary' : undefined}
        >
          {levelText}
        </span>
        <span
          data-job-inline="salary"
          className={salaryUnknown ? 'jb:text-text-tertiary' : undefined}
        >
          {salaryText}
        </span>
        <span
          data-job-inline="posted"
          className={dateUnknown ? 'jb:text-text-tertiary' : undefined}
        >
          {needsFirstSeen ? (
            <FirstSeenTrigger
              label={`First seen ${firstSeenLabel}`}
              compact
            />
          ) : (
            postedText
          )}
        </span>
      </span>
      {overdue ? (
        <span data-job-overdue="" className="jb:block">
          <Tag tone="overdue">Posted 60+ days ago</Tag>
        </span>
      ) : null}
    </span>
  );

  const cols = (
    <>
      <span
        data-job-col="location"
        className="jb:flex jb:w-(--jb-col-xl) jb:min-w-0 jb:shrink-0 jb:flex-col jb:gap-2"
      >
        <span className="jb:sr-only">Location: </span>
        <span
          data-job-location=""
          className={
            placesUnknown ? 'jb:text-text-tertiary' : 'jb:text-text-primary'
          }
        >
          {locationsText}
        </span>
        <span
          data-job-work-mode=""
          className={[
            'jb:text-button-label',
            remote.unknown ? 'jb:text-text-tertiary' : 'jb:text-text-secondary',
          ].join(' ')}
        >
          {remoteText}
        </span>
      </span>

      <span
        data-job-col="level"
        className={[
          'jb:w-(--jb-col-lg) jb:shrink-0',
          levelUnknown ? 'jb:text-text-tertiary' : 'jb:text-text-secondary',
        ].join(' ')}
      >
        <span className="jb:sr-only">Level: </span>
        <span data-job-level="">{levelText}</span>
      </span>

      <span
        data-job-col="salary"
        className={[
          'jb:w-(--jb-col-xl) jb:shrink-0 jb:text-right jb:tabular-nums',
          salaryUnknown ? 'jb:text-text-tertiary' : 'jb:text-text-secondary',
        ].join(' ')}
      >
        <span className="jb:sr-only">Salary: </span>
        <span data-job-salary="">{salaryText}</span>
      </span>

      <span
        data-job-col="posted"
        className="jb:flex jb:w-(--jb-col-lg) jb:shrink-0 jb:flex-col jb:items-end jb:gap-2 jb:text-right jb:tabular-nums"
      >
        <span className="jb:sr-only">Posted: </span>
        <span
          data-job-posted-date=""
          className={
            dateUnknown ? 'jb:text-text-tertiary' : 'jb:text-text-primary'
          }
        >
          {postedText}
        </span>
        {needsFirstSeen ? (
          <FirstSeenTrigger label="First seen" />
        ) : null}
      </span>

      <span
        data-job-col="checked"
        className="jb:flex jb:w-(--jb-col-lg) jb:shrink-0 jb:justify-end"
      >
        <span className="jb:sr-only">Checked: </span>
        <Fuse age={checkedAge} fallback={row.checkedFallback} />
      </span>
    </>
  );

  return (
    <Row
      density="list"
      href={row.href}
      selected={selected}
      onClick={
        onOpen ? (event) => onOpen(row, event) : undefined
      }
      linkRef={linkRef}
      lead={
        <Mark
          of="source"
          size={32}
          src={row.logo ?? undefined}
          name={company}
        />
      }
      title={titleNode}
      subtitle={subtitleNode}
      col={cols}
    />
  );
}
