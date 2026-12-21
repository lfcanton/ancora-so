'use client';

import NextLink from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { AppShell } from '@/components/product/AppShell';
import { CompanyPanel } from '@/components/product/CompanyPanel';
import {
  CompaniesBar,
  CompaniesCta,
  CoverageList,
  COMPANY_PANEL_ID,
  filterCoverageCompanies,
} from '@/components/product/CoverageList';
import type { CoverageCompany } from '@/components/product/CoverageList/types';
import { SiteHeader } from '@/components/product/SiteHeader';
import {
  SuggestForm,
  SUGGEST_UNAVAILABLE_COPY,
} from '@/components/product/SuggestForm';
import { Page } from '@/components/primitives/Page';
import {
  useSuggest,
  type UseSuggestOptions,
} from '@/lib/requests/useSuggest';
import { useAnchoredNow } from '../jobs/[idslug]/useAnchoredNow';
import type { CompaniesView } from './load';

/** Pause before the polite search announcement so it is not per keystroke. */
export const COMPANIES_ANNOUNCE_DELAY_MS = 300;

export interface CompaniesPageClientProps {
  initialView: CompaniesView;
  /** `?company=` from the server URL; unknown ids are ignored. */
  initialCompanyId?: string | null;
  /** Test seam: suggestion transport; defaults to `suggestCompany`. */
  send?: UseSuggestOptions['send'];
}

function connectedFocus(
  candidates: ReadonlyArray<HTMLElement | null | undefined>,
): void {
  for (const candidate of candidates) {
    if (candidate instanceof HTMLElement && candidate.isConnected) {
      candidate.focus({ preventScroll: true });
      return;
    }
  }
}

function queryFocusTargets(): HTMLElement[] {
  if (typeof document === 'undefined') return [];
  const search = document.querySelector<HTMLElement>(
    '[data-companies-bar] input[type="search"], input[name="company-search"]',
  );
  const firstRow = document.querySelector<HTMLElement>(
    '[data-coverage-list] [data-row-button]',
  );
  return [search, firstRow].filter(
    (node): node is HTMLElement => node instanceof HTMLElement,
  );
}

/**
 * Companies page client island (row W8, AC-K15, AC-K16). The server renders
 * the coverage rows, company panel (when `?company=` is known), CTA and
 * suggest form; the client owns search, the URL panel state, the anchored
 * age clock, sticky/compact behaviour and the suggest request.
 */
