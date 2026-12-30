'use client';

import { usePathname, useRouter } from 'next/navigation';
import NextLink from 'next/link';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { AlertCard } from '@/components/product/AlertCard';
import {
  AppShell,
  RAIL_SHEET_MEDIA_QUERY,
} from '@/components/product/AppShell';
import { FilterRail } from '@/components/product/FilterRail';
import { FilterSheet } from '@/components/product/FilterSheet';
import { focusAfterPeek } from '@/components/product/Peek';
import { RolesList } from '@/components/product/RolesList';
import { SiteFooter } from '@/components/product/SiteFooter';
import { SiteHeader } from '@/components/product/SiteHeader';
import { StickyBar } from '@/components/product/StickyBar';
import {
  useRolesController,
  type RolesLoader,
  type UseRolesControllerOptions,
} from '@/components/product/RolesPage';
import { Button } from '@/components/primitives/Button';
import { EmptyState } from '@/components/primitives/EmptyState';
import { Line } from '@/components/primitives/Line';
import { Page } from '@/components/primitives/Page';
import { searchKey, type AskContext } from '@/lib/ask';
import {
  regionLabel,
  resolveRegionFromLocation,
  resolveRoute,
  serialiseRoute,
  type FilterFacets,
  type FilterState,
  type FilterStatus,
  type NamedRegion,
  type Region,
  type ResolvedRoute,
} from '@/lib/filters';
import { useBeaconClient } from '@/lib/metrics/client';
import { alertFilterHash } from '@/lib/metrics/hash';
import { alertInterestKey } from '@/lib/roles-page/alertKey';
import {
  canonicalUrl,
  differsFromEntry,
  toRoute,
  type RolesEntry,
} from '@/lib/roles-page/controller';
import { parseJobIdSlug } from '@/lib/job-page/slug';
import {
  clearPeekBridge,
  publishPeekBridge,
  type PeekListBridge,
} from '../peekBridge';
import { setPeekTarget } from '../peekSlot';
import {
  dropActionFor,
  EMPTY_NO_DROP_LINE,
} from '@/lib/roles-page/drop';
import {
  ageMinutesAt,
  checkedFallbackLabel,
  cutAtFallbackLabel,
  cutAtViewerLabel,
  effectiveRegionFor,
  emptyFilterFacets,
  pendingNumbers,
  type RolesViewModel,
} from '@/lib/roles-page/view';
import { scopeCopy } from '@/lib/roles-page/scopeCopy';

export const ROLES_LOADING_DELAY_MS = 150;
export const ROLES_LIVE_LOADING = 'Loading roles';
export const ROLES_LIVE_ERROR = "We couldn't load roles. Try again.";
export const ROLES_ERROR_TITLE = "We couldn't load roles";
export const ROLES_DELAYED_EMPTY_TITLE =
  "Roles can't be confirmed right now";
export const ROLES_MIN_SKELETON_ROWS = 3;
export const ROLES_MAX_SKELETON_ROWS = 8;
/** A settled results state must stay current this long before a view counts. */
export const BEACON_VIEW_SETTLE_MS = 1_000;

function focusResultsRegion(): void {
  document
    .getElementById('roles-results')
    ?.focus({ preventScroll: true });
}

function delayedNotice(label: string): string {
  return `Data delayed, last update ${label}`;
}

interface ClientClock {
  view: RolesViewModel;
  anchorMs: number;
  nowMs: number;
}

function derivedNowMs(
  view: RolesViewModel,
  clock: ClientClock | null,
): number {
  const serverNowMs = Date.parse(view.serverNow);
  if (!Number.isFinite(serverNowMs)) return Number.NaN;
  const elapsedMs =
    clock !== null && clock.view === view
      ? Math.max(0, clock.nowMs - clock.anchorMs)
      : 0;
  return serverNowMs + elapsedMs;
}

function derivedNowIso(
  view: RolesViewModel,
  clock: ClientClock | null,
): string {
  const ms = derivedNowMs(view, clock);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : view.serverNow;
}

