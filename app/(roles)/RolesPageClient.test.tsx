// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import type { RolesLoader } from '@/components/product/RolesPage';
import type { LoadOptions, RolesViewModel } from '@/lib/roles-page/load';
import {
  cutAtViewerLabel,
  loadResults,
} from '@/lib/roles-page/load';
import { loadRolesView } from '@/lib/roles-page/empty';
import type { RolesState } from '@/lib/roles-page/controller';
import { resolveRolesPage } from './routeState';
import RolesPageClient, {
  ROLES_DELAYED_EMPTY_TITLE,
  ROLES_ERROR_TITLE,
  ROLES_LIVE_ERROR,
  ROLES_LIVE_LOADING,
} from './RolesPageClient';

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

const navigationMocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  pathname: { current: '/' },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: navigationMocks.push,
    replace: navigationMocks.replace,
    refresh: vi.fn(),
  }),
  usePathname: () => navigationMocks.pathname.current,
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

let pushStateSpy: ReturnType<typeof vi.spyOn>;

function initialFor(search = '', regionBucket = 'europe') {
  const params = Object.fromEntries(new URLSearchParams(search));
  const resolved = resolveRolesPage({
    searchParams: params,
    pathname: '/',
    regionBucket,
  });
  const initialView = loadRolesView(resolved.state, {
    now: FIXTURE_NOW,
    regionBucket: resolved.regionFromLocation,
  });
  return { resolved, initialView };
}

