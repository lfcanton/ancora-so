// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { getJob, type JobPayload } from '@/lib/data';
import { FIXTURE_NOW } from '@/lib/data/fixture';
import { toJobFacts } from '@/lib/job-page';
import PeekRouteClient from './PeekRouteClient';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function factsFor(id: string): { facts: ReturnType<typeof toJobFacts>; payload: JobPayload } {
  const result = getJob(id, { now: FIXTURE_NOW });
  if (result.status !== 'ok') throw new Error(`Expected ok for ${id}`);
  return { facts: toJobFacts(result.data), payload: result.data };
}

describe('PeekRouteClient report wiring (W7)', () => {
  test('the Peek Report as closed button sends the current job id and shows sent only after the API answer', async () => {
    const { facts, payload } = factsFor('p1');
    const fetchMock = vi.fn().mockResolvedValue({
      json: async () => ({ status: 'sent' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    render(
      <PeekRouteClient
        jobId="p1"
        job={facts}
        verifiedAt={payload.receipt.verified_at}
        serverNow={FIXTURE_NOW}
      />,
    );

    const report = screen.getByRole('button', { name: 'Report as closed' });
    fireEvent.click(report);
    expect(document.querySelector('[data-report-status]')?.textContent).toBe('Sending…');
    expect(document.activeElement).toBe(document.querySelector('[data-report-status]'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/api/report-closed');
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({
      id: 'p1',
    });
    await waitFor(() =>
      expect(document.querySelector('[data-report-status]')?.textContent).toBe(
        "Thanks. We'll recheck this role.",
      ),
    );
  });

  test('moving to another job resets the report state to idle', async () => {
    const first = factsFor('p1');
    const second = factsFor('p2');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ json: async () => ({ status: 'sent' }) }),
    );
    const { rerender } = render(
      <PeekRouteClient
        jobId="p1"
        job={first.facts}
        verifiedAt={first.payload.receipt.verified_at}
        serverNow={FIXTURE_NOW}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Report as closed' }));
    await waitFor(() =>
      expect(document.querySelector('[data-report-status]')?.textContent).toBe(
        "Thanks. We'll recheck this role.",
      ),
    );
    rerender(
      <PeekRouteClient
        jobId="p2"
        job={second.facts}
        verifiedAt={second.payload.receipt.verified_at}
        serverNow={FIXTURE_NOW}
      />,
    );
    expect(screen.getByRole('button', { name: 'Report as closed' })).toBeTruthy();
    expect(document.querySelector('[data-report-status]')).toBeNull();
  });

  test('J/K away and back after a late sent answer never leaves the Peek on Sending…', async () => {
    const first = factsFor('p1');
    const second = factsFor('p2');
    let resolveFetch!: (value: { json: () => Promise<{ status: string }> }) => void;
    const pending = new Promise<{ json: () => Promise<{ status: string }> }>(
      (resolve) => {
        resolveFetch = resolve;
      },
    );
    vi.stubGlobal('fetch', vi.fn(() => pending));
    const { rerender } = render(
      <PeekRouteClient
        jobId="p1"
        job={first.facts}
        verifiedAt={first.payload.receipt.verified_at}
        serverNow={FIXTURE_NOW}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Report as closed' }));
    expect(document.querySelector('[data-report-status="sending"]')).not.toBeNull();

    rerender(
      <PeekRouteClient
        jobId="p2"
        job={second.facts}
        verifiedAt={second.payload.receipt.verified_at}
        serverNow={FIXTURE_NOW}
      />,
    );
    expect(screen.getByRole('button', { name: 'Report as closed' })).toBeTruthy();
    expect(document.querySelector('[data-report-status]')).toBeNull();

    await act(async () => {
      resolveFetch({ json: async () => ({ status: 'sent' }) });
      await pending;
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Report as closed' })).toBeTruthy();
    expect(document.querySelector('[data-report-status]')).toBeNull();

    rerender(
      <PeekRouteClient
        jobId="p1"
        job={first.facts}
        verifiedAt={first.payload.receipt.verified_at}
        serverNow={FIXTURE_NOW}
      />,
    );
    expect(screen.getByRole('button', { name: 'Report as closed' })).toBeTruthy();
    expect(document.querySelector('[data-report-status]')).toBeNull();
    expect(document.body.textContent).not.toContain('Sending…');
  });

  test('an ignored answer never renders sent in the Peek', async () => {
    const { facts, payload } = factsFor('p1');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ json: async () => ({ status: 'ignored' }) }),
    );
    render(
      <PeekRouteClient
        jobId="p1"
        job={facts}
        verifiedAt={payload.receipt.verified_at}
        serverNow={FIXTURE_NOW}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Report as closed' }));
    await waitFor(() =>
      expect(document.querySelector('[data-report-status]')?.textContent).toBe(
        "That didn't go through. We haven't saved anything. Try again.",
      ),
    );
  });
});
