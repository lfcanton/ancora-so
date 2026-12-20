import { useState } from 'react';
import preview from '../../../.storybook/preview';
import { ActionsRow } from './ActionsRow';
import type { JobLocation, ReportState } from './types';

const meta = preview.meta({
  title: 'Product/FactsBody/ActionsRow',
  component: ActionsRow,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading) jb:rounded-card jb:bg-surface-raised jb:p-(--jb-page-gutter) jb:ring-1 jb:ring-border-hairline';

const SINGLE: JobLocation[] = [{ city: 'Berlin', country: 'DE', matched: true }];
const MULTI: JobLocation[] = [
  { city: 'London', country: 'GB' },
  { city: 'Berlin', country: 'DE', matched: true },
  { city: 'Amsterdam', country: 'NL' },
];

function InteractiveActions({
  locations = SINGLE,
  initialState = 'idle',
}: {
  locations?: JobLocation[];
  initialState?: ReportState;
}) {
  const [state, setState] = useState<ReportState>(initialState);
  return (
    <div className={SHELL}>
      <div className={PANEL}>
        <ActionsRow
          jobId="p1"
          companyName="Lumen Health"
          locations={locations}
          reportState={state}
          onReportClosed={() => setState('sent')}
        />
      </div>
    </div>
  );
}

export const SingleLocation = meta.story({
  render: () => <InteractiveActions />,
});

export const MultiLocationMatchedFirst = meta.story({
  render: () => <InteractiveActions locations={MULTI} />,
});

export const ReportSent = meta.story({
  render: () => <InteractiveActions initialState="sent" />,
});

export const ReportLimited = meta.story({
  render: () => <InteractiveActions initialState="limited" />,
});

export const ReportError = meta.story({
  render: () => <InteractiveActions initialState="error" />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <InteractiveActions locations={MULTI} />,
});

export const Width390 = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full">
        <div className={PANEL}>
          <ActionsRow
            jobId="p4"
            companyName="Quillstack"
            locations={MULTI}
            reportState="idle"
          />
        </div>
      </div>
    </div>
  ),
});
