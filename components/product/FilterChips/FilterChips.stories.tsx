import { useEffect, useRef, useState } from 'react';
import preview from '../../../.storybook/preview';
import {
  allRolesFilters,
  defaultFilters,
  type FilterState,
} from '../../../lib/filters';
import { AskField } from '../AskField';
import { SAMPLE_ASK_CONTEXT } from '../AskField/fixtures';
import { SAMPLE_FACETS } from '../FilterRail/fixtures';
import { FilterChips } from './FilterChips';

const meta = preview.meta({
  title: 'Product/FilterChips',
  component: FilterChips,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-(--jb-stack-related) jb:rounded-card jb:bg-surface-panel jb:p-24';
const NARROW = 'jb:w-[calc(390*1px)] jb:max-w-full';

function severalKindsState(): FilterState {
  return {
    ...defaultFilters('Europe'),
    roles: ['product'],
    levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal', 'Manager'],
    modes: ['remote'],
    remoteFrom: ['Spain'],
    countries: ['DE'],
    cities: ['Berlin'],
    industries: ['Health'],
    types: ['Full-time'],
    sources: ['Greenhouse'],
    posted: '7d',
    salaryOnly: true,
  };
}

function narrowChipState(): FilterState {
  return {
    ...defaultFilters('Europe'),
    roles: ['product'],
    levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'],
    modes: ['remote'],
    posted: '7d',
  };
}

function DemoFilterChips({
  initialFilters,
  railFolded = false,
  autoRemoveLabel,
  width,
  flush = false,
}: {
  initialFilters: FilterState;
  railFolded?: boolean;
  autoRemoveLabel?: string;
  width?: string;
  flush?: boolean;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [query, setQuery] = useState('');
  const [openedRail, setOpenedRail] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!autoRemoveLabel) return undefined;
    const timer = window.setTimeout(() => {
      const button = rootRef.current?.querySelector<HTMLButtonElement>(
        `button[aria-label="${autoRemoveLabel.replaceAll('"', '\\"')}"]`,
      );
      button?.click();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [autoRemoveLabel]);

  return (
    <div
      ref={rootRef}
      className={
        flush
          ? 'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary'
          : SHELL
      }
    >
      <div className={width ?? undefined}>
        <div
          data-filterchips-demo=""
          className={
            width ? `${PANEL} jb:max-w-full` : `${PANEL} jb:max-w-(--jb-measure-reading)`
          }
        >
          <AskField
            filters={filters}
            onFiltersChange={setFilters}
            query={query}
            onQueryChange={setQuery}
            context={SAMPLE_ASK_CONTEXT}
            inputRef={searchInputRef}
          />
          <FilterChips
            filters={filters}
            onFiltersChange={setFilters}
            facets={SAMPLE_FACETS}
            regionFromLocation="Europe"
            railFolded={railFolded}
            onOpenRail={() => setOpenedRail((count) => count + 1)}
            searchInputRef={searchInputRef}
          />
          <output data-ask-state="" className="jb:sr-only">
            {JSON.stringify({ filters, query })}
          </output>
          <output data-open-rail-count="" className="jb:sr-only">
            {openedRail}
          </output>
        </div>
      </div>
    </div>
  );
}

export const Empty = meta.story({
  render: () => (
    <DemoFilterChips initialFilters={allRolesFilters()} />
  ),
});

export const SeveralKinds = meta.story({
  render: () => (
    <DemoFilterChips initialFilters={severalKindsState()} />
  ),
});

export const DefaultRegion = meta.story({
  render: () => (
    <DemoFilterChips initialFilters={defaultFilters('Europe')} />
  ),
});

export const AfterRemoveFocus = meta.story({
  render: () => (
    <DemoFilterChips
      initialFilters={{
        ...defaultFilters('Europe'),
        roles: ['product'],
        levels: ['Senior'],
        modes: ['remote'],
      }}
      autoRemoveLabel="Remove Level Senior"
    />
  ),
});

export const RailFolded = meta.story({
  render: () => (
    <DemoFilterChips
      initialFilters={{
        ...defaultFilters('Europe'),
        roles: ['product'],
        levels: ['Senior'],
      }}
      railFolded
    />
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <DemoFilterChips initialFilters={severalKindsState()} />
  ),
});

export const Narrow390Wrap = meta.story({
  render: () => (
    <DemoFilterChips
      initialFilters={narrowChipState()}
      railFolded
      width={NARROW}
      flush
    />
  ),
});
