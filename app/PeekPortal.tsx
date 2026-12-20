'use client';

import { createPortal } from 'react-dom';
import { useSyncExternalStore, type ReactNode } from 'react';
import { getPeekTarget, subscribePeekTarget } from './peekSlot';

/**
 * Renders the root layout's `@peek` parallel-route slot into the AppShell's
 * third column target when an intercepted peek is active. The slot is passed
 * as a normal React child (not through context) so Next can commit the
 * intercepted route; on routes without a target it renders nothing.
 */
export function PeekPortal({ peek }: { peek: ReactNode }) {
  const target = useSyncExternalStore(
    subscribePeekTarget,
    getPeekTarget,
    () => null,
  );
  if (peek === null || peek === undefined || target === null) return null;
  return createPortal(peek, target);
}
