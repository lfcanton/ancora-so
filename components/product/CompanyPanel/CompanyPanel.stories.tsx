import type { ReactNode } from 'react';
import preview from '../../../.storybook/preview';
import {
  CHECKING_COMPANY,
  FULL_FACTS_COMPANY,
  NO_WIKIDATA_COMPANY,
  SUBSET_CREDIT_COMPANY,
  UNREACHABLE_COMPANY,
} from '../CoverageList/fixtures';
import { CompanyPanel } from './CompanyPanel';

const meta = preview.meta({
  title: 'Product/CompanyPanel',
  component: CompanyPanel,
});

const SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const PEEK_WIDTH = 'jb:mx-auto jb:w-[calc(420*1px)] jb:max-w-full jb:p-16';
const NARROW = 'jb:mx-auto jb:w-[calc(390*1px)] jb:max-w-full';

function PanelFrame({
  children,
  narrow = false,
}: {
  children: ReactNode;
  narrow?: boolean;
}) {
  return (
    <div className={SHELL}>
      <div className={narrow ? NARROW : PEEK_WIDTH}>{children}</div>
    </div>
  );
}

export const FullFacts = meta.story({
  render: () => (
    <PanelFrame>
      <CompanyPanel company={FULL_FACTS_COMPANY} onClose={() => {}} />
    </PanelFrame>
  ),
});

export const NoWikidataFacts = meta.story({
  render: () => (
    <PanelFrame>
      <CompanyPanel company={NO_WIKIDATA_COMPANY} onClose={() => {}} />
    </PanelFrame>
  ),
});

export const SubsetCredit = meta.story({
  render: () => (
    <PanelFrame>
      <CompanyPanel company={SUBSET_CREDIT_COMPANY} onClose={() => {}} />
    </PanelFrame>
  ),
});

export const Checking = meta.story({
  render: () => (
    <PanelFrame>
      <CompanyPanel company={CHECKING_COMPANY} onClose={() => {}} />
    </PanelFrame>
  ),
});

export const Unreachable = meta.story({
  render: () => (
    <PanelFrame>
      <CompanyPanel company={UNREACHABLE_COMPANY} onClose={() => {}} />
    </PanelFrame>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <PanelFrame>
      <CompanyPanel company={FULL_FACTS_COMPANY} onClose={() => {}} />
    </PanelFrame>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <PanelFrame narrow>
      <CompanyPanel company={FULL_FACTS_COMPANY} onClose={() => {}} />
    </PanelFrame>
  ),
});
