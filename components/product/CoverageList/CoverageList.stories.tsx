import { useEffect, useRef, useState, type ReactNode } from 'react';
import preview from '../../../.storybook/preview';
import type { MouseEvent as ReactMouseEvent } from 'react';
import { PRODUCT_NAME } from '../../../lib/brand';
import { CompanyPanel } from '../CompanyPanel';
import { SuggestForm, type SuggestFormStatus } from '../SuggestForm';
import { CoverageList } from './CoverageList';
import { CompaniesBar } from './CompaniesBar';
import { CompaniesCta } from './CompaniesCta';
import { SAMPLE_COMPANIES } from './fixtures';
import type { CoverageCompany } from './types';

const meta = preview.meta({
  title: 'Product/CoverageList',
  component: CoverageList,
});

const PADDED_SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:p-24 jb:font-sans jb:text-text-primary';
const FLUSH_SHELL =
  'jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary';
const WIDE = 'jb:w-[calc(1180*1px)] jb:max-w-full';
const W_390 = 'jb:w-[calc(390*1px)] jb:max-w-full';

function ListFrame({
  children,
  width = WIDE,
  padded = true,
}: {
  children: ReactNode;
  width?: string;
  padded?: boolean;
}) {
  return (
    <div className={padded ? PADDED_SHELL : FLUSH_SHELL}>
      <div className={width}>{children}</div>
    </div>
  );
}

export const AllGroups = meta.story({
  render: () => (
    <ListFrame>
      <CoverageList companies={SAMPLE_COMPANIES} />
    </ListFrame>
  ),
});

export const SearchMatch = meta.story({
  render: () => (
    <ListFrame>
      <CoverageList companies={SAMPLE_COMPANIES} query="diseno" />
    </ListFrame>
  ),
});

export const SearchNoMatch = meta.story({
  render: () => (
    <ListFrame>
      <CoverageList companies={SAMPLE_COMPANIES} query="Acme Robotics" />
    </ListFrame>
  ),
});

export const Selected = meta.story({
  render: () => (
    <ListFrame>
      <CoverageList companies={SAMPLE_COMPANIES} selectedId="lumen" />
      <div id="company-panel" hidden />
    </ListFrame>
  ),
});

export const Loading = meta.story({
  render: () => (
    <ListFrame>
      <CoverageList status="loading" />
    </ListFrame>
  ),
});

export const Empty = meta.story({
  render: () => (
    <ListFrame>
      <CoverageList companies={[]} status="empty" />
    </ListFrame>
  ),
});

export const Error = meta.story({
  render: () => (
    <ListFrame>
      <CoverageList status="error" onRetry={() => {}} />
    </ListFrame>
  ),
});

export const Dark = meta.story({
  globals: { theme: 'dark' },
  render: () => (
    <ListFrame>
      <CoverageList companies={SAMPLE_COMPANIES} selectedId="lumen" />
      <div id="company-panel" hidden />
    </ListFrame>
  ),
});

export const Width390 = meta.story({
  render: () => (
    <ListFrame width={W_390}>
      <CoverageList companies={SAMPLE_COMPANIES} />
    </ListFrame>
  ),
});

