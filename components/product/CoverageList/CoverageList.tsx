'use client';

import type { MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { Button } from '../../primitives/Button';
import { EmptyState } from '../../primitives/EmptyState';
import { Mark, type MarkStatus } from '../../primitives/Mark';
import { Row } from '../../primitives/Row';
import { RowList, type RowListGroup } from '../../primitives/RowList';
import { Section } from '../../primitives/Section';
import { Surface } from '../../primitives/Surface';
import {
  coverageOpenRoles,
  coverageStatusLabel,
  filterCoverageCompanies,
  formatCadence,
  formatCoverageAge,
  formatCoverageChecked,
  groupCoverageCompanies,
} from './format';
import type { CompanyStatus, CoverageCompany } from './types';

export const COVERAGE_LIST_STATUSES = ['ready', 'loading', 'empty', 'error'] as const;
export type CoverageListStatus = (typeof COVERAGE_LIST_STATUSES)[number];

export const COVERAGE_LIST_DESCRIPTION =
  'Every company we follow, where its roles come from and when we last read them.';

export const COVERAGE_EMPTY_TITLE = 'No companies yet';
export const COVERAGE_EMPTY_DESCRIPTION = 'No company boards are tracked right now.';
export const COVERAGE_ERROR_TITLE = 'Companies could not load';
export const COVERAGE_ERROR_DESCRIPTION =
  'You see nothing rather than something out of date. Try again in a moment.';

/** Shared id between a CoverageList's buttons and the company panel. */
export const COMPANY_PANEL_ID = 'company-panel';

const STATUS_MARK: Readonly<Record<CompanyStatus, MarkStatus>> = {
  active: 'fresh',
  unreachable: 'closed',
  checking: 'checking',
};

const SHELL = 'jb:w-full jb:min-w-0';
const SKELETON_ROWS = 5;

const COL_ATS = 'jb:w-(--jb-col-lg) jb:min-w-[0px] jb:shrink-0';
const COL_COUNTRY = 'jb:w-(--jb-col-lg) jb:min-w-[0px] jb:shrink-0';
const COL_OPEN = 'jb:w-(--jb-col-words) jb:min-w-[0px] jb:shrink-0 jb:text-right jb:tabular-nums';
const COL_CHECKED =
  'jb:w-(--jb-col-xl) jb:min-w-[0px] jb:shrink-0 jb:text-right jb:tabular-nums';
const COL_STATUS = 'jb:w-(--jb-col-lg) jb:min-w-[0px] jb:shrink-0 jb:text-right';

const COL_TEXT = 'jb:text-text-secondary';

export interface CoverageListProps {
  companies?: readonly CoverageCompany[];
  /** Company-name search; accent- and case-insensitive (AC-R8). */
  query?: string;
  /** Defaults to ready, or empty when there are no companies. */
  status?: CoverageListStatus;
  /** Company whose panel is open; its row gets aria-current. */
  selectedId?: string | null;
  /** Id of the company panel the stretched buttons control. */
  panelId?: string;
  onOpen?: (company: CoverageCompany, event: ReactMouseEvent<HTMLElement>) => void;
  /** Opens the Suggest a company panel (the no-match "Suggest it" link and the CTA). */
  onSuggest?: (trigger?: HTMLElement | null) => void;
  onRetry?: () => void;
  emptyDescription?: ReactNode;
  emptyActions?: ReactNode;
  errorState?: ReactNode;
  className?: string;
}

function inlineMeta(company: CoverageCompany): ReactNode {
  const ats = company.hiringSystem?.trim() || 'Not stated';
  const country = company.country?.trim() || 'Not stated';
  const openCount = coverageOpenRoles(company);
  const age = formatCoverageAge(company.checkedAgeHours);
  const cadence = formatCadence(company.cadence);

  let detail: string;
  if (company.status === 'checking') {
    detail = 'first check pending';
  } else if (company.status === 'unreachable') {
    detail = `roles hidden · ${
      age === 'Not yet' ? 'not checked yet' : `checked ${age}`
    }${cadence ? ` · ${cadence}` : ''}`;
  } else {
    detail = `${openCount} open · checked ${age === 'Not yet' ? 'time not stated' : age}${
      cadence ? ` · ${cadence}` : ''
    }`;
  }

  return (
    <span data-coverage-inline="" className="jb:min-w-[0px]">
      <span data-coverage-inline-group="a">
        {ats} · {country}
      </span>
      <span data-coverage-inline-group="b">
        {' · '}
        {detail}
      </span>
    </span>
  );
}

function CoverageRow({
  company,
  selected,
  panelId,
  onOpen,
}: {
  company: CoverageCompany;
  selected: boolean;
  panelId: string;
  onOpen?: CoverageListProps['onOpen'];
}) {
  const ats = company.hiringSystem?.trim() || 'Not stated';
  const country = company.country?.trim() || 'Not stated';
  const openCount = coverageOpenRoles(company);
  const openText = company.status === 'active' ? String(openCount) : '–';
  const checked = formatCoverageChecked(company);
  const checkedUnknown = typeof company.checkedAgeHours !== 'number';
  const statusLabel = coverageStatusLabel(company.status);

  return (
    <Row
      density="list"
      lead={
        <Mark
          of="source"
          size={24}
          src={company.logo ?? undefined}
          name={company.name}
        />
      }
      title={company.name}
      subtitle={inlineMeta(company)}
      selected={selected}
      expanded={selected}
      controls={panelId}
      onClick={(event) => onOpen?.(company, event)}
      col={
        <>
          <span data-coverage-col="ats" className={[COL_ATS, COL_TEXT].join(' ')}>
            {ats}
          </span>
          <span
            data-coverage-col="country"
            className={[COL_COUNTRY, COL_TEXT].join(' ')}
          >
            {country}
          </span>
          <span data-coverage-col="open" className={[COL_OPEN, COL_TEXT].join(' ')}>
            {openText === '–' ? (
              <span title="Hidden until we can check">–</span>
            ) : (
              openText
            )}
          </span>
          <span
            data-coverage-col="checked"
            className={[
              COL_CHECKED,
              checkedUnknown ? 'jb:text-text-tertiary' : COL_TEXT,
            ].join(' ')}
          >
            {checked}
          </span>
          <span data-coverage-col="status" className={COL_STATUS}>
            <span className="jb:inline-flex jb:items-center jb:gap-2">
              <Mark of="status" size={16} status={STATUS_MARK[company.status]} />
              <span className="jb:text-text-secondary">{statusLabel}</span>
            </span>
          </span>
        </>
      }
    />
  );
}

function CoverageHeader() {
  return (
    <div
      data-coverage-header=""
      className="jb:flex jb:items-center jb:gap-(--jb-stack-related) jb:px-16 jb:pb-4 jb:pt-12 jb:text-xs jb:text-text-secondary"
    >
      <span className="jb:min-w-[0px] jb:flex-1 jb:pl-32">Company</span>
      <span className="jb:flex jb:shrink-0 jb:items-center jb:gap-(--jb-stack-related)">
        <span data-coverage-col="ats" className={COL_ATS}>
          Hiring system
        </span>
        <span data-coverage-col="country" className={COL_COUNTRY}>
          Country
        </span>
        <span data-coverage-col="open" className={COL_OPEN}>
          Open roles
        </span>
        <span data-coverage-col="checked" className={COL_CHECKED}>
          Last checked
        </span>
        <span data-coverage-col="status" className={COL_STATUS}>
          Status
        </span>
      </span>
    </div>
  );
}

/**
 * CoverageList (AC-K15, AC-K26, C7): companies grouped by status with a
 * hairline group header and count, a fixed column header and rows whose
 * stretched company-name button opens the company panel. Search is accent-
 * and case-insensitive; "Open roles" reads "–" unless the company is active.
 */
export function CoverageList({
  companies = [],
  query = '',
  status,
  selectedId = null,
  panelId = COMPANY_PANEL_ID,
  onOpen,
  onSuggest,
  onRetry,
  emptyDescription,
  emptyActions,
  errorState,
  className,
}: CoverageListProps) {
  const requestedStatus: CoverageListStatus =
    status ?? (companies.length === 0 ? 'empty' : 'ready');
  const effectiveStatus: CoverageListStatus =
    requestedStatus === 'ready' && companies.length === 0
      ? 'empty'
      : requestedStatus;

  const trimmedQuery = query.trim();
  const filtered =
    effectiveStatus === 'ready' || effectiveStatus === 'empty'
      ? filterCoverageCompanies(companies, query)
      : [];
  const groups = groupCoverageCompanies(filtered);
  const noMatch =
    effectiveStatus === 'ready' && filtered.length === 0 && trimmedQuery.length > 0;
  const headingCount =
    effectiveStatus === 'ready'
      ? filtered.length
      : effectiveStatus === 'empty'
        ? 0
        : undefined;
  const description =
    effectiveStatus === 'loading' || effectiveStatus === 'error'
      ? undefined
      : COVERAGE_LIST_DESCRIPTION;

  const groupItems: RowListGroup[] = groups.map((group) => ({
    key: group.status,
    label: group.label,
    count: group.companies.length,
    items: group.companies.map((company) => (
      <CoverageRow
        key={company.id}
        company={company}
        selected={selectedId === company.id}
        panelId={panelId}
        onOpen={onOpen}
      />
    )),
  }));

  return (
    <div
      data-coverage-list=""
      className={[SHELL, className].filter(Boolean).join(' ')}
    >
      <Surface tone="raised">
        <Section
          level="group"
          title="Companies"
          count={headingCount}
          description={description}
        />
        <p
          role="status"
          aria-live="polite"
          data-coverage-status=""
          className={
            effectiveStatus === 'loading'
              ? 'jb:px-(--jb-inset-card) jb:pb-(--jb-inset-row) jb:text-button-label jb:text-text-secondary'
              : 'jb:sr-only'
          }
        >
          {effectiveStatus === 'loading' ? 'Loading companies…' : ''}
        </p>

        {effectiveStatus === 'ready' ? <CoverageHeader /> : null}

        {effectiveStatus === 'ready' && !noMatch ? (
          <RowList in="panel" group="key" groups={groupItems} />
        ) : null}

        {noMatch ? (
          <p
            data-coverage-no-match=""
            className="jb:m-[0px] jb:px-(--jb-inset-card) jb:py-(--jb-inset-row) jb:text-ui jb:text-text-secondary"
          >
            No company called “{trimmedQuery}” yet.{' '}
            <Button
              variant="link"
              onClick={(event) => onSuggest?.(event.currentTarget)}
            >
              Suggest it
            </Button>
          </p>
        ) : null}

        {effectiveStatus === 'loading' ? (
          <RowList in="panel" aria-hidden="true">
            {Array.from({ length: SKELETON_ROWS }, (_, index) => (
              <Row key={index} loading />
            ))}
          </RowList>
        ) : null}

        {effectiveStatus === 'empty' ? (
          <EmptyState
            icon="search"
            title={COVERAGE_EMPTY_TITLE}
            description={emptyDescription ?? COVERAGE_EMPTY_DESCRIPTION}
            actions={emptyActions}
          />
        ) : null}

        {effectiveStatus === 'error' ? (
          errorState ?? (
            <EmptyState
              role="alert"
              icon="rotate-cw"
              title={COVERAGE_ERROR_TITLE}
              description={COVERAGE_ERROR_DESCRIPTION}
              actions={
                onRetry ? (
                  <Button variant="primary" onClick={onRetry}>
                    Try again
                  </Button>
                ) : undefined
              }
            />
          )
        ) : null}
      </Surface>
    </div>
  );
}
