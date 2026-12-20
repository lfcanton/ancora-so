import { useEffect, useRef, useState } from 'react';
import preview from '../../../.storybook/preview';
import { Button } from '../../primitives/Button';
import type {
  FilterFacets,
  FilterState,
  FilterStatus,
  Region,
} from '../../../lib/filters';
import { FilterSheet } from './FilterSheet';
import {
  LONG_LABEL_FACETS,
  SAMPLE_FACETS,
  SAMPLE_REGION_FROM_LOCATION,
  sampleChangedState,
  sampleDefaultState,
} from '../FilterRail/fixtures';

const meta = preview.meta({
  title: 'Product/FilterSheet',
  component: FilterSheet,
});

function DemoSheet({
  initialOpen = false,
  initial,
  facets = SAMPLE_FACETS,
  status = 'ready',
  resultCount = 42,
  regionFromLocation = SAMPLE_REGION_FROM_LOCATION,
  autoMenu,
  externalReset = false,
  canReset,
}: {
  initialOpen?: boolean;
  initial: FilterState;
  facets?: FilterFacets;
  status?: FilterStatus;
  resultCount?: number;
  regionFromLocation?: Region;
  autoMenu?: string;
  externalReset?: boolean;
  canReset?: boolean;
}) {
  const [open, setOpen] = useState(initialOpen);
  const [value, setValue] = useState(initial);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!autoMenu) return undefined;
    let attempts = 0;
    let frame = 0;
    const tick = () => {
      const trigger = document.querySelector<HTMLElement>(
        `[data-filter-sheet] [data-filter-menu="${autoMenu}"] [data-menu-trigger]`,
      );
      if (trigger) {
        if (trigger.getAttribute('aria-expanded') !== 'true') {
          trigger.scrollIntoView({ block: 'center' });
          trigger.click();
        }
        return;
      }
      attempts += 1;
      if (attempts < 120) frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [autoMenu, open]);

  return (
    <div className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary">
      <header className="jb:sticky jb:top-[0px] jb:z-(--jb-z-index-sticky) jb:flex jb:h-(--jb-header-height) jb:items-center jb:gap-(--jb-stack-related) jb:bg-surface-shell jb:px-(--jb-spacing-16)">
        <Button ref={triggerRef} variant="secondary" onClick={() => setOpen(true)}>
          Filters
        </Button>
        <span className="jb:text-xs jb:text-text-tertiary">
          Filters sheet · below 900 px
        </span>
      </header>
      <main className="jb:flex jb:flex-col jb:gap-(--jb-stack-block) jb:p-(--jb-spacing-16)">
        <section className="jb:rounded-card jb:bg-surface-raised jb:p-(--jb-inset-card) jb:ring-1 jb:ring-border-hairline">
          <h1 className="jb:m-[0px] jb:text-page-title jb:font-medium">Roles</h1>
          <p className="jb:mb-12 jb:mt-8 jb:text-ui jb:text-text-secondary">
            The page behind the sheet: it is inert and scroll-locked while the sheet is
            open, then its scroll position is restored on close.
          </p>
          <span data-background-action="">
            <Button variant="secondary" onClick={() => undefined}>
              Background action
            </Button>
          </span>
        </section>
        {[0, 1, 2].map((index) => (
          <section
            key={index}
            className="jb:flex jb:h-screen jb:flex-col jb:justify-center jb:rounded-card jb:bg-surface-raised jb:p-(--jb-inset-card) jb:ring-1 jb:ring-border-hairline"
          >
            <h2 className="jb:m-[0px] jb:text-section jb:font-medium">
              Role placeholder {index + 1}
            </h2>
            <p className="jb:mt-8 jb:text-ui jb:text-text-secondary">
              Tall background content so the page can scroll behind the sheet.
            </p>
          </section>
        ))}
      </main>
      <FilterSheet
        open={open}
        onOpenChange={setOpen}
        value={value}
        onChange={setValue}
        onReset={
          externalReset ? () => setValue(sampleDefaultState()) : undefined
        }
        canReset={canReset}
        facets={facets}
        status={status}
        regionFromLocation={regionFromLocation}
        resultCount={resultCount}
        triggerRef={triggerRef}
      />
    </div>
  );
}

export const ClosedWithOpener = meta.story({
  render: () => (
    <DemoSheet initial={sampleDefaultState()} resultCount={42} />
  ),
});

export const OpenReady = meta.story({
  render: () => (
    <DemoSheet initialOpen initial={sampleDefaultState()} resultCount={42} />
  ),
});

export const OpenLoading = meta.story({
  render: () => (
    <DemoSheet
      initialOpen
      initial={sampleDefaultState()}
      status="loading"
      resultCount={42}
    />
  ),
});

export const MenuExpandedInline = meta.story({
  render: () => (
    <DemoSheet
      initialOpen
      initial={sampleDefaultState()}
      resultCount={42}
      autoMenu="country"
    />
  ),
});

export const LongContentScrolling = meta.story({
  render: () => (
    <DemoSheet
      initialOpen
      initial={sampleChangedState()}
      facets={LONG_LABEL_FACETS}
      resultCount={7}
    />
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <DemoSheet
      initialOpen
      initial={sampleChangedState()}
      resultCount={42}
    />
  ),
});

export const ExternalReset = meta.story({
  render: () => (
    <DemoSheet
      initialOpen
      initial={sampleChangedState()}
      resultCount={42}
      externalReset
    />
  ),
});

export const SharedLinkEntryNoReset = meta.story({
  render: () => (
    <DemoSheet
      initialOpen
      initial={sampleChangedState()}
      resultCount={42}
      canReset={false}
    />
  ),
});
