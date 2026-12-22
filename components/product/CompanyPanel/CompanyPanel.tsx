'use client';

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  type ElementType,
  type ReactNode,
  type RefObject,
} from 'react';
import { resolveRoute } from '../../../lib/filters/url';
import { Button } from '../../primitives/Button';
import { Count } from '../../primitives/Count';
import { Mark, type MarkStatus } from '../../primitives/Mark';
import { Row } from '../../primitives/Row';
import { RowList } from '../../primitives/RowList';
import { Surface } from '../../primitives/Surface';
import { TextLink } from '../../primitives/TextLink';
import { FOCUS_VISIBLE_RING } from '../../primitives/focusRing';
import { formatFuseAge } from '../Fuse';
import {
  FactList,
  glassdoorSearchUrl,
  wikidataCredit,
  type FactItem,
  type JobCompany,
} from '../FactsBody';
import {
  coverageAgeHours,
  coverageCheckedFallbackLabel,
  coverageOpenRoles,
  coverageWebsiteHref,
  deriveCoverageStatus,
  formatCadence,
  formatCoverageAge,
} from '../CoverageList/format';
import type { CompanyStatus, CoverageCompany } from '../CoverageList/types';

export interface CompanyPanelProps {
  company: CoverageCompany;
  /** Id used by the CoverageList stretched buttons' aria-controls. */
  id?: string;
  onClose: () => void;
  /** The company button that opened the panel; receives focus on close. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /**
   * Page-anchored clock in milliseconds (NaN before hydration). With a finite
   * `now` and `checkedAt`, the status line uses the recomputed age; before
   * hydration it prints a neutral absolute UTC time instead of a relative age.
   */
  now?: number;
  /** Link element for "See all roles at …" (defaults to a plain anchor). */
  LinkComponent?: ElementType;
  className?: string;
}

type PanelLinkComponent = ElementType<{
  href: string;
  className?: string;
  children?: ReactNode;
}>;

const STATUS_MARK: Readonly<Record<CompanyStatus, MarkStatus>> = {
  active: 'fresh',
  unreachable: 'closed',
  checking: 'checking',
};

const TOUCH_HIT_CLASSES =
  "jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-[''] jb:max-[760px]:after:-left-8 jb:max-[760px]:after:-right-8 jb:max-[760px]:after:-top-8 jb:max-[760px]:after:-bottom-8";

const ROOT_CLASSES = [
  'jb:relative jb:box-border jb:w-full jb:overflow-auto jb:overscroll-contain',
  'jb:pt-(--jb-panel-inset) jb:px-(--jb-page-gutter) jb:pb-32',
  'jb:sticky jb:top-(--jb-header-height)',
  'jb:h-[calc(100vh-var(--jb-header-height)-var(--jb-spacing-16))]',
  'jb:max-[900px]:static jb:max-[900px]:h-dvh',
  'jb:max-[900px]:rounded-[0px] jb:max-[900px]:[box-shadow:none]',
].join(' ');

const SECTION_HEADING =
  'jb:m-[0px] jb:mt-(--jb-stack-section) jb:flex jb:items-baseline jb:gap-(--jb-inline-icon) jb:text-button-label jb:font-medium jb:text-text-secondary';

const NOTE = 'jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-xs jb:text-text-tertiary';

function focusWhenVisible(target: HTMLElement | null | undefined) {
  if (!target?.isConnected) return;
  target.focus();
  if (document.activeElement !== target) {
    window.setTimeout(() => {
      if (target.isConnected) target.focus();
    }, 0);
  }
}

function present(value: string | number | null | undefined): boolean {
  if (value === null || value === undefined) return false;
  return String(value).trim().length > 0;
}

function statusLine(
  company: CoverageCompany,
  status: CompanyStatus,
  ageHours: number | null,
  fallback: string | undefined,
): string {
  const age = formatCoverageAge(ageHours, fallback);
  const hasAge = ageHours !== null || fallback !== undefined;
  const ats = company.hiringSystem?.trim();
  const cadence = formatCadence(company.cadence);
  const cadencePart = cadence ? ` · ${cadence}` : '';
  if (status === 'active') {
    return `${hasAge ? `Checked ${age}` : 'Checked time not stated'}${
      ats ? ` at ${ats}` : ''
    }${cadencePart}`;
  }
  if (status === 'unreachable') {
    const stale = fallback !== undefined
      ? `last checked ${fallback}`
      : ageHours !== null
        ? `for ${formatFuseAge(ageHours)}`
        : null;
    return `${
      stale === null ? 'Unreachable' : `Unreachable ${stale}`
    } · its roles are hidden until we can check again${cadencePart}`;
  }
  return `First check pending${ats ? ` at ${ats}` : ''}${cadencePart}`;
}

