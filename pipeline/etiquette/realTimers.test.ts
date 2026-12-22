import { afterEach, describe, expect, test, vi } from 'vitest';
import { PARK_ID } from './permitStore.ts';
import { realTimers } from './realTimers.ts';

// Vitest's fake timers: the production `sleep` is exercised without waiting for anything.
afterEach(() => {
  vi.useRealTimers();
});

describe('the production timers', () => {
  test('sleep resolves when its time is up, and leaves no timer or listener behind', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const done = vi.fn();
    const sleeping = realTimers.sleep(1_000, controller.signal).then(done);
    vi.advanceTimersByTime(999);
    await Promise.resolve();
    expect(done).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await sleeping;
    expect(done).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
    controller.abort(); // a late abort must not do anything
  });

  test('sleep rejects with an AbortError as soon as the signal aborts, and clears its timer', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const sleeping = realTimers.sleep(60_000, controller.signal);
    expect(vi.getTimerCount()).toBe(1);
    controller.abort();
    await expect(sleeping).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
  });

  test('sleep on an already aborted signal rejects without starting a timer', async () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    controller.abort();
    await expect(realTimers.sleep(1_000, controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(vi.getTimerCount()).toBe(0);
  });

  test('timeoutSignal is a live signal that has not fired yet (the firing itself is Node\'s AbortSignal.timeout, not faked here)', () => {
    const signal = realTimers.timeoutSignal(60_000);
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal.aborted).toBe(false);
  });

  test('request ids are distinct and never the park id; the jitter draw is in [0, 1)', () => {
    const ids = new Set(Array.from({ length: 200 }, () => realTimers.newRequestId()));
    expect(ids.size).toBe(200);
    expect(ids.has(PARK_ID)).toBe(false);
    for (let n = 0; n < 200; n += 1) {
      const draw = realTimers.jitter();
      expect(draw).toBeGreaterThanOrEqual(0);
      expect(draw).toBeLessThan(1);
    }
  });
});
