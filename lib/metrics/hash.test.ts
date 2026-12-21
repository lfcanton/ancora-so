import { describe, expect, test } from 'vitest';
import { allRolesFilters, type FilterState } from '../filters';
import type { Scope } from '../scope';
import {
  alertFilterCanonicalKey,
  alertFilterHash,
  filterHash,
  fnv1a64Hex,
} from './hash';

function baseState(): {
  scope: Scope;
  filters: FilterState;
  region: 'Europe';
} {
  return {
    scope: { fields: ['design'], roles: ['product'] },
    filters: {
      ...allRolesFilters(),
      roles: [],
      levels: ['Senior'],
      region: 'Europe',
    },
    region: 'Europe',
  };
}

describe('filter hash (W6, AC-M3)', () => {
  test('FNV-1a 64 is deterministic and exactly 16 lowercase hex', () => {
    expect(fnv1a64Hex('')).toBe('cbf29ce484222325');
    expect(fnv1a64Hex('a')).toBe('af63dc4c8601ec8c');
    expect(fnv1a64Hex('hello')).toBe('a430d84680aabd0b');
    expect(fnv1a64Hex('Europe')).toBe('0275e1d6bb363367');
    expect(fnv1a64Hex('é')).toBe('0ac21707b7181e01');
    for (const input of ['', 'Europe', 'alert', 'design senior remote', '🙂']) {
      const hash = fnv1a64Hex(input);
      expect(hash).toMatch(/^[0-9a-f]{16}$/);
      expect(fnv1a64Hex(input)).toBe(hash);
      expect(filterHash(input)).toBe(hash);
    }
    expect(fnv1a64Hex('a')).not.toBe(fnv1a64Hex('b'));
  });

  test('alertFilterHash is deterministic and 16 lowercase hex', () => {
    const input = baseState();
    const first = alertFilterHash(input);
    const second = alertFilterHash(baseState());
    expect(first).toBe(second);
    expect(first).toMatch(/^[0-9a-f]{16}$/);
  });

  test('never includes the free-text query q', () => {
    const base = baseState();
    const withoutQuery = alertFilterHash({ ...base, q: '' });
    const withQuery = alertFilterHash({ ...base, q: 'design systems' });
    const anotherQuery = alertFilterHash({ ...base, q: '  Senior UX  ' });
    expect(withQuery).toBe(withoutQuery);
    expect(anotherQuery).toBe(withoutQuery);
    expect(alertFilterCanonicalKey({ ...base, q: 'design systems' })).toBe(
      alertFilterCanonicalKey({ ...base, q: '' }),
    );
    expect(
      alertFilterHash({
        ...base,
        q: 'a completely different free-text query',
      }),
    ).toBe(withoutQuery);
  });

  test('changes with the canonical filters, scope and region', () => {
    const base = baseState();
    const hash = alertFilterHash(base);
    expect(
      alertFilterHash({
        ...base,
        filters: { ...base.filters, levels: ['Mid'] },
      }),
    ).not.toBe(hash);
    expect(
      alertFilterHash({
        ...base,
        filters: { ...base.filters, modes: ['remote'], posted: '7d' },
      }),
    ).not.toBe(hash);
    expect(
      alertFilterHash({
        ...base,
        filters: { ...base.filters, salaryOnly: true },
      }),
    ).not.toBe(hash);
    expect(
      alertFilterHash({
        ...base,
        scope: { fields: ['design'], roles: [] },
        filters: { ...base.filters, roles: [] },
      }),
    ).not.toBe(hash);
    expect(
      alertFilterHash({
        ...base,
        region: 'North America',
        filters: { ...base.filters, region: 'North America' },
      }),
    ).not.toBe(hash);
  });

  test('is stable under list order', () => {
    const base = baseState();
    const a = alertFilterHash({
      ...base,
      filters: { ...base.filters, levels: ['Senior', 'Mid'] },
    });
    const b = alertFilterHash({
      ...base,
      filters: { ...base.filters, levels: ['Mid', 'Senior'] },
    });
    expect(b).toBe(a);
  });

  test('uses the canonical filter key helper for alertInterestKey without q', () => {
    const base = baseState();
    expect(alertFilterCanonicalKey({ ...base, q: 'ignored' })).toContain(
      'region=Europe',
    );
    expect(alertFilterCanonicalKey({ ...base, q: 'ignored' })).not.toContain(
      'q=',
    );
  });
});
