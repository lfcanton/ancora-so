import { useEffect, useRef, useState } from 'react';
import preview from '../../../.storybook/preview';
import {
  defaultFilters,
  type FilterFacets,
  type FilterMenuMode,
  type FilterState,
  type FilterStatus,
  type Region,
} from '../../../lib/filters';
import { FilterRail } from './FilterRail';
import {
  LONG_LABEL_FACETS,
  SAMPLE_FACETS,
  SAMPLE_REGION_FROM_LOCATION,
  sampleChangedState,
  sampleDefaultState,
  sampleMixedLevelState,
} from './fixtures';

const meta = preview.meta({
  title: 'Product/FilterRail',
  component: FilterRail,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const RAIL_WIDTH = 'jb:w-[calc(264*1px)] jb:max-w-full';
const NARROW_WIDTH = 'jb:w-[calc(390*1px)] jb:max-w-full';

function DemoRail({
  initial,
  facets = SAMPLE_FACETS,
  status = 'ready',
  regionFromLocation = SAMPLE_REGION_FROM_LOCATION,
  menuMode = 'anchored',
  width = RAIL_WIDTH,
  autoOpen,
  initialStateLog = false,
  flush = false,
  externalReset = false,
  canReset,
}: {
  initial: FilterState;
  facets?: FilterFacets;
  status?: FilterStatus;
  regionFromLocation?: Region;
  menuMode?: FilterMenuMode;
  width?: string;
  autoOpen?: string;
  initialStateLog?: boolean;
  flush?: boolean;
  externalReset?: boolean;
  canReset?: boolean;
}) {
  const [value, setValue] = useState(initial);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!autoOpen) return undefined;
    const frame = requestAnimationFrame(() => {
      const trigger = rootRef.current?.querySelector<HTMLElement>(
        `[data-filter-menu="${autoOpen}"] [data-menu-trigger]`,
      );
      if (trigger && trigger.getAttribute('aria-expanded') !== 'true') {
        trigger.scrollIntoView({ block: 'center' });
        trigger.click();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [autoOpen]);

  return (
    <div
      className={
        flush
          ? 'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary'
          : SHELL
      }
    >
      <div ref={rootRef} className={width}>
        <FilterRail
          value={value}
          onChange={setValue}
          onReset={
            externalReset ? () => setValue(sampleDefaultState()) : undefined
          }
          canReset={canReset}
          facets={facets}
          status={status}
          regionFromLocation={regionFromLocation}
          menuMode={menuMode}
        />
        {initialStateLog ? (
          <output data-filter-state="" className="jb:sr-only">
            {JSON.stringify(value)}
          </output>
        ) : null}
      </div>
    </div>
  );
}

export const Ready = meta.story({
  render: () => (
    <DemoRail initial={sampleDefaultState()} initialStateLog />
  ),
});

export const Loading = meta.story({
  render: () => (
    <DemoRail initial={sampleDefaultState()} status="loading" />
  ),
});

export const Failed = meta.story({
  render: () => (
    <DemoRail initial={sampleDefaultState()} status="failed" />
  ),
});

export const Default = meta.story({
  render: () => <DemoRail initial={sampleDefaultState()} />,
});

export const Changed = meta.story({
  render: () => <DemoRail initial={sampleChangedState()} initialStateLog />,
});

export const LevelMixed = meta.story({
  render: () => <DemoRail initial={sampleMixedLevelState()} initialStateLog />,
});

export const CountryMenuOpen = meta.story({
  render: () => (
    <DemoRail
      initial={sampleDefaultState()}
      autoOpen="country"
      initialStateLog
    />
  ),
});

export const LongLabels = meta.story({
  render: () => (
    <DemoRail
      initial={{ ...sampleDefaultState(), roles: ['product'] }}
      facets={LONG_LABEL_FACETS}
      initialStateLog
    />
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <DemoRail initial={sampleChangedState()} />,
});

export const Narrow390 = meta.story({
  render: () => (
    <DemoRail
      initial={sampleChangedState()}
      width={NARROW_WIDTH}
      flush
      initialStateLog
    />
  ),
});

export const InlineMenus = meta.story({
  render: () => (
    <DemoRail
      initial={defaultFilters(SAMPLE_REGION_FROM_LOCATION)}
      width={NARROW_WIDTH}
      menuMode="inline"
      autoOpen="country"
      flush
    />
  ),
});

export const ExternalReset = meta.story({
  render: () => (
    <DemoRail initial={sampleChangedState()} externalReset initialStateLog />
  ),
});

export const SharedLinkEntryNoReset = meta.story({
  render: () => (
    <DemoRail
      initial={sampleChangedState()}
      canReset={false}
      initialStateLog
    />
  ),
});
