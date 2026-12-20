import { describe, expect, test, vi } from 'vitest';
import {
  InMemoryClickSink,
  MAX_CLICK_KEYS,
  NoopClickSink,
  clickKey,
  createDefaultClickSink,
  dispatchClick,
  getClickSink,
  resetClickSink,
  setClickSink,
  type ClickInput,
  type ClickSink,
} from './sink';

describe('click sink (W5, no identifiers)', () => {
  test('in-memory sink counts per (day, posting) key', () => {
    const sink = new InMemoryClickSink();
    sink.recordClick({ day: '2026-12-20', posting: 'p1' });
    sink.recordClick({ day: '2026-12-20', posting: 'p1' });
    sink.recordClick({ day: '2026-12-20', posting: 'p22' });
    sink.recordClick({ day: '2026-12-21', posting: 'p1' });
    expect(clickKey('2026-12-20', 'p1')).toBe('click:2026-12-20:p1');
    expect(sink.count('2026-12-20', 'p1')).toBe(2);
    expect(sink.count('2026-12-20', 'p22')).toBe(1);
    expect(sink.count('2026-12-21', 'p1')).toBe(1);
    expect(sink.count('2026-12-21', 'p22')).toBe(0);
    expect(sink.size).toBe(3);
  });

  test('is bounded at 1,000 distinct keys and drops further new keys', () => {
    expect(MAX_CLICK_KEYS).toBe(1000);
    const sink = new InMemoryClickSink();
    for (let index = 0; index < MAX_CLICK_KEYS; index += 1) {
      sink.recordClick({ day: '2026-12-20', posting: `p${index}` });
    }
    expect(sink.size).toBe(1000);
    sink.recordClick({ day: '2026-12-20', posting: 'overflow' });
    expect(sink.size).toBe(1000);
    expect(sink.count('2026-12-20', 'overflow')).toBe(0);
    // Existing keys still increment after the cap is reached.
    sink.recordClick({ day: '2026-12-20', posting: 'p0' });
    expect(sink.count('2026-12-20', 'p0')).toBe(2);
  });

  test('stores only day, posting and count; extra fields and bad input are ignored', () => {
    const sink = new InMemoryClickSink();
    const withIdentifiers = {
      day: '2026-12-20',
      posting: 'p1',
      ip: '203.0.113.9',
      userAgent: 'Mozilla/5.0 Chrome/131',
      cookie: 'session=secret',
    } as unknown as ClickInput;
    sink.recordClick(withIdentifiers);
    sink.recordClick({ day: 'not-a-day', posting: 'p1' });
    sink.recordClick({ day: '2026-12-20', posting: '' });
    const entries = sink.entries();
    expect(entries).toEqual([
      { day: '2026-12-20', posting: 'p1', count: 1 },
    ]);
    expect(Object.keys(entries[0]).sort()).toEqual(['count', 'day', 'posting']);
    const serialised = JSON.stringify(entries);
    for (const identifier of ['203.0.113.9', 'Chrome', 'session=secret']) {
      expect(serialised).not.toContain(identifier);
    }
  });

  test('no-op default for production and in-memory default for dev/tests', () => {
    expect(createDefaultClickSink('production')).toBeInstanceOf(NoopClickSink);
    expect(createDefaultClickSink('development')).toBeInstanceOf(
      InMemoryClickSink,
    );
    expect(createDefaultClickSink('test')).toBeInstanceOf(InMemoryClickSink);
    const noop = new NoopClickSink();
    expect(() => noop.recordClick()).not.toThrow();
  });

  test('active sink swap point replaces and resets the sink', () => {
    const previous = getClickSink();
    try {
      const custom = new InMemoryClickSink();
      setClickSink(custom);
      expect(getClickSink()).toBe(custom);
      resetClickSink();
      expect(getClickSink()).not.toBe(custom);
    } finally {
      setClickSink(previous);
    }
  });

  test('dispatchClick swallows sync throws and rejected promises', async () => {
    const syncFail: ClickSink = {
      recordClick: vi.fn(() => {
        throw new Error('sink down');
      }),
    };
    const asyncFail: ClickSink = {
      recordClick: vi.fn(() => Promise.reject(new Error('redis down'))),
    };
    expect(() =>
      dispatchClick(syncFail, { day: '2026-12-20', posting: 'p1' }),
    ).not.toThrow();
    expect(() =>
      dispatchClick(asyncFail, { day: '2026-12-20', posting: 'p1' }),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(syncFail.recordClick).toHaveBeenCalledTimes(1);
    expect(asyncFail.recordClick).toHaveBeenCalledTimes(1);
  });
});