export function CompaniesPageClient({
  initialView,
  initialCompanyId = null,
  send,
}: CompaniesPageClientProps) {
  const companies = initialView.companies;
  const unavailable = initialView.status === 'unavailable';
  const anchoredNowMs = useAnchoredNow(initialView.serverNow);
  const rootRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    initialCompanyId !== null &&
    companies.some((company) => company.id === initialCompanyId)
      ? initialCompanyId
      : null,
  );
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [showCompact, setShowCompact] = useState(false);
  const [liveText, setLiveText] = useState('');
  const popFocusRef = useRef(false);
  const previousSelectedRef = useRef<string | null>(selectedId);
  const firstQueryRef = useRef(true);

  const {
    status: suggestStatus,
    lastStatus: suggestLastStatus,
    onSubmit: submitSuggestion,
    reset: resetSuggestion,
  } = useSuggest(send !== undefined ? { send } : {});

  const selectedCompany = useMemo(
    () =>
      selectedId === null
        ? null
        : (companies.find((company) => company.id === selectedId) ?? null),
    [companies, selectedId],
  );
  const sideOpen = suggestOpen || selectedCompany !== null;

  const listUrl = useCallback((): string => {
    if (typeof window === 'undefined') return '/companies';
    const url = new URL(window.location.href);
    url.searchParams.delete('company');
    return `${url.pathname}${url.search}`;
  }, []);

  const companyUrl = useCallback((id: string): string => {
    if (typeof window === 'undefined') return `/companies?company=${encodeURIComponent(id)}`;
    const url = new URL(window.location.href);
    url.searchParams.set('company', id);
    return `${url.pathname}${url.search}`;
  }, []);

  const navigate = useCallback((url: string, intent: 'push' | 'replace') => {
    if (typeof window === 'undefined') return;
    if (intent === 'replace') {
      window.history.replaceState(null, '', url);
    } else {
      window.history.pushState(null, '', url);
    }
  }, []);

  const openCompany = useCallback(
    (company: CoverageCompany, event: ReactMouseEvent<HTMLElement>) => {
      returnFocusRef.current = event.currentTarget as HTMLElement;
      if (suggestOpen) {
        setSuggestOpen(false);
        resetSuggestion();
      }
      navigate(companyUrl(company.id), 'push');
      setSelectedId(company.id);
    },
    [companyUrl, navigate, resetSuggestion, suggestOpen],
  );

  const openSuggest = useCallback(
    (trigger?: HTMLElement | null) => {
      const active =
        typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body
          ? document.activeElement
          : null;
      const target =
        trigger instanceof HTMLElement && trigger.isConnected
          ? trigger
          : active;
      if (target) returnFocusRef.current = target;
      if (selectedId !== null) {
        setSelectedId(null);
        navigate(listUrl(), 'replace');
      }
      resetSuggestion();
      setSuggestOpen(true);
    },
    [listUrl, navigate, resetSuggestion, selectedId],
  );

  const closeSide = useCallback(() => {
    setSuggestOpen(false);
    setSelectedId(null);
    resetSuggestion();
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (url.searchParams.has('company')) navigate(listUrl(), 'replace');
    }
  }, [listUrl, navigate, resetSuggestion]);

  // Back/Forward: the URL is the source of truth for the open company panel.
  useEffect(() => {
    const onPopState = () => {
      const url = new URL(window.location.href);
      const raw = url.searchParams.get('company');
      const next =
        raw !== null && companies.some((company) => company.id === raw)
          ? raw
          : null;
      if (next !== null) {
        setSuggestOpen(false);
        resetSuggestion();
      }
      setSelectedId((previous) => {
        if (previous !== null && next === null) popFocusRef.current = true;
        return next;
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [companies, resetSuggestion]);

  useEffect(() => {
    const previous = previousSelectedRef.current;
    previousSelectedRef.current = selectedId;
    if (
      previous !== null &&
      selectedId === null &&
      popFocusRef.current
    ) {
      popFocusRef.current = false;
      connectedFocus([returnFocusRef.current, ...queryFocusTargets()]);
    }
  }, [selectedId]);

  // Compact "Suggest a company" appears once the CTA card scrolls under the
  // bar (AC-K16, row 15-10: the rule lives here, not only in a story story).
  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const root = rootRef.current;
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
      typeof ResizeObserver !== 'undefined' && rootRef.current
        ? new ResizeObserver(() => update())
        : null;
    if (observer && rootRef.current) observer.observe(rootRef.current);
    update();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      observer?.disconnect();
      if (frame !== 0) window.cancelAnimationFrame(frame);
    };
  }, [unavailable]);

  // Backlog 84: one polite live region announces the result count or the
  // no-match message after a short pause (never per keystroke, never while
  // the list is still showing an empty state for stale data).
  useEffect(() => {
    if (firstQueryRef.current) {
      firstQueryRef.current = false;
      return undefined;
    }
    const trimmed = query.trim();
    const count = filterCoverageCompanies(companies, query).length;
    const timer = window.setTimeout(() => {
      setLiveText(
        count === 0 && trimmed.length > 0
          ? `No company matches “${trimmed}”`
          : `${count} companies`,
      );
    }, COMPANIES_ANNOUNCE_DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [companies, query]);

  const unavailableState = (
    <AppShell
      header={<SiteHeader current="companies" LinkComponent={NextLink} />}
    >
      <Page aria-labelledby="companies-page-title">
        <h1 id="companies-page-title" className="jb:sr-only">
          Companies we check
        </h1>
        <CoverageList status="error" />
      </Page>
    </AppShell>
  );

  if (unavailable) {
    return (
      <div ref={rootRef} data-companies-page="" data-companies-state="unavailable">
        {unavailableState}
      </div>
    );
  }

  const peek = sideOpen ? (
    suggestOpen ? (
      <SuggestForm
        id="suggest-panel"
        status={suggestStatus}
        errorMessage={
          suggestLastStatus === 'unavailable'
            ? SUGGEST_UNAVAILABLE_COPY
            : undefined
        }
        onSubmit={submitSuggestion}
        onCancel={closeSide}
        onDone={closeSide}
        onClose={closeSide}
        onSuggestAnother={resetSuggestion}
        returnFocusRef={returnFocusRef}
      />
    ) : selectedCompany ? (
      <CompanyPanel
        id={COMPANY_PANEL_ID}
        company={selectedCompany}
        now={anchoredNowMs}
        onClose={closeSide}
        returnFocusRef={returnFocusRef}
      />
    ) : null
  ) : null;

  return (
    <div
      ref={rootRef}
      data-companies-page=""
      data-companies-state={initialView.status}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-companies-live=""
        className="jb:sr-only"
      >
        {liveText}
      </div>
      <AppShell
        header={<SiteHeader current="companies" LinkComponent={NextLink} />}
        peek={peek}
        peekLandmark="own"
      >
        <Page
          aria-labelledby="companies-page-title"
          className={sideOpen ? 'jb:max-[900px]:hidden' : undefined}
        >
          <h1 id="companies-page-title" className="jb:sr-only">
            Companies we check
          </h1>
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
            companies={companies}
            query={query}
            status={initialView.status === 'empty' ? 'empty' : 'ready'}
            selectedId={selectedId}
            panelId={COMPANY_PANEL_ID}
            now={anchoredNowMs}
            onOpen={openCompany}
            onSuggest={openSuggest}
          />
        </Page>
      </AppShell>
    </div>
  );
}

export default CompaniesPageClient;
