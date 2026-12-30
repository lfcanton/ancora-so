import { useState, type ReactNode } from 'react';
import preview from '../../../.storybook/preview';
import { searchKey } from '../../../lib/ask';
import {
  allRolesFilters,
  defaultFilters,
  type FilterState,
} from '../../../lib/filters';
import { Button } from '../../primitives/Button';
import { SAMPLE_ASK_CONTEXT } from '../AskField/fixtures';
import { AlertCard, type AlertCardStatus } from './AlertCard';

const meta = preview.meta({
  title: 'Product/AlertCard',
  component: AlertCard,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading) jb:rounded-card jb:bg-surface-panel jb:p-(--jb-page-gutter)';
const WIDTH_390 = 'jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full';

function Frame({ narrow = false, children }: { narrow?: boolean; children: ReactNode }) {
  return (
    <div className={SHELL}>
      <div className={narrow ? WIDTH_390 : undefined}>
        <div data-alert-demo-panel="" className={PANEL}>
          {children}
        </div>
      </div>
    </div>
  );
}

function baseSearch(): FilterState {
  return {
    ...defaultFilters('Europe'),
    roles: ['product'],
    levels: ['Senior'],
  };
}

function changedSearch(): FilterState {
  return {
    ...baseSearch(),
    levels: ['Senior', 'Staff'],
  };
}

function longSearch(): FilterState {
  return {
    ...defaultFilters('Europe'),
    roles: ['product', 'uxui'],
    levels: ['Senior', 'Staff'],
    modes: ['remote'],
    remoteFrom: ['Spain'],
    countries: ['DE', 'ES'],
    cities: ['Berlin', 'Madrid'],
    industries: ['Fintech', 'Health'],
    types: ['Full-time', 'Contract'],
    sources: ['Greenhouse', 'Ashby'],
    posted: '7d',
    salaryOnly: true,
  };
}

const LONG_QUERY =
  'design systems and accessibility in regulated financial services across international marketplaces';

function RolesDemo({
  initialFilters = baseSearch(),
  initialQuery = '',
  status = 'idle',
  primary = true,
  keepFreshOnNotify = false,
  baselineRegion = 'Europe',
  doneVariant = 'soon',
}: {
  initialFilters?: FilterState;
  initialQuery?: string;
  status?: AlertCardStatus;
  primary?: boolean;
  keepFreshOnNotify?: boolean;
  baselineRegion?: FilterState['region'];
  doneVariant?: 'counted' | 'soon';
}) {
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [calls, setCalls] = useState(0);
  return (
    <>
      <AlertCard
        filters={initialFilters}
        query={initialQuery}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={(key) => {
          setCalls((count) => count + 1);
          if (!keepFreshOnNotify) setDoneKey(key);
        }}
        doneKey={doneKey}
        doneVariant={doneVariant}
        status={status}
        primary={primary}
        baselineRegion={baselineRegion}
      />
      <output data-alert-calls="" className="jb:sr-only">
        {calls}
      </output>
    </>
  );
}

function KeyedDemo() {
  const notedFilters = baseSearch();
  const notedQuery = 'design systems';
  const freshFilters = changedSearch();
  const [showNoted, setShowNoted] = useState(false);
  const [doneKey, setDoneKey] = useState<string | null>(
    searchKey(notedFilters, notedQuery),
  );
  const [calls, setCalls] = useState(0);
  const filters = showNoted ? notedFilters : freshFilters;
  const query = showNoted ? notedQuery : '';

  return (
    <>
      <AlertCard
        filters={filters}
        query={query}
        context={SAMPLE_ASK_CONTEXT}
        onNotify={(key) => {
          setCalls((count) => count + 1);
          setDoneKey(key);
        }}
        doneKey={doneKey}
        baselineRegion="Europe"
      />
      <div className="jb:mt-(--jb-stack-block)">
        <Button
          variant="secondary"
          onClick={() => setShowNoted((value) => !value)}
        >
          {showNoted ? 'Change search' : 'Back to noted search'}
        </Button>
      </div>
      <output data-alert-calls="" className="jb:sr-only">
        {calls}
      </output>
    </>
  );
}

function RefDemo() {
  const [cardNode, setCardNode] = useState<HTMLDivElement | null>(null);
  return (
    <Frame>
      <AlertCard
        filters={baseSearch()}
        query=""
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        baselineRegion="Europe"
        cardRef={setCardNode}
      />
      <output data-alert-ref="">
        {cardNode ? 'Card ref attached' : 'Card ref missing'}
      </output>
    </Frame>
  );
}

function CtaDemo() {
  const [calls, setCalls] = useState(0);
  return (
    <>
      <AlertCard
        variant="cta"
        actionLabel="Suggest a company"
        onAction={() => setCalls((count) => count + 1)}
      />
      <output data-alert-calls="" className="jb:sr-only">
        {calls}
      </output>
    </>
  );
}

export const Fresh = meta.story({
  render: () => (
    <Frame>
      <RolesDemo />
    </Frame>
  ),
});

export const LongPhrase = meta.story({
  render: () => (
    <Frame>
      <RolesDemo initialFilters={longSearch()} initialQuery={LONG_QUERY} />
    </Frame>
  ),
});

export const Done = meta.story({
  render: () => {
    const filters = baseSearch();
    const query = 'design systems';
    return (
      <Frame>
        <AlertCard
          filters={filters}
          query={query}
          context={SAMPLE_ASK_CONTEXT}
          onNotify={() => undefined}
          doneKey={searchKey(filters, query)}
          baselineRegion="Europe"
        />
      </Frame>
    );
  },
});

export const DoneCounted = meta.story({
  render: () => (
    <Frame>
      <AlertCard
        filters={baseSearch()}
        query="design systems"
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        doneKey={searchKey(baseSearch(), 'design systems')}
        doneVariant="counted"
        baselineRegion="Europe"
      />
    </Frame>
  ),
});

export const DoneThenSearchChanged = meta.story({
  render: () => (
    <Frame>
      <KeyedDemo />
    </Frame>
  ),
});

export const Error = meta.story({
  render: () => (
    <Frame>
      <RolesDemo status="error" keepFreshOnNotify />
    </Frame>
  ),
});

export const Sending = meta.story({
  render: () => (
    <Frame>
      <RolesDemo status="sending" />
    </Frame>
  ),
});

export const Secondary = meta.story({
  render: () => (
    <Frame>
      <RolesDemo primary={false} />
    </Frame>
  ),
});

export const WithCardRef = meta.story({
  render: () => <RefDemo />,
});

export const Cta = meta.story({
  render: () => (
    <Frame>
      <CtaDemo />
    </Frame>
  ),
});

export const Hidden = meta.story({
  render: () => (
    <Frame>
      <p className="jb:m-[0px] jb:text-ui jb:text-text-secondary">
        No filter chosen or query typed: the alert card renders nothing.
      </p>
      <AlertCard
        filters={allRolesFilters()}
        query=""
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
      />
    </Frame>
  ),
});

export const DefaultRegionOnly = meta.story({
  render: () => (
    <Frame>
      <p className="jb:m-[0px] jb:text-ui jb:text-text-secondary">
        Default region from location only, nothing chosen: the alert card
        renders nothing.
      </p>
      <AlertCard
        filters={defaultFilters('Europe')}
        query=""
        context={SAMPLE_ASK_CONTEXT}
        onNotify={() => undefined}
        baselineRegion="Europe"
      />
    </Frame>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <Frame>
      <RolesDemo initialQuery="design systems" />
    </Frame>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <Frame narrow>
      <RolesDemo initialQuery="design systems" />
    </Frame>
  ),
});
