'use client';

import {
  useCallback,
  useEffect,
  useReducer,
  useRef,
  useState,
  type Dispatch,
} from 'react';
import type { ResolvedRoute, Region } from '../../../lib/filters';
import { TAXONOMY, TAXONOMY_REVISION, type Taxonomy } from '../../../lib/taxonomy';
import {
  canonicalUrl,
  createRolesState,
  historyIntent,
  reduce,
  type HistoryIntent,
  type RolesAction,
  type RolesEntry,
  type RolesState,
} from '../../../lib/roles-page/controller';
import {
  createRequestGate,
  requestKey,
  type RequestGate,
} from '../../../lib/roles-page/requests';
import {
  effectiveRegionFor,
  expiryNeedsRefresh,
  type RolesLoadOptions,
  type RolesViewModel,
  type TimeInput,
  type ViewRevisions,
} from '../../../lib/roles-page/view';

export type RolesLoader = (
  state: RolesState,
  options: RolesLoadOptions,
) => RolesViewModel | Promise<RolesViewModel>;

export interface UseRolesControllerOptions {
  initialRoute: ResolvedRoute;
  regionFromLocation?: Region | string | null;
  /** Injected time: a value or a function read when each request starts. */
  now: TimeInput | (() => TimeInput);
  /** Injected history writer; the hook never touches browser history itself. */
  navigate: (url: string, intent: 'push' | 'replace') => void;
  /** Injected Back/Forward subscription; the hook never attaches global listeners. */
  subscribeRoute: (onRoute: (route: ResolvedRoute) => void) => () => void;
  /** Optional loader seam for tests and the snapshot reader. */
  load?: RolesLoader;
  /**
   * A view model already rendered by the server. Seeds the hook without a
   * client request on first load (AC-R1); later state changes load normally.
   */
  initialView?: RolesViewModel | null;
  /** Entry baseline preserved across a client route remount. */
  initialEntry?: RolesEntry;
  gate?: RequestGate;
  regionBucket?: Region | string | null;
  taxonomy?: Taxonomy;
  snapshotRevision?: string | number;
}

export interface UseRolesControllerResult {
  state: RolesState;
  view: RolesViewModel | null;
  pending: boolean;
  failed: boolean;
  /** True while a new request follows an error (show loading at once, no grace). */
  pendingAfterError: boolean;
  dispatch: Dispatch<RolesAction>;
  retry: () => void;
  href: (state?: RolesState) => string;
  commitHistory: (prev: RolesState, next: RolesState) => HistoryIntent;
}

