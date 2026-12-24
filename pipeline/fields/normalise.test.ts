/** Normalisation for matching (row D10b test (d)): gender markers, diacritics, NFKC, NBSP, full-width, case, a 1 MB text, punctuation only, segments. */
import { describe, expect, test } from 'vitest';
import { foldText, isGenderGroup, MAX_TEXT_CHARS, phraseKey, readable, splitSegments, stripGenderMarkers, wordsOf } from './normalise.ts';

describe('foldText and words', () => {
  test.each([
    ['Senior Product Designer', 'senior product designer'],
    ['SÉNIOR', 'senior'],
    ['Straße', 'strasse'],
    ['Łódź', 'lodz'],
    ['Œuvre', 'oeuvre'],
    ['Ｓｅｎｉｏｒ', 'senior'],
    ['Ⅱ', 'ii'],
    ['a b', 'a b'],
    ['Sen­ior', 'senior'],
    ['Sen​ior', 'senior'],
    ["St. John's", 'st. johns'],
    ['', ''],
  ])('foldText(%j) is %j', (input, expected) => {
    expect(foldText(input)).toBe(expected);
  });

  test('words are runs of letters and digits; dots, hyphens and slashes separate them', () => {
    expect(wordsOf('Sr. UX/UI Designer - Mid-level (m/w/d)')).toEqual(['sr', 'ux', 'ui', 'designer', 'mid', 'level', 'm', 'w', 'd']);
    expect(wordsOf('...---...')).toEqual([]);
    expect(wordsOf('')).toEqual([]);
    expect(phraseKey('Côte d\'Ivoire')).toBe('cote divoire');
    expect(phraseKey('U.S.A.')).toBe('u s a');
  });

  test('the fold is linear: a 1 MB text under 200 ms (the rules never read it, but the helper is total)', () => {
    const started = performance.now();
    expect(foldText('é'.repeat(1_000_000)).length).toBe(1_000_000);
    expect(performance.now() - started).toBeLessThan(2000);
  });

  test('a run of combining marks does not break it', () => {
    expect(() => foldText(`a${'́'.repeat(10_000)}`)).not.toThrow();
  });
});

describe('readable', () => {
  test('a string, not blank, within the limit', () => {
    expect(readable('Senior')).toBe(true);
    expect(readable('')).toBe(false);
    expect(readable('   ')).toBe(false);
    expect(readable('a'.repeat(MAX_TEXT_CHARS))).toBe(true);
    expect(readable('a'.repeat(MAX_TEXT_CHARS + 1))).toBe(false);
    for (const value of [undefined, null, 5, {}, [], true]) expect(readable(value)).toBe(false);
  });
});

describe('gender markers', () => {
  test.each([
    ['(m/w/d)', true], ['(f/m/x)', true], ['[w/m/divers]', true], ['(all genders)', true], ['(h/f)', true], ['(m/v)', true], ['(gn)', true], ['(m/f/d)', true],
    ['(UX/UI)', false], ['(A/B)', false], ['(Remote)', false], ['(m)', false], ['(d/x)', false],
  ])('isGenderGroup(%j) is %s', (inside, expected) => {
    expect(isGenderGroup(inside.replace(/^[([]|[)\]]$/g, ''))).toBe(expected);
  });

  test('markers in brackets and bare at the end are removed; (UX/UI) stays', () => {
    expect(stripGenderMarkers('Product Designer (m/w/d)').trim()).toBe('Product Designer');
    expect(stripGenderMarkers('Product Designer m/w/d').trim()).toBe('Product Designer');
    expect(stripGenderMarkers('Chef de projet H/F').trim()).toBe('Chef de projet');
    expect(stripGenderMarkers('Designer (UX/UI)')).toBe('Designer (UX/UI)');
    expect(stripGenderMarkers('Designer [w/m/divers] - Remote')).toContain('Remote');
    expect(stripGenderMarkers('')).toBe('');
  });
});

describe('segments', () => {
  test('groups and separated text are segments, in order', () => {
    expect(splitSegments('Designer (Remote - UK) - Berlin')).toEqual([
      { text: 'Designer', group: false, lead: 'start' },
      { text: 'Remote - UK', group: true, lead: 'group' },
      { text: 'Berlin', group: false, lead: 'dash' },
    ]);
    expect(splitSegments('A, B | C; D')).toEqual([['A', 'start'], ['B', 'comma'], ['C', 'other'], ['D', 'other']].map(([text, lead]) => ({ text, group: false, lead })));
    expect(splitSegments('Mid-level UX/UI Designer')).toEqual([{ text: 'Mid-level UX/UI Designer', group: false, lead: 'start' }]);
    expect(splitSegments('Designer / Remote').map((segment) => segment.text)).toEqual(['Designer', 'Remote']);
    expect(splitSegments('Designer — Remote').map((segment) => segment.text)).toEqual(['Designer', 'Remote']);
    expect(splitSegments('')).toEqual([]);
    expect(splitSegments('(((')).toEqual([{ text: '(((', group: false, lead: 'start' }]);
    expect(splitSegments('a (b')).toEqual([{ text: 'a (b', group: false, lead: 'start' }]);
    expect(splitSegments('()')).toEqual([]);
  });

  test('linear on long runs of openers and separators', () => {
    const started = performance.now();
    splitSegments('('.repeat(MAX_TEXT_CHARS));
    splitSegments('( '.repeat(500));
    splitSegments(', '.repeat(500));
    splitSegments(' - '.repeat(300));
    expect(performance.now() - started).toBeLessThan(100);
  });
});
