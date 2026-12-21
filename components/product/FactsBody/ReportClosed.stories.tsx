import { useState } from 'react';
import preview from '../../../.storybook/preview';
import { ReportClosed } from './ReportClosed';
import type { ReportState } from './types';

const meta = preview.meta({
  title: 'Product/FactsBody/ReportClosed',
  component: ReportClosed,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading) jb:rounded-card jb:bg-surface-raised jb:p-(--jb-page-gutter) jb:ring-1 jb:ring-border-hairline';

function Demo({ initialState = 'idle' }: { initialState?: ReportState }) {
  const [state, setState] = useState<ReportState>(initialState);
  return (
    <div className={SHELL}>
      <div className={PANEL}>
        <ReportClosed
          companyName="Lumen Health"
          state={state}
          onReport={() => setState('sent')}
        />
      </div>
    </div>
  );
}

export const Idle = meta.story({
  render: () => <Demo />,
});

export const Unavailable = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <ReportClosed companyName="Lumen Health" state="idle" />
      </div>
    </div>
  ),
});

export const Sending = meta.story({
  render: () => <Demo initialState="sending" />,
});

export const Sent = meta.story({
  render: () => <Demo initialState="sent" />,
});

export const Limited = meta.story({
  render: () => <Demo initialState="limited" />,
});

export const Error = meta.story({
  render: () => <Demo initialState="error" />,
});

export const UnavailableStatus = meta.story({
  render: () => <Demo initialState="unavailable" />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <Demo />,
});

export const Width390 = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full">
        <div className={PANEL}>
          <ReportClosed companyName="Lumen Health" state="idle" />
        </div>
      </div>
    </div>
  ),
});
