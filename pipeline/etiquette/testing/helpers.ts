/**
 * Test doubles for `pipeline/etiquette`. Deterministic: no real timer, no real network. Test
 * support only (never imported by production code).
 */
import type { HostPermits, PermitHandle } from '../../core/adapter.ts';
import { abortError } from '../errors.ts';
import type { FakeClock } from '../../core/fakes.ts';
import type { Sleep } from '../limiter.ts';

/** `sleep` that never waits: it moves the clock by `ms`, records the request and yields once. */
export function autoSleeper(clock: FakeClock): Sleep & { readonly calls: number[] } {
  const calls: number[] = [];
  const sleep: Sleep = async (ms, signal) => {
    calls.push(ms);
    if (signal.aborted) throw abortError();
    clock.advance(ms);
    await Promise.resolve();
    if (signal.aborted) throw abortError();
  };
  return Object.assign(sleep, { calls });
}

/**
 * `sleep` the test steps by hand: every call waits until `tick()` resolves the oldest one (the
 * clock moves by its `ms`), and rejects with an `AbortError` as soon as its signal aborts.
 */
export interface ManualSleeper extends Sleep {
  /** Every requested duration, in order. */
  readonly calls: number[];
  /** Sleeps waiting right now. */
  pending(): number;
  /** Resolves the oldest waiting sleep and lets the awaiting code run. */
  tick(): Promise<void>;
}

export function manualSleeper(clock: FakeClock): ManualSleeper {
  const calls: number[] = [];
  const waiting: { ms: number; resolve: () => void }[] = [];
  const sleep: Sleep = (ms, signal) =>
    new Promise<void>((resolve, reject) => {
      calls.push(ms);
      if (signal.aborted) {
        reject(abortError());
        return;
      }
      const entry = {
        ms,
        resolve: () => {
          signal.removeEventListener('abort', onAbort);
          clock.advance(ms);
          resolve();
        },
      };
      const onAbort = () => {
        const index = waiting.indexOf(entry);
        if (index >= 0) waiting.splice(index, 1);
        reject(abortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      waiting.push(entry);
    });
  return Object.assign(sleep, {
    calls,
    pending: () => waiting.length,
    async tick() {
      waiting.shift()?.resolve();
      await flush();
    },
  });
}

/** Lets every promise continuation that is ready run (a few turns of the microtask queue). */
export async function flush(turns = 20): Promise<void> {
  for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
}

/** Ids `p1`, `p2`, ... so a test can name the permit it means. */
export function sequentialIds(prefix = 'p'): () => string {
  let n = 0;
  return () => `${prefix}${(n += 1)}`;
}

export interface CountingPermits extends HostPermits {
  /** Permits handed out. */
  readonly acquired: string[];
  /** Handles whose `release()` was called at least once. */
  readonly released: string[];
  readonly parked: { host: string; until: Date }[];
  outstanding(): number;
}

/** Wraps a `HostPermits` and counts what it handed out and what came back. */
export function countingPermits(inner: HostPermits): CountingPermits {
  const acquired: string[] = [];
  const released: string[] = [];
  const parked: { host: string; until: Date }[] = [];
  return {
    acquired,
    released,
    parked,
    outstanding: () => acquired.length - released.length,
    async acquire(host, signal): Promise<PermitHandle> {
      const handle = await inner.acquire(host, signal);
      const id = `${host}#${acquired.length + 1}`;
      acquired.push(id);
      let counted = false;
      return {
        async release() {
          if (!counted) {
            counted = true;
            released.push(id);
          }
          await handle.release();
        },
      };
    },
    async park(host, until) {
      parked.push({ host, until });
      await inner.park(host, until);
    },
  };
}

/**
 * `deps.timeoutSignal` for a test: every call returns a fresh controllable signal. `autoFire`
 * names the attempts (1-based) whose timeout has already fired when the request starts.
 */
export function timeoutControl(autoFire: readonly number[] = []) {
  const requested: number[] = [];
  const controllers: AbortController[] = [];
  return {
    requested,
    controllers,
    timeoutSignal(ms: number): AbortSignal {
      requested.push(ms);
      const controller = new AbortController();
      controllers.push(controller);
      if (autoFire.includes(requested.length)) controller.abort(new DOMException('The operation timed out', 'TimeoutError'));
      return controller.signal;
    },
    /** Fires the timeout of attempt `n` (1-based) now. */
    fire(n: number): void {
      controllers[n - 1].abort(new DOMException('The operation timed out', 'TimeoutError'));
    },
  };
}
