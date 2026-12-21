// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import type { RolesLoader } from '@/components/product/RolesPage';
import { alertFilterHash } from '@/lib/metrics/hash';
import type { RolesState } from '@/lib/roles-page/controller';
import type { LoadOptions } from '@/lib/roles-page/load';
import { loadRolesView } from '@/lib/roles-page/empty';
import type { RolesViewModel } from '@/lib/roles-page/view';
import { resolveRolesPage } from './routeState';
import RolesPageClient, { BEACON_VIEW_SETTLE_MS } from './RolesPageClient';

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children?: ReactNode;
    [key: string]: unknown;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    refresh: vi.fn(),
  }),
  usePathname: () => '/',
}));

interface PendingCall {
  state: RolesState;
  options: LoadOptions;
  resolve: (view: RolesViewModel) => void;
  reject: (reason?: unknown) => void;
}

function createQueue() {
  const calls: PendingCall[] = [];
  const load: RolesLoader = (state, options) =>
    new Promise<RolesViewModel>((resolve, reject) => {
      calls.push({ state, options, resolve, reject });
    });
  return { calls, load };
}

function propsFor(
  search = '',
  regionBucket = 'europe',
  viewOverrides: Partial<RolesViewModel> = {},
) {
  const params = Object.fromEntries(new URLSearchParams(search));
  const resolved = resolveRolesPage({
    searchParams: params,
    pathname: '/',
    regionBucket,
  });
  const initialView = {
    ...loadRolesView(resolved.state, {
      now: FIXTURE_NOW,
      regionBucket: resolved.regionFromLocation,
    }),
    ...viewOverrides,
  };
  return { resolved, initialView, regionBucket };
}

async function resolveCall(
  call: PendingCall,
  overrides: Partial<RolesViewModel> = {},
) {
  const view: RolesViewModel = {
    ...loadRolesView(call.state, call.options),
    ...overrides,
  };
  await act(async () => {
    call.resolve(view);
    await Promise.resolve();
    await Promise.resolve();
  });
  return view;
}

async function rejectCall(call: PendingCall) {
  await act(async () => {
    call.reject(new Error('load failed'));
    await Promise.resolve();
    await Promise.resolve();
  });
}

