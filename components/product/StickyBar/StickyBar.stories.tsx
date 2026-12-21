import { useEffect, useRef, useState } from 'react';
import preview from '../../../.storybook/preview';
import { PRODUCT_NAME } from '../../../lib/brand';
import {
  defaultFilters,
  type FilterState,
  type FilterStatus,
} from '../../../lib/filters';
import { Button } from '../../primitives/Button';
import { SAMPLE_ASK_CONTEXT } from '../AskField/fixtures';
import { SAMPLE_FACETS } from '../FilterRail/fixtures';
import { StickyBar } from './StickyBar';

const meta = preview.meta({
  title: 'Product/StickyBar',
  component: StickyBar,
});

const NARROW = 'jb:w-[calc(390*1px)] jb:max-w-full';

type DemoMode = 'rest' | 'stuck' | 'hidden' | 'returning' | 'focused';

function severalKindsState(): FilterState {
  return {
    ...defaultFilters('Europe'),
    roles: ['product'],
    levels: ['Senior'],
    modes: ['remote'],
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

function DemoStickyBar({
  initialFilters = severalKindsState(),
  status = 'ready',
  mode = 'rest',
  showCompactAlert = false,
  railFolded = false,
  narrow = false,
}: {
  initialFilters?: FilterState;
  status?: FilterStatus;
  mode?: DemoMode;
  showCompactAlert?: boolean;
  railFolded?: boolean;
  narrow?: boolean;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [query, setQuery] = useState('');
  const [commits, setCommits] = useState(0);
  const [alertClicks, setAlertClicks] = useState(0);
  const [railOpens, setRailOpens] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    window.scrollTo(0, 0);
    const input =
      rootRef.current?.querySelector<HTMLInputElement>('input[type="search"]');
    const timers: number[] = [];
    const scrollTo = (top: number) => window.scrollTo(0, top);
    if (mode === 'hidden') {
      timers.push(window.setTimeout(() => scrollTo(260), 0));
    } else if (mode === 'stuck') {
      timers.push(window.setTimeout(() => scrollTo(260), 0));
      timers.push(window.setTimeout(() => scrollTo(220), 140));
    } else if (mode === 'returning') {
      timers.push(window.setTimeout(() => scrollTo(260), 0));
      timers.push(window.setTimeout(() => scrollTo(220), 420));
    } else if (mode === 'focused') {
      timers.push(
        window.setTimeout(() => {
          input?.focus();
        }, 0),
      );
      timers.push(window.setTimeout(() => scrollTo(260), 60));
    }
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [mode]);

  const commitFilters = (next: FilterState) => {
    setCommits((count) => count + 1);
    setFilters(next);
  };

  const compactAlert = (
    <Button
      variant="secondary"
      icon="bell"
      onClick={() => setAlertClicks((count) => count + 1)}
    >
      Email me these roles
    </Button>
  );

  return (
    <div
      ref={rootRef}
      data-sticky-demo={mode}
      className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary"
    >
      <header
        data-sticky-demo-header=""
        className="jb:sticky jb:top-[0px] jb:z-(--jb-z-index-sticky) jb:flex jb:h-(--jb-header-height) jb:items-center jb:bg-surface-shell jb:px-16 jb:text-header-title jb:font-medium"
      >
        {PRODUCT_NAME}
      </header>
      <div
        className={[
          narrow
            ? `${NARROW} jb:mx-auto`
            : 'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading)',
        ].join(' ')}
      >
        <div
          data-sticky-demo-panel=""
          className="jb:rounded-card jb:bg-surface-panel jb:px-(--jb-page-gutter) jb:pt-(--jb-page-top) jb:pb-32"
        >
          <StickyBar
            askField={{
              filters,
              onFiltersChange: commitFilters,
              query,
              onQueryChange: setQuery,
              context: SAMPLE_ASK_CONTEXT,
              status,
            }}
            filterChips={{
              filters,
              onFiltersChange: commitFilters,
              facets: SAMPLE_FACETS,
              regionFromLocation: 'Europe',
              railFolded,
              onOpenRail: () => setRailOpens((count) => count + 1),
            }}
            compactAlert={compactAlert}
            showCompactAlert={showCompactAlert}
          />
          <div data-sticky-demo-content="">
            {Array.from({ length: 30 }, (_, index) => (
              <div
                key={index}
                data-sticky-demo-row=""
                className="jb:flex jb:h-(--jb-row-height-list) jb:items-center jb:border-b jb:border-border-hairline jb:text-ui jb:text-text-secondary"
              >
                Placeholder role {index + 1}
              </div>
            ))}
          </div>
          <output data-sticky-demo-state="" className="jb:sr-only">
            {JSON.stringify({ filters, query, commits, alertClicks, railOpens })}
          </output>
        </div>
      </div>
    </div>
  );
}

export const AtRest = meta.story({
  render: () => <DemoStickyBar mode="rest" />,
});

export const Stuck = meta.story({
  render: () => <DemoStickyBar mode="stuck" />,
});

export const SearchHidden = meta.story({
  render: () => <DemoStickyBar mode="hidden" />,
});

export const SearchReturning = meta.story({
  render: () => <DemoStickyBar mode="returning" />,
});

export const SearchFocused = meta.story({
  render: () => <DemoStickyBar mode="focused" />,
});

export const WithCompactAlert = meta.story({
  render: () => <DemoStickyBar mode="stuck" showCompactAlert />,
});

export const Loading = meta.story({
  render: () => <DemoStickyBar mode="rest" status="loading" />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <DemoStickyBar mode="rest" />,
});

export const Narrow390 = meta.story({
  render: () => (
    <DemoStickyBar
      mode="rest"
      initialFilters={narrowChipState()}
      railFolded
      narrow
    />
  ),
});

export const HiddenControls = meta.story({
  render: () => (
    <DemoStickyBar
      mode="rest"
      showCompactAlert
      railFolded
      initialFilters={{
        ...defaultFilters('Europe'),
        roles: ['product'],
      }}
    />
  ),
});
