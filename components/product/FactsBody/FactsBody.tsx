'use client';

import { useId, type ReactNode } from 'react';
import { placeText } from '../../../lib/place';
import { PRODUCT_NAME } from '../../../lib/brand';
import { Chip } from '../../primitives/Chip';
import { Mark } from '../../primitives/Mark';
import { Fuse } from '../Fuse';
import { AboutCompany } from './AboutCompany';
import { ActionsRow } from './ActionsRow';
import { Closed } from './Closed';
import { FactList, type FactItem } from './FactList';
import { FromPosting } from './FromPosting';
import { NOTE_CLASSES, SECTION_HEADING_CLASSES } from './format';
import type {
  FactsHeadingLevel,
  FactsWorkMode,
  JobFacts,
  ReportState,
} from './types';

export interface FactsBodyProps {
  job: JobFacts;
  /** Title heading level: h1 on the full job page, h2 in the peek. */
  headingLevel?: FactsHeadingLevel;
  onReportClosed?: () => void;
  reportState?: ReportState;
  /**
   * In the peek: closed copy never points to a results list the peek doesn't
   * show, and the head can be wrapped for the sticky compression (row 14).
   */
  inPeek?: boolean;
  /** Optional leading content inside the peek head, for example the nav row (row 14). */
  headSlot?: ReactNode;
  /** Target of "see all roles" in the closed state on the full page. */
  allRolesHref?: string;
  className?: string;
}

const WORK_MODE_LABELS: Record<FactsWorkMode, string> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

function placesSummary(job: JobFacts): string | null {
  const matched = job.locations.find((location) => location.matched);
  return placeText(
    {
      cities: job.locations.map((location) => location.city),
      workMode: job.basics?.workMode,
      remoteFrom: job.basics?.remoteFrom,
      remoteCountries: job.basics?.remoteCountries,
      placeCountries: job.basics?.placeCountries,
    },
    { maxCities: 3, matchedCity: matched?.city ?? null },
  );
}

function receiptClasses(): string {
  return [
    'jb:mt-(--jb-stack-related) jb:flex jb:flex-wrap jb:items-center',
    'jb:gap-(--jb-inline-icon) jb:text-button-label jb:text-text-secondary',
  ].join(' ');
}

// J205 O2: the open receipt keeps its dot in a leading column so the text
// line and the Fuse bar underneath it share the same left edge.
function OpenReceipt({
  children,
  dot = false,
}: {
  children: ReactNode;
  dot?: boolean;
}) {
  return (
    <div
      data-receipt="open"
      className={[
        'jb:mt-(--jb-stack-related) jb:flex jb:items-start',
        'jb:gap-(--jb-inline-icon) jb:text-button-label jb:text-text-secondary',
      ].join(' ')}
    >
      {dot ? (
        <Mark
          of="status"
          status="fresh"
          size={16}
          className="jb:mt-(--jb-spacing-2)"
        />
      ) : null}
      <div
        data-receipt-line=""
        className="jb:flex jb:min-w-0 jb:flex-1 jb:flex-wrap jb:items-center jb:gap-x-(--jb-inline-icon)"
      >
        {children}
      </div>
    </div>
  );
}

function JobReceipt({ job }: { job: JobFacts }) {
  const company = job.company;
  if (job.closed) {
    return (
      <div data-receipt="closed" className={receiptClasses()}>
        <Mark of="status" status="closed" size={16} />
        <span>
          Closed on {job.closed.closedOn} · no longer at {company.name}
        </span>
      </div>
    );
  }
  const ageHours =
    job.receipt.checkedAgeMinutes === null
      ? null
      : job.receipt.checkedAgeMinutes / 60;
  const checkedFallback = job.receipt.checkedFallback?.trim() ?? '';
  if (ageHours === null) {
    return (
      <OpenReceipt>
        {checkedFallback ? (
          <>
            <span>Open ·</span>
            <Fuse variant="receipt" age={null} fallback={checkedFallback} />
            {company.hiringSystem ? (
              <span>at {company.hiringSystem}</span>
            ) : null}
          </>
        ) : (
          <span>Open · check time not stated</span>
        )}
      </OpenReceipt>
    );
  }
  return (
    <OpenReceipt dot>
      <span>Open ·</span>
      <Fuse variant="receipt" age={ageHours} />
      {company.hiringSystem ? (
        <span>at {company.hiringSystem}</span>
      ) : null}
    </OpenReceipt>
  );
}

/**
 * FactsBody (AC-K11–K14, AC-K24): the facts body shared by the full job page
 * and the peek (row 14 wraps it). Controlled and pure: no data fetching and
 * no clock reads; every optional field reads "Not stated" when absent.
 */
