'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type RefObject,
} from 'react';
import { Button } from '../../primitives/Button';
import { useHydrated } from '../../primitives/useHydrated';
import { Chip } from '../../primitives/Chip';
import {
  LEVEL_SECTIONS,
  countryRegionsFromFacets,
  resolveRegionFromLocation,
  setPosted,
  setRegion,
  setSalaryOnly,
  setValues,
  type FacetOption,
  type FilterFacets,
  type FilterState,
  type MultiFilterKey,
  type Region,
} from '../../../lib/filters';

export interface FilterChipsProps {
  filters: FilterState;
  onFiltersChange: (next: FilterState) => void;
  /** Labels for chips (role names, country names, mode and date labels). */
  facets: FilterFacets;
  /** Region from the visitor's location; the default region chip says "from your location". */
  regionFromLocation?: Region | string | null;
  /** While the rail is folded, a ghost "Filters" button ends the row. */
  railFolded?: boolean;
  /**
   * The rail is a sheet below 900 px, so the "Filters" button must already be
   * in the server HTML there. When true the button is always rendered and CSS
   * hides it from 900 px up (unless `railFolded`). The viewport is unknown on
   * the server: deciding this in JS after hydration adds the button late and
   * shifts the page under the visitor's pointer.
   */
  filtersBelowRail?: boolean;
  onOpenRail?: () => void;
  /** The page's Ask search input, focused when the last chip is removed; no document query is made. */
  searchInputRef?: RefObject<HTMLInputElement | null>;
  /** Called just before the search input is focused after the last chip is removed. */
  onSearchFocusRequest?: () => void;
  className?: string;
}

const PROPERTY_LABEL: Readonly<Record<MultiFilterKey, string>> = {
  roles: 'Role',
  levels: 'Level',
  modes: 'Work mode',
  remoteFrom: 'Remote from',
  countries: 'Country',
  cities: 'City',
  industries: 'Industry',
  types: 'Type',
  sources: 'Source',
};

const CHIP_ORDER: readonly MultiFilterKey[] = [
  'roles',
  'levels',
  'modes',
  'remoteFrom',
  'countries',
  'cities',
  'industries',
  'types',
  'sources',
];

const FILTERS_TOUCH_HIT_CLASS =
  "jb:relative jb:max-[760px]:after:absolute jb:max-[760px]:after:block jb:max-[760px]:after:content-[''] jb:max-[760px]:after:left-[0px] jb:max-[760px]:after:right-[0px] jb:max-[760px]:after:-top-8 jb:max-[760px]:after:-bottom-8";

function facetLabel(options: readonly FacetOption[], value: string): string {
  return options.find((option) => option.value === value)?.label ?? value;
}

function facetFor(facets: FilterFacets, key: MultiFilterKey): FacetOption[] {
  return facets[key];
}

interface ChipItem {
  readonly id: string;
  readonly property: string;
  readonly value: string;
  readonly remove: (filters: FilterState) => FilterState;
}

