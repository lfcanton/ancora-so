import preview from '../../../.storybook/preview';
import { FromPosting } from './FromPosting';
import { FULL_JOB, MULTI_LOCATION_JOB, SPARSE_JOB } from './fixtures';

const meta = preview.meta({
  title: 'Product/FactsBody/FromPosting',
  component: FromPosting,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading) jb:rounded-card jb:bg-surface-raised jb:p-(--jb-page-gutter) jb:ring-1 jb:ring-border-hairline';

export const Full = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <FromPosting
          fromPosting={FULL_JOB.fromPosting}
          workMode={FULL_JOB.basics?.workMode}
        />
      </div>
    </div>
  ),
});

export const EveryKindMissing = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <FromPosting
          fromPosting={SPARSE_JOB.fromPosting}
          workMode={SPARSE_JOB.basics?.workMode}
        />
      </div>
    </div>
  ),
});

export const RemoteWithHoursAndApplyBy = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <FromPosting
          fromPosting={MULTI_LOCATION_JOB.fromPosting}
          workMode="remote"
        />
      </div>
    </div>
  ),
});

export const OfficeHidesWorkingHours = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <FromPosting
          fromPosting={FULL_JOB.fromPosting}
          workMode="onsite"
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
        <FromPosting
          fromPosting={FULL_JOB.fromPosting}
          workMode={FULL_JOB.basics?.workMode}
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
          <FromPosting
            fromPosting={FULL_JOB.fromPosting}
            workMode={FULL_JOB.basics?.workMode}
          />
        </div>
      </div>
    </div>
  ),
});
