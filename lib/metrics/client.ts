/**
 * Anonymous beacon client hook (W6, AC-M2, AC-M3). No `next/*` here.
 *
 * Sends at most one results-view payload per canonical state key per mount and
 * one alert-interest payload per call. Transport is `fetch(..., { keepalive:
 * true, credentials: 'omit', referrerPolicy: 'no-referrer' })` so the beacon
 * carries no cookies and no `Referer` (the page URL includes the free-text
 * `q`); `navigator.sendBeacon` with a JSON Blob is only the fallback when
 * `fetch` is unavailable, because `sendBeacon` cannot set a referrer policy.
 * Every failure is swallowed: the product never waits for a beacon and
 * nothing is retried or stored on the device (principle 3). Global Privacy
 * Control and Do Not Track suppress every send.
 */
import { useState } from 'react';
import type { Region } from '../filters';
import { isBeaconRegion, isFilterHash } from './beacon';

export const BEACON_ENDPOINT = '/api/beacon';

export type BeaconViewPayload = { k: 'view'; region: Region };
export type BeaconAlertPayload = { k: 'alert'; h: string };
export type BeaconPayload = BeaconViewPayload | BeaconAlertPayload;

export interface BeaconClient {
  /**
   * Send one view for a canonical state key. Returns true only when a payload
   * was dispatched (not confirmed); a key already seen on this mount, a
   * privacy signal, an offline device or a missing transport returns false.
   */
  sendView(region: Region, viewKey: string): boolean;
  /**
   * Send one alert-interest hash. Returns true only when a payload was
   * dispatched (not confirmed); privacy signals, offline and missing
   * transports return false. The caller must not claim a count on false.
   */
  sendAlert(hash: string): boolean;
}

type NavigatorWithPrivacy = Navigator & {
  globalPrivacyControl?: boolean;
  doNotTrack?: string | null;
};

type WindowWithDnt = Window & { doNotTrack?: string | null };

/**
 * True when the visitor's Global Privacy Control or Do Not Track signal says
 * not to send. Counts are anonymous already, but this stays conservative.
 */
export function prefersNoBeacon(): boolean {
  if (typeof navigator === 'undefined') return true;
  const nav = navigator as NavigatorWithPrivacy;
  if (nav.globalPrivacyControl === true) return true;
  if (nav.doNotTrack === '1') return true;
  if (typeof window !== 'undefined') {
    if ((window as WindowWithDnt).doNotTrack === '1') return true;
  }
  return false;
}

function isOffline(): boolean {
  if (typeof navigator === 'undefined') return true;
  return navigator.onLine === false;
}

/**
 * Fire-and-forget transport. Returns true only when a request was dispatched;
 * never throws, never logs, never touches cookies or device storage.
 */
export function sendBeaconPayload(payload: BeaconPayload): boolean {
  if (typeof navigator === 'undefined') return false;
  if (prefersNoBeacon() || isOffline()) return false;
  const body = JSON.stringify(payload);

  if (typeof fetch === 'function') {
    try {
      const request = fetch(BEACON_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
      });
      void Promise.resolve(request).catch(() => undefined);
      return true;
    } catch {
      return false;
    }
  }

  if (typeof navigator.sendBeacon === 'function') {
    try {
      const blob = new Blob([body], { type: 'application/json' });
      return navigator.sendBeacon(BEACON_ENDPOINT, blob);
    } catch {
      return false;
    }
  }

  return false;
}

/** One client per mount; view dedupe lives in the mount's `sentViews` set. */
export function createBeaconClient(): BeaconClient {
  const sentViews = new Set<string>();
  return {
    sendView(region, viewKey) {
      if (typeof viewKey !== 'string' || viewKey.length === 0) return false;
      if (!isBeaconRegion(region)) return false;
      if (sentViews.has(viewKey)) return false;
      sentViews.add(viewKey);
      return sendBeaconPayload({ k: 'view', region });
    },
    sendAlert(hash) {
      if (!isFilterHash(hash)) return false;
      return sendBeaconPayload({ k: 'alert', h: hash });
    },
  };
}

/** Hook: a fresh beacon client (and view dedupe memory) per mount. */
export function useBeaconClient(): BeaconClient {
  const [client] = useState(createBeaconClient);
  return client;
}
