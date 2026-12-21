// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { RequestStatus } from './client';
import { useSuggest } from './useSuggest';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const VALUES = {
  url: 'https://jobs.example.com/careers',
  note: 'Hi',
  honeypot: '',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useSuggest glue (W7)', () => {
  test('maps the response status honestly: sent -> success, limited -> rate-limited, everything else -> error', async () => {
    const cases: Array<[RequestStatus, 'success' | 'rate-limited' | 'error']> = [
      ['sent', 'success'],
      ['limited', 'rate-limited'],
      ['unavailable', 'error'],
      ['error', 'error'],
      ['ignored', 'error'],
    ];
    for (const [response, expected] of cases) {
      const send = vi.fn().mockResolvedValue(response);
      const { result } = renderHook(() => useSuggest({ send }));
      expect(result.current.status).toBe('idle');
      await act(async () => {
        result.current.onSubmit(VALUES);
      });
      expect(result.current.status, response).toBe(expected);
      expect(result.current.lastStatus, response).toBe(response);
      expect(send).toHaveBeenCalledWith(VALUES);
      cleanup();
    }
  });

  test('goes through sending, ignores a second submit in flight, and catches rejection as error', async () => {
    const pending = deferred<RequestStatus>();
    const send = vi.fn(() => pending.promise);
    const { result } = renderHook(() => useSuggest({ send }));
    act(() => {
      result.current.onSubmit(VALUES);
      result.current.onSubmit(VALUES);
    });
    expect(result.current.status).toBe('sending');
    expect(send).toHaveBeenCalledTimes(1);
    await act(async () => {
      pending.reject(new Error('boom'));
      await Promise.resolve();
    });
    expect(result.current.status).toBe('error');
    expect(result.current.lastStatus).toBe('error');
  });

  test('reset returns to idle and ignores a late response from the previous call', async () => {
    const pending = deferred<RequestStatus>();
    const send = vi.fn(() => pending.promise);
    const { result } = renderHook(() => useSuggest({ send }));
    act(() => {
      result.current.onSubmit(VALUES);
    });
    expect(result.current.status).toBe('sending');
    act(() => {
      result.current.reset();
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.lastStatus).toBeNull();
    await act(async () => {
      pending.resolve('sent');
      await pending.promise;
    });
    expect(result.current.status).toBe('idle');
  });
});
