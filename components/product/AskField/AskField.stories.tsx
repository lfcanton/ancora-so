import { useEffect, useRef, useState } from 'react';
import preview from '../../../.storybook/preview';
import {
  defaultFilters,
  type FilterState,
  type FilterStatus,
} from '../../../lib/filters';
import { Button } from '../../primitives/Button';
import { FilterChips } from '../FilterChips';
import { SAMPLE_FACETS } from '../FilterRail/fixtures';
import { AskField } from './AskField';
import { SAMPLE_ASK_CONTEXT } from './fixtures';

const meta = preview.meta({
  title: 'Product/AskField',
  component: AskField,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:flex jb:max-w-(--jb-measure-reading) jb:flex-col jb:gap-(--jb-stack-related) jb:rounded-card jb:bg-surface-panel jb:p-24';
const NARROW = 'jb:w-[calc(390*1px)] jb:max-w-full';

function typeIntoTypedInput(input: HTMLInputElement, text: string): () => void {
  let index = 0;
  let cancelled = false;
  let timer: number | null = null;
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    'value',
  )?.set;
  const step = () => {
    if (cancelled) return;
    if (index >= text.length) return;
    const char = text[index];
    index += 1;
    setter?.call(input, input.value + char);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    timer = window.setTimeout(step, 25);
  };
  input.focus();
  timer = window.setTimeout(step, 30);
  return () => {
    cancelled = true;
    if (timer !== null) window.clearTimeout(timer);
  };
}

function sampleChipState(): FilterState {
  return {
    ...defaultFilters('Europe'),
    roles: ['product'],
    levels: ['Junior', 'Mid', 'Senior', 'Staff', 'Principal'],
    modes: ['remote'],
    remoteFrom: ['Europe'],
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

function DemoAskField({
  initialFilters = defaultFilters('Europe'),
  initialQuery = '',
  status = 'ready',
  pauseMs,
  includeChips = false,
  railFolded = false,
  autoType,
  autoRemoveLabel,
  width,
  flush = false,
  externalReset = false,
}: {
  initialFilters?: FilterState;
  initialQuery?: string;
  status?: FilterStatus;
  pauseMs?: number;
  includeChips?: boolean;
  railFolded?: boolean;
  autoType?: string;
  autoRemoveLabel?: string;
  width?: string;
  flush?: boolean;
  externalReset?: boolean;
}) {
  const [filters, setFilters] = useState(initialFilters);
  const [query, setQuery] = useState(initialQuery);
  const [commits, setCommits] = useState(0);
  const [queryCommits, setQueryCommits] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!autoType) return undefined;
    const root = rootRef.current;
    const input = root?.querySelector<HTMLInputElement>('input');
    if (!input) return undefined;
    return typeIntoTypedInput(input, autoType);
  }, [autoType]);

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
          data-ask-demo=""
          className={flush ? PANEL : `${PANEL} jb:max-w-(--jb-measure-reading)`}
        >
          <AskField
            filters={filters}
            onFiltersChange={(next) => {
              setCommits((count) => count + 1);
              setFilters(next);
            }}
            query={query}
            onQueryChange={setQuery}
            onCommit={() => setQueryCommits((count) => count + 1)}
            context={SAMPLE_ASK_CONTEXT}
            status={status}
            pauseMs={pauseMs}
            inputRef={searchInputRef}
          />
          {externalReset ? (
            <Button variant="secondary" onClick={() => setQuery('')}>
              Reset query
            </Button>
          ) : null}
          {includeChips ? (
            <FilterChips
              filters={filters}
              onFiltersChange={(next) => {
                setCommits((count) => count + 1);
                setFilters(next);
              }}
              facets={SAMPLE_FACETS}
              regionFromLocation="Europe"
              railFolded={railFolded}
              onOpenRail={() => undefined}
              searchInputRef={searchInputRef}
            />
          ) : null}
          <output data-ask-state="" className="jb:sr-only">
            {JSON.stringify({ filters, query })}
          </output>
          <output data-ask-commits="" className="jb:sr-only">
            {commits}
          </output>
          <output data-ask-query-commits="" className="jb:sr-only">
            {queryCommits}
          </output>
        </div>
      </div>
    </div>
  );
}

export const Empty = meta.story({
  render: () => (
    <DemoAskField initialFilters={defaultFilters('all')} includeChips />
  ),
});

export const TypingRecognisedTerm = meta.story({
  render: () => (
    <DemoAskField autoType="senior " includeChips />
  ),
});

export const WaitingGrowableTerm = meta.story({
  render: () => (
    <DemoAskField autoType="remote from spa" pauseMs={60000} />
  ),
});

export const ExternalQueryReset = meta.story({
  render: () => (
    <DemoAskField
      initialFilters={defaultFilters('all')}
      includeChips
      externalReset
    />
  ),
});

export const FreeTextOnly = meta.story({
  render: () => <DemoAskField initialQuery="figma" />,
});

export const WithChips = meta.story({
  render: () => (
    <DemoAskField initialFilters={sampleChipState()} includeChips />
  ),
});

export const AfterRemoveFocus = meta.story({
  render: () => (
    <DemoAskField
      initialFilters={{
        ...defaultFilters('Europe'),
        roles: ['product'],
        modes: ['remote'],
      }}
      includeChips
      autoRemoveLabel="Remove Region Europe · from your location"
    />
  ),
});

export const Loading = meta.story({
  render: () => (
    <DemoAskField
      status="loading"
      initialFilters={{
        ...defaultFilters('Europe'),
        levels: ['Senior'],
        modes: ['remote'],
      }}
      includeChips
    />
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <DemoAskField
      initialFilters={{
        ...defaultFilters('Europe'),
        levels: ['Senior'],
        roles: ['product'],
        modes: ['remote'],
      }}
      includeChips
    />
  ),
});

export const Narrow390 = meta.story({
  render: () => (
    <DemoAskField
      initialFilters={narrowChipState()}
      includeChips
      railFolded
      width={NARROW}
      flush
    />
  ),
});