function CompaniesPageDemo() {
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [suggestStatus, setSuggestStatus] = useState<SuggestFormStatus>('idle');
  const [showCompact, setShowCompact] = useState(false);
  const pageRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const selectedCompany = SAMPLE_COMPANIES.find(
    (company) => company.id === selectedId,
  );
  const sideOpen = suggestOpen || Boolean(selectedCompany);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const root = pageRef.current;
      if (!root) return;
      const card = root.querySelector<HTMLElement>('[data-companies-cta]');
      const bar = root.querySelector<HTMLElement>('[data-companies-bar]');
      if (!card || !bar) {
        setShowCompact(false);
        return;
      }
      setShowCompact(
        card.getBoundingClientRect().bottom < bar.getBoundingClientRect().bottom,
      );
    };
    const onScroll = () => {
      if (frame === 0) frame = window.requestAnimationFrame(update);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    const observer =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => update())
        : null;
    if (observer && pageRef.current) observer.observe(pageRef.current);
    update();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      observer?.disconnect();
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, []);

  const openCompany = (
    company: CoverageCompany,
    event: ReactMouseEvent<HTMLElement>,
  ) => {
    returnFocusRef.current = event.currentTarget as HTMLElement;
    setSuggestOpen(false);
    setSelectedId(company.id);
  };

  const openSuggest = (trigger?: HTMLElement | null) => {
    const target =
      trigger ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    if (target) returnFocusRef.current = target;
    setSelectedId(null);
    setSuggestStatus('idle');
    setSuggestOpen(true);
  };

  const closeSide = () => {
    setSelectedId(null);
    setSuggestOpen(false);
    setSuggestStatus('idle');
  };

  return (
    <div
      ref={pageRef}
      data-companies-page=""
      className="jb:min-h-screen jb:bg-surface-shell jb:font-sans jb:text-text-primary"
    >
      <header
        data-companies-demo-header=""
        className="jb:sticky jb:top-[0px] jb:z-(--jb-z-index-sticky) jb:flex jb:h-(--jb-header-height) jb:items-center jb:bg-surface-shell jb:px-16 jb:text-header-title jb:font-medium"
      >
        {PRODUCT_NAME}
      </header>
      <div className="jb:mx-auto jb:w-full jb:max-w-[calc(1280*1px)] jb:px-16 jb:pb-32 jb:pt-16">
        <h1 className="jb:sr-only">Companies we check</h1>
        <div
          className={
            sideOpen
              ? 'jb:grid jb:grid-cols-[minmax(0,1fr)_calc(420*1px)] jb:items-start jb:gap-8 jb:max-[900px]:block'
              : 'jb:grid jb:grid-cols-[minmax(0,1fr)] jb:items-start'
          }
        >
          <div
            className={
              sideOpen
                ? 'jb:min-w-[0px] jb:max-[900px]:hidden'
                : 'jb:min-w-[0px]'
            }
          >
            <div
              data-companies-main-panel=""
              className="jb:rounded-card jb:bg-surface-panel jb:px-(--jb-page-gutter) jb:pt-(--jb-page-top) jb:pb-32"
            >
              <CompaniesBar
                query={query}
                onQueryChange={setQuery}
                onSuggest={openSuggest}
                showCompact={showCompact}
                formOpen={suggestOpen}
              />
              <CompaniesCta
                formOpen={suggestOpen}
                onSuggest={() => openSuggest()}
              />
              <CoverageList
                companies={SAMPLE_COMPANIES}
                query={query}
                selectedId={selectedId}
                panelId="company-panel"
                onOpen={openCompany}
                onSuggest={openSuggest}
              />
            </div>
          </div>
          {sideOpen ? (
            <div data-companies-side="" className="jb:min-w-[0px]">
              {suggestOpen ? (
                <SuggestForm
                  id="suggest-panel"
                  status={suggestStatus}
                  onSubmit={() => setSuggestStatus('success')}
                  onCancel={closeSide}
                  onDone={closeSide}
                  onClose={closeSide}
                  onSuggestAnother={() => setSuggestStatus('idle')}
                  returnFocusRef={returnFocusRef}
                />
              ) : selectedCompany ? (
                <CompanyPanel
                  id="company-panel"
                  company={selectedCompany}
                  onClose={closeSide}
                  returnFocusRef={returnFocusRef}
                />
              ) : null}
            </div>
          ) : null}
        </div>
        <div
          aria-hidden="true"
          data-companies-spacer=""
          className="jb:h-[calc(1200*1px)]"
        />
      </div>
    </div>
  );
}

export const PagePattern = meta.story({
  render: () => <CompaniesPageDemo />,
});
