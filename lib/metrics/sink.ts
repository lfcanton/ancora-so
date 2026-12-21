/**
 * Anonymous click counter port with no identifiers (W5, AC-M1, architecture §6).
 *
 * A click is keyed only by (UTC day, posting id). No IP, user agent, cookie or
 * other identifier can enter this module: the port's input has exactly two
 * string fields and nothing else is stored or logged.
 *
 * Redis does not exist yet (S1). Today the default is an in-memory sink in dev
 * and tests and a no-op in production; S1 swaps the implementation in
 * `createDefaultClickSink` and adds the rate limit per salted IP hash (60 a
 * minute) before dispatch. That limiter is deliberately not built here: it
 * needs Redis and a rotating salt, neither of which exists before S1.
 */

import {
  getOrRegisterSeamClickSink,
  isE2eEnabled,
  type SeamEnv,
} from '../e2e/seam';

export interface ClickInput {
  /** UTC calendar day, `YYYY-MM-DD`. */
  day: string;
  /** Stable member/posting id from the snapshot. */
  posting: string;
}

export interface ClickSink {
  recordClick(input: ClickInput): void | Promise<void>;
}

/** At most 1,000 distinct (day, posting) keys; further new keys are dropped. */
export const MAX_CLICK_KEYS = 1000;

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Key shape from architecture §6: `click:{day}:{posting}`. */
export function clickKey(day: string, posting: string): string {
  return `click:${day}:${posting}`;
}

function isValidClickInput(input: ClickInput | null | undefined): input is ClickInput {
  if (!input || typeof input !== 'object') return false;
  const { day, posting } = input;
  return (
    typeof day === 'string' &&
    DAY_PATTERN.test(day) &&
    typeof posting === 'string' &&
    posting.length > 0
  );
}

export interface ClickEntry {
  day: string;
  posting: string;
  count: number;
}

/**
 * Bounded in-memory sink for dev and tests. Stores only the (day, posting)
 * key and its count; it is never the production sink before S1.
 */
export class InMemoryClickSink implements ClickSink {
  private readonly counts = new Map<string, number>();

  recordClick(input: ClickInput): void {
    if (!isValidClickInput(input)) return;
    const key = clickKey(input.day, input.posting);
    const current = this.counts.get(key);
    if (current === undefined) {
      if (this.counts.size >= MAX_CLICK_KEYS) return;
      this.counts.set(key, 1);
      return;
    }
    this.counts.set(key, current + 1);
  }

  count(day: string, posting: string): number {
    return this.counts.get(clickKey(day, posting)) ?? 0;
  }

  get size(): number {
    return this.counts.size;
  }

  /** Read-only view for tests and dev introspection; never contains identifiers. */
  entries(): ClickEntry[] {
    return [...this.counts.entries()].map(([key, count]) => {
      const rest = key.slice('click:'.length);
      const split = rest.indexOf(':');
      return {
        day: rest.slice(0, split),
        posting: rest.slice(split + 1),
        count,
      };
    });
  }

  clear(): void {
    this.counts.clear();
  }
}

/** No-op sink for production until S1 connects Redis. */
export class NoopClickSink implements ClickSink {
  recordClick(): void {}
}

/**
 * Single swap point for the active sink implementation (mirrors
 * `lib/data/source.ts`). S1 replaces the production branch with Redis.
 */
export function createDefaultClickSink(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  env: SeamEnv = process.env,
): ClickSink {
  if (isE2eEnabled(env)) {
    return getOrRegisterSeamClickSink(() => new InMemoryClickSink());
  }
  return nodeEnv === 'production' ? new NoopClickSink() : new InMemoryClickSink();
}

let activeClickSink: ClickSink = createDefaultClickSink();

/** The sink the route writes to. */
export function getClickSink(): ClickSink {
  return activeClickSink;
}

/** Test/S1 seam: replace the active sink. */
export function setClickSink(sink: ClickSink): void {
  activeClickSink = sink;
}

/** Restore the environment default (tests). */
export function resetClickSink(): void {
  activeClickSink = createDefaultClickSink();
}

/**
 * Fire and forget: a synchronous throw or a rejected promise from the sink is
 * swallowed so the redirect is never delayed or blocked (the redirect is the
 * product). Nothing is logged because there is nothing identifying to log.
 */
export function dispatchClick(sink: ClickSink, input: ClickInput): void {
  try {
    const outcome = sink.recordClick(input);
    if (outcome !== undefined) {
      void Promise.resolve(outcome).catch(() => undefined);
    }
  } catch {
    // Ignore: a failing counter must not affect the response.
  }
}
