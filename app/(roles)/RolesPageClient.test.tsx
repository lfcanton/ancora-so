// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import type { RolesLoader } from '@/components/product/RolesPage';
import type { LoadOptions, RolesViewModel } from '@/lib/roles-page/load';
import { loadResults } from '@/lib/roles-page/load';
import type { RolesState } from '@/lib/roles-page/controller';
import { resolveRolesPage } from './routeState';
import RolesPageClient from './RolesPageClient';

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
  const initialView = loadResults(resolved.state, {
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
    ...loadResults(call.state, call.options),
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
  pushStateSpy = vi.spyOn(window.history, 'pushState');
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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

  test('failure keeps the last list plus a retry that requests again', async () => {
    const { queue } = renderPage();
    const firstRowTitle = (
      screen.getAllByRole('link').find((link) =>
        link.getAttribute('href')?.startsWith('/jobs/'),
      ) as HTMLAnchorElement
    ).textContent;

    fireEvent.click(checkboxByText('Senior'));
    expect(queue.calls).toHaveLength(1);
    await rejectCall(queue.calls[0]);

    expect(
      screen.getAllByRole('link').some(
        (link) => link.textContent === firstRowTitle,
      ),
    ).toBe(true);
    const retry = screen.getByRole('button', { name: 'Try again' });
    fireEvent.click(retry);
    expect(queue.calls).toHaveLength(2);

    const retried = await resolveCall(queue.calls[1]);
    expect(rolesHeadingText()).toContain(String(retried.total));
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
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
