import { describe, expect, test } from 'vitest';
import { buildPlaceIndex, lookupPlace } from './index.ts';
import type { PlaceRow } from './types.ts';

function place(geonameId: number, name: string, countryCode: string, population: number, alt: readonly string[] = [], admin1Code = ''): PlaceRow {
  return { geonameId, name, asciiName: name, countryCode, admin1Code, population, timezone: 'UTC', alt };
}

const candidatesOf = (index: ReturnType<typeof buildPlaceIndex>, key: string) =>
  lookupPlace(index, key).map((candidate) => candidate.geonameId);

describe('buildPlaceIndex / lookupPlace (D10g)', () => {
  const rows: PlaceRow[] = [
    place(1, 'Berlin', 'DE', 3426354, ['Berlino']),
    place(2, 'Berlin', 'US', 10000, [], 'NH'),
    place(3, 'Springfield', 'US', 500, [], 'IL'),
    place(4, 'Shelbyville', 'US', 20000, ['Springfield']),
    place(5, 'Paris', 'FR', 2138551),
    place(6, 'Paris', 'US', 24782, [], 'TX'),
  ];

  test('is deterministic: the same rows in any order give the same lists', () => {
    const forward = buildPlaceIndex(rows);
    const reversed = buildPlaceIndex([...rows].reverse());
    const shuffled = buildPlaceIndex([rows[3], rows[0], rows[5], rows[1], rows[4], rows[2]]);
    for (const index of [reversed, shuffled]) {
      expect(index.size).toBe(forward.size);
      expect(index.cityCount).toBe(forward.cityCount);
      for (const key of ['berlin', 'springfield', 'paris', 'shelbyville', 'unknown']) {
        expect(lookupPlace(index, key)).toEqual(lookupPlace(forward, key));
      }
      expect([...index.entries.keys()].sort()).toEqual([...forward.entries.keys()].sort());
    }
  });

  test('orders candidates by population descending, then geonameId ascending', () => {
    const index = buildPlaceIndex([
      place(9, 'Testville', 'AA', 100),
      place(4, 'Testville', 'BB', 500),
      place(7, 'Testville', 'CC', 500),
      place(1, 'Testville', 'DD', 100),
      place(2, 'Testville', 'EE', 0),
    ]);
    expect(candidatesOf(index, 'Testville')).toEqual([4, 7, 1, 9, 2]);
  });

  test('deduplicates by geonameId within a list (name, ascii and alt can fold to the same key)', () => {
    const index = buildPlaceIndex([place(10, 'Köln', 'DE', 1024621, ['Koln', 'KOELN', 'Cologne'])]);
    expect(candidatesOf(index, 'köln')).toEqual([10]);
    expect(candidatesOf(index, 'koln')).toEqual([10]);
    expect(candidatesOf(index, 'koeln')).toEqual([10]);
    expect(candidatesOf(index, 'cologne')).toEqual([10]);
    expect(index.cityCount).toBe(1);
  });

  test('duplicate names across countries return every candidate', () => {
    const index = buildPlaceIndex(rows);
    expect(candidatesOf(index, 'Berlin')).toEqual([1, 2]);
    expect(lookupPlace(index, 'Berlin')[0]).toMatchObject({ countryCode: 'DE', admin1Code: '', population: 3426354, name: 'Berlin' });
    expect(lookupPlace(index, 'Berlin')[1]).toMatchObject({ countryCode: 'US', admin1Code: 'NH', population: 10000 });
  });

  test('an alt equal to another city name is indexed alongside that city', () => {
    const index = buildPlaceIndex(rows);
    expect(candidatesOf(index, 'Springfield')).toEqual([4, 3]);
    expect(candidatesOf(index, 'springfield')).toEqual([4, 3]);
  });

  test('lookupPlace folds its argument', () => {
    const index = buildPlaceIndex([place(1, 'Zürich', 'CH', 415367, ['Zurigo']), place(2, 'İstanbul', 'TR', 15701602)]);
    expect(candidatesOf(index, 'ZURICH')).toEqual([1]);
    expect(candidatesOf(index, 'zúrich')).toEqual([1]);
    expect(candidatesOf(index, 'zurigo')).toEqual([1]);
    expect(candidatesOf(index, 'istanbul')).toEqual([2]);
    expect(candidatesOf(index, '  İSTANBUL  ')).toEqual([2]);
  });

  test('__proto__, constructor and toString are ordinary misses (Map, not a plain object)', () => {
    const index = buildPlaceIndex(rows);
    for (const key of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'prototype']) {
      const miss = lookupPlace(index, key);
      expect(miss, key).toEqual([]);
      expect(Object.isFrozen(miss), key).toBe(true);
    }
    expect(lookupPlace(index, '__proto__')).toBe(lookupPlace(index, 'unknown-place'));
  });

  test('__proto__ and constructor can also be ordinary place names when the data has them', () => {
    const index = buildPlaceIndex([place(1, '__proto__', 'XX', 10), place(2, 'constructor', 'YY', 20)]);
    expect(candidatesOf(index, '__proto__')).toEqual([1]); // `__proto__` folds to `proto`
    expect(candidatesOf(index, 'constructor')).toEqual([2]);
    expect(index.entries.get('proto')?.[0].countryCode).toBe('XX');
    expect(index.entries.get('constructor')?.[0].countryCode).toBe('YY');
    expect(Object.getPrototypeOf(index.entries)).toBe(Map.prototype);
  });

  test('size counts distinct folded names and cityCount counts distinct cities', () => {
    const index = buildPlaceIndex(rows);
    // berlin, berlino, springfield, shelbyville, paris = 5 distinct folded names; 6 cities.
    expect(index.size).toBe(5);
    expect(index.cityCount).toBe(6);
    expect(lookupPlace(index, 'Berlino').map((c) => c.geonameId)).toEqual([1]);
  });

  test('an empty index has size 0 and misses everything with the frozen empty array', () => {
    const index = buildPlaceIndex([]);
    expect(index.size).toBe(0);
    expect(index.cityCount).toBe(0);
    const miss = lookupPlace(index, 'Berlin');
    expect(miss).toEqual([]);
    expect(Object.isFrozen(miss)).toBe(true);
    expect(miss).toBe(lookupPlace(index, 'anything'));
  });
});
