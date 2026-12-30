'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type Ref,
} from 'react';
import { Button } from '../../primitives/Button';
import { EmptyState } from '../../primitives/EmptyState';
import { Icon } from '../../primitives/Icon/Icon';
import { Row } from '../../primitives/Row';
import { RowList } from '../../primitives/RowList';
import { Section } from '../../primitives/Section';
import { Surface } from '../../primitives/Surface';
import { JobRow, type RoleRow } from '../JobRow';

export const ROLES_LIST_PROMISE =
  'Every role here was checked at its source in the last 8 hours. When a posting doesn\'t say something, it reads “Not stated”.';

export const ROLES_LIST_STATUSES = [
  'ready',
  'loading',
  'empty',
  'error',
] as const;
export type RolesListStatus = (typeof ROLES_LIST_STATUSES)[number];

export interface RolesListProps {
  rows?: readonly RoleRow[];
  /** Header count; defaults to the number of rows (0 when empty). Null hides the count. */
  count?: number | null;
  /** Defaults to ready, or empty when there are no rows. */
  status?: RolesListStatus;
  selectedId?: string | null;
  /** Map of row id to the city that matched the active filters (AC-R6, R14). */
  matchedLocations?: Readonly<Record<string, string>>;
  onOpen?: (row: RoleRow, event: ReactMouseEvent<HTMLElement>) => void;
  /** Title link of the selected row, for focus return from the peek (R11). */
  selectedLinkRef?: Ref<HTMLAnchorElement>;
  onRetry?: () => void;
  /** Slot for the AC-K18 notice (for example a Line tone="notice"). */
  delayedBanner?: ReactNode;
  emptyDescription?: ReactNode;
  emptyActions?: ReactNode;
  /** Replaces the default EmptyState for the empty state. */
  emptyState?: ReactNode;
  /** Replaces the default EmptyState for the error state. */
  errorState?: ReactNode;
  /** Number of skeleton rows while loading; defaults to 5. */
  skeletonRows?: number;
  /**
   * Render the loading status line as its own polite live region. A page that
   * owns one persistent live region passes false so nothing is announced twice.
   */
  statusLive?: boolean;
  /** Reference clock for the rows' "Posted 60+ days ago" line. */
  now?: string | number | Date;
  className?: string;
}

const SHELL_WIDTH_CLASS = 'jb:w-full jb:min-w-0';
const SKELETON_ROWS = 5;
const COL_LOCATION = 'jb:w-(--jb-col-xl) jb:shrink-0';
const COL_LEVEL = 'jb:w-(--jb-col-lg) jb:shrink-0';
const COL_SALARY = 'jb:w-(--jb-col-xl) jb:shrink-0 jb:text-right';
const COL_POSTED = 'jb:w-(--jb-col-lg) jb:shrink-0 jb:text-right';
const COL_CHECKED = 'jb:w-(--jb-col-lg) jb:shrink-0 jb:text-right';

