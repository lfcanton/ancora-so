/**
 * The shared per-host limiter (architecture §4.4 and §4.7, contracts C2): `HostPermits` on top
 * of a `PermitStore`. At most `policy.maxPermitsPerHost` live permits per host across every
 * shard and run that shares the store.
 *
 * - `acquire` tries the store; when the host is full it waits (injected `sleep`, a poll step with
 *   injected jitter, never a busy loop) until a slot frees. A parked host rejects at once with
 *   `HostParkedError`; an aborted signal rejects with an `AbortError`, leaving no row.
 * - `acquire(host, signal, { minGapMs })` (row D7c, `Crawl-delay`): the permit it takes also
 *   reserves the host for `minGapMs`, and a LIVE gap (its own or another shard's) makes the call
 *   wait until the gap ends: one sleep of the time left, stretched by the injected jitter (only
 *   longer, so the spacing is never less than asked), then it asks again. It takes nothing while
 *   it waits, and an abort during the wait leaves nothing behind. THE SLEEP IS BOUNDED (D7c-6): at
 *   most `crawlDelayMaxSeconds` (plus jitter, and never past `MAX_SLEEP_MS`, Node's timer limit) however far away the gap row says the end is, so a
 *   clock set back cannot park a worker for hours; it wakes, asks again and gets the new answer.
 * - The store reads the clock after it holds the host lock (D7c-1): the limiter hands it `now`
 *   as a function, never a sampled instant. `ignoreGap` (the robots.txt request) skips a live gap
 *   and sets none (D7c-2).
 * - A permit TTL frees the permits of a crashed process.
 * - `park` writes the park row AND releases this process's in-flight permits for the host
 *   (C2: "in-flight permits are released"); a later `release()` of such a handle is a no-op.
 *
 * Nothing here reads a clock or randomness: `now`, `sleep`, `newRequestId` and `jitter` are
 * injected (`realTimers.ts` builds the production ones).
 */
import type { HostPermits, PermitHandle } from '../core/adapter.ts';
import { abortError, HostParkedError } from './errors.ts';
import { crawlCapMs, jittered, MAX_SLEEP_MS, type EtiquettePolicy } from './policy.ts';
import { gapMsOf, type PermitStore } from './permitStore.ts';

/** Resolves after `ms`; rejects with an `AbortError` as soon as `signal` aborts. */
export type Sleep = (ms: number, signal: AbortSignal) => Promise<void>;

export interface LimiterDeps {
  readonly store: PermitStore;
  readonly now: () => Date;
  readonly sleep: Sleep;
  /** A fresh id per permit (a UUID in production). Never the park id. */
  readonly newRequestId: () => string;
  readonly policy: EtiquettePolicy;
  /** A draw in [0, 1] for the poll jitter; default 0 (no jitter). */
  readonly jitter?: () => number;
  /** A failed release is not fatal (the TTL frees the slot); tell whoever wants to know. */
  readonly onReleaseError?: (host: string, error: unknown) => void;
}

interface Held {
  released: boolean;
}

export function createHostPermits(deps: LimiterDeps): HostPermits {
  const { store, now, sleep, newRequestId, policy } = deps;
  const draw = deps.jitter ?? (() => 0);
  /** The longest one gap wait: the cap on a gap (with the cap off, one poll step). */
  const maxGapMs = crawlCapMs(policy);
  const longestGapSleepMs = maxGapMs > 0 ? maxGapMs : policy.permitPollMs;
  /** This process's live permits: host -> request id -> handle state. */
  const inflight = new Map<string, Map<string, Held>>();

  async function releaseRow(host: string, requestId: string): Promise<void> {
    try {
      await store.release(host, requestId);
    } catch (error) {
      deps.onReleaseError?.(host, error);
    }
  }

  function track(host: string, requestId: string): PermitHandle {
    const held: Held = { released: false };
    let own = inflight.get(host);
    if (!own) inflight.set(host, (own = new Map()));
    own.set(requestId, held);
    return {
      async release() {
        if (held.released) return;
        held.released = true;
        inflight.get(host)?.delete(requestId);
        await releaseRow(host, requestId);
      },
    };
  }

  return {
    async acquire(host, signal, options) {
      const requestId = newRequestId();
      const minGapMs = gapMsOf(options?.minGapMs) ?? undefined;
      for (;;) {
        if (signal.aborted) throw abortError();
        const result = await store.tryAcquire({
          host,
          requestId,
          now,
          ttlMs: policy.permitTtlMs,
          maxPermits: policy.maxPermitsPerHost,
          ...(minGapMs === undefined ? {} : { minGapMs, maxGapMs }),
          ...(options?.ignoreGap === true ? { ignoreGap: true } : {}),
        });
        // An abort that landed while the store answered wins over "parked" (backlog 173).
        if (signal.aborted) {
          if (result.kind === 'acquired') await releaseRow(host, requestId);
          throw abortError();
        }
        if (result.kind === 'parked') throw new HostParkedError(host, result.until);
        if (result.kind === 'acquired') return track(host, requestId);
        // A live gap: wait for what is left of it (at least 1 ms, so the loop never spins; at most the cap, so a
        // clock correction cannot stretch the wait); a full host: one poll step.
        const waitMs = result.kind === 'gap' ? Math.min(Math.max(1, result.until.getTime() - now().getTime()), longestGapSleepMs) : policy.permitPollMs;
        try {
          await sleep(Math.min(jittered(waitMs, draw(), policy), MAX_SLEEP_MS), signal);
        } catch (error) {
          if (signal.aborted) throw abortError();
          throw error;
        }
      }
    },

    async park(host, until) {
      if (!Number.isFinite(until.getTime())) throw new RangeError('park: until must be a valid Date');
      await store.park(host, until, now());
      const own = inflight.get(host);
      if (!own) return;
      const mine = [...own.entries()];
      own.clear();
      await Promise.all(
        mine.map(async ([requestId, held]) => {
          held.released = true;
          await releaseRow(host, requestId);
        }),
      );
    },
  };
}
