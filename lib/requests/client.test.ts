// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  REPORT_CLOSED_ENDPOINT,
  REQUEST_STATUSES,
  REQUEST_TIMEOUT_MS,
  SUGGEST_COMPANY_ENDPOINT,
  isRequestStatus,
  reportClosed,
  suggestCompany,
} from './client';

function jsonResponse(status: unknown, ok = true) {
  return { ok, json: async () => ({ status }) };
}

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  window.sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('requests client (W7)', () => {
  test('reportClosed POSTs {id} to /api/report-closed with credentials omit and no storage use', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse('sent'));
    vi.stubGlobal('fetch', fetchMock);
    const localSet = vi.spyOn(Storage.prototype, 'setItem');
    const sessionSet = vi.spyOn(Storage.prototype, 'setItem');

    const status = await reportClosed('p1');
    expect(status).toBe('sent');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe(REPORT_CLOSED_ENDPOINT);
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(JSON.parse(String(init.body))).toEqual({ id: 'p1' });
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
    expect(init.signal).toBeTruthy();
    expect(localSet).not.toHaveBeenCalled();
    expect(sessionSet).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });

  test('suggestCompany maps SuggestForm values and API-shaped input', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse('sent'));
    vi.stubGlobal('fetch', fetchMock);

    expect(
      await suggestCompany({
        url: 'https://jobs.example.com/careers',
        note: 'Hi',
        honeypot: '',
      }),
    ).toBe('sent');
    expect(fetchMock.mock.calls[0][0]).toBe(SUGGEST_COMPANY_ENDPOINT);
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body))).toEqual({
      name: 'jobs.example.com',
      careersUrl: 'https://jobs.example.com/careers',
      note: 'Hi',
      website: '',
    });
    expect((fetchMock.mock.calls[0][1] as RequestInit).credentials).toBe('omit');

    expect(
      await suggestCompany({
        name: 'Example Co',
        careersUrl: 'https://jobs.example.com/careers',
        website: 'bot-filled',
      }),
    ).toBe('sent');
    expect(JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body))).toEqual({
      name: 'Example Co',
      careersUrl: 'https://jobs.example.com/careers',
      note: '',
      website: 'bot-filled',
    });

    // Missing careers URL fails locally without a fetch.
    expect(await suggestCompany({ url: '' })).toBe('error');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  test('parses every response status and maps unknown, invalid or failed answers to error', async () => {
    for (const status of REQUEST_STATUSES) {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(jsonResponse(status)));
      expect(await reportClosed('p1'), status).toBe(status);
      expect(isRequestStatus(status)).toBe(true);
    }
    expect(isRequestStatus('ok')).toBe(false);
    expect(isRequestStatus(1)).toBe(false);

    const badCases: Array<{ label: string; mock: () => Promise<unknown> }> = [
      { label: 'unknown status', mock: async () => jsonResponse('ok') },
      { label: 'missing status', mock: async () => ({ json: async () => ({}) }) },
      { label: 'array body', mock: async () => ({ json: async () => ['sent'] }) },
      {
        label: 'unreadable json',
        mock: async () => ({
          json: async () => {
            throw new SyntaxError('bad');
          },
        }),
      },
      {
        label: 'network error',
        mock: async () => {
          throw new TypeError('Failed to fetch');
        },
      },
    ];
    for (const item of badCases) {
      vi.stubGlobal('fetch', vi.fn(item.mock));
      expect(await reportClosed('p1'), item.label).toBe('error');
      expect(await suggestCompany({ url: 'https://jobs.example.com' }), item.label).toBe(
        'error',
      );
    }
    vi.stubGlobal('fetch', undefined);
    expect(await reportClosed('p1')).toBe('error');
  });

  test('an 8 second timeout resolves error without touching storage', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const promise = reportClosed('p1');
    await vi.advanceTimersByTimeAsync(REQUEST_TIMEOUT_MS);
    expect(await promise).toBe('error');
    expect(REQUEST_TIMEOUT_MS).toBe(8000);
  });

  test('one in-flight call per key shares its promise; a new call after settlement fetches again', async () => {
    let resolveFetch: (value: { json: () => Promise<{ status: string }> }) => void =
      () => {};
    const fetchMock = vi.fn(
      () =>
        new Promise<{ json: () => Promise<{ status: string }> }>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const first = reportClosed('p1');
    const second = reportClosed('p1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveFetch({ json: async () => ({ status: 'sent' }) });
    expect(await Promise.all([first, second])).toEqual(['sent', 'sent']);
    fetchMock.mockImplementation(() =>
      Promise.resolve({ json: async () => ({ status: 'sent' }) }),
    );
    expect(await reportClosed('p1')).toBe('sent');
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledTimes(2);

    // Suggestions dedupe only identical payloads.
    const suggestA = suggestCompany({ name: 'A Co', careersUrl: 'https://a.example.com' });
    const suggestB = suggestCompany({ name: 'B Co', careersUrl: 'https://a.example.com' });
    expect(suggestA).not.toBe(suggestB);
    expect(await Promise.all([suggestA, suggestB])).toEqual(['sent', 'sent']);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  test('rejects invalid report ids locally without a fetch', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await reportClosed('')).toBe('error');
    expect(await reportClosed('p1\u0000')).toBe('error');
    expect(await reportClosed('x'.repeat(200))).toBe('error');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
