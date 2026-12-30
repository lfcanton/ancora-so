import { expect, type Locator } from '@playwright/test';

/**
 * Waits until React has hydrated the element `target` resolves to.
 *
 * Server-rendered HTML is visible and "clickable" before its handlers exist.
 * React tags a host node with an internal `__reactFiber$…` / `__reactProps$…`
 * key when it hydrates it, so the key is the real readiness signal (the same
 * one other specs in this folder already use). It is not a fixed sleep.
 * On a cold CI runner hydration can land well after the element is visible, and
 * a click in that gap is lost.
 *
 * Takes a Locator, not a selector string, so the caller builds the exact
 * element once and uses that same locator for the wait and for the click: no
 * second resolution that could land on a different node.
 */
export async function waitForHydratedElement(
  target: Locator,
  timeout = 20_000,
) {
  await expect
    .poll(
      () =>
        target.evaluate(
          (node) =>
            Object.keys(node).some(
              (key) =>
                key.startsWith('__reactProps$') ||
                key.startsWith('__reactFiber$'),
            ),
          undefined,
          { timeout },
        ),
      { timeout, message: 'React has hydrated the element' },
    )
    .toBe(true);
}
