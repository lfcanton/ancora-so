import preview from '../../../.storybook/preview';
import { AboutCompany } from './AboutCompany';
import { FULL_JOB, makeJobFacts } from './fixtures';

const meta = preview.meta({
  title: 'Product/FactsBody/AboutCompany',
  component: AboutCompany,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-(--jb-measure-reading) jb:rounded-card jb:bg-surface-raised jb:p-(--jb-page-gutter) jb:ring-1 jb:ring-border-hairline';

const NO_WIKIDATA = makeJobFacts({
  company: {
    name: 'Kettle Studio',
    logo: null,
    website: 'kettlestudio.example',
    industry: null,
    founded: null,
    headquarters: null,
    size: null,
    sizeYear: null,
    country: null,
    hiringSystem: null,
    otherRoles: [],
  },
});

export const Full = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <AboutCompany company={FULL_JOB.company} jobId={FULL_JOB.id} />
      </div>
    </div>
  ),
});

export const MissingWikidataAndOtherRoles = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <AboutCompany company={NO_WIKIDATA.company} jobId="p17" />
      </div>
    </div>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <div className={SHELL}>
      <div className={PANEL}>
        <AboutCompany company={FULL_JOB.company} jobId={FULL_JOB.id} />
      </div>
    </div>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <div className={SHELL}>
      <div className="jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full">
        <div className={PANEL}>
          <AboutCompany company={FULL_JOB.company} jobId={FULL_JOB.id} />
        </div>
      </div>
    </div>
  ),
});