function renderPage(
  search = '',
  regionBucket = 'europe',
  options: {
    viewOverrides?: Partial<RolesViewModel>;
    injectClock?: boolean;
  } = {},
) {
  const queue = createQueue();
  const { resolved, initialView: baseView } = initialFor(search, regionBucket);
  const initialView = { ...baseView, ...options.viewOverrides };
  const utils = render(
    <RolesPageClient
      initialRoute={resolved.route}
      initialView={initialView}
      regionFromLocation={resolved.regionFromLocation}
      regionBucket={regionBucket}
      beaconCountsEvents={true}
      load={queue.load}
      {...(options.injectClock === false ? {} : { now: FIXTURE_NOW })}
    />,
  );
  return { ...utils, queue, initialView, resolved };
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

function checkboxByText(prefix: string): HTMLInputElement {
  const match = screen
    .getAllByRole('checkbox')
    .find((checkbox) =>
      (
        checkbox.closest('[data-row]')?.textContent ?? ''
      ).trim().startsWith(prefix),
    );
  if (!match) throw new Error(`No checkbox starting with ${prefix}`);
  return match as HTMLInputElement;
}

function rolesHeadingText(): string {
  const heading = document.querySelector(
    '[data-roles-list] [data-section="group"] h2',
  );
  return heading?.textContent ?? '';
}

function liveText(): string {
  return (
    document.querySelector('[data-roles-live]')?.textContent ?? ''
  );
}

function skeletonCount(): number {
  return document.querySelectorAll('[data-row][data-loading="true"]').length;
}

function jobLinks(): HTMLElement[] {
  return screen
    .getAllByRole('link')
    .filter((link) =>
      (link.getAttribute('href') ?? '').startsWith('/jobs/'),
    );
}

function advanceLoading(): void {
  act(() => {
    vi.advanceTimersByTime(150);
  });
}

interface MockIntersectionObserverInstance {
  callback: IntersectionObserverCallback;
  observed: Element[];
  disconnected: boolean;
}

function installIntersectionObserverMock(): MockIntersectionObserverInstance[] {
  const instances: MockIntersectionObserverInstance[] = [];
  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null = null;
    readonly rootMargin = '0px';
    readonly scrollMargin = '0px';
    readonly thresholds: ReadonlyArray<number> = [0];
    private readonly instance: MockIntersectionObserverInstance;

    constructor(callback: IntersectionObserverCallback) {
      this.instance = { callback, observed: [], disconnected: false };
      instances.push(this.instance);
    }

    observe(target: Element) {
      this.instance.observed.push(target);
    }

    unobserve(target: Element) {
      this.instance.observed = this.instance.observed.filter(
        (element) => element !== target,
      );
    }

    disconnect() {
      this.instance.disconnected = true;
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  return instances;
}

function setIntersection(
  instance: MockIntersectionObserverInstance,
  isIntersecting: boolean,
): void {
  act(() => {
    instance.callback(
      [
        {
          isIntersecting,
          target: instance.observed[0] ?? document.body,
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
  });
}

function useDesktopMatchMedia(): void {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === '(min-width: 900px)',
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  });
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
  navigationMocks.pathname.current = '/';
  navigationMocks.push.mockClear();
  navigationMocks.replace.mockClear();
  window.history.replaceState(null, '', '/');
  pushStateSpy = vi.spyOn(window.history, 'pushState');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.removeAttribute('style');
  document.body.innerHTML = '';
});

describe('RolesPageClient', () => {
  test('renders the server view with no client fetch on first load and keeps numbers blank while pending', () => {
    const { queue } = renderPage();
    expect(queue.calls).toHaveLength(0);
    expect(screen.getAllByRole('link', { name: /./ }).length).toBeGreaterThan(0);
    expect(rolesHeadingText()).toMatch(/\d/);

    const senior = checkboxByText('Senior');
    senior.focus();
    expect(document.activeElement).toBe(senior);
    fireEvent.click(senior);

    expect(queue.calls).toHaveLength(1);
    expect(document.activeElement).toBe(senior);
    expect(screen.getByRole('checkbox', { name: /Senior/ })).toBeTruthy();
    expect(rolesHeadingText()).not.toMatch(/\d/);
    expect(screen.getByRole('checkbox', { name: /Mid/ })).toBeTruthy();
  });

  test('recomputes freshness ages on the 60 s tick and clears the timer on unmount', () => {
    const view = renderPage();
    const before = Array.from(
      document.querySelectorAll('[data-fuse-age]'),
      (node) => node.textContent,
    );
    expect(before.length).toBeGreaterThan(0);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    const after = Array.from(
      document.querySelectorAll('[data-fuse-age]'),
      (node) => node.textContent,
    );
    expect(after).not.toEqual(before);
    view.unmount();
    act(() => {
      vi.advanceTimersByTime(120_000);
    });
  });

  test('stale A -> B -> A responses are ignored through the real page', async () => {
    const { queue, initialView } = renderPage();
    expect(initialView.total).toBeGreaterThan(0);

    const senior = checkboxByText('Senior');
    fireEvent.click(senior);
    expect(queue.calls).toHaveLength(1);
    const requestB = queue.calls[0];

    const reset = screen.getByRole('button', { name: 'Reset' });
    fireEvent.click(reset);
    expect(queue.calls).toHaveLength(2);
    const thirdA = queue.calls[1];

    const accepted = await resolveCall(thirdA);
    expect(rolesHeadingText()).toContain(String(accepted.total));
    expect(accepted.total).toBe(initialView.total);

    await resolveCall(requestB, { total: 9999 });
    expect(rolesHeadingText()).toContain(String(accepted.total));
    expect(rolesHeadingText()).not.toContain('9999');
  });

  test('failure replaces the list with the error state, no stale rows, Retry recovers', async () => {
    const { queue } = renderPage();
    expect(jobLinks().length).toBeGreaterThan(0);

    const senior = checkboxByText('Senior');
    fireEvent.click(senior);
    expect(queue.calls).toHaveLength(1);
    await rejectCall(queue.calls[0]);

    expect(jobLinks()).toHaveLength(0);
    expect(skeletonCount()).toBe(0);
    expect(
      screen.getByRole('heading', { name: ROLES_ERROR_TITLE }),
    ).toBeTruthy();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(liveText()).toBe(ROLES_LIVE_ERROR);
    expect(rolesHeadingText()).toBe('Roles');
    expect(screen.queryByText(/\d/)).toBeNull();
    expect(checkboxByText('Senior')).toBeTruthy();
    expect(checkboxByText('Senior').checked).toBe(true);

    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);
    expect(queue.calls).toHaveLength(2);
    // W3b-3: pending after an error shows the skeleton at once, no grace
    // window with the last good rows and no blank counts on stale rows.
    expect(skeletonCount()).toBe(8);
    expect(jobLinks()).toHaveLength(0);
    expect(rolesHeadingText()).toBe('Roles');
    expect(liveText()).toBe(ROLES_LIVE_LOADING);
    // W3b-2: Retry unmounts the focused button; focus moves to the list region.
    expect(document.activeElement).toBe(
      document.getElementById('roles-results'),
    );
    advanceLoading();
    expect(skeletonCount()).toBe(8);
    expect(liveText()).toBe(ROLES_LIVE_LOADING);

    const retried = await resolveCall(queue.calls[1]);
    expect(rolesHeadingText()).toContain(String(retried.total));
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    expect(jobLinks().length).toBe(retried.rows.length);
    expect(liveText()).toBe(`${retried.total} roles`);
  });

  test('an unavailable initial view renders the same error state with blank controls; Retry shows at least 3 skeleton rows immediately', () => {
    const { queue } = renderPage('', 'europe', {
      viewOverrides: { status: 'unavailable', rows: [], total: 0 },
    });
    expect(
      screen.getByRole('heading', { name: ROLES_ERROR_TITLE }),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(jobLinks()).toHaveLength(0);
    expect(rolesHeadingText()).toBe('Roles');
    expect(document.querySelector('[data-roles-live]')?.textContent).toBe('');

    const retry = screen.getByRole('button', { name: 'Try again' });
    retry.focus();
    fireEvent.click(retry);
    expect(queue.calls).toHaveLength(1);
    // W3b-4: last view had 0 rows; retry still shows the 3-row skeleton floor.
    expect(skeletonCount()).toBe(3);
    expect(document.activeElement).toBe(
      document.getElementById('roles-results'),
    );
  });

  test('loading skeleton is delayed 150 ms, counts and header go blank, focus stays, fast responses never flash', async () => {
    const { queue } = renderPage('?levels=Senior');
    expect(jobLinks().length).toBe(9);
    const senior = checkboxByText('Senior');
    senior.focus();
    fireEvent.click(checkboxByText('Mid'));
    expect(queue.calls).toHaveLength(1);
    expect(document.activeElement).toBe(senior);

    // Under the delay: old rows stay, numbers already blank, no skeleton yet.
    expect(skeletonCount()).toBe(0);
    expect(jobLinks().length).toBe(9);
    expect(rolesHeadingText()).toMatch(/^Roles$/);
    expect(liveText()).toBe('');
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(skeletonCount()).toBe(0);
    expect(liveText()).toBe('');

    advanceLoading();
    expect(skeletonCount()).toBe(8);
    expect(jobLinks()).toHaveLength(0);
    expect(rolesHeadingText()).toMatch(/^Roles$/);
    expect(
      document.querySelector('#roles-results')?.getAttribute('aria-busy'),
    ).toBe('true');
    expect(liveText()).toBe(ROLES_LIVE_LOADING);
    expect(
      document.querySelector('[data-roles-status]')?.getAttribute('aria-live'),
    ).toBeNull();
    expect(document.activeElement).toBe(senior);

    const settled = await resolveCall(queue.calls[0]);
    expect(skeletonCount()).toBe(0);
    expect(
      document.querySelector('#roles-results')?.getAttribute('aria-busy'),
    ).toBeNull();
    expect(rolesHeadingText()).toContain(String(settled.total));
    expect(liveText()).toBe(`${settled.total} roles`);
    expect(document.activeElement).toBe(senior);

    // A fast response resolves before the 150 ms timer: no skeleton flash.
    fireEvent.click(checkboxByText('Senior'));
    expect(queue.calls).toHaveLength(2);
    const fast = await resolveCall(queue.calls[1]);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(skeletonCount()).toBe(0);
    expect(liveText()).toBe(`${fast.total} roles`);
  });

  test('data delayed shows the notice banner on the list and announces it once', async () => {
    const { queue, initialView } = renderPage();
    const cutAt = '2026-12-20T04:00:00.000Z';
    const expectedLabel = cutAtViewerLabel(cutAt);
    fireEvent.click(checkboxByText('Senior'));
    advanceLoading();
    expect(liveText()).toBe(ROLES_LIVE_LOADING);
    const delayed = await resolveCall(queue.calls[0], {
      delayed: true,
      cutAt,
    });
    expect(delayed.delayed).toBe(true);
    const banner = screen.getByText(
      `Data delayed, last update ${expectedLabel}`,
    );
    expect(banner.closest('[data-roles-delayed]')).not.toBeNull();
    expect(
      banner.closest('[data-line]')?.getAttribute('data-tone'),
    ).toBe('notice');
    expect(jobLinks().length).toBe(delayed.rows.length);
    expect(liveText()).toBe(
      `${delayed.total} roles. Data delayed, last update ${expectedLabel}`,
    );
    expect(initialView.delayed).toBe(false);
  });

  test('delayed and empty shows the delayed-empty state, never the no-match line', async () => {
    const { queue } = renderPage();
    const cutAt = '2026-12-20T04:00:00.000Z';
    const expectedLabel = cutAtViewerLabel(cutAt);
    fireEvent.click(checkboxByText('Senior'));
    advanceLoading();
    await resolveCall(queue.calls[0], {
      status: 'empty',
      rows: [],
      total: 0,
      delayed: true,
      cutAt,
    });
    expect(
      screen.getByRole('heading', { name: ROLES_DELAYED_EMPTY_TITLE }),
    ).toBeTruthy();
    expect(screen.queryByText(/No roles match/)).toBeNull();
    expect(screen.queryByText(/Widest filter to drop/)).toBeNull();
    expect(
      screen.getByText(`Data delayed, last update ${expectedLabel}.`),
    ).toBeTruthy();
    expect(liveText()).toBe(
      `${ROLES_DELAYED_EMPTY_TITLE}. Data delayed, last update ${expectedLabel}.`,
    );
    const listHeading = document.querySelector(
      '[data-roles-list] [data-section="group"] h2',
    );
    expect(listHeading?.textContent ?? '').not.toMatch(/\d/);
  });

  test('fresh empty offers the suggested drop and Reset filters when the state differs from entry', async () => {
    const { queue } = renderPage('?levels=Senior');
    fireEvent.click(checkboxByText('On-site'));
    advanceLoading();
    await resolveCall(queue.calls[0]);
    expect(
      screen.getByRole('heading', { name: 'No roles match' }),
    ).toBeTruthy();
    expect(
      document.querySelector('[data-empty-state]')?.textContent,
    ).toContain('Widest filter to drop: Work mode (9 roles).');
    const drop = screen.getByRole('button', { name: 'Clear work mode' });
    const reset = screen.getByRole('button', { name: 'Reset filters' });
    expect(reset).toBeTruthy();
    pushStateSpy.mockClear();
    drop.focus();
    fireEvent.click(drop);
    expect(queue.calls).toHaveLength(2);
    expect(document.activeElement).toBe(
      document.getElementById('roles-results'),
    );
    expect(pushStateSpy).toHaveBeenCalledTimes(1);
    expect(pushStateSpy).toHaveBeenLastCalledWith(
      null,
      '',
      '/?levels=Senior',
    );
    expect(checkboxByText('Senior').checked).toBe(true);
    advanceLoading();
    const settled = await resolveCall(queue.calls[1]);
    expect(settled.total).toBe(9);
    expect(jobLinks().length).toBe(9);
    expect(liveText()).toBe('9 roles');
  });

  test('empty suggestion is hidden while pending, never recomputed for another state, and a double click drops once', async () => {
    const { queue } = renderPage('?levels=Senior&modes=onsite');
    expect(
      document.querySelector('[data-empty-state]')?.textContent,
    ).toContain('No roles match. Widest filter to drop: Work mode (9 roles).');
    const drop = screen.getByRole('button', { name: 'Clear work mode' });
    drop.focus();
    pushStateSpy.mockClear();
    act(() => {
      drop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      drop.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(queue.calls).toHaveLength(1);
    expect(pushStateSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Widest filter to drop/)).toBeNull();
    expect(screen.queryByRole('button', { name: /^Clear / })).toBeNull();
    expect(
      document.querySelector('[data-empty-state]')?.textContent,
    ).not.toContain('No roles match.');
    expect(document.activeElement).toBe(
      document.getElementById('roles-results'),
    );
    expect(liveText()).toBe('');

    // At the delay the list state replaces the empty box, still without any
    // suggestion from the previous state (W3b-4 floor: 3 skeleton rows).
    advanceLoading();
    expect(skeletonCount()).toBe(3);
    expect(screen.queryByText(/Widest filter to drop/)).toBeNull();
    expect(liveText()).toBe(ROLES_LIVE_LOADING);

    const settled = await resolveCall(queue.calls[0]);
    expect(settled.total).toBe(9);
    expect(liveText()).toBe('9 roles');
  });

  test('changing a filter from an empty view never shows the old drop line during the pending window', async () => {
    const { queue } = renderPage('?levels=Senior&modes=onsite');
    expect(
      document.querySelector('[data-empty-state]')?.textContent,
    ).toContain('Widest filter to drop: Work mode (9 roles).');

    // Toggle the checked Work mode filter off: the new state has 9 roles, so
    // the old empty line and its Clear button must disappear at once.
    fireEvent.click(checkboxByText('On-site'));
    expect(queue.calls).toHaveLength(1);
    expect(screen.queryByText(/Widest filter to drop/)).toBeNull();
    expect(screen.queryByText(/No roles are open in this scope/)).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Clear work mode' }),
    ).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear level' })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(skeletonCount()).toBe(0);
    expect(screen.queryByText(/Widest filter to drop/)).toBeNull();

    const settled = await resolveCall(queue.calls[0]);
    expect(settled.total).toBe(9);
    expect(liveText()).toBe('9 roles');
  });

  test('Reset filters in the empty state moves focus to the first rail control', async () => {
    const { queue } = renderPage('?levels=Senior');
    fireEvent.click(checkboxByText('On-site'));
    advanceLoading();
    await resolveCall(queue.calls[0]);
    expect(
      screen.getByRole('heading', { name: 'No roles match' }),
    ).toBeTruthy();
    const reset = screen.getByRole('button', { name: 'Reset filters' });
    reset.focus();
    fireEvent.click(reset);
    expect(screen.queryByRole('button', { name: 'Reset filters' })).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: /All roles/ }),
    );
    expect(queue.calls).toHaveLength(2);
  });

  test('Reset filters from the empty state scrolls the rail back to its top with the focused control in view', async () => {
    const { queue } = renderPage('?levels=Senior');
    fireEvent.click(checkboxByText('On-site'));
    advanceLoading();
    await resolveCall(queue.calls[0]);
    const rail = document.querySelector<HTMLElement>('[data-app-shell-rail]');
    expect(rail).not.toBeNull();
    rail!.scrollTop = 280;
    expect(rail!.scrollTop).toBe(280);
    const reset = screen.getByRole('button', { name: 'Reset filters' });
    reset.focus();
    fireEvent.click(reset);
    expect(rail!.scrollTop).toBe(0);
    const active = document.activeElement as HTMLElement | null;
    expect(active?.closest('[data-filter-rail-first]')).not.toBeNull();
    expect(active && rail!.contains(active)).toBe(true);
    expect(queue.calls).toHaveLength(2);
  });

  test('wires the compact alert to the AlertCard visibility and its action', () => {
    const observers = installIntersectionObserverMock();
    const view = renderPage('?levels=Senior');
    const card = document.querySelector<HTMLElement>(
      '[data-alert-card="roles"]',
    );
    expect(card).not.toBeNull();
    expect(observers).toHaveLength(1);
    expect(observers[0].observed).toEqual([card]);
    expect(document.querySelector('[data-sticky-compact-alert]')).toBeNull();

    setIntersection(observers[0], false);
    const slot = document.querySelector<HTMLElement>(
      '[data-sticky-compact-alert]',
    );
    expect(slot).not.toBeNull();
    const row = document.querySelector<HTMLElement>(
      '[data-sticky-chips-row]',
    );
    expect(row?.lastElementChild).toBe(slot);
    const compactButton = slot!.querySelector<HTMLButtonElement>('button');
    expect(compactButton?.textContent).toContain('Email me these roles');

    setIntersection(observers[0], true);
    expect(document.querySelector('[data-sticky-compact-alert]')).toBeNull();
    setIntersection(observers[0], false);
    const again = document.querySelector<HTMLElement>(
      '[data-sticky-compact-alert]',
    );
    fireEvent.click(again!.querySelector<HTMLButtonElement>('button')!);
    expect(card?.getAttribute('data-alert-state')).toBe('done');
    expect(document.querySelector('[data-sticky-compact-alert]')).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Email me these roles' }),
    ).toBeNull();

    view.unmount();
    expect(observers[0].disconnected).toBe(true);
  });

  test('compact alert disappears when the AlertCard unmounts and is not shown once done', () => {
    const observers = installIntersectionObserverMock();
    renderPage('');
    expect(observers).toHaveLength(0);
    fireEvent.click(checkboxByText('Senior'));
    expect(observers).toHaveLength(1);
    const card = document.querySelector<HTMLElement>(
      '[data-alert-card="roles"]',
    );
    expect(card).not.toBeNull();
    expect(observers[0].observed).toEqual([card]);

    setIntersection(observers[0], false);
    expect(document.querySelector('[data-sticky-compact-alert]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(document.querySelector('[data-alert-card="roles"]')).toBeNull();
    expect(document.querySelector('[data-sticky-compact-alert]')).toBeNull();
    expect(observers[0].disconnected).toBe(true);

    fireEvent.click(checkboxByText('Senior'));
    expect(observers).toHaveLength(2);
    const nextCard = document.querySelector<HTMLElement>(
      '[data-alert-card="roles"]',
    );
    expect(nextCard).not.toBeNull();
    const cardButton = nextCard!.querySelector<HTMLButtonElement>('button');
    fireEvent.click(cardButton!);
    expect(nextCard?.getAttribute('data-alert-state')).toBe('done');
    setIntersection(observers[1], false);
    expect(document.querySelector('[data-sticky-compact-alert]')).toBeNull();
  });

  test('shows no compact alert when IntersectionObserver is missing', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    renderPage('?levels=Senior');
    expect(document.querySelector('[data-alert-card="roles"]')).not.toBeNull();
    expect(document.querySelector('[data-sticky-compact-alert]')).toBeNull();
  });

  test('expiry refresh updates the list without moving focus and announces the count once', async () => {
    const earliest = new Date(
      Date.parse(FIXTURE_NOW) + 60_000,
    ).toISOString();
    const { queue } = renderPage('', 'europe', {
      viewOverrides: { earliestExpiresAt: earliest, needsRefresh: false },
      injectClock: false,
    });
    const search = screen.getByRole('searchbox', {
      name: /Describe the role/,
    });
    search.focus();
    expect(document.activeElement).toBe(search);
    expect(queue.calls).toHaveLength(0);

    const liveNode = document.querySelector('[data-roles-live]') as HTMLElement;
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      seen.push(liveNode.textContent ?? '');
    });
    observer.observe(liveNode, { childList: true, subtree: true, characterData: true });

    vi.setSystemTime(new Date(Date.parse(FIXTURE_NOW) + 120_000));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(queue.calls).toHaveLength(1);
    advanceLoading();
    expect(skeletonCount()).toBe(8);

    const base = loadRolesView(queue.calls[0].state, queue.calls[0].options);
    const nextView = {
      ...base,
      rows: base.rows.slice(1),
      total: base.total - 1,
      earliestExpiresAt: new Date(
        Date.parse(FIXTURE_NOW) + 3_600_000,
      ).toISOString(),
    };
    await act(async () => {
      queue.calls[0].resolve(nextView);
      await Promise.resolve();
      await Promise.resolve();
    });
    observer.disconnect();

    expect(document.activeElement).toBe(search);
    expect(rolesHeadingText()).toContain(String(nextView.total));
    expect(jobLinks().length).toBe(nextView.rows.length);
    expect(liveText()).toBe(`${nextView.total} roles`);
    expect(seen.filter((text) => text === `${nextView.total} roles`)).toHaveLength(1);
    expect(queue.calls).toHaveLength(1);
  });

  test('one polite live region announces loading, settled counts and errors once per change', async () => {
    const { queue } = renderPage();
    expect(liveText()).toBe('');
    const liveNode = document.querySelector(
      '[data-roles-live]',
    ) as HTMLElement;
    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      seen.push(liveNode.textContent ?? '');
    });
    observer.observe(liveNode, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    const takeAnnouncements = async () => {
      await act(async () => {
        await Promise.resolve();
      });
      return seen.splice(0).filter((text) => text !== '');
    };

    fireEvent.click(checkboxByText('Senior'));
    advanceLoading();
    expect(await takeAnnouncements()).toEqual([ROLES_LIVE_LOADING]);
    expect(liveText()).toBe(ROLES_LIVE_LOADING);
    const first = await resolveCall(queue.calls[0]);
    expect(await takeAnnouncements()).toEqual([`${first.total} roles`]);
    expect(liveText()).toBe(`${first.total} roles`);

    fireEvent.click(checkboxByText('Mid'));
    advanceLoading();
    expect(await takeAnnouncements()).toEqual([ROLES_LIVE_LOADING]);
    await rejectCall(queue.calls[1]);
    expect(await takeAnnouncements()).toEqual([ROLES_LIVE_ERROR]);
    expect(liveText()).toBe(ROLES_LIVE_ERROR);
    expect(document.querySelectorAll('[data-roles-live]').length).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await takeAnnouncements()).toEqual([ROLES_LIVE_LOADING]);
    advanceLoading();
    expect(liveText()).toBe(ROLES_LIVE_LOADING);
    const retried = await resolveCall(queue.calls[2]);
    expect(await takeAnnouncements()).toEqual([`${retried.total} roles`]);
    expect(liveText()).toBe(`${retried.total} roles`);
    observer.disconnect();
  });

  test('Reset returns to the entry state including text and region flag', async () => {
    const { queue } = renderPage('?levels=Senior&q=lead');
    const search = screen.getByRole('searchbox', {
      name: /Describe the role/,
    }) as HTMLInputElement;
    expect(search.value).toBe('lead');

    fireEvent.click(checkboxByText('Remote'));
    expect(queue.calls).toHaveLength(1);
    expect(checkboxByText('Remote').checked).toBe(true);
    expect(checkboxByText('Senior').checked).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Reset' }));
    expect(checkboxByText('Remote').checked).toBe(false);
    expect(checkboxByText('Senior').checked).toBe(true);
    expect(search.value).toBe('lead');
    expect(pushStateSpy).toHaveBeenLastCalledWith(
      null,
      '',
      '/?levels=Senior&q=lead',
    );
  });

  test('Back/Forward restores filters without a new history entry', async () => {
    const { queue } = renderPage('?levels=Senior');
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(checkboxByText('Senior').checked).toBe(true);

    window.history.pushState(null, '', '/?levels=Mid');
    pushStateSpy.mockClear();
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(queue.calls).toHaveLength(1);
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(checkboxByText('Mid').checked).toBe(true);
    expect(checkboxByText('Senior').checked).toBe(false);

    await resolveCall(queue.calls[0]);
    window.history.pushState(null, '', '/?levels=Senior');
    pushStateSpy.mockClear();
    await act(async () => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(queue.calls).toHaveLength(2);
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(checkboxByText('Senior').checked).toBe(true);
    expect(checkboxByText('Mid').checked).toBe(false);
  });

  test('shared-link entry hides Reset; after a change Reset returns focus to the rail first control', () => {
    renderPage('?levels=Senior');
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();

    fireEvent.click(checkboxByText('Mid'));
    const reset = screen.getByRole('button', { name: 'Reset' });
    reset.focus();
    fireEvent.click(reset);
    expect(checkboxByText('Senior').checked).toBe(true);
    expect(checkboxByText('Mid').checked).toBe(false);
    expect(screen.queryByRole('button', { name: 'Reset' })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: /All roles/ }),
    );
  });

  test('openPeek pushes once for a duplicate click while the peek navigation is pending', () => {
    useDesktopMatchMedia();
    renderPage();
    const links = jobLinks();
    expect(links.length).toBeGreaterThan(0);
    const href = links[0].getAttribute('href') ?? '';

    fireEvent.click(links[0]);
    expect(navigationMocks.push).toHaveBeenCalledTimes(1);
    expect(navigationMocks.push).toHaveBeenLastCalledWith(href, {
      scroll: false,
    });

    fireEvent.click(links[0]);
    expect(navigationMocks.push).toHaveBeenCalledTimes(1);
  });

  test('openPeek does not push when the clicked row is already the open peek URL', () => {
    useDesktopMatchMedia();
    renderPage();
    const link = jobLinks()[0];
    const href = link.getAttribute('href') ?? '';
    navigationMocks.pathname.current = href;
    window.history.replaceState(null, '', href);

    fireEvent.click(link);
    expect(navigationMocks.push).not.toHaveBeenCalled();
  });

  test('probe: a client clock 45 minutes ahead triggers zero expiry refetches and cannot skew ages', () => {
    const view = loadResults(initialFor('/').resolved.state, {
      now: FIXTURE_NOW,
      regionBucket: 'europe',
    });
    const earliest = new Date(
      Date.parse(FIXTURE_NOW) + 20 * 60_000,
    ).toISOString();
    vi.setSystemTime(new Date(Date.parse(FIXTURE_NOW) + 45 * 60_000));
    const { queue } = renderPage('', 'europe', {
      viewOverrides: { earliestExpiresAt: earliest, needsRefresh: false },
      injectClock: false,
    });
    expect(view.serverNow).toBe(FIXTURE_NOW);
    expect(queue.calls).toHaveLength(0);

    act(() => {
      vi.advanceTimersByTime(4 * 60_000);
    });
    expect(queue.calls).toHaveLength(0);
    expect(rolesHeadingText()).toContain(String(view.total));
  });
});
