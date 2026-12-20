'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';

function subscribeHydration() {
  return () => {};
}

function getHydratedClientSnapshot() {
  return true;
}

function getHydratedServerSnapshot() {
  return false;
}

/**
 * Request time anchored on `serverNow` plus elapsed client time (W3a2/W4a).
 * The server snapshot is never hydrated, so SSR prints absolute fallbacks and
 * never a relative age; the client recomputes every minute.
 */
export function useAnchoredNow(serverNow: string): number {
  const hydrated = useSyncExternalStore(
    subscribeHydration,
    getHydratedClientSnapshot,
    getHydratedServerSnapshot,
  );
  const [clock, setClock] = useState(() => {
    const anchorMs = Date.now();
    return { key: serverNow, anchorMs, nowMs: anchorMs };
  });

  useEffect(() => {
    const anchorMs = Date.now();
    const interval = window.setInterval(() => {
      setClock({ key: serverNow, anchorMs, nowMs: Date.now() });
    }, 60_000);
    return () => window.clearInterval(interval);
  }, [serverNow]);

  const serverNowMs = Date.parse(serverNow);
  const elapsedMs =
    clock.key === serverNow
      ? Math.max(0, clock.nowMs - clock.anchorMs)
      : 0;
  return hydrated && Number.isFinite(serverNowMs)
    ? serverNowMs + elapsedMs
    : Number.NaN;
}
