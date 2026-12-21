// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  BEACON_ENDPOINT,
  createBeaconClient,
  prefersNoBeacon,
  sendBeaconPayload,
} from './client';
import type { Region } from '../filters';

function defineNav(name: string, value: unknown): void {
  Object.defineProperty(navigator, name, {
    configurable: true,
    writable: true,
    value,
  });
}

async function readBlob(blob: Blob): Promise<string> {
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

type FetchMock = ReturnType<
  typeof vi.fn<(url: string, init?: RequestInit) => Promise<{ ok: boolean }>>
>;

function makeFetchMock(): FetchMock {
  return vi.fn(() => Promise.resolve({ ok: true }));
}

function fetchInit(mock: FetchMock, call: number): RequestInit {
  return mock.mock.calls[call][1] as RequestInit;
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.stubGlobal('fetch', makeFetchMock());
  defineNav('sendBeacon', vi.fn(() => true));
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
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('beacon client (W6)', () => {
  test('sends a view once per mount and canonical key via fetch keepalive with no-referrer and credentials omit', async () => {
    const fetchMock = makeFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const sendBeacon = vi.fn(() => true);
    defineNav('sendBeacon', sendBeacon);
    const client = createBeaconClient();

    expect(client.sendView('Europe', 'state-a')).toBe(true);
    expect(client.sendView('Europe', 'state-a')).toBe(false);
    expect(client.sendView('Europe', 'state-a')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendBeacon).not.toHaveBeenCalled();
    expect(fetchMock.mock.calls[0][0]).toBe(BEACON_ENDPOINT);
    expect(fetchInit(fetchMock, 0)).toEqual({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ k: 'view', region: 'Europe' }),
      keepalive: true,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    });

    expect(client.sendView('Europe', 'state-b')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchInit(fetchMock, 1).body))).toEqual({
      k: 'view',
      region: 'Europe',
    });

    // A new mount gets fresh dedupe memory.
    const remounted = createBeaconClient();
    expect(remounted.sendView('Europe', 'state-a')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  test('sendAlert sends the 16-hex hash once per call and rejects malformed hashes', async () => {
    const fetchMock = makeFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const client = createBeaconClient();
    expect(client.sendAlert('not-a-hash')).toBe(false);
    expect(client.sendAlert('0123456789ABCDEF')).toBe(false);
    expect(client.sendAlert('0123456789abcde')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();

    expect(client.sendAlert('0123456789abcdef')).toBe(true);
    expect(client.sendAlert('0123456789abcdef')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0][0]).toBe(BEACON_ENDPOINT);
    expect(JSON.parse(String(fetchInit(fetchMock, 0).body))).toEqual({
      k: 'alert',
      h: '0123456789abcdef',
    });
  });

  test('rejects an unknown region before any transport', () => {
    const fetchMock = makeFetchMock();
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('fetch', fetchMock);
    defineNav('sendBeacon', sendBeacon);
    const client = createBeaconClient();
    expect(client.sendView('Mars' as Region, 'state')).toBe(false);
    expect(client.sendView('europe' as Region, 'state')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  test('honours Global Privacy Control and Do Not Track and sends nothing', () => {
    const fetchMock = makeFetchMock();
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('fetch', fetchMock);
    defineNav('sendBeacon', sendBeacon);

    defineNav('globalPrivacyControl', true);
    expect(prefersNoBeacon()).toBe(true);
    const gpcClient = createBeaconClient();
    expect(gpcClient.sendView('Europe', 'state-a')).toBe(false);
    expect(gpcClient.sendAlert('0123456789abcdef')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();

    defineNav('globalPrivacyControl', false);
    defineNav('doNotTrack', '1');
    expect(prefersNoBeacon()).toBe(true);
    const dntClient = createBeaconClient();
    expect(dntClient.sendView('Europe', 'state-a')).toBe(false);
    expect(dntClient.sendAlert('0123456789abcdef')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();

    defineNav('doNotTrack', null);
    Object.defineProperty(window, 'doNotTrack', {
      configurable: true,
      writable: true,
      value: '1',
    });
    expect(prefersNoBeacon()).toBe(true);
    expect(sendBeaconPayload({ k: 'view', region: 'Europe' })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  test('skips when offline and sends nothing', () => {
    const fetchMock = makeFetchMock();
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('fetch', fetchMock);
    defineNav('sendBeacon', sendBeacon);
    defineNav('onLine', false);
    const client = createBeaconClient();
    expect(client.sendView('Europe', 'state-a')).toBe(false);
    expect(client.sendAlert('0123456789abcdef')).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  test('falls back to sendBeacon with a JSON Blob only when fetch is unavailable', async () => {
    const fetchMock = makeFetchMock();
    vi.stubGlobal('fetch', fetchMock);
    const sendBeacon = vi.fn(() => true);
    defineNav('sendBeacon', sendBeacon);

    // With fetch available sendBeacon is never used.
    let client = createBeaconClient();
    expect(client.sendView('Europe', 'state-a')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(sendBeacon).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', undefined);
    client = createBeaconClient();
    expect(client.sendAlert('0123456789abcdef')).toBe(true);
    expect(sendBeacon).toHaveBeenCalledTimes(1);
    const [url, blob] = sendBeacon.mock.calls[0] as unknown as [string, Blob];
    expect(url).toBe(BEACON_ENDPOINT);
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe('application/json');
    expect(JSON.parse(await readBlob(blob))).toEqual({
      k: 'alert',
      h: '0123456789abcdef',
    });
  });

  test('swallows failures: rejected fetch, sync fetch throw, missing transport, sendBeacon failure', async () => {
    const rejecting = vi.fn(() => Promise.reject(new Error('offline')));
    vi.stubGlobal('fetch', rejecting);
    defineNav('sendBeacon', vi.fn(() => true));
    expect(() =>
      sendBeaconPayload({ k: 'alert', h: '0123456789abcdef' }),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(rejecting).toHaveBeenCalledTimes(1);

    const throwing = vi.fn(() => {
      throw new Error('fetch blocked');
    });
    const sendBeacon = vi.fn(() => true);
    vi.stubGlobal('fetch', throwing);
    defineNav('sendBeacon', sendBeacon);
    expect(sendBeaconPayload({ k: 'view', region: 'Europe' })).toBe(false);
    // sendBeacon is only for a missing fetch, not for a fetch failure.
    expect(sendBeacon).not.toHaveBeenCalled();

    vi.stubGlobal('fetch', undefined);
    defineNav('sendBeacon', undefined);
    expect(sendBeaconPayload({ k: 'view', region: 'Europe' })).toBe(false);

    defineNav('sendBeacon', () => false);
    expect(sendBeaconPayload({ k: 'view', region: 'Europe' })).toBe(false);

    defineNav('sendBeacon', () => {
      throw new Error('sendBeacon blocked');
    });
    expect(sendBeaconPayload({ k: 'view', region: 'Europe' })).toBe(false);
  });

  test('never reads or writes localStorage or cookies', () => {
    const getItem = vi.spyOn(Storage.prototype, 'getItem');
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const removeItem = vi.spyOn(Storage.prototype, 'removeItem');
    const clear = vi.spyOn(Storage.prototype, 'clear');
    const key = vi.spyOn(Storage.prototype, 'key');

    const cookieDescriptor = Object.getOwnPropertyDescriptor(
      Document.prototype,
      'cookie',
    );
    const cookieGet = vi.fn(() => '');
    const cookieSet = vi.fn();
    Object.defineProperty(document, 'cookie', {
      configurable: true,
      get: cookieGet,
      set: cookieSet,
    });
    try {
      const fetchMock = makeFetchMock();
      vi.stubGlobal('fetch', fetchMock);
      const client = createBeaconClient();
      expect(client.sendView('Europe', 'state-a')).toBe(true);
      expect(client.sendAlert('0123456789abcdef')).toBe(true);

      const sendBeacon = vi.fn(() => true);
      vi.stubGlobal('fetch', undefined);
      defineNav('sendBeacon', sendBeacon);
      const fallback = createBeaconClient();
      expect(fallback.sendView('Europe', 'state-b')).toBe(true);
      expect(fallback.sendAlert('abcdef0123456789')).toBe(true);

      expect(getItem).not.toHaveBeenCalled();
      expect(setItem).not.toHaveBeenCalled();
      expect(removeItem).not.toHaveBeenCalled();
      expect(clear).not.toHaveBeenCalled();
      expect(key).not.toHaveBeenCalled();
      expect(cookieGet).not.toHaveBeenCalled();
      expect(cookieSet).not.toHaveBeenCalled();
    } finally {
      delete (document as unknown as { cookie?: string }).cookie;
      if (cookieDescriptor) {
        Object.defineProperty(Document.prototype, 'cookie', cookieDescriptor);
      }
    }
  });
});