export function useRolesController(
  options: UseRolesControllerOptions,
): UseRolesControllerResult {
  const taxonomy = options.taxonomy ?? TAXONOMY;
  const [gate] = useState<RequestGate>(
    () => options.gate ?? createRequestGate(),
  );
  const [state, dispatch] = useReducer(
    reduce,
    {
      route: options.initialRoute,
      regionFromLocation: options.regionFromLocation,
      taxonomy,
    },
    (init) =>
      createRolesState(init.route, {
        regionFromLocation: init.regionFromLocation,
        taxonomy: init.taxonomy,
        entry: options.initialEntry,
      }),
  );
  const initialStateRef = useRef<RolesState>(state);
  const hasInitialViewRef = useRef(
    options.initialView !== undefined && options.initialView !== null,
  );
  const initialView = options.initialView ?? null;
  const [view, setView] = useState<RolesViewModel | null>(initialView);
  const [settled, setSettled] = useState<{
    state: RolesState;
    attempt: number;
  } | null>(() => (initialView ? { state, attempt: 0 } : null));
  const [failedRequest, setFailedRequest] = useState<{
    state: RolesState;
    attempt: number;
  } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pending =
    !(settled?.state === state && settled.attempt === attempt) &&
    !(failedRequest?.state === state && failedRequest.attempt === attempt);
  const failed =
    failedRequest?.state === state && failedRequest.attempt === attempt;
  const [hadError, setHadError] = useState(
    initialView !== null &&
      (initialView.status === 'error' || initialView.status === 'unavailable'),
  );
  const pendingAfterError = pending && hadError;

  const loaderRef = useRef<RolesLoader | undefined>(options.load);
  const nowRef = useRef<UseRolesControllerOptions['now']>(options.now);
  const bucketRef = useRef(options.regionBucket);
  const navigateRef = useRef(options.navigate);
  const subscribeRef = useRef(options.subscribeRoute);
  const revisionsRef = useRef<ViewRevisions>(
    initialView?.revisions ?? {
      snapshotRevision:
        options.snapshotRevision !== undefined
          ? String(options.snapshotRevision)
          : 'initial',
      taxonomyRevision: taxonomy.revision ?? TAXONOMY_REVISION,
    },
  );
  const prevStateRef = useRef<RolesState>(state);
  const currentUrlRef = useRef(canonicalUrl(state));
  const lastPushedUrlRef = useRef(canonicalUrl(state));
  const viewRef = useRef<RolesViewModel | null>(view);
  const expiryRefreshedViewsRef = useRef(new WeakSet<RolesViewModel>());
  const pendingRef = useRef(pending);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  useEffect(() => {
    pendingRef.current = pending;
  }, [pending]);

  useEffect(() => {
    loaderRef.current = options.load;
  }, [options.load]);
  useEffect(() => {
    nowRef.current = options.now;
  }, [options.now]);
  useEffect(() => {
    bucketRef.current = options.regionBucket;
  }, [options.regionBucket]);
  useEffect(() => {
    navigateRef.current = options.navigate;
  }, [options.navigate]);
  useEffect(() => {
    subscribeRef.current = options.subscribeRoute;
  }, [options.subscribeRoute]);

  useEffect(() => {
    if (
      hasInitialViewRef.current &&
      attempt === 0 &&
      state === initialStateRef.current
    ) {
      return undefined;
    }
    const key = requestKey({
      scope: state.scope,
      filters: state.filters,
      q: state.q,
      resolvedRegion: effectiveRegionFor(state, bucketRef.current),
      snapshotRevision: revisionsRef.current.snapshotRevision,
      taxonomyRevision: revisionsRef.current.taxonomyRevision,
      taxonomy: state.taxonomy,
    });
    const token = gate.begin(key);
    const rawNow = nowRef.current;
    const now = typeof rawNow === 'function' ? rawNow() : rawNow;
    const loadOptions: RolesLoadOptions = {
      now,
      regionBucket: bucketRef.current ?? null,
    };
    let promise: Promise<RolesViewModel>;
    try {
      const loader = loaderRef.current;
      if (!loader) {
        throw new Error('useRolesController requires a load function');
      }
      promise = Promise.resolve(loader(state, loadOptions));
    } catch (error) {
      promise = Promise.reject(error);
    }
    promise.then(
      (result) => {
        if (!gate.accept(token, key)) return;
        if (result.status === 'error') {
          setHadError(true);
          setFailedRequest({ state, attempt });
          return;
        }
        revisionsRef.current = result.revisions;
        setView(result);
        setSettled({ state, attempt });
        setFailedRequest(null);
        setHadError(false);
      },
      () => {
        if (!gate.accept(token, key)) return;
        setHadError(true);
        setFailedRequest({ state, attempt });
      },
    );
    return undefined;
  }, [state, attempt, gate]);

  // Re-check expiry on a coarse tick and when the tab becomes visible again.
  // A still-expired view runs a refresh through the request gate.
  useEffect(() => {
    const checkExpiry = () => {
      const currentView = viewRef.current;
      if (currentView === null || pendingRef.current) return;
      const rawNow = nowRef.current;
      const now = typeof rawNow === 'function' ? rawNow() : rawNow;
      if (!expiryNeedsRefresh(currentView.earliestExpiresAt, now)) return;
      // Refresh at most once per view: a view already refreshed because of
      // expiry waits for a new view to arrive before refreshing again.
      if (expiryRefreshedViewsRef.current.has(currentView)) return;
      expiryRefreshedViewsRef.current.add(currentView);
      setAttempt((value) => value + 1);
    };
    const interval = window.setInterval(checkExpiry, 60_000);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') return;
      checkExpiry();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  const pushEntry = useCallback((nextUrl: string) => {
    // Typing replaced the current entry in place; restore the entry it was
    // before typing (the filter-only URL) so Back lands there, then push the
    // committed URL as its own entry. Without this, Back would skip the
    // filter-only state and land on the entry before it (or a duplicate).
    if (currentUrlRef.current !== lastPushedUrlRef.current) {
      navigateRef.current(lastPushedUrlRef.current, 'replace');
      currentUrlRef.current = lastPushedUrlRef.current;
    }
    navigateRef.current(nextUrl, 'push');
    currentUrlRef.current = nextUrl;
    lastPushedUrlRef.current = nextUrl;
  }, []);

  const commitHistory = useCallback(
    (prev: RolesState, next: RolesState): HistoryIntent => {
      const nextUrl = canonicalUrl(next);
      if (next.source === 'route') {
        const intent = historyIntent(prev, next);
        currentUrlRef.current = nextUrl;
        lastPushedUrlRef.current = nextUrl;
        return intent;
      }
      if (nextUrl === currentUrlRef.current) {
        // Typing replaces the current entry; the first explicit commit of the
        // already-typed text pushes one entry if it differs from the last one.
        if (
          next.qCommitted &&
          !prev.qCommitted &&
          nextUrl !== lastPushedUrlRef.current
        ) {
          pushEntry(nextUrl);
          return 'push';
        }
        return 'none';
      }
      const intent = historyIntent(prev, next);
      if (intent === 'none') return 'none';
      if (intent === 'push') {
        pushEntry(nextUrl);
        return 'push';
      }
      navigateRef.current(nextUrl, 'replace');
      currentUrlRef.current = nextUrl;
      return 'replace';
    },
    [pushEntry],
  );

  useEffect(() => {
    const prev = prevStateRef.current;
    if (prev === state) return;
    prevStateRef.current = state;
    commitHistory(prev, state);
  }, [state, commitHistory]);

  useEffect(() => {
    const subscribe = subscribeRef.current;
    if (!subscribe) return undefined;
    return subscribe((route) => {
      dispatch({ type: 'routeChanged', route });
    });
  }, [dispatch]);

  const retry = useCallback(() => {
    setAttempt((value) => value + 1);
  }, []);

  const href = useCallback(
    (target?: RolesState) => canonicalUrl(target ?? state),
    [state],
  );

  return {
    state,
    view,
    pending,
    failed,
    pendingAfterError,
    dispatch,
    retry,
    href,
    commitHistory,
  };
}
