/**
 * The production timers: the ONE file of `pipeline/` allowed `setTimeout`, `crypto.randomUUID`,
 * `Math.random` and `AbortSignal.timeout` (the scan in `pipeline/core/neutral.test.ts` enforces
 * it). Everything else receives these through `deps`, so a test can pin them.
 */
import { abortError } from './errors.ts';

export const realTimers = {
  /** Resolves after `ms`; rejects with an `AbortError` as soon as `signal` aborts. No timer is left running. */
  sleep(ms: number, signal: AbortSignal): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(abortError());
      };
      const timer = setTimeout(() => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      signal.addEventListener('abort', onAbort, { once: true });
    });
  },
  /** A fresh permit id. */
  newRequestId(): string {
    return crypto.randomUUID();
  },
  /** A signal that aborts (reason `TimeoutError`) after `ms`. */
  timeoutSignal(ms: number): AbortSignal {
    return AbortSignal.timeout(ms);
  },
  /** A draw in [0, 1) for jitter. */
  jitter(): number {
    return Math.random();
  },
};
