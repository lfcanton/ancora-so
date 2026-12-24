import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { parseCitiesTsv } from './parse.ts';
import { buildPlaceIndex, lookupPlace } from './index.ts';

const TSV_PATH = fileURLToPath(new URL('./cities.tsv', import.meta.url));
const BRIEFS_DIR = new URL('../../../docs/briefs/', import.meta.url);
const tsvText = readFileSync(TSV_PATH, 'utf8');
const rows = parseCitiesTsv(tsvText);
const index = buildPlaceIndex(rows);

interface MustResolve {
  readonly name: string;
  readonly country: string;
  /** When true, the country must appear among the candidates; otherwise it must be the first. */
  readonly any?: boolean;
}

/** Every entry of the brief's must-resolve table (D10g test e). Do not weaken. */
const MUST_RESOLVE: readonly MustResolve[] = [
  { name: 'Munich', country: 'DE' },
  { name: 'München', country: 'DE' },
  { name: 'Cologne', country: 'DE' },
  { name: 'Köln', country: 'DE' },
  { name: 'Vienna', country: 'AT' },
  { name: 'Wien', country: 'AT' },
  { name: 'Prague', country: 'CZ' },
  { name: 'Milan', country: 'IT' },
  { name: 'Milano', country: 'IT' },
  { name: 'Rome', country: 'IT' },
  { name: 'Florence', country: 'IT' },
  { name: 'Naples', country: 'IT' },
  { name: 'Lisbon', country: 'PT' },
  { name: 'Copenhagen', country: 'DK' },
  { name: 'København', country: 'DK' },
  { name: 'Brussels', country: 'BE' },
  { name: 'Zurich', country: 'CH' },
  { name: 'Geneva', country: 'CH' },
  { name: 'Warsaw', country: 'PL' },
  { name: 'Krakow', country: 'PL' },
  { name: 'Gothenburg', country: 'SE' },
  { name: 'Göteborg', country: 'SE' },
  { name: 'Seville', country: 'ES' },
  { name: 'Sevilla', country: 'ES' },
  { name: 'The Hague', country: 'NL' },
  { name: 'Den Haag', country: 'NL' },
  { name: 'Amsterdam', country: 'NL' },
  { name: 'Rotterdam', country: 'NL' },
  { name: 'Utrecht', country: 'NL' },
  { name: 'Eindhoven', country: 'NL' },
  { name: 'Nijmegen', country: 'NL' },
  { name: 'Berlin', country: 'DE' },
  { name: 'Hamburg', country: 'DE' },
  { name: 'Frankfurt', country: 'DE', any: true },
  { name: 'Paris', country: 'FR' },
  { name: 'Lyon', country: 'FR' },
  { name: 'Marseille', country: 'FR' },
  { name: 'Barcelona', country: 'ES' },
  { name: 'Madrid', country: 'ES' },
  { name: 'Valencia', country: 'ES', any: true },
  { name: 'London', country: 'GB' },
  { name: 'Manchester', country: 'GB' },
  { name: 'Edinburgh', country: 'GB' },
  { name: 'Dublin', country: 'IE' },
  { name: 'Stockholm', country: 'SE' },
  { name: 'Oslo', country: 'NO' },
  { name: 'Helsinki', country: 'FI' },
  { name: 'Tallinn', country: 'EE' },
  { name: 'Riga', country: 'LV' },
  { name: 'Vilnius', country: 'LT' },
  { name: 'Budapest', country: 'HU' },
  { name: 'Bucharest', country: 'RO' },
  { name: 'Sofia', country: 'BG' },
  { name: 'Athens', country: 'GR' },
  { name: 'Istanbul', country: 'TR' },
  { name: 'Tel Aviv', country: 'IL' },
  { name: 'Bengaluru', country: 'IN' },
  { name: 'Bangalore', country: 'IN' },
  { name: 'Mumbai', country: 'IN' },
  { name: 'São Paulo', country: 'BR' },
  { name: 'Sao Paulo', country: 'BR' },
  { name: 'Mexico City', country: 'MX' },
  { name: 'New York', country: 'US' },
  { name: 'New York City', country: 'US' },
  { name: 'San Francisco', country: 'US' },
  { name: 'Singapore', country: 'SG' },
  { name: 'Tokyo', country: 'JP' },
  { name: 'Sydney', country: 'AU' },
  { name: 'Toronto', country: 'CA' },
  { name: 'Vancouver', country: 'CA' },
  { name: 'Montreal', country: 'CA' },
  { name: 'Montréal', country: 'CA' },
];

