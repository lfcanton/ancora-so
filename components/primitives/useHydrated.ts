'use client';

import { useSyncExternalStore } from 'react';

const subscribeNothing = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

/**
 * False in the server HTML and while React hydrates, true right after.
 *
 * A control that is in the server HTML has no click handler until React
 * attaches it, and a press in that gap is lost without a trace. Disabling the
 * control until this returns true makes the gap visible and harmless, and the
 * control turning enabled is the observable readiness signal for tests.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(subscribeNothing, clientSnapshot, serverSnapshot);
}