export function FilterChips({
  filters,
  onFiltersChange,
  facets,
  regionFromLocation,
  railFolded = false,
  filtersBelowRail = false,
  onOpenRail,
  searchInputRef,
  onSearchFocusRequest,
  className,
}: FilterChipsProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  // False in the server HTML and during hydration, true after. The Filters
  // button is in the server HTML (see filtersBelowRail) before its handler
  // exists; disabled until then, a tap is never silently lost.
  const hydrated = useHydrated();
  const pendingFocusRef = useRef<number | null>(null);
  const pendingTimerRef = useRef<number | null>(null);
  const onSearchFocusRequestRef = useRef(onSearchFocusRequest);
  const countryRegions = countryRegionsFromFacets(facets);

  const clearPendingFocus = useCallback(() => {
    pendingFocusRef.current = null;
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
      pendingTimerRef.current = null;
    }
  }, []);

  const items: ChipItem[] = [];
  if (filters.region !== 'all') {
    const defaultRegion = resolveRegionFromLocation(regionFromLocation);
    const isDefaultRegion = filters.region === defaultRegion;
    items.push({
      id: 'region',
      property: 'Region',
      value: isDefaultRegion
        ? `${filters.region} · from your location`
        : filters.region,
      remove: (current) => setRegion(current, 'all', countryRegions),
    });
  }

  const coveredLevels = new Set<string>();
  for (const section of LEVEL_SECTIONS) {
    if (section.levels.every((level) => filters.levels.includes(level))) {
      for (const level of section.levels) coveredLevels.add(level);
      items.push({
        id: `level-section-${section.id}`,
        property: 'Level',
        value: section.label,
        remove: (current) =>
          setValues(
            current,
            'levels',
            current.levels.filter(
              (level) =>
                !(section.levels as readonly string[]).includes(level),
            ),
          ),
      });
    }
  }

  for (const key of CHIP_ORDER) {
    for (const value of filters[key]) {
      if (key === 'levels' && coveredLevels.has(value)) continue;
      items.push({
        id: `${key}:${value}`,
        property: PROPERTY_LABEL[key],
        value: facetLabel(facetFor(facets, key), value),
        remove: (current) =>
          setValues(
            current,
            key,
            current[key].filter((item) => item !== value),
          ),
      });
    }
  }

  if (filters.posted !== 'any') {
    items.push({
      id: 'posted',
      property: 'Posted',
      value: facetLabel(facets.posted, filters.posted),
      remove: (current) => setPosted(current, 'any'),
    });
  }
  if (filters.salaryOnly) {
    items.push({
      id: 'salary',
      property: 'Salary',
      value: 'Published',
      remove: (current) => setSalaryOnly(current, false),
    });
  }

  useEffect(() => {
    // A removed chip's focus target must survive a parent that writes filters
    // through a store, URL router or timeout (10aR-1). Keep it until `filters`
    // changes (the layout effect below) or 500 ms pass; an interaction outside
    // the chips also clears it, so a rejected removal cannot steal focus later.
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        clearPendingFocus();
      }
    };
    const onFocusIn = (event: FocusEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        clearPendingFocus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      if (pendingTimerRef.current !== null) {
        window.clearTimeout(pendingTimerRef.current);
        pendingTimerRef.current = null;
      }
    };
  }, [clearPendingFocus]);

  const chipKey = items.map((item) => item.id).join('\u0000');

  useLayoutEffect(() => {
    onSearchFocusRequestRef.current = onSearchFocusRequest;
  });

  useLayoutEffect(() => {
    const index = pendingFocusRef.current;
    if (index === null) return;
    clearPendingFocus();
    const buttons = Array.from(
      containerRef.current?.querySelectorAll<HTMLButtonElement>(
        '[data-chip="filter"] button',
      ) ?? [],
    );
    if (buttons.length > 0) {
      buttons[Math.min(index, buttons.length - 1)]?.focus();
      return;
    }
    onSearchFocusRequestRef.current?.();
    searchInputRef?.current?.focus();
  }, [chipKey, clearPendingFocus, searchInputRef]);

  const handleRemove = (index: number, remove: ChipItem['remove']) => {
    pendingFocusRef.current = index;
    if (pendingTimerRef.current !== null) {
      window.clearTimeout(pendingTimerRef.current);
    }
    pendingTimerRef.current = window.setTimeout(() => {
      pendingTimerRef.current = null;
      if (pendingFocusRef.current === index) {
        pendingFocusRef.current = null;
      }
    }, 500);
    onFiltersChange(remove(filters));
  };

  return (
    <div
      ref={containerRef}
      data-filter-chips=""
      className={[
        'jb:flex jb:min-w-[0px] jb:flex-wrap jb:items-center jb:gap-(--jb-stack-related)',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {items.map((item, index) => (
        <Chip
          key={item.id}
          as="filter"
          property={item.property}
          value={item.value}
          onRemove={() => handleRemove(index, item.remove)}
        />
      ))}
      {railFolded || filtersBelowRail ? (
        <Button
          variant="ghost"
          icon="sliders-horizontal"
          onClick={onOpenRail}
          disabled={!hydrated}
          className={
            railFolded
              ? FILTERS_TOUCH_HIT_CLASS
              : `${FILTERS_TOUCH_HIT_CLASS} jb:min-[900px]:hidden`
          }
        >
          Filters
        </Button>
      ) : null}
    </div>
  );
}