function advanceSettle(ms = BEACON_VIEW_SETTLE_MS): void {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function installFetch() {
  const fetchMock = vi.fn(() => Promise.resolve({ ok: true }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function sentBodies(fetchMock: ReturnType<typeof vi.fn>): unknown[] {
  return fetchMock.mock.calls.map(([, init]) =>
    JSON.parse(String((init as RequestInit).body)),
  );
}

function defineNav(name: string, value: unknown): void {
  Object.defineProperty(navigator, name, {
    configurable: true,
    writable: true,
    value,
  });
}

function checkboxByText(prefix: string): HTMLInputElement {
  const match = screen
    .getAllByRole('checkbox')
    .find((checkbox) =>
      (checkbox.closest('[data-row]')?.textContent ?? '')
        .trim()
        .startsWith(prefix),
    );
  if (!match) throw new Error(`No checkbox starting with ${prefix}`);
  return match as HTMLInputElement;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date(FIXTURE_NOW));
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
  window.history.replaceState(null, '', '/');
  defineNav('onLine', true);
  defineNav('globalPrivacyControl', false);
  defineNav('doNotTrack', null);
  Object.defineProperty(window, 'doNotTrack', {
    configurable: true,
    writable: true,
    value: null,
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('RolesPageClient beacon wiring (W6)', () => {
  test('sends one view per canonical state key after the settle delay; none while loading, after an error or for an empty-by-error initial view', async () => {
    const fetchMock = installFetch();
    const queue = createQueue();
    const { resolved, initialView, regionBucket } = propsFor('/', 'europe');
    const pageProps = {
      initialRoute: resolved.route,
      initialView,
      regionFromLocation: resolved.regionFromLocation,
      regionBucket,
      beaconCountsEvents: true,
      load: queue.load,
      now: FIXTURE_NOW,
    };
    const { rerender } = render(<RolesPageClient {...pageProps} />);

    // Nothing is counted until the settled state has stayed current.
    expect(fetchMock).not.toHaveBeenCalled();
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBodies(fetchMock)).toEqual([{ k: 'view', region: 'Europe' }]);

    // Re-rendering the same state does not double count.
    rerender(<RolesPageClient {...pageProps} />);
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Changing a filter is pending/loading until it resolves: no view yet.
    fireEvent.click(checkboxByText('Senior'));
    expect(queue.calls).toHaveLength(1);
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // A successful new state sends exactly one view for that key after settling.
    await resolveCall(queue.calls[0]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(sentBodies(fetchMock)[1]).toEqual({ k: 'view', region: 'Europe' });

    // A failed state sends nothing; Retry to success sends its key once.
    fireEvent.click(checkboxByText('Mid'));
    expect(queue.calls).toHaveLength(2);
    await rejectCall(queue.calls[1]);
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(queue.calls).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await resolveCall(queue.calls[2]);
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(3);

    // Move to a fresh state, then back to a state already counted on this
    // mount: the canonical key gives no new view.
    fireEvent.click(checkboxByText('Senior')); // uncheck Senior -> Mid only
    expect(queue.calls).toHaveLength(4);
    await resolveCall(queue.calls[3]);
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    fireEvent.click(checkboxByText('Senior')); // back to Senior + Mid
    expect(queue.calls).toHaveLength(5);
    await resolveCall(queue.calls[4]);
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(4);

    // Initial error / empty-by-error renders send no view at all.
    cleanup();
    const errorFetch = installFetch();
    const errorProps = propsFor('/', 'europe', {
      status: 'error',
      rows: [],
      total: 0,
    });
    render(
      <RolesPageClient
        initialRoute={errorProps.resolved.route}
        initialView={errorProps.initialView}
        regionFromLocation={errorProps.resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={true}
        load={createQueue().load}
        now={FIXTURE_NOW}
      />,
    );
    expect(screen.getByRole('heading', { name: "We couldn't load roles" })).toBeTruthy();
    advanceSettle();
    expect(errorFetch).not.toHaveBeenCalled();

    cleanup();
    const unavailableFetch = installFetch();
    const unavailableProps = propsFor('/', 'europe', {
      status: 'unavailable',
      rows: [],
      total: 0,
    });
    render(
      <RolesPageClient
        initialRoute={unavailableProps.resolved.route}
        initialView={unavailableProps.initialView}
        regionFromLocation={unavailableProps.resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={true}
        load={createQueue().load}
        now={FIXTURE_NOW}
      />,
    );
    advanceSettle();
    expect(unavailableFetch).not.toHaveBeenCalled();
  });

  test('a successful empty-by-filter result counts as a view after the settle delay', async () => {
    const fetchMock = installFetch();
    const queue = createQueue();
    const { resolved, initialView } = propsFor('/', 'europe');
    render(
      <RolesPageClient
        initialRoute={resolved.route}
        initialView={initialView}
        regionFromLocation={resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={true}
        load={queue.load}
        now={FIXTURE_NOW}
      />,
    );
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(checkboxByText('Senior'));
    await resolveCall(queue.calls[0], {
      status: 'empty',
      rows: [],
      total: 0,
    });
    expect(screen.getByRole('heading', { name: 'No roles match' })).toBeTruthy();
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('a delayed empty result (stale snapshot) is never counted as a view', async () => {
    const fetchMock = installFetch();
    const queue = createQueue();
    const { resolved, initialView } = propsFor('/', 'europe');
    render(
      <RolesPageClient
        initialRoute={resolved.route}
        initialView={initialView}
        regionFromLocation={resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={true}
        load={queue.load}
        now={FIXTURE_NOW}
      />,
    );
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(checkboxByText('Senior'));
    await resolveCall(queue.calls[0], {
      status: 'empty',
      rows: [],
      total: 0,
      delayed: true,
    });
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  test('typing "designer" at 150 ms per key counts one view, for the final settled state', async () => {
    const fetchMock = installFetch();
    const queue = createQueue();
    const { resolved, initialView } = propsFor('/', 'europe');
    render(
      <RolesPageClient
        initialRoute={resolved.route}
        initialView={initialView}
        regionFromLocation={resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={true}
        load={queue.load}
        now={FIXTURE_NOW}
      />,
    );
    advanceSettle();
    expect(sentBodies(fetchMock)).toEqual([{ k: 'view', region: 'Europe' }]);
    fetchMock.mockClear();

    const search = screen.getByRole('searchbox', {
      name: /Describe the role/,
    }) as HTMLInputElement;
    let target = '';
    let handled = 0;
    for (const char of 'designer') {
      target += char;
      fireEvent.change(search, { target: { value: target } });
      while (handled < queue.calls.length) {
        await resolveCall(queue.calls[handled]);
        handled += 1;
      }
      act(() => {
        vi.advanceTimersByTime(150);
      });
      // No intermediate keystroke state has stayed current for 1,000 ms.
      expect(fetchMock).not.toHaveBeenCalled();
    }
    expect(handled).toBeGreaterThan(1);
    expect(search.value).toBe('designer');
    expect(window.location.search).toContain('q=designer');

    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBodies(fetchMock)).toEqual([{ k: 'view', region: 'Europe' }]);
  });

  test('one alert per press hashes only the canonical filters, never q, and claims a count only when the sink stores events and the alert was dispatched', async () => {
    const fetchMock = installFetch();
    const queue = createQueue();
    const { resolved, initialView } = propsFor('?q=design%20systems', 'europe');
    render(
      <RolesPageClient
        initialRoute={resolved.route}
        initialView={initialView}
        regionFromLocation={resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={true}
        load={queue.load}
        now={FIXTURE_NOW}
      />,
    );
    advanceSettle();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fetchMock.mockClear();
    const expectedHash = alertFilterHash({
      scope: resolved.state.scope,
      filters: resolved.state.filters,
      q: resolved.state.q,
      region: resolved.regionFromLocation ?? 'all',
    });
    expect(expectedHash).toMatch(/^[0-9a-f]{16}$/);
    expect(
      alertFilterHash({
        scope: resolved.state.scope,
        filters: resolved.state.filters,
        q: '',
        region: resolved.regionFromLocation ?? 'all',
      }),
    ).toBe(expectedHash);

    fireEvent.click(
      screen.getByRole('button', { name: 'Email me these roles' }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sentBodies(fetchMock)).toEqual([
      { k: 'alert', h: expectedHash },
    ]);
    expect(
      document.querySelector('[data-alert-thanks]')?.textContent,
    ).toBe('We counted your interest.');
    expect(
      screen.queryByRole('button', { name: 'Email me these roles' }),
    ).toBeNull();
  });

  test('when the active sink stores nothing, a dispatched alert keeps the R1 soon line', () => {
    const fetchMock = installFetch();
    const queue = createQueue();
    const { resolved, initialView } = propsFor('?q=design%20systems', 'europe');
    render(
      <RolesPageClient
        initialRoute={resolved.route}
        initialView={initialView}
        regionFromLocation={resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={false}
        load={queue.load}
        now={FIXTURE_NOW}
      />,
    );
    fireEvent.click(
      screen.getByRole('button', { name: 'Email me these roles' }),
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = sentBodies(fetchMock)[0] as { k?: unknown; h?: unknown };
    expect(body.k).toBe('alert');
    expect(typeof body.h).toBe('string');
    expect(
      document.querySelector('[data-alert-thanks]')?.textContent,
    ).toBe("Alerts are coming soon. We haven't saved anything.");
  });

  test('skipped alert (GPC/DNT) sends nothing and keeps the R1 soon line', () => {
    const fetchMock = installFetch();
    defineNav('globalPrivacyControl', true);
    const queue = createQueue();
    const { resolved, initialView } = propsFor('?q=design%20systems', 'europe');
    render(
      <RolesPageClient
        initialRoute={resolved.route}
        initialView={initialView}
        regionFromLocation={resolved.regionFromLocation}
        regionBucket="europe"
        beaconCountsEvents={true}
        load={queue.load}
        now={FIXTURE_NOW}
      />,
    );
    advanceSettle();
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole('button', { name: 'Email me these roles' }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      document.querySelector('[data-alert-thanks]')?.textContent,
    ).toBe("Alerts are coming soon. We haven't saved anything.");
  });
});
