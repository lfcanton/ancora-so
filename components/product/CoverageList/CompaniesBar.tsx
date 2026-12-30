'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '../../primitives/Button';
import { Field } from '../../primitives/Field';
import { Icon } from '../../primitives/Icon/Icon';

export const COMPANIES_SEARCH_LABEL = 'Search companies';
export const COMPANIES_SEARCH_PLACEHOLDER = 'Search companies…';
export const COMPANIES_SUGGEST_LABEL = 'Suggest a company';

export interface CompaniesBarProps {
  query: string;
  onQueryChange: (query: string) => void;
  onSuggest?: (trigger?: HTMLElement | null) => void;
  /** True once the CTA card has scrolled under the bar (AC-K16). */
  showCompact?: boolean;
  /** While the form is open the CTA buttons step down to secondary. */
  formOpen?: boolean;
  className?: string;
}

/**
 * Thin local Companies bar (AC-K16). The StickyBar from row 10b hard-wires
 * AskField (the roles parser with filter chips), so it cannot host the plain
 * company-search Field with no chips. This wrapper keeps the same sticky bar
 * surface, rest/stuck insets and hairline, with the company search that never
 * hides (no quick return) and the compact "Suggest a company" button beside
 * it once the CTA card scrolls under the bar. At 390 px the compact button is
 * hidden (backlog 38): the search keeps the bar one row tall, and the CTA is
 * still reachable by scrolling back up.
 */
export function CompaniesBar({
  query,
  onQueryChange,
  onSuggest,
  showCompact = false,
  formOpen = false,
  className,
}: CompaniesBarProps) {
  const rootRef = useRef<HTMLElement>(null);
  const stuckRef = useRef(false);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const root = rootRef.current;
      if (!root) return;
      const y = window.scrollY;
      const stickyTop = Number.parseFloat(getComputedStyle(root).top) || 0;
      const nextStuck =
        root.getBoundingClientRect().top <= stickyTop + 1 && y > 20;
      if (stuckRef.current !== nextStuck) {
        stuckRef.current = nextStuck;
        setStuck(nextStuck);
      }
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    update();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <section
      ref={rootRef}
      data-companies-bar=""
      data-stuck={stuck ? 'true' : 'false'}
      className={[
        'jb:sticky jb:top-(--jb-header-height) jb:z-(--jb-z-index-sticky)',
        'jb:-mx-(--jb-page-gutter) jb:-mt-(--jb-page-top) jb:min-w-[0px]',
        // Row W8 / backlog 83: keep the bar footprint constant at rest and
        // stuck, as StickyBar does, so the page below never jumps. Row Q4:
        // the rest surface ends at bar-inset and the root carries the rest
        // of the block gap below it, so the CTA card's outer hairline is
        // never painted under the sticky bar's surface (surface 64/60 +
        // root 2/6 = 66 px both ways).
        stuck ? 'jb:pb-(--jb-spacing-6)' : 'jb:pb-(--jb-spacing-2)',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        data-companies-bar-surface=""
        data-stuck={stuck ? 'true' : 'false'}
        className={[
          'jb:relative jb:overflow-hidden jb:rounded-t-card jb:bg-surface-panel jb:px-(--jb-page-gutter)',
          stuck
            ? 'jb:py-(--jb-bar-inset)'
            : 'jb:pt-(--jb-page-top) jb:pb-(--jb-bar-inset)',
        ].join(' ')}
      >
        <div className="jb:flex jb:min-w-[0px] jb:items-center jb:gap-(--jb-stack-related)">
          <Field
            as="inline"
            type="search"
            size="md"
            name="company-search"
            aria-label={COMPANIES_SEARCH_LABEL}
            placeholder={COMPANIES_SEARCH_PLACEHOLDER}
            autoComplete="off"
            spellCheck={false}
            lead={<Icon name="search" size={16} />}
            clearLabel="Clear company search"
            value={query}
            onValueChange={onQueryChange}
            className="jb:min-w-[0px] jb:flex-1"
          />
          {showCompact ? (
            <span
              data-companies-compact=""
              className="jb:ml-auto jb:flex jb:shrink-0 jb:items-center jb:max-[760px]:hidden"
            >
              <Button
                variant={formOpen ? 'secondary' : 'primary'}
                icon="plus"
                onClick={(event) => onSuggest?.(event.currentTarget)}
              >
                {COMPANIES_SUGGEST_LABEL}
              </Button>
            </span>
          ) : null}
        </div>
      </div>
    </section>
  );
}
