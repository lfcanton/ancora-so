import preview from '../../../.storybook/preview';
import { Closed } from './Closed';
import { CLOSED_JOB } from './fixtures';

const meta = preview.meta({
  title: 'Product/FactsBody/Closed',
  component: Closed,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading) jb:rounded-card jb:bg-surface-raised jb:p-(--jb-page-gutter) jb:ring-1 jb:ring-border-hairline';

export const Page = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <Closed
          companyName={CLOSED_JOB.company.name}
          closed={CLOSED_JOB.closed!}
          allRolesHref="#results"
        />
      </div>
    </div>
  ),
});

export const Peek = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <Closed
          companyName={CLOSED_JOB.company.name}
          closed={CLOSED_JOB.closed!}
          inPeek
          headingLevel="h2"
          allRolesHref="#results"
        />
      </div>
    </div>
  ),
});

export const NoSimilarRoles = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <Closed
          companyName="Lumen Health"
          closed={{ closedOn: 'Dec 17', similarRoles: [] }}
          allRolesHref="#results"
        />
      </div>
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <Closed
          companyName={CLOSED_JOB.company.name}
          closed={CLOSED_JOB.closed!}
          allRolesHref="#results"
        />
      </div>
    </div>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full">
        <div className={PANEL}>
          <Closed
            companyName={CLOSED_JOB.company.name}
            closed={CLOSED_JOB.closed!}
            allRolesHref="#results"
          />
        </div>
      </div>
    </div>
  ),
});
