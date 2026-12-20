import { useEffect, useState } from 'react';
import preview from '../../../.storybook/preview';
import { CompaniesBar } from './CompaniesBar';
import { CompaniesCta } from './CompaniesCta';
import { SAMPLE_COMPANIES } from './fixtures';
import { CoverageList } from './CoverageList';

const meta = preview.meta({
  title: 'Product/CompaniesBar',
  component: CompaniesBar,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const PANEL =
  'jb:mx-auto jb:w-full jb:max-w-[calc(980*1px)] jb:bg-surface-panel jb:px-(--jb-page-gutter) jb:pt-(--jb-page-top) jb:pb-32';
const NARROW = 'jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full';

function BarDemo({
  initialQuery = '',
  showCompact = false,
  formOpen = false,
  narrow = false,
}: {
  initialQuery?: string;
  showCompact?: boolean;
  formOpen?: boolean;
  narrow?: boolean;
}) {
  const [query, setQuery] = useState(initialQuery);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <div className={SHELL}>
      <div className={narrow ? NARROW : undefined}>
        <div className={PANEL}>
          <CompaniesBar
            query={query}
            onQueryChange={setQuery}
            onSuggest={() => {}}
            showCompact={showCompact}
            formOpen={formOpen}
          />
          <CompaniesCta formOpen={formOpen} onSuggest={() => {}} />
          <CoverageList companies={SAMPLE_COMPANIES} query={query} />
          <div aria-hidden="true" className="jb:h-[calc(600*1px)]" />
        </div>
      </div>
    </div>
  );
}

export const Default = meta.story({
  render: () => <BarDemo />,
});

export const WithQuery = meta.story({
  render: () => <BarDemo initialQuery="lumen" />,
});

export const WithCompactButton = meta.story({
  render: () => <BarDemo showCompact />,
});

export const CompactFormOpen = meta.story({
  render: () => <BarDemo showCompact formOpen />,
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => <BarDemo showCompact />,
});

export const Width390 = meta.story({
  render: () => <BarDemo narrow showCompact />,
});
