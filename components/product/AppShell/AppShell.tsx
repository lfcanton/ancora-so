'use client';

import { Fragment, isValidElement, type ReactNode } from 'react';
import { Peek } from '../Peek';

/**
 * The one "rail is a sheet" breakpoint: below this viewport width AppShell's
 * rail gives way to the FilterSheet and the chip row shows its Filters button.
 * FilterSheet, RolesPageClient and their tests read this constant, never a
 * second literal.
 *
 * The media query is the exact complement of `min-width: 900px`, not
 * `max-width: 899px`: at a fractional viewport width between 899 and 900 px
 * (browser zoom, a scaled display) `max-width: 899px` matches nothing while
 * `min-width: 900px` does not match either, so the rail, the Filters button
 * (hidden by `min-[900px]`) and the sheet would each pick a different side.
 * app/globals.css hides the rail with the same `not all and (min-width: 900px)`
 * query, and the Filters button hides with `min-[900px]`: one boundary.
 */
export const RAIL_SHEET_BREAKPOINT = 900;
export const RAIL_SHEET_MEDIA_QUERY = `not all and (min-width: ${RAIL_SHEET_BREAKPOINT}px)`;

export interface AppShellProps {
  /** Usually a SiteHeader; rendered above the grid as the page's header landmark. */
  header: ReactNode;
  /** Filter rail content. Null or omitted renders no rail column. */
  rail?: ReactNode | null;
  /**
   * The list/content column. AppShell renders a plain `div` around it so the
   * consumer supplies the `<main>` landmark (for example via Page).
   */
  children: ReactNode;
  /** Side panel content. Wrapped in an aside named Role details unless it renders its own. */
  peek?: ReactNode | null;
  /**
   * Whether `peek` renders its own landmark ('own', never wrapped) or AppShell
   * wraps it in the Role details aside ('wrap'). Omitted auto-detects an
   * aside, Peek or `as="aside"` and otherwise wraps.
   */
  peekLandmark?: 'own' | 'wrap';
  /** False collapses the rail column; defaults to true. */
  railOpen?: boolean;
  /** Id for the Filters aside, matching SiteHeader railToggle.controls. */
  railId?: string;
  /** Optional footer rendered after the grid inside the shell, outside its landmarks. */
  footer?: ReactNode;
  className?: string;
}

function rendersOwnLandmark(node: ReactNode): boolean {
  if (Array.isArray(node)) return node.some(rendersOwnLandmark);
  if (!isValidElement(node)) return false;
  if (node.type === 'aside' || node.type === Peek) return true;
  if ((node.props as { as?: unknown }).as === 'aside') return true;
  if (node.type === Fragment) {
    return rendersOwnLandmark(
      (node.props as { children?: ReactNode }).children,
    );
  }
  return false;
}

/**
 * The sticky application shell (J52, J64): header on top, then a grid of the
 * filter rail, the content/list column and the optional peek. The rail and
 * peek stick under the header and scroll on their own; the content column is
 * the consumer's `<main>`. Below 900 px viewport width the grid becomes a
 * single column with no padding and the rail gives way to the phone sheet.
 */
export function AppShell({
  header,
  rail = null,
  children,
  peek = null,
  peekLandmark,
  railOpen = true,
  railId = 'filters',
  footer,
  className,
}: AppShellProps) {
  const showRail = rail !== null && rail !== undefined && railOpen;
  const showPeek = peek !== null && peek !== undefined;
  const peekOwnsLandmark =
    showPeek &&
    (peekLandmark === 'own'
      ? true
      : peekLandmark === 'wrap'
        ? false
        : rendersOwnLandmark(peek));

  return (
    <div
      data-app-shell=""
      className={[
        'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {header}
      <div
        data-app-shell-grid=""
        data-has-rail={showRail ? 'true' : 'false'}
        data-has-peek={showPeek ? 'true' : 'false'}
      >
        {rail !== null && rail !== undefined ? (
          <aside
            id={railId}
            aria-label="Filters"
            hidden={!showRail}
            data-app-shell-rail=""
          >
            {rail}
          </aside>
        ) : null}
        <div data-app-shell-content="">{children}</div>
        {showPeek ? (
          peekOwnsLandmark ? (
            <div data-app-shell-peek="" data-peek-sticky="false">
              {peek}
            </div>
          ) : (
            <aside
              aria-label="Role details"
              data-app-shell-peek=""
              data-peek-sticky="true"
            >
              {peek}
            </aside>
          )
        ) : null}
      </div>
      {footer}
    </div>
  );
}