export function FactsBody({
  job,
  headingLevel = 'h1',
  onReportClosed,
  reportState = 'idle',
  inPeek = false,
  headSlot,
  allRolesHref = '/',
  className,
}: FactsBodyProps) {
  const company = job.company;
  const closed = Boolean(job.closed);
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `facts-title-${reactId}`;
  const places = placesSummary(job);
  const hasCities = job.locations.some(
    (location) => location.city.trim().length > 0,
  );
  const hasRemoteCountries = (job.basics?.remoteCountries ?? []).some(
    (code) => code.trim().length > 0,
  );
  // A remote-only place line with no countries already shows remote_from
  // (or "Not stated"); do not repeat the region a second time in the basics.
  const remoteFromInPlace =
    !hasCities && job.basics?.workMode === 'remote' && !hasRemoteCountries;

  const basics = job.basics ?? {};
  const modeLabel = basics.workMode
    ? WORK_MODE_LABELS[basics.workMode]
    : null;
  const basicsItems: FactItem[] = [
    { label: 'Level', value: basics.level },
    { label: 'Work mode', value: modeLabel },
  ];
  if (basics.workMode === 'remote' && !remoteFromInPlace) {
    basicsItems.push({ label: 'Remote from', value: basics.remoteFrom });
  }
  basicsItems.push(
    { label: 'Salary', value: basics.salary },
    { label: 'Posted', value: basics.posted },
  );
  const posted = basics.posted?.trim() ?? '';
  const firstSeen = basics.firstSeen?.trim() ?? '';
  if (firstSeen && firstSeen !== posted) {
    basicsItems.push({ label: 'First seen', value: firstSeen });
  }

  const summaryText =
    job.allowSummary && job.summary?.confident
      ? job.summary.text.trim()
      : '';
  const tags = (job.focusTags ?? [])
    .map((tag) => tag.trim())
    .filter(Boolean);

  const head = (
    <>
      {headSlot}
      <div
        data-ph-body=""
        data-has-acts={closed ? undefined : 'true'}
      >
        <div data-ph-main="">
          <div
            data-fhead=""
            className="jb:mt-(--jb-stack-block) jb:flex jb:items-center jb:gap-(--jb-stack-related)"
          >
            <Mark
              of="source"
              size={44}
              src={company.logo ?? undefined}
              name={company.name}
            />
            {headingLevel === 'h1' ? (
              <h1
                id={titleId}
                data-facts-title=""
                tabIndex={-1}
                className="jb:m-[0px] jb:min-w-[0px] jb:flex-1 jb:break-words jb:text-page-title jb:font-medium jb:text-text-primary"
              >
                {job.title}
              </h1>
            ) : (
              <h2
                id={titleId}
                data-facts-title=""
                tabIndex={-1}
                title={inPeek ? job.title : undefined}
                className="jb:m-[0px] jb:min-w-[0px] jb:flex-1 jb:break-words jb:text-page-title jb:font-medium jb:text-text-primary"
              >
                {job.title}
              </h2>
            )}
          </div>
          <p
            data-fsub=""
            className="jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-ui jb:text-text-secondary"
          >
            {company.name}
            {places ? ` · ${places}` : null}
          </p>
          <div data-hcol="">
            <JobReceipt job={job} />
          </div>
        </div>

        {!closed ? (
          <ActionsRow
            jobId={job.id}
            companyName={company.name}
            locations={job.locations}
            reportState={reportState}
            onReportClosed={onReportClosed}
          />
        ) : null}
      </div>
    </>
  );

  return (
    <div
      data-facts-body=""
      data-closed={closed ? 'true' : undefined}
      className={['jb:min-w-[0px]', className].filter(Boolean).join(' ')}
    >
      {inPeek ? <div data-peek-head="">{head}</div> : head}

      {job.closed ? (
        <Closed
          companyName={company.name}
          closed={job.closed}
          inPeek={inPeek}
          headingLevel={headingLevel}
          allRolesHref={allRolesHref}
        />
      ) : null}

      {summaryText ? (
        <>
          <p
            data-summary=""
            className="jb:m-[0px] jb:mt-(--jb-stack-block) jb:max-w-(--jb-measure-reading) jb:text-section jb:text-text-primary"
          >
            {summaryText}
          </p>
          <p
            data-summary-note=""
            className={['jb:m-[0px] jb:mt-(--jb-inline-pair)', NOTE_CLASSES].join(' ')}
          >
            {`Summary by ${PRODUCT_NAME}, from the posting.`}
          </p>
        </>
      ) : null}

      {tags.length > 0 ? (
        <div
          data-focus-tags=""
          className={[
            'jb:flex jb:flex-wrap jb:gap-(--jb-inline-pair)',
            summaryText ? 'jb:mt-(--jb-stack-related)' : 'jb:mt-(--jb-stack-block)',
          ].join(' ')}
        >
          {tags.map((tag) => (
            <Chip as="tag" key={tag}>
              {tag}
            </Chip>
          ))}
        </div>
      ) : null}

      <section data-basics="">
        {headingLevel === 'h1' ? (
          <h2 data-fsec="" className={SECTION_HEADING_CLASSES}>
            The basics
          </h2>
        ) : (
          <h3 data-fsec="" className={SECTION_HEADING_CLASSES}>
            The basics
          </h3>
        )}
        <FactList
          items={basicsItems}
          className="jb:mt-(--jb-stack-related)"
        />
      </section>

      <FromPosting
        fromPosting={job.fromPosting}
        workMode={job.basics?.workMode}
        headingLevel={headingLevel}
      />

      <AboutCompany
        company={company}
        jobId={job.id}
        headingLevel={headingLevel}
      />
    </div>
  );
}
