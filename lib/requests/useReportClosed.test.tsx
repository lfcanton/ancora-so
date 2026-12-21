// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ReportClosed } from '../../components/product/FactsBody/ReportClosed';
import { useReportClosed } from './useReportClosed';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface FetchAnswer {
  json: () => Promise<{ status: string }>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function sentAnswer(): FetchAnswer {
  return { json: async () => ({ status: 'sent' }) };
}

describe('useReportClosed glue (W7-1)', () => {
  test('a late sent answer for job A never strands job B and coming back to A is idle, not sending', async () => {
    const pending = deferred<FetchAnswer>();
    const fetchMock = vi.fn((url: string, init?: RequestInit) => {
      expect(url).toBe('/api/report-closed');
      expect(init?.method).toBe('POST');
      return pending.promise;
    });
    vi.stubGlobal('fetch', fetchMock);
    const { result, rerender } = renderHook(
      ({ jobId }) => useReportClosed(jobId),
      { initialProps: { jobId: 'p1' } },
    );

    expect(result.current.reportState).toBe('idle');
    act(() => {
      result.current.onReportClosed();
    });
    expect(result.current.reportState).toBe('sending');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({
      id: 'p1',
    });

    rerender({ jobId: 'p2' });
    expect(result.current.reportState).toBe('idle');

    await act(async () => {
      pending.resolve(sentAnswer());
      await pending.promise;
      await flush();
    });
    expect(result.current.reportState).toBe('idle');

    rerender({ jobId: 'p1' });
    expect(result.current.reportState).toBe('idle');
    expect(result.current.reportState).not.toBe('sending');
  });

  test('a late answer for job A does not set any state on the current job B', async () => {
    const pendingA = deferred<FetchAnswer>();
    const pendingB = deferred<FetchAnswer>();
    const queue = [pendingA.promise, pendingB.promise];
    const fetchMock = vi.fn(() => queue.shift() as Promise<FetchAnswer>);
    vi.stubGlobal('fetch', fetchMock);
    const { result, rerender } = renderHook(
      ({ jobId }) => useReportClosed(jobId),
      { initialProps: { jobId: 'p1' } },
    );

    act(() => {
      result.current.onReportClosed();
    });
    expect(result.current.reportState).toBe('sending');

    rerender({ jobId: 'p2' });
    act(() => {
      result.current.onReportClosed();
    });
    expect(result.current.reportState).toBe('sending');

    await act(async () => {
      pendingA.resolve(sentAnswer());
      await pendingA.promise;
      await flush();
    });
    expect(result.current.reportState).toBe('sending');

    await act(async () => {
      pendingB.resolve({ json: async () => ({ status: 'limited' }) });
      await pendingB.promise;
      await flush();
    });
    expect(result.current.reportState).toBe('limited');
  });

  test('a real 503 unavailable answer renders the unavailable line via the real hook and a fetch stub, never sent', async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        json: async () => ({ status: 'unavailable' }),
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    function Harness() {
      const { reportState, onReportClosed } = useReportClosed('p-unavailable-ui');
      return (
        <ReportClosed
          companyName="Example Co"
          state={reportState}
          onReport={onReportClosed}
        />
      );
    }
    render(<Harness />);
    fireEvent.click(screen.getByRole('button', { name: 'Report as closed' }));
    await waitFor(() => {
      expect(
        screen
          .getByRole('status')
          .getAttribute('data-report-status'),
      ).toBe('unavailable');
    });
    expect(
      screen.getByRole('status').textContent,
    ).toBe(
      "Reporting a closed job is coming soon. We haven't saved anything.",
    );
    expect(screen.queryByText("Thanks. We'll recheck this role.")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
