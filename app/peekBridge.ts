'use client';

import { useSyncExternalStore, type RefObject } from 'react';

export interface PeekBridgeRow {
  id: string;
  href: string;
}

export interface PeekListBridge {
  /** Current filtered results list (representative row per card). */
  rows: readonly PeekBridgeRow[];
  /** Filtered distinct-card total (the N in "Role n of N"). */
  total: number;
  /** Replace the peek history entry for a J/K move inside the peek. */
  replace: (href: string) => void;
  /** Replace the peek entry with the list URL (same filters). */
  close: () => void;
  /** Currently open row link, focused when the peek closes. */
  returnFocusRef: RefObject<HTMLElement | null>;
}

const listeners = new Set<() => void>();
let current: PeekListBridge | null = null;

export function publishPeekBridge(value: PeekListBridge): void {
  current = value;
  for (const listener of listeners) listener();
}

export function clearPeekBridge(value: PeekListBridge): void {
  if (current !== value) return;
  current = null;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): PeekListBridge | null {
  return current;
}

function getServerSnapshot(): PeekListBridge | null {
  return null;
}

export function usePeekBridge(): PeekListBridge | null {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
