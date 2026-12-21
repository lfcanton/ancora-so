import { beforeEach, describe, expect, test } from 'vitest';
import {
  InMemoryRecheckSink,
  MAX_RECHECK_ENTRIES,
  RECHECK_MERGE_WINDOW_MS,
  UnavailableRecheckSink,
  createDefaultRecheckSink,
  getRecheckSink,
  recheckSinkIsAvailable,
  resetRecheckSink,
  setRecheckSink,
  type RecheckInput,
} from './recheck';

const DAY = '2026-12-20';
const HASH_A = '0123456789abcdef';
const HASH_B = 'fedcba9876543210';
const NOON = Date.parse('2026-12-20T12:00:00.000Z');

function clock(start = NOON) {
  let current = start;
  return {
    now: () => current,
    set: (ms: number) => {
      current = ms;
    },
    advance: (ms: number) => {
      current += ms;
    },
  };
}

let activeBefore: ReturnType<typeof getRecheckSink>;

beforeEach(() => {
  resetRecheckSink();
  activeBefore = getRecheckSink();
});

describe('recheck sink (W7, AC-D4)', () => {
  test('creates a request and merges duplicates within one hour, not after', () => {
    const time = clock();
    const sink = new InMemoryRecheckSink({ now: time.now });
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A }),
    ).toBe('created');
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A }),
    ).toBe('merged');
    time.advance(RECHECK_MERGE_WINDOW_MS - 1);
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A }),
    ).toBe('merged');
    expect(sink.size).toBe(1);

    // Different posting is its own request.
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p2', ipHash: HASH_A }),
    ).toBe('created');

    // At exactly one hour the duplicate is no longer merged.
    time.advance(1);
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A }),
    ).toBe('created');
    expect(sink.size).toBe(3);

    // Merged duplicates never consume the daily limit.
    const fakeLimiter = {
      calls: 0,
      allow: () => {
        fakeLimiter.calls += 1;
        return true;
      },
    };
    const sink2 = new InMemoryRecheckSink({
      now: () => NOON,
      limiter: fakeLimiter,
    });
    sink2.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A });
    sink2.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A });
    expect(fakeLimiter.calls).toBe(1);
  });

  test('limits to 10 created requests per IP hash per day; other IPs and days are independent', () => {
    const sink = new InMemoryRecheckSink({ now: () => NOON });
    for (let index = 0; index < 10; index += 1) {
      expect(
        sink.recordRecheck({
          day: DAY,
          posting: `p${index + 1}`,
          ipHash: HASH_A,
        }),
        `${index}`,
      ).toBe('created');
    }
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p11', ipHash: HASH_A }),
    ).toBe('limited');
    expect(sink.size).toBe(10);
    // Merged duplicate still answers merged even at the limit.
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A }),
    ).toBe('merged');
    // Another IP hash has its own budget.
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p11', ipHash: HASH_B }),
    ).toBe('created');
  });

  test('drops IP hashes after 7 days while keeping the request entries', () => {
    const time = clock();
    const sink = new InMemoryRecheckSink({ now: time.now });
    sink.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A });
    expect(sink.entries()[0].ipHash).toBe(HASH_A);
    time.advance(7 * 24 * 60 * 60 * 1000 - 1);
    sink.recordRecheck({ day: DAY, posting: 'p2', ipHash: HASH_B });
    expect(sink.entries()[0].ipHash).toBe(HASH_A);
    time.advance(1);
    sink.recordRecheck({ day: '2026-12-27', posting: 'p3', ipHash: HASH_A });
    expect(sink.entries()[0].ipHash).toBeNull();
    expect(sink.entries()[0].posting).toBe('p1');
    const serialised = JSON.stringify(sink.entries());
    expect(serialised).not.toContain('203.0.113');
  });

  test('is bounded, ignores extra identifier fields and refuses invalid input', () => {
    const sink = new InMemoryRecheckSink({ now: () => NOON });
    const withIdentifiers = {
      day: DAY,
      posting: 'p1',
      ipHash: HASH_A,
      ip: '203.0.113.9',
      userAgent: 'Mozilla/5.0 Chrome/131',
      cookie: 'session=secret',
    } as unknown as RecheckInput;
    sink.recordRecheck(withIdentifiers);
    const entry = sink.entries()[0];
    expect(Object.keys(entry).sort()).toEqual([
      'day',
      'ipHash',
      'posting',
      'recordedAtMs',
    ]);
    const serialised = JSON.stringify(entry);
    for (const secret of ['203.0.113.9', 'Chrome', 'session=secret']) {
      expect(serialised).not.toContain(secret);
    }

    expect(
      sink.recordRecheck({ day: 'not-a-day', posting: 'p2', ipHash: HASH_A }),
    ).toBe('limited');
    expect(
      sink.recordRecheck({ day: DAY, posting: '', ipHash: HASH_A }),
    ).toBe('limited');
    expect(
      sink.recordRecheck({ day: DAY, posting: 'p2', ipHash: 'raw-ip' }),
    ).toBe('limited');
    expect(sink.size).toBe(1);

    const bounded = new InMemoryRecheckSink({
      now: () => NOON,
      limiter: { allow: () => true },
    });
    for (let index = 0; index < MAX_RECHECK_ENTRIES + 5; index += 1) {
      bounded.recordRecheck({
        day: DAY,
        posting: `job-${index}`,
        ipHash: HASH_A,
      });
    }
    expect(bounded.size).toBe(MAX_RECHECK_ENTRIES);
    expect(bounded.entries().some((item) => item.posting === 'job-0')).toBe(
      false,
    );
  });

  test('production default stores nothing and is not available; dev/test uses the in-memory sink', () => {
    const production = createDefaultRecheckSink('production');
    expect(production).toBeInstanceOf(UnavailableRecheckSink);
    expect(recheckSinkIsAvailable(production)).toBe(false);
    expect(
      production.recordRecheck({ day: DAY, posting: 'p1', ipHash: HASH_A }),
    ).toBe('limited');
    expect(createDefaultRecheckSink('development')).toBeInstanceOf(
      InMemoryRecheckSink,
    );
    expect(createDefaultRecheckSink('test')).toBeInstanceOf(
      InMemoryRecheckSink,
    );
    expect(recheckSinkIsAvailable(createDefaultRecheckSink('test'))).toBe(true);
  });

  test('active sink swap point replaces and resets the sink', () => {
    const custom = new InMemoryRecheckSink({ now: () => NOON });
    setRecheckSink(custom);
    expect(getRecheckSink()).toBe(custom);
    resetRecheckSink();
    expect(getRecheckSink()).not.toBe(custom);
    setRecheckSink(activeBefore);
  });
});
