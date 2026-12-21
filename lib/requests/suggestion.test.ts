import { describe, expect, test } from 'vitest';
import {
  InMemorySuggestionSink,
  MAX_SUGGESTION_ENTRIES,
  UnavailableSuggestionSink,
  createDefaultSuggestionSink,
  getSuggestionSink,
  resetSuggestionSink,
  setSuggestionSink,
  suggestionSinkIsAvailable,
  type SuggestionInput,
} from './suggestion';

const DAY = '2026-12-20';
const HASH_A = '0123456789abcdef';
const HASH_B = 'fedcba9876543210';
const NOON = Date.parse('2026-12-20T12:00:00.000Z');
const URL_A = 'https://jobs.example.com/careers';

function input(overrides: Partial<SuggestionInput> = {}): SuggestionInput {
  return {
    day: DAY,
    name: 'Example Co',
    careersUrl: URL_A,
    note: '',
    ipHash: HASH_A,
    ...overrides,
  };
}

describe('suggestion sink (W7, AC-C2)', () => {
  test('stores new suggestions with status new and normalised values', () => {
    const sink = new InMemorySuggestionSink({ now: () => NOON });
    expect(
      sink.recordSuggestion(
        input({
          name: '  Example\u0000 Co  ',
          careersUrl: 'HTTPS://Jobs.Example.com:443/careers',
          note: '  They hire designers.\n  ',
        }),
      ),
    ).toBe('created');
    const entries = sink.entries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      day: DAY,
      name: 'Example Co',
      careersUrl: URL_A,
      note: 'They hire designers.',
      ipHash: HASH_A,
      status: 'new',
    });
    expect(Object.keys(entries[0]).sort()).toEqual([
      'careersUrl',
      'day',
      'ipHash',
      'name',
      'note',
      'recordedAtMs',
      'status',
    ]);
  });

  test('returns duplicate for an already stored careers URL without consuming the limit', () => {
    let calls = 0;
    const sink = new InMemorySuggestionSink({
      now: () => NOON,
      limiter: {
        allow: () => {
          calls += 1;
          return calls <= 1;
        },
      },
    });
    expect(sink.recordSuggestion(input())).toBe('created');
    expect(
      sink.recordSuggestion(
        input({ name: 'Another Name', careersUrl: URL_A, ipHash: HASH_B }),
      ),
    ).toBe('duplicate');
    expect(sink.size).toBe(1);
    expect(calls).toBe(1);
  });

  test('limits to 5 created suggestions per IP hash per day', () => {
    const sink = new InMemorySuggestionSink({ now: () => NOON });
    for (let index = 0; index < 5; index += 1) {
      expect(
        sink.recordSuggestion(
          input({
            name: `Company ${index}`,
            careersUrl: `https://jobs.example${index}.com/careers`,
          }),
        ),
        `${index}`,
      ).toBe('created');
    }
    expect(
      sink.recordSuggestion(
        input({ name: 'Sixth', careersUrl: 'https://sixth.example.com/jobs' }),
      ),
    ).toBe('limited');
    expect(sink.size).toBe(5);
    // Another IP hash still has its own budget.
    expect(
      sink.recordSuggestion(
        input({
          name: 'Sixth',
          careersUrl: 'https://sixth.example.com/jobs',
          ipHash: HASH_B,
        }),
      ),
    ).toBe('created');
  });

  test('drops IP hashes after 7 days while keeping the suggestion', () => {
    let now = NOON;
    const sink = new InMemorySuggestionSink({ now: () => now });
    sink.recordSuggestion(input());
    now += 7 * 24 * 60 * 60 * 1000 - 1;
    sink.recordSuggestion(
      input({
        name: 'Other',
        careersUrl: 'https://other.example.com/careers',
        ipHash: HASH_B,
      }),
    );
    expect(sink.entries()[0].ipHash).toBe(HASH_A);
    now += 1;
    sink.recordSuggestion(
      input({
        name: 'Third',
        careersUrl: 'https://third.example.com/careers',
        ipHash: HASH_B,
      }),
    );
    expect(sink.entries()[0].ipHash).toBeNull();
    expect(sink.entries()[0].name).toBe('Example Co');
    expect(sink.entries()[0].status).toBe('new');
  });

  test('is bounded, ignores extra identifier fields and refuses invalid input', () => {
    const sink = new InMemorySuggestionSink({ now: () => NOON });
    const withIdentifiers = {
      ...input(),
      ip: '203.0.113.9',
      userAgent: 'Mozilla/5.0 Chrome/131',
      cookie: 'session=secret',
    } as unknown as SuggestionInput;
    sink.recordSuggestion(withIdentifiers);
    const serialised = JSON.stringify(sink.entries());
    for (const secret of ['203.0.113.9', 'Chrome', 'session=secret']) {
      expect(serialised).not.toContain(secret);
    }

    expect(sink.recordSuggestion(input({ name: 'A' }))).toBe('limited');
    expect(sink.recordSuggestion(input({ name: 'x'.repeat(121) }))).toBe(
      'limited',
    );
    expect(
      sink.recordSuggestion(input({ careersUrl: 'http://jobs.example.com' })),
    ).toBe('limited');
    expect(
      sink.recordSuggestion(
        input({ careersUrl: 'https://user:pass@jobs.example.com' }),
      ),
    ).toBe('limited');
    expect(sink.recordSuggestion(input({ note: 'x'.repeat(501) }))).toBe(
      'limited',
    );
    expect(sink.recordSuggestion(input({ ipHash: 'raw-ip' }))).toBe('limited');
    expect(sink.size).toBe(1);

    const bounded = new InMemorySuggestionSink({
      now: () => NOON,
      limiter: { allow: () => true },
    });
    for (let index = 0; index < MAX_SUGGESTION_ENTRIES + 5; index += 1) {
      bounded.recordSuggestion(
        input({
          name: `Company ${index}`,
          careersUrl: `https://jobs.example${index}.com/careers`,
        }),
      );
    }
    expect(bounded.size).toBe(MAX_SUGGESTION_ENTRIES);
  });

  test('production default stores nothing and is not available; dev/test uses the in-memory sink', () => {
    const production = createDefaultSuggestionSink('production');
    expect(production).toBeInstanceOf(UnavailableSuggestionSink);
    expect(suggestionSinkIsAvailable(production)).toBe(false);
    expect(production.recordSuggestion(input())).toBe('limited');
    expect(createDefaultSuggestionSink('development')).toBeInstanceOf(
      InMemorySuggestionSink,
    );
    expect(createDefaultSuggestionSink('test')).toBeInstanceOf(
      InMemorySuggestionSink,
    );
    expect(suggestionSinkIsAvailable(createDefaultSuggestionSink('test'))).toBe(
      true,
    );
  });

  test('active sink swap point replaces and resets the sink', () => {
    const before = getSuggestionSink();
    try {
      const custom = new InMemorySuggestionSink({ now: () => NOON });
      setSuggestionSink(custom);
      expect(getSuggestionSink()).toBe(custom);
      resetSuggestionSink();
      expect(getSuggestionSink()).not.toBe(custom);
    } finally {
      setSuggestionSink(before);
    }
  });
});
