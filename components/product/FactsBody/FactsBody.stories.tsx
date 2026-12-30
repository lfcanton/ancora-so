import { useState, type ReactNode } from 'react';
import preview from '../../../.storybook/preview';
import { FactsBody } from './FactsBody';
import {
  CLOSED_JOB,
  COUNTRY_ONLY_JOB,
  COUNTRY_ONLY_MULTI_JOB,
  FULL_JOB,
  LONG_TITLE_JOB,
  MULTI_LOCATION_JOB,
  NOT_CONFIDENT_JOB,
  REMOTE_ONLY_COUNTRIES_JOB,
  REMOTE_ONLY_FOUR_JOB,
  REMOTE_ONLY_NONE_JOB,
  REMOTE_ONLY_REGION_JOB,
  SPARSE_JOB,
  makeJobFacts,
} from './fixtures';
import type { JobFacts, ReportState } from './types';

const meta = preview.meta({
  title: 'Product/FactsBody',
  component: FactsBody,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading) jb:bg-surface-raised jb:p-(--jb-page-gutter)';
const WIDTH_390 = 'jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full';
const PEEK =
  'jb:mx-auto jb:w-[calc(420*1px)] jb:max-w-full jb:rounded-card jb:bg-surface-raised jb:p-(--jb-page-gutter) jb:ring-1 jb:ring-border-hairline';

function PageFrame({
  narrow = false,
  children,
}: {
  narrow?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={SHELL}>
      <div className={narrow ? WIDTH_390 : undefined}>
        <div className={PANEL}>{children}</div>
      </div>
    </div>
  );
}

function PeekFrame({ children }: { children: ReactNode }) {
  return (
    <div className={SHELL}>
      <div className="jb:p-16">
        <div className={PEEK}>{children}</div>
      </div>
    </div>
  );
}

function ReportFlowDemo({ job = FULL_JOB }: { job?: JobFacts }) {
  const [state, setState] = useState<ReportState>('idle');
  return (
    <PageFrame>
      <FactsBody
        job={job}
        reportState={state}
        onReportClosed={() => setState('sent')}
      />
    </PageFrame>
  );
}

export const OpenFull = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} />
    </PageFrame>
  ),
});

export const EveryKindOfNotStated = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={SPARSE_JOB} />
    </PageFrame>
  ),
});

export const NoSummary = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={makeJobFacts({ allowSummary: false })} />
    </PageFrame>
  ),
});

export const WithSummary = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} />
    </PageFrame>
  ),
});

export const SummaryNotConfident = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={NOT_CONFIDENT_JOB} />
    </PageFrame>
  ),
});

export const MultiLocationMatchedFirst = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={MULTI_LOCATION_JOB} />
    </PageFrame>
  ),
});

export const CountryOnly = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={COUNTRY_ONLY_JOB} />
    </PageFrame>
  ),
});

export const CountryOnlyMultiple = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={COUNTRY_ONLY_MULTI_JOB} />
    </PageFrame>
  ),
});

export const RemoteOnlyCountries = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={REMOTE_ONLY_COUNTRIES_JOB} />
    </PageFrame>
  ),
});

export const RemoteOnlyRegion = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={REMOTE_ONLY_REGION_JOB} />
    </PageFrame>
  ),
});

export const RemoteOnlyNotStated = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={REMOTE_ONLY_NONE_JOB} />
    </PageFrame>
  ),
});

export const RemoteOnlyFourCountries = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={REMOTE_ONLY_FOUR_JOB} />
    </PageFrame>
  ),
});

export const ClosedPage = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={CLOSED_JOB} allRolesHref="#results" />
    </PageFrame>
  ),
});

export const ClosedPeek = meta.story({
  render: () => (
    <PeekFrame>
      <FactsBody
        job={CLOSED_JOB}
        headingLevel="h2"
        inPeek
        allRolesHref="#results"
      />
    </PeekFrame>
  ),
});

export const NullCheckAgeFallback = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody
        job={makeJobFacts({
          receipt: {
            checkedAgeMinutes: null,
            checkedFallback: 'Dec 20, 10:42 UTC',
          },
        })}
      />
    </PageFrame>
  ),
});

export const NullCheckAgeNoFallback = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody
        job={makeJobFacts({
          receipt: { checkedAgeMinutes: null, checkedFallback: undefined },
        })}
      />
    </PageFrame>
  ),
});

export const ReportUnavailable = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} />
    </PageFrame>
  ),
});

export const ReportSending = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} reportState="sending" />
    </PageFrame>
  ),
});

export const ReportSent = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} reportState="sent" />
    </PageFrame>
  ),
});

export const ReportLimited = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} reportState="limited" />
    </PageFrame>
  ),
});

export const ReportError = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody
        job={FULL_JOB}
        reportState="error"
        onReportClosed={() => {}}
      />
    </PageFrame>
  ),
});

export const ReportUnavailableState = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} reportState="unavailable" />
    </PageFrame>
  ),
});

export const ReportFlow = meta.story({
  render: () => <ReportFlowDemo />,
});

export const LongTitle = meta.story({
  render: () => (
    <PageFrame>
      <FactsBody job={LONG_TITLE_JOB} />
    </PageFrame>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <PageFrame>
      <FactsBody job={FULL_JOB} />
    </PageFrame>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <PageFrame narrow>
      <FactsBody job={FULL_JOB} />
    </PageFrame>
  ),
});
