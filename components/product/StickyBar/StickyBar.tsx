'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AskField, type AskFieldProps } from '../AskField';
import { FilterChips, type FilterChipsProps } from '../FilterChips';

const STICKY_ARRIVE_MS = 180;

type SearchPhase = 'shown' | 'hiding' | 'hidden' | 'return-start' | 'returning';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

export interface StickyBarProps {
  /** AskField props. StickyBar owns the shared search ref and trims the free-text query. */
  askField: Omit<AskFieldProps, 'inputRef'>;
  /** FilterChips props. StickyBar owns the shared search ref. */
  filterChips?: Omit<FilterChipsProps, 'searchInputRef'>;
  /** Compact AlertCard action rendered at the end of the chip row when shown. */
  compactAlert?: ReactNode;
  /** True once the full AlertCard has scrolled away (AC-K27). */
  showCompactAlert?: boolean;
  /** Quick-return search (J54). Off where the search never hides (Companies). */
  quickReturn?: boolean;
  className?: string;
}

/**
 * StickyBar composes the AskField, its live hint and FilterChips in one bar
 * that sticks under the header. Quick return (J54, AC-K27): once stuck, the
 * search row hides on the first downward scroll move and returns on any
 * upward move, never while the search wrapper has focus. The bar keeps the
 * panel's rounded top at all times; its padding is bar-inset 12/12 once stuck
 * and a hairline shows only then (J73).
 */
