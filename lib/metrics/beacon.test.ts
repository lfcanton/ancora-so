import { describe, expect, test, vi } from 'vitest';
import {
  AlwaysAllowRateLimiter,
  BEACON_RATE_LIMIT_PER_MINUTE,
  InMemoryBeaconSink,
  MAX_ALERT_KEYS_PER_DAY,
  NoopBeaconSink,
  beaconAlertKey,
  beaconCountsEvents,
  beaconUtcDay,
  beaconViewKey,
  createDefaultBeaconSink,
  dispatchBeacon,
  getBeaconSink,
  resetBeaconSink,
  setBeaconSink,
  type BeaconAlertInput,
  type BeaconSink,
  type BeaconViewInput,
  type RateLimiter,
} from './beacon';

function alertHash(index: number): string {
  return index.toString(16).padStart(16, '0');
}

describe('beacon sink (W6, no identifiers)', () => {
  test('in-memory sink counts views per (day, region) key', () => {
    const sink = new InMemoryBeaconSink();
    sink.recordView({ day: '2026-12-20', region: 'Europe' });
    sink.recordView({ day: '2026-12-20', region: 'Europe' });
    sink.recordView({ day: '2026-12-20', region: 'all' });
    sink.recordView({ day: '2026-12-21', region: 'Europe' });
    expect(beaconViewKey('2026-12-20', 'Europe')).toBe(
      'view:2026-12-20:Europe',
    );
    expect(sink.viewCount('2026-12-20', 'Europe')).toBe(2);
    expect(sink.viewCount('2026-12-20', 'all')).toBe(1);
    expect(sink.viewCount('2026-12-21', 'Europe')).toBe(1);
    expect(sink.viewCount('2026-12-21', 'all')).toBe(0);
    expect(sink.size).toBe(3);
  });

  test('in-memory sink counts alerts per (day, filter-hash) key', () => {
    const sink = new InMemoryBeaconSink();
    const h = '0123456789abcdef';
    sink.recordAlert({ day: '2026-12-20', filterHash: h });
    sink.recordAlert({ day: '2026-12-20', filterHash: h });
    sink.recordAlert({ day: '2026-12-21', filterHash: h });
    expect(beaconAlertKey('2026-12-20', h)).toBe(
      'alert:2026-12-20:0123456789abcdef',
    );
    expect(sink.alertCount('2026-12-20', h)).toBe(2);
    expect(sink.alertCount('2026-12-21', h)).toBe(1);
    expect(sink.alertDistinctKeys('2026-12-20')).toBe(1);
    expect(sink.size).toBe(2);
  });

  test('caps alert hashes at 1,000 distinct keys per day, not globally', () => {
    expect(MAX_ALERT_KEYS_PER_DAY).toBe(1000);
    const sink = new InMemoryBeaconSink();
    for (let index = 0; index < MAX_ALERT_KEYS_PER_DAY; index += 1) {
      sink.recordAlert({ day: '2026-12-20', filterHash: alertHash(index) });
    }
    expect(sink.alertDistinctKeys('2026-12-20')).toBe(1000);
    expect(sink.alertCount('2026-12-20', alertHash(0))).toBe(1);

    // A 1001st distinct hash that day is dropped.
    const overflow = alertHash(1000);
    sink.recordAlert({ day: '2026-12-20', filterHash: overflow });
    expect(sink.alertDistinctKeys('2026-12-20')).toBe(1000);
    expect(sink.alertCount('2026-12-20', overflow)).toBe(0);

    // Existing hashes still increment after the cap.
    sink.recordAlert({ day: '2026-12-20', filterHash: alertHash(0) });
    expect(sink.alertCount('2026-12-20', alertHash(0))).toBe(2);

    // The next day has its own cap.
    sink.recordAlert({ day: '2026-12-21', filterHash: overflow });
    expect(sink.alertDistinctKeys('2026-12-21')).toBe(1);
    expect(sink.alertCount('2026-12-21', overflow)).toBe(1);
  });

  test('drops invalid input and extra identifier fields, storing only keys and counts', () => {
    const sink = new InMemoryBeaconSink();
    const viewWithIdentifiers = {
      day: '2026-12-20',
      region: 'Europe',
      ip: '203.0.113.9',
      userAgent: 'Mozilla/5.0 Chrome/131',
      cookie: 'session=secret',
      referrer: 'https://example.test/path',
    } as unknown as BeaconViewInput;
    sink.recordView(viewWithIdentifiers);
    sink.recordView({ day: 'not-a-day', region: 'Europe' });
    sink.recordView({ day: '2026-12-20', region: 'Mars' as never });
    sink.recordView({ day: '2026-12-20', region: 'europe' as never });

    const alertWithIdentifiers = {
      day: '2026-12-20',
      filterHash: '0123456789abcdef',
      ip: '203.0.113.9',
    } as unknown as BeaconAlertInput;
    sink.recordAlert(alertWithIdentifiers);
    sink.recordAlert({ day: 'not-a-day', filterHash: '0123456789abcdef' });
    sink.recordAlert({ day: '2026-12-20', filterHash: '0123456789ABCDEF' });
    sink.recordAlert({ day: '2026-12-20', filterHash: '0123456789abcde' });
    sink.recordAlert({ day: '2026-12-20', filterHash: '0123456789abcdef0' });
    sink.recordAlert({ day: '2026-12-20', filterHash: 'zzzzzzzzzzzzzzzz' });
    sink.recordAlert({ day: '2026-12-20', filterHash: '' });

    const entries = sink.entries();
    expect(entries.views).toEqual([
      { day: '2026-12-20', region: 'Europe', count: 1 },
    ]);
    expect(entries.alerts).toEqual([
      {
        day: '2026-12-20',
        filterHash: '0123456789abcdef',
        count: 1,
      },
    ]);
    expect(Object.keys(entries.views[0]).sort()).toEqual([
      'count',
      'day',
      'region',
    ]);
    expect(Object.keys(entries.alerts[0]).sort()).toEqual([
      'count',
      'day',
      'filterHash',
    ]);
    const serialised = JSON.stringify(entries);
    for (const identifier of [
      '203.0.113.9',
      'Chrome',
      'session=secret',
      'example.test',
    ]) {
      expect(serialised).not.toContain(identifier);
    }
  });

  test('no-op default for production and in-memory default for dev/tests', () => {
    expect(createDefaultBeaconSink('production')).toBeInstanceOf(
      NoopBeaconSink,
    );
    expect(createDefaultBeaconSink('development')).toBeInstanceOf(
      InMemoryBeaconSink,
    );
    expect(createDefaultBeaconSink('test')).toBeInstanceOf(
      InMemoryBeaconSink,
    );
    const noop = new NoopBeaconSink();
    expect(() => noop.recordView()).not.toThrow();
    expect(() => noop.recordAlert()).not.toThrow();
  });

  test('active sink swap point replaces and resets the sink', () => {
    const previous = getBeaconSink();
    try {
      const custom = new InMemoryBeaconSink();
      setBeaconSink(custom);
      expect(getBeaconSink()).toBe(custom);
      resetBeaconSink();
      expect(getBeaconSink()).not.toBe(custom);
    } finally {
      setBeaconSink(previous);
    }
  });

  test('beaconCountsEvents is false for the no-op production sink and true for a real store', () => {
    const previous = getBeaconSink();
    try {
      setBeaconSink(new NoopBeaconSink());
      expect(beaconCountsEvents()).toBe(false);
      setBeaconSink(createDefaultBeaconSink('production'));
      expect(beaconCountsEvents()).toBe(false);
      setBeaconSink(new InMemoryBeaconSink());
      expect(beaconCountsEvents()).toBe(true);
      setBeaconSink(createDefaultBeaconSink('development'));
      expect(beaconCountsEvents()).toBe(true);
    } finally {
      setBeaconSink(previous);
    }
  });

  test('dispatchBeacon swallows sync throws and rejected promises', async () => {
    const syncFail: BeaconSink = {
      recordView: vi.fn(() => {
        throw new Error('sink down');
      }),
      recordAlert: vi.fn(() => {
        throw new Error('sink down');
      }),
    };
    const asyncFail: BeaconSink = {
      recordView: vi.fn(() => Promise.reject(new Error('redis down'))),
      recordAlert: vi.fn(() => Promise.reject(new Error('redis down'))),
    };
    expect(() =>
      dispatchBeacon(syncFail, {
        k: 'view',
        day: '2026-12-20',
        region: 'Europe',
      }),
    ).not.toThrow();
    expect(() =>
      dispatchBeacon(syncFail, {
        k: 'alert',
        day: '2026-12-20',
        filterHash: '0123456789abcdef',
      }),
    ).not.toThrow();
    expect(() =>
      dispatchBeacon(asyncFail, {
        k: 'view',
        day: '2026-12-20',
        region: 'Europe',
      }),
    ).not.toThrow();
    expect(() =>
      dispatchBeacon(asyncFail, {
        k: 'alert',
        day: '2026-12-20',
        filterHash: '0123456789abcdef',
      }),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(syncFail.recordView).toHaveBeenCalledTimes(1);
    expect(syncFail.recordAlert).toHaveBeenCalledTimes(1);
    expect(asyncFail.recordView).toHaveBeenCalledTimes(1);
    expect(asyncFail.recordAlert).toHaveBeenCalledTimes(1);
  });

  test('UTC day helper and always-allow rate limiter seam', () => {
    expect(beaconUtcDay(new Date('2026-12-21T00:30:00+02:00'))).toBe(
      '2026-12-20',
    );
    expect(beaconUtcDay(new Date('invalid'))).toBeNull();
    expect(BEACON_RATE_LIMIT_PER_MINUTE).toBe(60);
    const limiter: RateLimiter = new AlwaysAllowRateLimiter();
    expect(limiter.allow({ ipHash: 'salted-hash', nowMs: 0 })).toBe(true);
  });
});
