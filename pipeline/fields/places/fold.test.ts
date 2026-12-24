import { describe, expect, test } from 'vitest';
import { foldPlaceName } from './fold.ts';

describe('foldPlaceName (D10g)', () => {
  test('diacritics and the Latin letters NFD does not fold', () => {
    expect(foldPlaceName('Zürich')).toBe('zurich');
    expect(foldPlaceName('São Paulo')).toBe('sao paulo');
    expect(foldPlaceName('Kraków')).toBe('krakow');
    expect(foldPlaceName('Saint-Étienne')).toBe('saint etienne');
    expect(foldPlaceName('München')).toBe('munchen');
    expect(foldPlaceName('İstanbul')).toBe('istanbul');
    expect(foldPlaceName('Straße')).toBe('strasse');
    expect(foldPlaceName('København')).toBe('kobenhavn');
    expect(foldPlaceName('Ærøskøbing')).toBe('aeroskobing');
    expect(foldPlaceName('Cœur')).toBe('coeur');
    expect(foldPlaceName('Łódź')).toBe('lodz');
    expect(foldPlaceName('Đà Nẵng')).toBe('da nang');
    expect(foldPlaceName('Diyarbakır')).toBe('diyarbakir');
  });

  test("apostrophes are removed, not turned into spaces (St. John's)", () => {
    expect(foldPlaceName("St. John's")).toBe('st johns');
    expect(foldPlaceName("O'Connor")).toBe('oconnor');
    expect(foldPlaceName('O’Connor')).toBe('oconnor');
    expect(foldPlaceName('OʼConnor')).toBe('oconnor');
  });

  test('full-width letters and digits are NFKC-normalised', () => {
    expect(foldPlaceName('ＭＵＮＩＣＨ')).toBe('munich');
    expect(foldPlaceName('Ｔｏｋｙｏ１２３')).toBe('tokyo123');
  });

  test('NBSP and zero-width characters become spaces (or vanish at the edges)', () => {
    expect(foldPlaceName('New\u00a0York')).toBe('new york');
    expect(foldPlaceName('Ber\u200blin')).toBe('ber lin');
    expect(foldPlaceName('Lon\u200d\u200ddon')).toBe('lon don');
    expect(foldPlaceName('\u00a0Paris\u00a0')).toBe('paris');
  });

  test('every other run of punctuation or symbols becomes one space, then trim', () => {
    expect(foldPlaceName('  A -- B...C / D, (E)  ')).toBe('a b c d e');
    expect(foldPlaceName('Frankfurt (Oder)')).toBe('frankfurt oder');
    expect(foldPlaceName('Saint-Étienne-du-Rouvray')).toBe('saint etienne du rouvray');
  });

  test('empty, whitespace and punctuation-only strings return the empty string', () => {
    expect(foldPlaceName('')).toBe('');
    expect(foldPlaceName('   \t\n ')).toBe('');
    expect(foldPlaceName("-'’. /()[]{}!?—…\u00a0\u200b")).toBe('');
  });

  test('letters of other scripts pass through unchanged (they never match a Latin alias)', () => {
    expect(foldPlaceName('東京')).toBe('東京');
    expect(foldPlaceName('Мюнхен')).toBe('мюнхен');
    expect(foldPlaceName('Αθήνα')).toBe('αθηνα');
  });

  test('lowercase is toLowerCase, not a locale variant (Turkish I stays i)', () => {
    expect(foldPlaceName('ISTANBUL')).toBe('istanbul');
    expect(foldPlaceName('I\u0307')).toBe('i');
  });

  test('a 1 MB string folds in linear time, under 200 ms', () => {
    const chunk = '  Straße-İstanbul!!  Kraków / São Paulo’s... ';
    const input = chunk.repeat(Math.ceil(1_000_000 / chunk.length)).slice(0, 1_000_000);
    const started = performance.now();
    const folded = foldPlaceName(input);
    const elapsed = performance.now() - started;
    expect(folded.length).toBeGreaterThan(0);
    expect(elapsed).toBeLessThan(200);
  });
});
