// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  resolveRoute,
  type Region,
  type ResolvedRoute,
} from '../../../lib/filters';
import { TAXONOMY, liveFields, rolesOfField } from '../../../lib/taxonomy';
import type { RolesState } from '../../../lib/roles-page/controller';
import {
  loadResults,
  pendingNumbers,
  type LoadOptions,
  type RolesViewModel,
} from '../../../lib/roles-page/load';
import {
  useRolesController,
  type RolesLoader,
  type UseRolesControllerOptions,
  type UseRolesControllerResult,
} from './useRolesController';

const fieldKey = liveFields(TAXONOMY)[0].key;
const roleKey = rolesOfField(fieldKey, TAXONOMY)[0].key;
const NOW = '2026-12-20T12:00:00.000Z';

function routeFrom(
  url: string,
  regionFromLocation: Region | null = 'all',
): ResolvedRoute {
  const parsed = new URL(url, 'https://example.test');
  return resolveRoute({
    pathname: parsed.pathname,
    params: parsed.searchParams,
    regionFromLocation,
  });
}

interface QueuedCall {
  state: RolesState;
  options: LoadOptions;
  resolve: (view: RolesViewModel) => void;
  reject: (reason?: unknown) => void;
}

function createQueue(): { calls: QueuedCall[]; load: RolesLoader } {
  const calls: QueuedCall[] = [];
  const load: RolesLoader = (state, options) => {
    return new Promise<RolesViewModel>((resolve, reject) => {
      calls.push({ state, options, resolve, reject });
    });
  };
  return { calls, load };
}

let latest: UseRolesControllerResult | null = null;

function Harness(
  props: UseRolesControllerOptions & {
    onResult?: (result: UseRolesControllerResult) => void;
  },
) {
  const { onResult, ...options } = props;
  const result = useRolesController(options);
  useEffect(() => {
    onResult?.(result);
  }, [onResult, result]);
  const shown = pendingNumbers(result.view, result.pending || result.failed);
  const firstRole = shown?.facets.roles[0];
  return (
    <div>
      <label>
        Search
        <input
          data-testid="search"
          value={result.state.q}
          onChange={(event) =>
            result.dispatch({
              type: 'setText',
              text: event.target.value,
              commit: false,
            })
          }
        />
      </label>
      <button type="button">Control</button>
      <output data-testid="status">
        {result.failed
          ? 'failed'
          : result.pending
            ? 'pending'
            : (shown?.status ?? 'idle')}
      </output>
      <output data-testid="total">
        {shown ? String(shown.total) : 'none'}
      </output>
      <output data-testid="all-total">
        {shown ? String(shown.allRolesTotal) : 'none'}
      </output>
      <output data-testid="role-count">
        {firstRole ? String(firstRole.count) : 'none'}
      </output>
      <output data-testid="href">{result.href(result.state)}</output>
    </div>
  );
}

function setup(
  url: string,
  extra: Partial<UseRolesControllerOptions> = {},
) {
  const navigate = vi.fn();
  let listener: ((route: ResolvedRoute) => void) | null = null;
  const unsubscribe = vi.fn();
  const subscribeRoute = vi.fn(
    (onRoute: (route: ResolvedRoute) => void) => {
      listener = onRoute;
      return () => {
        listener = null;
        unsubscribe();
      };
    },
  );
  const queue = createQueue();
  const props: UseRolesControllerOptions = {
    initialRoute: routeFrom(url),
    now: NOW,
    navigate,
    subscribeRoute,
    load: queue.load,
    ...extra,
  };
  latest = null;
  render(<Harness {...props} onResult={(result) => { latest = result; }} />);
  return {
    navigate,
    queue,
    props,
    get listener() {
      return listener;
    },
    unsubscribe,
  };
}

function current(): UseRolesControllerResult {
  if (!latest) throw new Error('hook not rendered');
  return latest;
}

function viewFor(
  call: QueuedCall,
  overrides: Partial<RolesViewModel> = {},
): RolesViewModel {
  return { ...loadResults(call.state, call.options), ...overrides };
}

