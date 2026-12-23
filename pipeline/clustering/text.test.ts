// Row D9b: text normalisation and location keys (contracts C4). Tables of cases in data; nothing random, no clock.
import { createHash } from 'node:crypto';
import { describe, expect, test } from 'vitest';
import { locationKey, locationKeys, LOC_HASH_LENGTH, normaliseText } from './text.ts';

describe('normaliseText: NFKC, lower case, one space, trimmed', () => {
  const CASES: [string, string, string][] = [
    ['case', 'Senior Marketing Manager', 'senior marketing manager'],
    ['runs of spaces, tabs and newlines', '  Senior \t Marketing\n\nManager  ', 'senior marketing manager'],
    ['no-break space (NFKC turns it into a space)', 'Senior Marketing', 'senior marketing'],
    ['ideographic space', 'Senior　Marketing', 'senior marketing'],
    ['full-width letters (NFKC)', 'ＭＡＲＫＥＴＩＮＧ', 'marketing'],
    ['the ligature fi (NFKC)', 'ﬁnance', 'finance'],
    ['a precomposed and a decomposed accent are one text (NFKC composes)', 'Zürich', 'zürich'],
    ['accents are NOT folded: Zürich is not Zurich', 'Zürich', 'zürich'],
    ['empty stays empty', '', ''],
    ['only white space is empty', '  \t ', ''],
  ];
  test.each(CASES)('%s', (_name, input, expected) => {
    expect(normaliseText(input)).toBe(expected);
  });

  test('idempotent', () => {
    for (const [, input] of CASES) expect(normaliseText(normaliseText(input))).toBe(normaliseText(input));
  });

  test('Zürich and Zurich are two texts (no accent folding: a guess could merge two postings on a spelling)', () => {
    expect(normaliseText('Zürich')).not.toBe(normaliseText('Zurich'));
  });
});

const sha12 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 12);

describe('locationKey: {memberId}:{loc_hash}', () => {
  test('the hash is the first 12 hex of SHA-256 over the normalised text', () => {
    expect(LOC_HASH_LENGTH).toBe(12);
    expect(locationKey('42', '  Berlin,  Germany ')).toBe(`42:${sha12('berlin, germany')}`);
    expect(locationKey('42', 'Berlin, Germany')).toMatch(/^42:[0-9a-f]{12}$/);
  });

  test('known vectors, computed outside this code with `shasum -a 256`, so a change of the algorithm or the encoding is visible', () => {
    expect(locationKey('1', 'Berlin')).toBe('1:fb38a93fd89e');
    expect(locationKey('9', ' BERLIN,  Germany')).toBe('9:cd8b13f31dc6');
  });

  const EQUAL = [
    ['case and padding', 'Berlin, Germany', '  BERLIN,   germany '],
    ['NFKC (full-width)', 'Berlin', 'Ｂｅｒｌｉｎ'],
  ] as const;
  test.each(EQUAL)('same text: %s', (_name, a, b) => {
    expect(locationKey('7', a)).toBe(locationKey('7', b));
  });

  test('different text, different member', () => {
    expect(locationKey('7', 'Berlin')).not.toBe(locationKey('7', 'Munich'));
    expect(locationKey('7', 'Berlin')).not.toBe(locationKey('8', 'Berlin'));
  });

  test('a blank location has no key', () => {
    expect(locationKey('7', '')).toBeNull();
    expect(locationKey('7', '   ')).toBeNull();
  });
});

describe('locationKeys: one key per location, in the order of locations_raw', () => {
  test('two locations of one posting: two keys', () => {
    const keys = locationKeys('5', ['Paris', 'Berlin']);
    expect(keys).toEqual([`5:${sha12('paris')}`, `5:${sha12('berlin')}`]);
  });

  test('entries whose normalised text is equal collapse to one key; the first is kept and the order of the rest preserved', () => {
    expect(locationKeys('5', ['Paris', 'Berlin', ' PARIS ', 'Amsterdam', 'berlin'])).toEqual([`5:${sha12('paris')}`, `5:${sha12('berlin')}`, `5:${sha12('amsterdam')}`]);
  });

  test('the order is the list order, not a sort', () => {
    expect(locationKeys('5', ['b', 'a'])).toEqual([`5:${sha12('b')}`, `5:${sha12('a')}`]);
  });

  test('blank entries have no key; an empty list has none', () => {
    expect(locationKeys('5', ['', ' ', 'Paris'])).toEqual([`5:${sha12('paris')}`]);
    expect(locationKeys('5', [])).toEqual([]);
  });

  test('one Greenhouse string with several places is ONE key (nothing splits it)', () => {
    expect(locationKeys('5', ['Berlin • Paris • London'])).toHaveLength(1);
  });
});
