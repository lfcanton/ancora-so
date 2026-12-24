import { describe, expect, test } from 'vitest';
import { CITIES_HEADER, parseCitiesTsv } from './parse.ts';

const row = (id: number, name: string, asciiName: string, country: string, admin1: string, population: number, timezone: string, alt: string) =>
  [String(id), name, asciiName, country, admin1, String(population), timezone, alt].join('\t');

describe('parseCitiesTsv (D10g)', () => {
  test('parses comments, header, rows, empty alt, joined alt and NFC', () => {
    const text = [
      '# source: https://download.geonames.org/export/dump/cities15000.zip',
      '# licence: CC BY 4.0, https://www.geonames.org',
      CITIES_HEADER,
      row(2867714, 'Munich', 'Munich', 'DE', '02', 1505005, 'Europe/Berlin', 'Munchen|Muenchen'),
      row(5128581, 'New York City', 'New York City', 'US', 'NY', 8804190, 'America/New_York', 'New York'),
      row(935901, 'Cidade', 'Cidade', 'BR', '', 0, 'America/Sao_Paulo', ''),
    ].join('\n') + '\n';
    const rows = parseCitiesTsv(text);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual({
      geonameId: 2867714,
      name: 'Munich',
      asciiName: 'Munich',
      countryCode: 'DE',
      admin1Code: '02',
      population: 1505005,
      timezone: 'Europe/Berlin',
      alt: ['Munchen', 'Muenchen'],
    });
    expect(rows[1].alt).toEqual(['New York']);
    expect(rows[2]).toMatchObject({ admin1Code: '', population: 0, alt: [] });
  });

  test('accepts CRLF line endings', () => {
    const text = `# comment\r\n${CITIES_HEADER}\r\n${row(1, 'Berlin', 'Berlin', 'DE', '16', 3426354, 'Europe/Berlin', '')}\r\n`;
    const rows = parseCitiesTsv(text);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ geonameId: 1, name: 'Berlin', alt: [] });
  });

  test('accepts a trailing empty line (and a trailing newline)', () => {
    const base = `${CITIES_HEADER}\n${row(1, 'Berlin', 'Berlin', 'DE', '16', 3426354, 'Europe/Berlin', '')}`;
    expect(parseCitiesTsv(base)).toHaveLength(1);
    expect(parseCitiesTsv(`${base}\n`)).toHaveLength(1);
    expect(parseCitiesTsv(`${base}\n\n`)).toHaveLength(1);
    expect(parseCitiesTsv(`${base}\r\n\r\n`)).toHaveLength(1);
  });

  test('skips # comment lines anywhere', () => {
    const text = [
      CITIES_HEADER,
      '# between',
      row(1, 'Berlin', 'Berlin', 'DE', '16', 3426354, 'Europe/Berlin', ''),
      '# trailing comment',
    ].join('\n');
    expect(parseCitiesTsv(text).map((r) => r.geonameId)).toEqual([1]);
  });

  test('names the line on a malformed row', () => {
    const valid = row(1, 'Berlin', 'Berlin', 'DE', '16', 3426354, 'Europe/Berlin', '');
    const withLines = (...lines: string[]) => ['# comment', CITIES_HEADER, ...lines].join('\n');

    expect(() => parseCitiesTsv(withLines(valid, '2\tOnly\tThree'))).toThrow(/line 4: expected 8 columns, got 3/);
    expect(() => parseCitiesTsv(withLines(valid, 'not-a-number\tA\tB\tDE\t01\t1000\tEurope/Berlin\t'))).toThrow(/line 4: geonameId is not an integer/);
    expect(() => parseCitiesTsv(withLines(valid, row(1, 'B', 'B', 'DE', '01', 1000, 'Europe/Berlin', '')))).toThrow(/line 4: duplicate geonameId 1/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'de', '01', 1000, 'Europe/Berlin', '')))).toThrow(/line 3: countryCode is not two capital letters: de/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'DEU', '01', 1000, 'Europe/Berlin', '')))).toThrow(/line 3: countryCode is not two capital letters: DEU/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'D1', '01', 1000, 'Europe/Berlin', '')))).toThrow(/line 3: countryCode is not two capital letters: D1/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'DE', '01', -1, 'Europe/Berlin', '')))).toThrow(/line 3: population is not a non-negative integer: -1/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'DE', '01', 1.5, 'Europe/Berlin', '')))).toThrow(/line 3: population is not a non-negative integer: 1.5/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'DE', '01', Number.NaN, 'Europe/Berlin', '')))).toThrow(/line 3: population is not a non-negative integer: NaN/);
    expect(() => parseCitiesTsv(withLines(valid, '', row(2, 'B', 'B', 'DE', '01', 1000, 'Europe/Berlin', '')))).toThrow(/line 4: empty row/);
    expect(() => parseCitiesTsv(withLines(row(1, '', 'A', 'DE', '01', 1000, 'Europe/Berlin', '')))).toThrow(/line 3: name is empty/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', '', 'DE', '01', 1000, 'Europe/Berlin', '')))).toThrow(/line 3: asciiName is empty/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'DE', '01', 1000, '', '')))).toThrow(/line 3: timezone is empty/);
    expect(() => parseCitiesTsv(withLines(row(1, 'A', 'A', 'DE', '01', 1000, 'Europe/Berlin', 'A||B')))).toThrow(/line 3: alt has an empty entry/);
  });

  test('requires the header as the first non-comment line', () => {
    expect(() => parseCitiesTsv(row(1, 'A', 'A', 'DE', '01', 1000, 'Europe/Berlin', ''))).toThrow(/line 1: expected the cities TSV header/);
    expect(() => parseCitiesTsv('# only a comment\n')).toThrow(/missing the cities TSV header/);
    expect(() => parseCitiesTsv('')).toThrow(/missing the cities TSV header/);
  });
});