const useIsoLayoutEffect =
  typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export function RolesList({
  rows = [],
  count,
  status,
  selectedId = null,
  matchedLocations,
  onOpen,
  selectedLinkRef,
  onRetry,
  delayedBanner,
  emptyDescription,
  emptyActions,
  emptyState,
  errorState,
  skeletonRows = SKELETON_ROWS,
  statusLive = true,
  now,
  className,
}: RolesListProps) {
  const effectiveStatus: RolesListStatus =
    status ?? (rows.length === 0 ? 'empty' : 'ready');
  const skeletonCount = Math.max(0, Math.floor(skeletonRows));
  const rootRef = useRef<HTMLDivElement>(null);
  const headingCount =
    effectiveStatus === 'ready' || effectiveStatus === 'empty'
      ? count === null
        ? undefined
        : (count ?? rows.length)
      : undefined;

  const measureFuseWidth = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const ageNodes = root.querySelectorAll<HTMLElement>(
      '[data-fuse="column"] [data-fuse-age]',
    );
    let widest = 0;
    for (const node of Array.from(ageNodes)) {
      const range = document.createRange();
      range.selectNodeContents(node);
      const rect =
        typeof range.getBoundingClientRect === 'function'
          ? range.getBoundingClientRect()
          : node.getBoundingClientRect();
      if (rect.width > widest) widest = rect.width;
    }
    const publish = (target: HTMLElement) => {
      if (widest > 0) {
        target.style.setProperty('--jb-fuse-width', `${widest.toFixed(2)}px`);
      } else {
        target.style.removeProperty('--jb-fuse-width');
      }
    };
    publish(root);
    // The peek lives in AppShell next to the list, not inside its container,
    // so publish the measured bar width on the root too (J205 O2).
    publish(document.documentElement);
  }, []);

  // J67/AC-K4: every Checked bar takes the width of the widest "{age} ago"
  // in the column (about "36 min ago"), so bars stay comparable down the list.
  useIsoLayoutEffect(() => {
    if (effectiveStatus !== 'ready') return undefined;
    measureFuseWidth();
    const root = rootRef.current;
    const observer =
      root && typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => measureFuseWidth())
        : null;
    if (root && observer) observer.observe(root);
    let live = true;
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts?.ready) {
      fonts.ready
        .then(() => {
          if (live) measureFuseWidth();
        })
        .catch(() => {});
    }
    return () => {
      live = false;
      observer?.disconnect();
      if (typeof document !== 'undefined') {
        document.documentElement.style.removeProperty('--jb-fuse-width');
      }
    };
  }, [rows, effectiveStatus, measureFuseWidth]);

  const description =
    effectiveStatus === 'loading'
      ? undefined
      : effectiveStatus === 'error'
        ? undefined
        : ROLES_LIST_PROMISE;

  return (
    <div
      ref={rootRef}
      data-roles-container=""
      data-roles-list=""
      className={[SHELL_WIDTH_CLASS, className].filter(Boolean).join(' ')}
    >
      <Surface tone="raised">
        <div data-roles-scroll="">
          <div
            data-roles-inner=""
            className="jb:flex jb:min-w-[calc(360*1px)] jb:flex-col"
          >
            <Section
              level="group"
              title="Roles"
              count={headingCount}
              description={description}
            />
            <p
              role={statusLive ? 'status' : undefined}
              aria-live={statusLive ? 'polite' : undefined}
              data-roles-status=""
              className={
                effectiveStatus === 'loading'
                  ? 'jb:px-(--jb-inset-card) jb:pb-(--jb-inset-row) jb:text-button-label jb:text-text-secondary'
                  : 'jb:sr-only'
              }
            >
              {effectiveStatus === 'loading' ? 'Loading roles…' : ''}
            </p>

            {delayedBanner ? (
              <div
                data-roles-delayed=""
                className="jb:px-(--jb-inset-card) jb:pb-(--jb-inset-row)"
              >
                {delayedBanner}
              </div>
            ) : null}

            {effectiveStatus === 'ready' && rows.length > 0 ? (
              <div
                data-roles-header=""
                className="jb:flex jb:items-center jb:gap-(--jb-stack-related) jb:px-16 jb:pb-4 jb:pt-12 jb:text-xs jb:text-text-secondary"
              >
                <span className="jb:min-w-0 jb:flex-1">Role</span>
                <span data-header-col="location" className={COL_LOCATION}>
                  Location
                </span>
                <span data-header-col="level" className={COL_LEVEL}>
                  Level
                </span>
                <span data-header-col="salary" className={COL_SALARY}>
                  Salary
                </span>
                <span data-header-col="posted" className={COL_POSTED}>
                  <span className="jb:inline-flex jb:items-center jb:gap-2">
                    Posted
                    <span className="jb:text-text-tertiary">
                      <Icon name="arrow-down" size={12} />
                    </span>
                    <span className="jb:sr-only">, newest first</span>
                  </span>
                </span>
                <span data-header-col="checked" className={COL_CHECKED}>
                  Checked
                </span>
              </div>
            ) : null}

            {effectiveStatus === 'ready' ? (
              <RowList in="panel" tabIndex={-1}>
                {rows.map((row) => (
                  <JobRow
                    key={row.id}
                    row={row}
                    matchedLocation={matchedLocations?.[row.id]}
                    selected={selectedId === row.id}
                    onOpen={onOpen}
                    linkRef={
                      selectedId === row.id ? selectedLinkRef : undefined
                    }
                    now={now ?? Number.NaN}
                  />
                ))}
              </RowList>
            ) : null}

            {effectiveStatus === 'loading' ? (
              <RowList in="panel" aria-hidden="true">
                {Array.from({ length: skeletonCount }, (_, index) => (
                  <Row key={index} loading />
                ))}
              </RowList>
            ) : null}

            {effectiveStatus === 'empty' ? (
              emptyState ?? (
                <EmptyState
                  icon="search"
                  title="No roles match"
                  description={emptyDescription}
                  actions={emptyActions}
                />
              )
            ) : null}

            {effectiveStatus === 'error' ? (
              errorState ?? (
                <EmptyState
                  role="alert"
                  icon="rotate-cw"
                  title="Roles could not load"
                  description="You see nothing rather than something out of date. Try again in a moment."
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
          </div>
        </div>
      </Surface>
    </div>
  );
}