interface RolesVisitMemory {
  entry: RolesEntry;
  regionFromLocation: Region | null;
}

/**
 * In-memory only (never device storage): root `/` and the internal bucket
 * page are separate Next route trees, so a client navigation that changes the
 * region can remount the island. Keeping the page-entry baseline and the
 * location default across that remount makes Reset return to the entry state
 * and keeps the location chip; a full reload starts fresh from the URL.
 */
let visitMemory: RolesVisitMemory | null = null;
let activeRolesInstances = 0;

function subscribePhone(onChange: () => void) {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const query = window.matchMedia(RAIL_SHEET_MEDIA_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

function getPhoneSnapshot() {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(RAIL_SHEET_MEDIA_QUERY).matches;
}

function getServerPhoneSnapshot() {
  return false;
}

function subscribeHydration() {
  return () => {};
}

function getHydratedClientSnapshot() {
  return true;
}

function getHydratedServerSnapshot() {
  return false;
}

/** Default client loader: canonical query against the roles API route. */
export const fetchRolesLoader: RolesLoader = async (state, options) => {
  const canonical = serialiseRoute(toRoute(state), state.taxonomy).canonical;
  const headers: Record<string, string> = {};
  const bucket = options.regionBucket;
  if (bucket !== null && bucket !== undefined && String(bucket).trim() !== '') {
    headers['x-jb-region-bucket'] = String(bucket).trim();
  }
  const response = await fetch(`/api/roles${canonical.search}`, {
    method: 'GET',
    headers,
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`Roles request failed (${response.status})`);
  }
  return (await response.json()) as RolesViewModel;
};

export interface RolesPageClientProps {
  initialRoute: ResolvedRoute;
  initialView: RolesViewModel;
  /** Region from the bucket (location default), or null when there is none. */
  regionFromLocation: Region | null;
  /** Bucket slug from the internal rewrite, or null. */
  regionBucket: string | null;
  /**
   * True only when the active server beacon sink stores events (derived from
   * the sink in the server render). The done line says "We counted your
   * interest." only when this is true and the beacon was dispatched.
   */
  beaconCountsEvents: boolean;
  /** Test seams: a fake loader and injected clock for unit/RTL tests. */
  load?: RolesLoader;
  now?: UseRolesControllerOptions['now'];
}

export function RolesPageClient({
  initialRoute,
  initialView,
  regionFromLocation,
  regionBucket,
  beaconCountsEvents,
  load,
  now,
}: RolesPageClientProps) {
  const remembered =
    typeof window === 'undefined' ? null : visitMemory;
  const effectiveRegionFromLocation =
    remembered?.regionFromLocation ?? regionFromLocation;
  const router = useRouter();
  const pathname = usePathname();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const lastInterestKeyRef = useRef<string | null>(null);
  const dropLockRef = useRef(false);
  const pendingPeekRef = useRef<string | null>(null);
  const beacon = useBeaconClient();
  const [railOpen, setRailOpen] = useState(true);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [alertCardNode, setAlertCardNode] = useState<HTMLDivElement | null>(
    null,
  );
  const [alertCardOffscreen, setAlertCardOffscreen] = useState(false);
  const [doneKey, setDoneKey] = useState<string | null>(null);
  const [doneVariant, setDoneVariant] = useState<'counted' | 'soon'>('soon');
  const [loadingVisible, setLoadingVisible] = useState(false);
  const [clientClock, setClientClock] = useState<ClientClock>(() => {
    const anchorMs = Date.now();
    return { view: initialView, anchorMs, nowMs: anchorMs };
  });
  const hydrated = useSyncExternalStore(
    subscribeHydration,
    getHydratedClientSnapshot,
    getHydratedServerSnapshot,
  );
  const latestViewRef = useRef<RolesViewModel>(initialView);
  const clockAnchorRef = useRef<{
    view: RolesViewModel;
    anchorMs: number;
  }>({ view: initialView, anchorMs: clientClock.anchorMs });
  const isPhone = useSyncExternalStore(
    subscribePhone,
    getPhoneSnapshot,
    getServerPhoneSnapshot,
  );

  const locationDefaultRegion = useMemo(
    () => resolveRegionFromLocation(effectiveRegionFromLocation),
    [effectiveRegionFromLocation],
  );

  // URL writes use the History API (Next syncs the pathname/query hooks):
  // no RSC request on each keystroke; data still loads only behind /api/roles.
  const navigate = useCallback((url: string, intent: 'push' | 'replace') => {
    if (typeof window === 'undefined') return;
    if (intent === 'replace') {
      window.history.replaceState(null, '', url);
    } else {
      window.history.pushState(null, '', url);
    }
  }, []);

  const subscribeRoute = useCallback(
    (onRoute: (route: ResolvedRoute) => void) => {
      const onPopState = () => {
        const url = new URL(window.location.href);
        // A history entry for an open peek is `/jobs/{id}-{slug}?{list
        // filters}`: its list state lives in the query, so Forward into it must
        // resolve like `/` and keep the current filters instead of reading an
        // unknown path (W4b-2).
        const routePath = url.pathname.startsWith('/jobs/') ? '/' : url.pathname;
        onRoute(
          resolveRoute({
            pathname: routePath,
            params: url.searchParams,
            regionFromLocation: effectiveRegionFromLocation ?? undefined,
          }),
        );
      };
      window.addEventListener('popstate', onPopState);
      return () => window.removeEventListener('popstate', onPopState);
    },
    [effectiveRegionFromLocation],
  );

  // The client never trusts Date.now() alone for freshness: it anchors its
  // wall clock at each view and derives now = view.serverNow + elapsed.
  const clientNow = useCallback((): string => {
    const current = latestViewRef.current;
    const anchor = clockAnchorRef.current;
    const baseMs = Date.parse(current.serverNow);
    if (!Number.isFinite(baseMs)) return current.serverNow;
    const elapsedMs =
      anchor.view === current
        ? Math.max(0, Date.now() - anchor.anchorMs)
        : 0;
    return new Date(baseMs + elapsedMs).toISOString();
  }, []);

  const { state, view, pending, failed, pendingAfterError, dispatch, retry } =
    useRolesController({
      initialRoute,
      initialView,
      initialEntry: remembered?.entry,
      regionFromLocation: effectiveRegionFromLocation ?? null,
      regionBucket,
      now: now ?? clientNow,
      navigate,
      subscribeRoute,
      load: load ?? fetchRolesLoader,
    });

  const currentView = view ?? initialView;
  const peekId = useMemo(() => {
    if (typeof pathname !== 'string' || !pathname.startsWith('/jobs/')) {
      return null;
    }
    return parseJobIdSlug(pathname.slice('/jobs/'.length))?.id ?? null;
  }, [pathname]);
  const listUrl = useMemo(() => canonicalUrl(state), [state]);
  const listSearch = useMemo(() => {
    const index = listUrl.indexOf('?');
    return index === -1 ? '' : listUrl.slice(index);
  }, [listUrl]);
  const selectedLinkRef = useCallback((node: HTMLAnchorElement | null) => {
    if (node) returnFocusRef.current = node;
  }, []);
  const setPeekSlotRef = useCallback((node: HTMLDivElement | null) => {
    setPeekTarget(node);
  }, []);
  const openPeek = useCallback(
    (row: { href: string }, event: ReactMouseEvent<HTMLElement>) => {
      if (
        typeof window === 'undefined' ||
        typeof window.matchMedia !== 'function' ||
        !window.matchMedia('(min-width: 900px)').matches
      ) {
        // Below 900 px the row link is a full-page navigation (R11).
        return;
      }
      event.preventDefault();
      const target = `${row.href}${listSearch}`;
      const current = `${window.location.pathname}${window.location.search}`;
      if (target === current || pendingPeekRef.current === target) {
        // Clicking the open row, the second click of a double click, or a
        // click while the push is still in flight must not navigate again:
        // a second push to the current intercepted `/jobs` URL replaces the
        // Roles children slot with Next's default and blanks the viewport (Q2).
        return;
      }
      pendingPeekRef.current = target;
      listScrollRef.current =
        typeof window === 'undefined' ? null : window.scrollY;
      router.push(target, { scroll: false });
    },
    [router, listSearch],
  );
  const replacePeekHref = useCallback(
    (href: string) => {
      router.replace(`${href}${listSearch}`, { scroll: false });
    },
    [router, listSearch],
  );
  const closePeek = useCallback(() => {
    router.replace(listUrl, { scroll: false });
  }, [router, listUrl]);

  const listScrollRef = useRef<number | null>(null);
  useEffect(() => {
    pendingPeekRef.current = null;
  }, [pathname]);
  const previousPeekIdRef = useRef<string | null>(null);
  useEffect(() => {
    const previous = previousPeekIdRef.current;
    previousPeekIdRef.current = peekId;
    if (previous !== null && peekId === null) {
      // Back/Forward closed the peek: return focus to the current row link.
      focusAfterPeek(returnFocusRef.current);
    }
    if (peekId !== null || previous !== null) {
      // The intercepted navigation is a Next app-router transition, which
      // can reset the window scroll even with scroll: false. Keep the Roles
      // list where the visitor left it (R11: list state stays mounted).
      const y = listScrollRef.current;
      if (y !== null) {
        const restore = () => window.scrollTo(0, y);
        restore();
        const frame = window.requestAnimationFrame(restore);
        return () => window.cancelAnimationFrame(frame);
      }
    }
    return undefined;
  }, [peekId]);

  useEffect(() => {
    const anchorMs = Date.now();
    latestViewRef.current = currentView;
    clockAnchorRef.current = { view: currentView, anchorMs };
    const interval = window.setInterval(() => {
      setClientClock({
        view: currentView,
        anchorMs,
        nowMs: Date.now(),
      });
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [currentView]);

  useEffect(() => {
    activeRolesInstances += 1;
    visitMemory = {
      entry: state.entry,
      regionFromLocation: effectiveRegionFromLocation,
    };
    return () => {
      activeRolesInstances -= 1;
      if (activeRolesInstances === 0) {
        queueMicrotask(() => {
          if (activeRolesInstances === 0) visitMemory = null;
        });
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Anti-flash: a response under 150 ms must never show the skeleton. The
  // loading state begins only after the pending flag has lasted the delay.
  useEffect(() => {
    if (!pending) return undefined;
    const timer = window.setTimeout(() => {
      setLoadingVisible(true);
    }, ROLES_LOADING_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      setLoadingVisible(false);
    };
  }, [pending]);

  const loading = pending && (loadingVisible || pendingAfterError);
  const copy = useMemo(() => scopeCopy(state.scope), [state.scope]);
  const effectiveRegion = effectiveRegionFor(state, regionBucket);
  // A delayed core failure (AC-RD-9): the pointer is known and its cut time
  // is over 6 h old, so render the delayed state with no list and no zero
  // count (blank totals are hidden). A fresh unavailable snapshot keeps the
  // existing error state with blank totals.
  const delayedUnavailable =
    !failed &&
    currentView.status === 'unavailable' &&
    currentView.delayed;
  const isErrorState =
    failed ||
    currentView.status === 'error' ||
    (currentView.status === 'unavailable' && !delayedUnavailable);
  const blankNumbers =
    pending ||
    failed ||
    currentView.status === 'error' ||
    currentView.status === 'unavailable' ||
    (currentView.status === 'empty' && currentView.delayed);
  const shown = pendingNumbers(view, blankNumbers);
  const filterStatus: FilterStatus = pending
    ? 'loading'
    : failed ||
        currentView.status === 'error' ||
        currentView.status === 'unavailable'
      ? 'failed'
      : 'ready';
  const listStatus: 'ready' | 'empty' | 'error' | 'loading' = loading
    ? 'loading'
    : isErrorState
      ? 'error'
      : currentView.status === 'empty' || delayedUnavailable
        ? 'empty'
        : 'ready';

  const applyFilters = useCallback(
    (next: FilterState) => {
      dispatch({ type: 'setFilters', filters: next });
    },
    [dispatch],
  );

  const onQueryChange = useCallback(
    (next: string) => {
      dispatch({ type: 'setText', text: next });
    },
    [dispatch],
  );

  const onQueryCommit = useCallback(
    (next: string) => {
      dispatch({ type: 'setText', text: next, commit: true });
    },
    [dispatch],
  );

  const resetFilters = useCallback(() => {
    dispatch({ type: 'reset' });
  }, [dispatch]);

  // Focus the first rail control (or the phone Filters button) after the
  // empty-state Reset filters button unmounts, so keyboard users stay placed.
  const resetFiltersWithFocus = useCallback(() => {
    if (isPhone) {
      const buttons = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-filter-chips] button',
        ),
      );
      const filters = buttons.find(
        (button) => (button.textContent ?? '').trim() === 'Filters',
      );
      filters?.focus({ preventScroll: true });
    } else {
      const control = document.querySelector<HTMLElement>(
        '[data-filter-rail] [data-filter-rail-first] button:not([disabled]), [data-filter-rail] [data-filter-rail-first] [role="button"], [data-filter-rail] [data-filter-rail-first] a[href], [data-filter-rail] [data-filter-rail-first] input:not([disabled])',
      );
      control?.focus({ preventScroll: true });
      const rail = control?.closest<HTMLElement>('[data-app-shell-rail]');
      if (rail) rail.scrollTop = 0;
    }
    resetFilters();
  }, [isPhone, resetFilters]);

  useEffect(() => {
    if (!pending) dropLockRef.current = false;
  }, [pending]);

  const handleRetry = useCallback(() => {
    focusResultsRegion();
    retry();
  }, [retry]);

  const canReset = differsFromEntry(state);

  const handleDrop = useCallback(() => {
    if (pending || dropLockRef.current) return;
    const suggestion = currentView.dropSuggestion;
    if (
      suggestion === null ||
      currentView.status !== 'empty' ||
      currentView.delayed
    ) {
      return;
    }
    dropLockRef.current = true;
    focusResultsRegion();
    dispatch(dropActionFor(state, suggestion.key));
  }, [pending, currentView, state, dispatch]);

  const openFilters = useCallback(() => {
    if (isPhone) {
      const buttons = Array.from(
        document.querySelectorAll<HTMLElement>(
          '[data-filter-chips] button',
        ),
      );
      triggerRef.current =
        buttons.find(
          (button) => (button.textContent ?? '').trim() === 'Filters',
        ) ?? null;
      setSheetOpen(true);
    } else {
      setRailOpen(true);
    }
  }, [isPhone]);

  // One anonymous view beacon per canonical state key per mount, only after a
  // successful (non-error, non-loading) render has stayed the current settled
  // state for the settle delay. Each keystroke state resets the timer, so a
  // typed query counts once on its final settled state; a delayed empty
  // result (stale snapshot) is never counted. The client's per-mount key set
  // still dedupes refetches and returns to already counted states.
  const viewCounted =
    !pending &&
    !failed &&
    (currentView.status === 'ready' ||
      (currentView.status === 'empty' && !currentView.delayed));
  useEffect(() => {
    if (!viewCounted) return undefined;
    const timer = window.setTimeout(() => {
      beacon.sendView(effectiveRegion, listUrl);
    }, BEACON_VIEW_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [beacon, effectiveRegion, listUrl, viewCounted]);

  const notifyAlert = useCallback(
    (key: string) => {
      lastInterestKeyRef.current = alertInterestKey({
        scope: state.scope,
        filters: state.filters,
        q: state.q,
        region: effectiveRegion,
      });
      const hash = alertFilterHash({
        scope: state.scope,
        filters: state.filters,
        q: state.q,
        region: effectiveRegion,
      });
      const dispatched = beacon.sendAlert(hash);
      setDoneVariant(beaconCountsEvents && dispatched ? 'counted' : 'soon');
      setDoneKey(key);
    },
    [state, effectiveRegion, beacon, beaconCountsEvents],
  );

  const setAlertCardRef = useCallback((node: HTMLDivElement | null) => {
    setAlertCardNode(node);
    setAlertCardOffscreen(false);
  }, []);

  useEffect(() => {
    if (alertCardNode === null) return undefined;
    if (typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      setAlertCardOffscreen(!entry.isIntersecting);
    });
    observer.observe(alertCardNode);
    return () => observer.disconnect();
  }, [alertCardNode]);

  const alertKey = useMemo(
    () => searchKey(state.filters, state.q),
    [state.filters, state.q],
  );
  const alertDone = doneKey !== null && doneKey === alertKey;
  const compactAlert = alertDone ? undefined : (
    <Button
      variant="secondary"
      icon="bell"
      onClick={() => notifyAlert(alertKey)}
    >
      Email me these roles
    </Button>
  );
  const showCompactAlert = alertCardNode !== null && alertCardOffscreen;

  const facets = view?.facets ?? emptyFilterFacets();
  const railFacets: FilterFacets = {
    ...facets,
    total: shown?.allRolesTotal ?? facets.total,
  };

  const askContext = useMemo<AskContext>(() => {
    const currentFacets = view?.facets ?? emptyFilterFacets();
    const companies = Array.from(
      new Set((view?.rows ?? []).map((row) => row.company)),
    ).sort();
    return {
      companies,
      cities: currentFacets.cities.map((city) => city.label),
      countries: currentFacets.countries
        .filter((country) => country.region !== 'all')
        .map((country) => ({
          code: country.value,
          name: country.label,
          region: country.region as NamedRegion,
        })),
      industries: currentFacets.industries
        .filter((industry) => industry.value !== 'Not stated')
        .map((industry) => industry.label),
      roles: Object.fromEntries(
        currentFacets.roles.map((role) => [role.value, role.label]),
      ),
    };
  }, [view]);

  const nowMs = hydrated
    ? derivedNowMs(currentView, clientClock)
    : Number.NaN;

  const uiRows = useMemo(() => {
    return currentView.rows.map((row) => ({
      ...row,
      checkedAgeMinutes:
        hydrated && Number.isFinite(nowMs)
          ? ageMinutesAt(row.verifiedAt, nowMs)
          : null,
      checkedFallback: checkedFallbackLabel(row.verifiedAt),
    }));
  }, [currentView, hydrated, nowMs]);

  const peekBridge = useMemo<PeekListBridge>(
    () => ({
      rows: uiRows.map((row) => ({ id: row.id, href: row.href })),
      total: currentView.total,
      replace: replacePeekHref,
      close: closePeek,
      returnFocusRef,
    }),
    [uiRows, currentView.total, replacePeekHref, closePeek],
  );
  const latestPeekBridgeRef = useRef(peekBridge);
  useEffect(() => {
    latestPeekBridgeRef.current = peekBridge;
    publishPeekBridge(peekBridge);
  }, [peekBridge]);
  useEffect(
    () => () => {
      clearPeekBridge(latestPeekBridgeRef.current);
    },
    [],
  );

  const displayNow = hydrated
    ? derivedNowIso(currentView, clientClock)
    : currentView.serverNow;
  const delayedLabel = hydrated
    ? cutAtViewerLabel(currentView.cutAt)
    : cutAtFallbackLabel(currentView.cutAt);

  // The suggestion belongs to the settled view it was computed for. While a
  // request is pending (and before the skeleton delay) the empty box hides it
  // rather than showing a line or button from another state.
  const suggestionVisible =
    listStatus === 'empty' && !pending && !currentView.delayed;
  const dropSuggestion = suggestionVisible
    ? currentView.dropSuggestion
    : null;
  const emptyLine = suggestionVisible
    ? (dropSuggestion?.line ?? EMPTY_NO_DROP_LINE)
    : null;

  // One persistent polite live region owns every Roles state announcement.
  const [liveAnnouncement, setLiveAnnouncement] = useState<{
    text: string;
    id: number;
  }>({ text: '', id: 0 });
  const liveIdRef = useRef(0);
  const announce = useCallback((text: string) => {
    if (text === '') return;
    liveIdRef.current += 1;
    setLiveAnnouncement({ text, id: liveIdRef.current });
  }, []);

  const announcedLoadingRef = useRef(false);
  useEffect(() => {
    if (loading) {
      if (!announcedLoadingRef.current) {
        announcedLoadingRef.current = true;
        announce(ROLES_LIVE_LOADING);
      }
    } else if (!pending) {
      announcedLoadingRef.current = false;
    }
  }, [loading, pending, announce]);

  const announcedFailedRef = useRef(false);
  useEffect(() => {
    if (failed) {
      if (!announcedFailedRef.current) {
        announcedFailedRef.current = true;
        announce(ROLES_LIVE_ERROR);
      }
    } else {
      announcedFailedRef.current = false;
    }
  }, [failed, announce]);

  const announcedViewRef = useRef<RolesViewModel | null>(initialView);
  useEffect(() => {
    if (view === null || view === announcedViewRef.current) return;
    if (pending || failed) return;
    announcedViewRef.current = view;
    const label = hydrated
      ? cutAtViewerLabel(view.cutAt)
      : cutAtFallbackLabel(view.cutAt);
    if (view.status === 'unavailable' && view.delayed) {
      announce(
        `${ROLES_DELAYED_EMPTY_TITLE}. ${delayedNotice(label)}.`,
      );
      return;
    }
    if (view.status === 'error' || view.status === 'unavailable') {
      announce(ROLES_LIVE_ERROR);
      return;
    }
    if (view.status === 'empty') {
      if (view.delayed) {
        announce(
          `${ROLES_DELAYED_EMPTY_TITLE}. ${delayedNotice(label)}.`,
        );
      } else {
        announce(view.dropSuggestion?.line ?? EMPTY_NO_DROP_LINE);
      }
      return;
    }
    announce(
      view.delayed
        ? `${view.total} roles. ${delayedNotice(label)}`
        : `${view.total} roles`,
    );
  }, [view, pending, failed, hydrated, announce]);

  const regionBucketMarker =
    regionBucket !== null && regionFromLocation !== null
      ? regionLabel(regionFromLocation)
      : undefined;

  const skeletonRows = Math.min(
    Math.max(currentView.rows.length, ROLES_MIN_SKELETON_ROWS),
    ROLES_MAX_SKELETON_ROWS,
  );

  const delayedBanner = currentView.delayed ? (
    <Line tone="notice" wraps>
      {delayedNotice(delayedLabel)}
    </Line>
  ) : undefined;

  const emptyState = currentView.delayed ? (
    <EmptyState
      icon="rotate-cw"
      title={ROLES_DELAYED_EMPTY_TITLE}
      description={`${delayedNotice(delayedLabel)}.`}
    />
  ) : (
    <EmptyState
      icon="search"
      title={copy.emptyTitle}
      description={
        emptyLine === null
          ? copy.emptyDescription
          : `${copy.emptyDescription} ${emptyLine}`
      }
      actions={
        canReset || dropSuggestion ? (
          <>
            {canReset ? (
              <Button variant="secondary" onClick={resetFiltersWithFocus}>
                Reset filters
              </Button>
            ) : null}
            {dropSuggestion ? (
              <Button
                variant="primary"
                onClick={handleDrop}
                disabled={pending}
              >
                Clear {dropSuggestion.label.toLowerCase()}
              </Button>
            ) : null}
          </>
        ) : undefined
      }
    />
  );

  const errorState = (
    <EmptyState
      icon="rotate-cw"
      title={ROLES_ERROR_TITLE}
      actions={
        <Button variant="primary" onClick={handleRetry}>
          Try again
        </Button>
      }
    />
  );

  return (
    <div
      ref={rootRef}
      data-region-bucket={regionBucketMarker}
    >
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-roles-live=""
        className="jb:sr-only"
      >
        <span key={liveAnnouncement.id}>{liveAnnouncement.text}</span>
      </div>
      <a
        href="#roles-results"
        className="jb:sr-only jb:focus:not-sr-only jb:focus:fixed jb:focus:left-16 jb:focus:top-12 jb:focus:z-(--jb-z-index-sheet) jb:focus:rounded-pill jb:focus:bg-surface-raised jb:focus:px-12 jb:focus:py-8 jb:focus:text-button-label jb:focus:text-text-primary jb:focus:ring-1 jb:focus:ring-border-hairline"
      >
        Skip to results
      </a>
      <AppShell
        header={
          <SiteHeader
            current="roles"
            railToggle={{
              open: railOpen,
              onToggle: () => setRailOpen((open) => !open),
              controls: 'filters',
            }}
          />
        }
        rail={
          <FilterRail
            landmark={false}
            value={state.filters}
            onChange={applyFilters}
            onReset={resetFilters}
            canReset={canReset}
            facets={railFacets}
            status={filterStatus}
            regionFromLocation={locationDefaultRegion}
          />
        }
        railOpen={railOpen}
        railId="filters"
        peekLandmark="own"
        footer={<SiteFooter LinkComponent={NextLink} current={null} />}
        peek={
          peekId === null ? null : (
            <div
              ref={setPeekSlotRef}
              data-peek-slot=""
              className="jb:contents"
            />
          )
        }
      >
        <Page aria-labelledby="roles-page-title">
          <h1 id="roles-page-title" className="jb:sr-only">
            {copy.h1}
          </h1>
          <StickyBar
            askField={{
              filters: state.filters,
              onFiltersChange: applyFilters,
              query: state.q,
              onQueryChange,
              onCommit: onQueryCommit,
              context: askContext,
              status: filterStatus,
            }}
            filterChips={{
              filters: state.filters,
              onFiltersChange: applyFilters,
              facets,
              regionFromLocation: locationDefaultRegion,
              railFolded: !railOpen,
              filtersBelowRail: true,
              onOpenRail: openFilters,
            }}
            compactAlert={compactAlert}
            showCompactAlert={showCompactAlert}
          />
          <AlertCard
            filters={state.filters}
            query={state.q}
            context={askContext}
            cardRef={setAlertCardRef}
            baselineRegion={locationDefaultRegion}
            onNotify={notifyAlert}
            doneKey={doneKey}
            doneVariant={doneVariant}
            className="jb:mb-(--jb-stack-block)"
          />
          <div
            id="roles-results"
            tabIndex={-1}
            className="jb:outline-none"
            aria-busy={listStatus === 'loading' ? true : undefined}
          >
            <RolesList
              rows={uiRows}
              count={shown?.total ?? null}
              status={listStatus}
              onRetry={handleRetry}
              delayedBanner={delayedBanner}
              emptyState={emptyState}
              errorState={errorState}
              skeletonRows={skeletonRows}
              statusLive={false}
              now={displayNow}
              selectedId={peekId}
              onOpen={openPeek}
              selectedLinkRef={peekId ? selectedLinkRef : undefined}
            />
          </div>
        </Page>
      </AppShell>
      <FilterSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        value={state.filters}
        onChange={applyFilters}
        onReset={resetFilters}
        canReset={canReset}
        facets={railFacets}
        status={filterStatus}
        regionFromLocation={locationDefaultRegion}
        resultCount={shown?.total ?? 0}
        triggerRef={triggerRef}
        inertRoot={rootRef}
      />
    </div>
  );
}

export default RolesPageClient;