function sizeLabel(size: string | null | undefined): string | null {
  const text = size?.trim();
  if (!text) return null;
  return /people$/i.test(text) ? text : `${text} people`;
}

/**
 * The company side panel (AC-K15, J51): the same raised, radius-12 panel look
 * as Peek (row 14), with the logo, check status, website and Glassdoor outward
 * links, open roles from the visible set as Rows, and the Wikidata facts with
 * a credit that names only the fields Wikidata supplied (and the size year,
 * R15). The sticky compressing head of Peek is not required here.
 */
export function CompanyPanel({
  company,
  id = 'company-panel',
  onClose,
  returnFocusRef,
  now,
  LinkComponent = 'a',
  className,
}: CompanyPanelProps) {
  const Link = LinkComponent as PanelLinkComponent;
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const titleId = `company-title-${reactId}`;
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus({ preventScroll: true });
  }, [company.id]);

  const close = useCallback(() => {
    // Backlog 83 / row 15-4: a detached opener must never win over the
    // fallback (focus would drop to body). Prefer the still-connected opener,
    // then its selected row, then the Companies search field, then a row.
    const selectedRow = document.querySelector<HTMLElement>(
      '[data-coverage-list] [data-row-button][aria-expanded="true"]',
    );
    const searchField = document.querySelector<HTMLElement>(
      '[data-companies-bar] input[type="search"], input[name="company-search"]',
    );
    const firstRow = document.querySelector<HTMLElement>(
      '[data-coverage-list] [data-row-button]',
    );
    onClose();
    const refTarget = returnFocusRef?.current?.isConnected
      ? returnFocusRef.current
      : null;
    const candidates = [refTarget, selectedRow, searchField, firstRow];
    const target =
      candidates.find(
        (candidate): candidate is HTMLElement =>
          candidate instanceof HTMLElement && candidate.isConnected,
      ) ?? null;
    focusWhenVisible(target);
  }, [onClose, returnFocusRef]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const root = document.getElementById(id);
      const active = document.activeElement;
      if (
        root &&
        active instanceof HTMLElement &&
        !root.contains(active) &&
        active !== document.body
      ) {
        return;
      }
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [close, id]);

  const ageHours = coverageAgeHours(company, now);
  const hydrated = typeof now === 'number' && Number.isFinite(now);
  const fallback = hydrated
    ? undefined
    : coverageCheckedFallbackLabel(company.checkedAt);
  const displayAgeHours = hydrated || fallback === undefined ? ageHours : null;
  const status = deriveCoverageStatus(company, now);
  const statusText = statusLine(company, status, displayAgeHours, fallback);
  const website = company.website?.trim();
  const credit = wikidataCredit({
    name: company.name,
    logo: company.logo ?? null,
    founded: company.founded,
    headquarters: company.headquarters,
    size: company.size,
    sizeYear: company.sizeYear,
  } as JobCompany);

  const factItems: FactItem[] = [
    { label: 'Industry', value: company.industry },
    {
      label: 'Founded',
      value: present(company.founded) ? String(company.founded) : null,
    },
    { label: 'Headquarters', value: company.headquarters },
    { label: 'Size', value: sizeLabel(company.size) },
    { label: 'Country', value: company.country },
    { label: 'Hiring system', value: company.hiringSystem },
  ];

  const roles = company.roles ?? [];
  const shownCount = roles.length;
  const openCount = coverageOpenRoles(company);
  const capped = shownCount < openCount;
  const rolesCanonical = resolveRoute({
    pathname: '/',
    params: { q: company.name, region: 'all' },
  }).canonical;
  const rolesHref = `${rolesCanonical.pathname}${rolesCanonical.search}`;
  let rolesBody: ReactNode;
  if (status === 'checking') {
    rolesBody = (
      <p data-company-roles-empty="checking" className={NOTE}>
        We haven&apos;t read its roles yet.
      </p>
    );
  } else if (status === 'unreachable') {
    rolesBody = (
      <p data-company-roles-empty="unreachable" className={NOTE}>
        Hidden while we can&apos;t reach its hiring page, so nothing shown can be
        out of date.
      </p>
    );
  } else if (shownCount > 0 || openCount > 0) {
    rolesBody = (
      <div data-company-roles="" className="jb:mt-(--jb-stack-related)">
        {shownCount > 0 ? (
          <RowList in="panel">
            {roles.map((role) => (
              <Row
                key={role.id}
                density="compact"
                href={role.href ?? `#job-${role.id}`}
                title={
                  <span className="jb:font-medium">{role.title}</span>
                }
                subtitle={role.subtitle?.trim() || undefined}
              />
            ))}
          </RowList>
        ) : null}
        {capped ? (
          <div
            data-company-roles-cap=""
            className={[
              shownCount > 0 ? 'jb:mt-(--jb-stack-related)' : '',
              'jb:flex jb:flex-col jb:items-start jb:gap-(--jb-inline-pair)',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <p className="jb:m-[0px] jb:text-xs jb:text-text-tertiary">
              Showing {shownCount} of {openCount}
            </p>
            <p className="jb:m-[0px] jb:text-button-label jb:text-text-secondary">
              <Link
                href={rolesHref}
                className={[
                  'jb:relative jb:inline jb:text-link jb:underline jb:underline-offset-4',
                  FOCUS_VISIBLE_RING,
                ].join(' ')}
              >
                See all roles at {company.name}
              </Link>
            </p>
          </div>
        ) : null}
      </div>
    );
  } else {
    rolesBody = (
      <p data-company-roles-empty="none" className={NOTE}>
        No open design roles right now.
      </p>
    );
  }

  return (
    <Surface
      as="aside"
      tone="raised"
      id={id}
      data-company-panel=""
      aria-label={company.name}
      className={[ROOT_CLASSES, className].filter(Boolean).join(' ')}
    >
      <div
        data-company-panel-bar=""
        className="jb:-mx-(--jb-panel-inset) jb:flex jb:h-(--jb-control-height-large) jb:items-center jb:gap-(--jb-inline-pair) jb:text-button-label jb:text-text-secondary"
      >
        <span className="jb:ml-(--jb-stack-related)">Company</span>
        <span className="jb:flex-1" aria-hidden="true" />
        <Button
          variant="ghost"
          size="icon"
          icon="x"
          aria-label="Close"
          tooltip="Close (Esc)"
          onClick={close}
          className={TOUCH_HIT_CLASSES}
        />
      </div>

      <div
        data-fhead=""
        className="jb:mt-(--jb-stack-block) jb:flex jb:items-center jb:gap-12"
      >
        <Mark
          of="source"
          size={44}
          src={company.logo ?? undefined}
          name={company.name}
        />
        <h2
          ref={titleRef}
          id={titleId}
          tabIndex={-1}
          data-company-title=""
          className="jb:m-[0px] jb:min-w-[0px] jb:break-words jb:text-page-title jb:font-medium jb:text-text-primary jb:outline-none"
        >
          {company.name}
        </h2>
      </div>

      <div
        data-company-status={status}
        className="jb:mt-(--jb-stack-related) jb:flex jb:flex-wrap jb:items-center jb:gap-(--jb-inline-pair) jb:text-button-label jb:text-text-secondary"
      >
        <Mark of="status" size={16} status={STATUS_MARK[status]} />
        <span>{statusText}</span>
      </div>

      <p
        data-company-links=""
        className="jb:m-[0px] jb:mt-(--jb-stack-related) jb:text-button-label jb:text-text-secondary"
      >
        {website ? (
          <TextLink leaves href={coverageWebsiteHref(website)}>
            {website}
          </TextLink>
        ) : (
          <span className="jb:text-text-tertiary">
            <span className="jb:sr-only">Website: </span>Not stated
          </span>
        )}
        {' · '}
        <TextLink
          leaves
          href={glassdoorSearchUrl(company.name)}
          title={`Glassdoor search for ${company.name}`}
        >
          Reviews on Glassdoor
        </TextLink>
      </p>

      <h3 data-company-roles-heading="" className={SECTION_HEADING}>
        <span>Open design roles</span>
        {status === 'active' ? (
          <Count as="number">{openCount}</Count>
        ) : null}
      </h3>
      {rolesBody}

      <h3 data-fsec="" className={SECTION_HEADING}>
        About
      </h3>
      <FactList items={factItems} className="jb:mt-(--jb-stack-related)" />
      {credit ? (
        <p data-wikidata-credit="" className={NOTE}>
          {credit}
        </p>
      ) : null}
    </Surface>
  );
}