describe('the real cities.tsv (D10g)', () => {
  test('(d) parses, has the required metadata, at least 25,000 unique cities and sane populations', () => {
    const comments = tsvText.split('\n').filter((line) => line.startsWith('#'));
    expect(comments.some((line) => line.includes('https://download.geonames.org/export/dump/cities15000.zip'))).toBe(true);
    expect(comments.some((line) => line.includes('CC BY 4.0, https://www.geonames.org'))).toBe(true);
    expect(comments.some((line) => /^# rows: \d+$/.test(line))).toBe(true);
    expect(comments.some((line) => /^# sha256: [0-9a-f]{64}/.test(line))).toBe(true);

    expect(rows.length).toBeGreaterThanOrEqual(25_000);
    expect(rows.length).toBe(34_306);
    expect(new Set(rows.map((row) => row.geonameId)).size).toBe(rows.length);
    // cities15000 includes capitals and small territories below 15,000 (GeoNames' own rule):
    // 45 rows in this snapshot. Every other city is at or above 15,000.
    const below = rows.filter((row) => row.population < 15_000);
    expect(below).toHaveLength(45);
    expect(below.every((row) => row.population >= 0)).toBe(true);
    expect(rows.filter((row) => row.population >= 15_000).length).toBeGreaterThan(25_000);
    expect(rows.every((row) => /^[A-Z]{2}$/.test(row.countryCode))).toBe(true);

    expect(index.cityCount).toBe(rows.length);
    expect(index.size).toBeGreaterThan(rows.length);
  });

  test('(e) every must-resolve name returns its stated country (first, or among candidates for any)', () => {
    const failures: string[] = [];
    for (const entry of MUST_RESOLVE) {
      const candidates = lookupPlace(index, entry.name);
      const ok = entry.any
        ? candidates.some((candidate) => candidate.countryCode === entry.country)
        : candidates[0]?.countryCode === entry.country;
      if (!ok) {
        const got = candidates.slice(0, 3).map((candidate) => `${candidate.name} (${candidate.countryCode})`).join(', ') || 'no candidates';
        failures.push(`${entry.name} expected ${entry.country}${entry.any ? ' (any)' : ' first'}, got ${got}`);
      }
    }
    expect(failures).toEqual([]);
  });

  test('(f) real sample locations: most city-like tokens resolve, misses are reported not fixed (lenient)', () => {
    const strings: string[] = [];
    const load = (file: string) => JSON.parse(readFileSync(new URL(file, BRIEFS_DIR), 'utf8')) as Array<Record<string, unknown>>;
    for (const row of load('row-d7-samples/titles.sample.json')) if (typeof row.location === 'string') strings.push(row.location);
    for (const row of load('row-d8a-samples/titles.sample.json')) if (typeof row.location === 'string') strings.push(row.location);
    for (const row of load('row-d8b-samples/titles.sample.json')) {
      if (typeof row.location === 'string') strings.push(row.location);
      if (Array.isArray(row.secondary)) for (const value of row.secondary) if (typeof value === 'string') strings.push(value);
    }
    for (const row of load('row-d8c-samples/titles.sample.json')) {
      if (typeof row.location === 'string') strings.push(row.location);
      if (typeof row.city === 'string') strings.push(row.city);
    }
    const xml = readFileSync(new URL('row-d8d-samples/list.sample.xml', BRIEFS_DIR), 'utf8');
    for (const match of xml.matchAll(/<office>([\s\S]*?)<\/office>/g)) {
      // Office text only; these fixtures hold plain text plus XML entities.
      strings.push(
        match[1]
          .replace(/<[^>]*>/g, '')
          .replace(/&(#\d+|#x[0-9a-f]+|amp|lt|gt|quot|apos);/gi, (entity, code: string) => {
            const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
            const lower = code.toLowerCase();
            if (named[lower]) return named[lower];
            const hex = lower.startsWith('#x');
            return String.fromCodePoint(Number.parseInt(lower.slice(hex ? 2 : 1), hex ? 16 : 10));
          }),
      );
    }

    const tokens = new Set<string>();
    for (const value of strings) {
      for (const entry of value.split('•')) {
        const token = entry.split(',')[0].trim();
        if (token !== '') tokens.add(token);
      }
    }
    const resolved: string[] = [];
    const misses: string[] = [];
    for (const token of tokens) {
      if (lookupPlace(index, token).length > 0) resolved.push(token);
      else misses.push(token);
    }

    // Lenient: real sample noise (Remote markers, countries, villages under 15,000) is expected.
    expect(tokens.size).toBe(80);
    expect(resolved.length).toBe(66);
    expect(resolved.length / tokens.size).toBeGreaterThan(0.75);
    expect(resolved).toContain('London');
    expect(lookupPlace(index, 'Ingolstadt').length).toBeGreaterThan(0);
    expect(misses).toContain('Remote (US)');
    expect(misses).toContain('Ingolstadt (HQ)');
  });
});