async function resolveCall(
  call: QueuedCall,
  overrides: Partial<RolesViewModel> = {},
): Promise<RolesViewModel> {
  const view = viewFor(call, overrides);
  await act(async () => {
    call.resolve(view);
    await Promise.resolve();
    await Promise.resolve();
  });
  return view;
}

async function rejectCall(call: QueuedCall): Promise<void> {
  await act(async () => {
    call.reject(new Error('load failed'));
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  latest = null;
});

describe('useRolesController', () => {
  test('A -> B -> A applies the third A and rejects the late first A and B', async () => {
    const { queue } = setup('/');
    expect(queue.calls).toHaveLength(1);
    const firstA = queue.calls[0];

    act(() => {
      current().dispatch({
        type: 'setFilters',
        filters: { ...current().state.filters, levels: ['Senior'] },
      });
    });
    expect(queue.calls).toHaveLength(2);
    const requestB = queue.calls[1];

    act(() => {
      current().dispatch({
        type: 'setFilters',
        filters: { ...current().state.filters, levels: [] },
      });
    });
    expect(queue.calls).toHaveLength(3);
    const thirdA = queue.calls[2];

    const accepted = await resolveCall(thirdA);
    expect(current().view).toBe(accepted);
    expect(current().pending).toBe(false);

    const staleFirst = await resolveCall(firstA, { total: 9999 });
    expect(current().view).toBe(accepted);
    expect(current().view?.total).not.toBe(staleFirst.total);
    expect(screen.getByTestId('total').textContent).toBe(
      String(accepted.total),
    );

    const staleB = await resolveCall(requestB, { total: 8888 });
    expect(current().view).toBe(accepted);
    expect(current().view?.total).not.toBe(staleB.total);
  });

  test('pending keeps controls rendered and focus in place while numbers are null', async () => {
    const { queue } = setup('/');
    const initial = await resolveCall(queue.calls[0]);
    expect(current().view).toBe(initial);
    expect(screen.getByTestId('total').textContent).toBe(String(initial.total));
    expect(screen.getByTestId('role-count').textContent).toBe(
      String(initial.facets.roles[0].count),
    );

    const input = screen.getByTestId('search') as HTMLInputElement;
    act(() => {
      input.focus();
    });
    expect(document.activeElement).toBe(input);

    act(() => {
      fireEvent.change(input, { target: { value: 'senior' } });
    });
    expect(current().pending).toBe(true);
    expect(queue.calls).toHaveLength(2);
    expect(document.activeElement).toBe(input);
    expect(screen.getByRole('button', { name: 'Control' })).toBeTruthy();
    expect(screen.getByTestId('search')).toBeTruthy();
    expect(screen.getByTestId('total').textContent).toBe('null');
    expect(screen.getByTestId('all-total').textContent).toBe('null');
    expect(screen.getByTestId('role-count').textContent).toBe('null');
    expect(current().state.q).toBe('senior');

    const next = await resolveCall(queue.calls[1]);
    expect(current().pending).toBe(false);
    expect(current().view).toBe(next);
    expect(screen.getByTestId('total').textContent).toBe(String(next.total));
    expect(document.activeElement).toBe(input);
  });

  test('failure keeps the last accepted model plus failed; retry requests again', async () => {
    const { queue } = setup('/');
    const first = await resolveCall(queue.calls[0]);
    expect(current().view).toBe(first);

    act(() => {
      current().dispatch({
        type: 'setFilters',
        filters: { ...current().state.filters, levels: ['Senior'] },
      });
    });
    expect(queue.calls).toHaveLength(2);
    await rejectCall(queue.calls[1]);
    expect(current().failed).toBe(true);
    expect(current().pending).toBe(false);
    expect(current().view).toBe(first);
    expect(screen.getByTestId('status').textContent).toBe('failed');
    expect(screen.getByTestId('total').textContent).toBe('null');

    act(() => {
      current().retry();
    });
    expect(queue.calls).toHaveLength(3);
    expect(current().pending).toBe(true);
    expect(current().failed).toBe(false);
    expect(current().view).toBe(first);
    expect(screen.getByTestId('total').textContent).toBe('null');

    const retried = await resolveCall(queue.calls[2]);
    expect(current().pending).toBe(false);
    expect(current().failed).toBe(false);
    expect(current().view).toBe(retried);
    expect(screen.getByTestId('total').textContent).toBe(
      String(retried.total),
    );
  });

  test('Reset restores the entry baseline and is a no-op when unchanged', async () => {
    const url = `/?roles=${roleKey}&levels=Senior&region=Europe`;
    const { queue, navigate } = setup(url);

    act(() => {
      current().dispatch({ type: 'reset' });
    });
    expect(queue.calls).toHaveLength(1);
    expect(navigate).not.toHaveBeenCalled();

    await resolveCall(queue.calls[0]);
    expect(current().state.scope.roles).toEqual([roleKey]);
    expect(current().state.filters.levels).toEqual(['Senior']);
    expect(current().state.explicitRegion).toBe(true);
    expect(screen.getByTestId('href').textContent).toBe(
      `/?roles=${roleKey}&levels=Senior&region=Europe`,
    );

    act(() => {
      current().dispatch({ type: 'toggleRole', role: roleKey });
    });
    act(() => {
      current().dispatch({
        type: 'setFilters',
        filters: { ...current().state.filters, levels: [] },
      });
    });
    expect(current().state.scope.roles).toEqual([]);
    expect(current().state.filters.levels).toEqual([]);
    expect(navigate).toHaveBeenCalled();
    const callsBeforeReset = navigate.mock.calls.length;

    act(() => {
      current().dispatch({ type: 'reset' });
    });
    expect(current().state.scope.roles).toEqual([roleKey]);
    expect(current().state.filters.levels).toEqual(['Senior']);
    expect(current().state.explicitRegion).toBe(true);
    expect(navigate.mock.calls.length).toBe(callsBeforeReset + 1);
    const resetCall = navigate.mock.calls[navigate.mock.calls.length - 1];
    expect(resetCall).toEqual([
      `/?roles=${roleKey}&levels=Senior&region=Europe`,
      'push',
    ]);
  });

  test('Back/Forward replaces state without pushing and keeps the entry baseline', async () => {
    const handle = setup('/?levels=Senior');
    const { queue, navigate } = handle;
    const initial = await resolveCall(queue.calls[0]);
    expect(current().view).toBe(initial);
    expect(navigate).not.toHaveBeenCalled();

    const onRoute = handle.listener;
    expect(typeof onRoute).toBe('function');
    act(() => {
      onRoute?.(routeFrom('/?levels=Mid'));
    });
    expect(current().state.filters.levels).toEqual(['Mid']);
    expect(current().state.entry.filters.levels).toEqual(['Senior']);
    expect(navigate).not.toHaveBeenCalled();
    expect(queue.calls).toHaveLength(2);
    await resolveCall(queue.calls[1]);

    act(() => {
      current().dispatch({ type: 'reset' });
    });
    expect(current().state.filters.levels).toEqual(['Senior']);
    expect(navigate).toHaveBeenCalledWith('/?levels=Senior', 'push');
  });

  test('history: filters push, typing replaces, a committed text change pushes, equal URLs do nothing', async () => {
    const { queue, navigate } = setup('/');
    await resolveCall(queue.calls[0]);
    expect(navigate).not.toHaveBeenCalled();

    act(() => {
      current().dispatch({
        type: 'setFilters',
        filters: { ...current().state.filters, levels: ['Senior'] },
      });
    });
    expect(navigate).toHaveBeenLastCalledWith('/?levels=Senior', 'push');

    act(() => {
      current().dispatch({ type: 'setText', text: 'senior', commit: false });
    });
    expect(navigate).toHaveBeenLastCalledWith(
      '/?levels=Senior&q=senior',
      'replace',
    );

    act(() => {
      current().dispatch({ type: 'setText', text: 'senior lead', commit: true });
    });
    expect(navigate).toHaveBeenLastCalledWith(current().href(), 'push');

    const callsSoFar = navigate.mock.calls.length;
    act(() => {
      current().dispatch({ type: 'setText', text: 'senior lead ', commit: true });
    });
    expect(navigate.mock.calls.length).toBe(callsSoFar);
  });

  test('typing text then committing pushes once if the canonical URL changed', async () => {
    const { queue, navigate } = setup('/');
    await resolveCall(queue.calls[0]);
    expect(navigate).not.toHaveBeenCalled();

    act(() => {
      current().dispatch({ type: 'setText', text: 'senior', commit: false });
    });
    expect(navigate).toHaveBeenLastCalledWith('/?q=senior', 'replace');
    const callsAfterTyping = navigate.mock.calls.length;

    act(() => {
      current().dispatch({ type: 'setText', text: 'senior', commit: true });
    });
    // The replaced typing entry is restored to the pre-typing URL and the
    // commit is one new push entry, so Back returns to the pre-typing view.
    expect(navigate.mock.calls.length).toBe(callsAfterTyping + 2);
    expect(navigate).toHaveBeenNthCalledWith(
      callsAfterTyping + 1,
      '/',
      'replace',
    );
    expect(navigate).toHaveBeenLastCalledWith('/?q=senior', 'push');

    act(() => {
      current().dispatch({ type: 'setText', text: 'senior', commit: true });
    });
    expect(navigate.mock.calls.length).toBe(callsAfterTyping + 2);

    act(() => {
      current().dispatch({ type: 'setText', text: 'senior lead', commit: false });
    });
    expect(navigate).toHaveBeenLastCalledWith('/?q=senior+lead', 'replace');
  });

  test('initialView seeds the accepted model and skips the first client fetch', async () => {
    const initialRoute = routeFrom('/');
    const initialView = loadResults(
      {
        scope: { fields: [], roles: [] },
        filters: {
          roles: [],
          levels: [],
          modes: [],
          remoteFrom: [],
          countries: [],
          cities: [],
          industries: [],
          types: [],
          sources: [],
          region: 'all',
          posted: 'any',
          salaryOnly: false,
        },
        q: '',
        explicitRegion: false,
        resolvedRegion: 'all',
      },
      { now: NOW },
    );
    const { queue } = setup('/', { initialRoute, initialView });
    expect(queue.calls).toHaveLength(0);
    expect(current().view).toBe(initialView);
    expect(current().pending).toBe(false);
    expect(screen.getByTestId('total').textContent).toBe(
      String(initialView.total),
    );

    act(() => {
      current().dispatch({
        type: 'setFilters',
        filters: { ...current().state.filters, levels: ['Senior'] },
      });
    });
    expect(queue.calls).toHaveLength(1);
    expect(current().pending).toBe(true);
  });

  test('re-checks expiry on the 60 s tick and visibilitychange and refreshes through the gate', async () => {
    let clock = NOW;
    const { queue } = setup('/', { now: () => clock });
    await resolveCall(queue.calls[0], {
      earliestExpiresAt: '2026-12-20T12:01:00.000Z',
    });
    expect(queue.calls).toHaveLength(1);

    // Not expired yet: the tick does nothing.
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(queue.calls).toHaveLength(1);

    clock = '2026-12-20T12:01:00.000Z';
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(queue.calls).toHaveLength(2);
    expect(current().pending).toBe(true);

    // A visibility change while the refresh is in flight does not double it.
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(queue.calls).toHaveLength(2);

    await resolveCall(queue.calls[1], {
      earliestExpiresAt: '2026-12-20T13:00:00.000Z',
    });
    expect(current().pending).toBe(false);

    clock = '2026-12-20T13:00:00.100Z';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(queue.calls).toHaveLength(3);
  });

  test('refreshes at most once per view for expiry until a new view arrives', async () => {
    const clock = '2026-12-20T12:01:00.000Z';
    const { queue } = setup('/', { now: () => clock });
    await resolveCall(queue.calls[0], {
      earliestExpiresAt: '2026-12-20T12:01:00.000Z',
    });
    expect(queue.calls).toHaveLength(1);

    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(queue.calls).toHaveLength(2);

    // The failed refresh leaves the same view in place; the next tick must not
    // start another automatic refresh for that same view.
    await rejectCall(queue.calls[1]);
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(queue.calls).toHaveLength(2);

    // A manual retry can bring a new view; that new view may refresh once.
    act(() => {
      current().retry();
    });
    expect(queue.calls).toHaveLength(3);
    await resolveCall(queue.calls[2], {
      earliestExpiresAt: '2026-12-20T12:01:00.000Z',
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(queue.calls).toHaveLength(4);
  });
});