export function StickyBar({
  askField,
  filterChips,
  compactAlert,
  showCompactAlert = false,
  quickReturn = true,
  className,
}: StickyBarProps) {
  const rootRef = useRef<HTMLElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const searchWrapperRef = useRef<HTMLDivElement>(null);
  const searchInnerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const [stuck, setStuck] = useState(false);
  const [phase, setPhase] = useState<SearchPhase>('shown');
  const phaseRef = useRef<SearchPhase>('shown');
  const stuckRef = useRef(false);
  const hiddenRef = useRef(false);
  const quickReturnRef = useRef(quickReturn);
  const pendingSearchFocusRef = useRef(false);

  const hidden = phase === 'hiding' || phase === 'hidden';
  const layout = phase === 'hidden' ? 'compact' : 'full';
  const anim =
    phase === 'hiding'
      ? 'hiding'
      : phase === 'return-start'
        ? 'return-start'
        : phase === 'returning'
          ? 'returning'
          : 'none';

  const setHiddenState = useCallback((next: boolean) => {
    if (hiddenRef.current === next) return;
    hiddenRef.current = next;
    const current = phaseRef.current;
    let nextPhase: SearchPhase;
    if (next) {
      nextPhase = prefersReducedMotion() ? 'hidden' : 'hiding';
    } else if (current === 'hidden') {
      nextPhase = prefersReducedMotion() ? 'shown' : 'return-start';
    } else {
      nextPhase = 'shown';
    }
    phaseRef.current = nextPhase;
    setPhase(nextPhase);
  }, []);

  useEffect(() => {
    quickReturnRef.current = quickReturn;
    if (!quickReturn) setHiddenState(false);
  }, [quickReturn, setHiddenState]);

  const revealSearch = useCallback(() => {
    if (hiddenRef.current) setHiddenState(false);
  }, [setHiddenState]);

  const requestSearchFocus = useCallback(() => {
    if (!hiddenRef.current) return;
    pendingSearchFocusRef.current = true;
    setHiddenState(false);
  }, [setHiddenState]);

  useEffect(() => {
    let frame = 0;
    let lastY = window.scrollY;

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

      const active = document.activeElement;
      const searchFocused = Boolean(
        active &&
          searchWrapperRef.current &&
          searchWrapperRef.current.contains(active),
      );
      let nextHidden = hiddenRef.current;
      if (!quickReturnRef.current || !nextStuck) {
        nextHidden = false;
      } else if (searchFocused) {
        nextHidden = false;
      } else if (y > lastY + 2) {
        // Dead band (row 10b-4): reversals under 2 px do not flip the search.
        nextHidden = true;
      } else if (y < lastY - 2) {
        nextHidden = false;
      }
      setHiddenState(nextHidden);
      lastY = y;
    };

    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    update();
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [setHiddenState]);

  useEffect(() => {
    if (phase === 'hiding') {
      const duration = prefersReducedMotion() ? 0 : STICKY_ARRIVE_MS;
      const timer = window.setTimeout(() => {
        if (phaseRef.current !== 'hiding') return;
        phaseRef.current = 'hidden';
        setPhase('hidden');
      }, duration);
      return () => window.clearTimeout(timer);
    }
    if (phase === 'returning') {
      const duration = prefersReducedMotion() ? 0 : STICKY_ARRIVE_MS;
      const timer = window.setTimeout(() => {
        if (phaseRef.current !== 'returning') return;
        phaseRef.current = 'shown';
        setPhase('shown');
      }, duration);
      return () => window.clearTimeout(timer);
    }
    if (phase === 'return-start') {
      let second = 0;
      const first = window.requestAnimationFrame(() => {
        second = window.requestAnimationFrame(() => {
          if (phaseRef.current !== 'return-start') return;
          phaseRef.current = 'returning';
          setPhase('returning');
        });
      });
      return () => {
        window.cancelAnimationFrame(first);
        if (second !== 0) window.cancelAnimationFrame(second);
      };
    }
    return undefined;
  }, [phase]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const inner = searchInnerRef.current;
    if (!root || !surface || !inner) return;
    if (phase !== 'hiding' && phase !== 'return-start') return;
    const stackRelated =
      Number.parseFloat(
        getComputedStyle(surface).getPropertyValue('--jb-stack-related'),
      ) || 0;
    const searchHeight = inner.getBoundingClientRect().height;
    root.style.setProperty(
      '--jb-sticky-hide-offset',
      `${searchHeight + stackRelated}px`,
    );
    const chipRow = root.querySelector<HTMLElement>(
      '[data-sticky-chips-row]',
    );
    // Force a style flush so the transition starts from the previous frame's
    // computed transform rather than snapping to the hiding position.
    if (chipRow) void chipRow.offsetHeight;
  }, [phase]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const surface = surfaceRef.current;
    const inner = searchInnerRef.current;
    if (phase !== 'hidden' || !root || !surface) {
      root?.style.removeProperty('--jb-sticky-bar-flow-height');
      return undefined;
    }
    const update = () => {
      // Keep the bar's layout footprint stable while the search is compact
      // (J56): compact surface + search row + the stack-related gap + the
      // root's height compensation for the rest/stuck padding difference.
      const compactHeight = surface.getBoundingClientRect().height;
      const searchHeight = inner ? inner.getBoundingClientRect().height : 0;
      const stackRelated =
        Number.parseFloat(
          getComputedStyle(surface).getPropertyValue('--jb-stack-related'),
        ) || 0;
      const rootPaddingBottom =
        Number.parseFloat(getComputedStyle(root).paddingBottom) || 0;
      root.style.setProperty(
        '--jb-sticky-bar-flow-height',
        `${compactHeight + searchHeight + stackRelated + rootPaddingBottom}px`,
      );
    };
    update();
    // Only a width change (viewport/container resize) recomputes the frozen
    // footprint: a chip removal while hidden shrinks the chip row height, and
    // shrinking the footprint there would re-anchor the document scroll and
    // prematurely reveal the search (10b-1).
    let observedWidth = surface.getBoundingClientRect().width;
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const width = surface.getBoundingClientRect().width;
            if (width === observedWidth) return;
            observedWidth = width;
            update();
          })
        : null;
    observer?.observe(surface);
    if (inner) observer?.observe(inner);
    window.addEventListener('resize', update);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      root.style.removeProperty('--jb-sticky-bar-flow-height');
    };
  }, [phase]);

  useLayoutEffect(() => {
    const wrapper = searchWrapperRef.current;
    if (!wrapper) return;
    const focusables = Array.from(
      wrapper.querySelectorAll<HTMLElement>(
        'input, button, a[href], select, textarea, [tabindex]',
      ),
    );
    if (hidden) {
      for (const element of focusables) {
        if (!element.hasAttribute('data-sticky-original-tabindex')) {
          element.setAttribute(
            'data-sticky-original-tabindex',
            element.getAttribute('tabindex') ?? 'none',
          );
        }
        element.setAttribute('tabindex', '-1');
      }
    } else {
      for (const element of focusables) {
        const original = element.getAttribute('data-sticky-original-tabindex');
        if (original === null) continue;
        if (original === 'none') element.removeAttribute('tabindex');
        else element.setAttribute('tabindex', original);
        element.removeAttribute('data-sticky-original-tabindex');
      }
    }
  }, [hidden]);

  useLayoutEffect(() => {
    if (hidden || !pendingSearchFocusRef.current) return;
    pendingSearchFocusRef.current = false;
    searchInputRef.current?.focus();
  }, [hidden, phase]);

  const handleQueryChange = (next: string) => {
    // Backlog 70 / 10aR-3: AskField's query keeps one trailing typed space;
    // StickyBar passes the free-text search on trimmed.
    askField.onQueryChange(next.trimEnd());
  };

  const handleQueryCommit = (next: string) => {
    askField.onCommit?.(next.trimEnd());
  };

  const handleChipFiltersChange: FilterChipsProps['onFiltersChange'] = (
    next,
  ) => {
    filterChips?.onFiltersChange(next);
  };

  const surfaceClasses = [
    'jb:pointer-events-auto jb:relative jb:overflow-hidden jb:rounded-t-card jb:bg-surface-panel jb:px-(--jb-page-gutter)',
    stuck
      ? 'jb:py-(--jb-bar-inset)'
      : 'jb:pt-(--jb-page-top) jb:pb-(--jb-stack-block)',
  ].join(' ');

  const compact = layout === 'compact';
  const searchWrapperClasses = compact
    ? 'jb:pointer-events-none jb:absolute jb:bottom-full jb:left-[0px] jb:right-[0px] jb:px-(--jb-page-gutter)'
    : 'jb:relative';

  return (
    <section
      ref={rootRef}
      data-sticky-bar=""
      data-stuck={stuck ? 'true' : 'false'}
      data-search-hidden={hidden ? 'true' : 'false'}
      data-search-layout={layout}
      data-search-anim={anim}
      className={[
        'jb:sticky jb:top-(--jb-header-height) jb:z-(--jb-z-index-sticky)',
        'jb:-mx-(--jb-page-gutter) jb:-mt-(--jb-page-top) jb:pointer-events-none jb:min-w-[0px]',
        stuck ? 'jb:pb-(--jb-stack-related)' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <div
        ref={surfaceRef}
        data-sticky-bar-surface=""
        data-stuck={stuck ? 'true' : 'false'}
        className={surfaceClasses}
      >
        <div
          ref={searchWrapperRef}
          data-sticky-bar-search=""
          data-hidden={hidden ? 'true' : 'false'}
          className={searchWrapperClasses}
          onFocusCapture={revealSearch}
        >
          <div ref={searchInnerRef} className="jb:min-w-[0px]">
            <AskField
              {...askField}
              query={askField.query}
              onQueryChange={handleQueryChange}
              onCommit={askField.onCommit ? handleQueryCommit : undefined}
              inputRef={searchInputRef}
            />
          </div>
        </div>
        <div
          data-sticky-chips-row=""
          className={[
            'jb:flex jb:min-w-[0px] jb:flex-wrap jb:items-center jb:gap-(--jb-bar-inset)',
            compact ? '' : 'jb:mt-(--jb-stack-related)',
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {filterChips ? (
            <FilterChips
              {...filterChips}
              onFiltersChange={handleChipFiltersChange}
              onSearchFocusRequest={requestSearchFocus}
              searchInputRef={searchInputRef}
              className={[filterChips.className, 'jb:flex-1']
                .filter(Boolean)
                .join(' ')}
            />
          ) : null}
          {showCompactAlert && compactAlert ? (
            <div
              data-sticky-compact-alert=""
              className="jb:ml-auto jb:flex jb:shrink-0 jb:items-center"
            >
              {compactAlert}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}
