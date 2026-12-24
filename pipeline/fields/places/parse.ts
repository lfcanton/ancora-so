/**
 * Strict parser for `pipeline/fields/places/cities.tsv` (D10g). Pure: no I/O.
 * Every malformed line, duplicate `geonameId`, bad country code and bad
 * population throws a plain `Error` that names the 1-based line number.
 */
import type { PlaceRow } from './types.ts';

export const CITIES_HEADER = 'geonameId\tname\tasciiName\tcountryCode\tadmin1Code\tpopulation\ttimezone\talt';

const COLUMNS = 8;
const COUNTRY_CODE = /^[A-Z]{2}$/;
const NON_NEGATIVE_INTEGER = /^\d+$/;

function malformed(line: number, message: string): Error {
  return new Error(`line ${line}: ${message}`);
}

export function parseCitiesTsv(text: string): PlaceRow[] {
  const lines = text.split('\n');
  // A final newline (or a trailing empty line) is not a row; an empty line inside is malformed.
  while (lines.length > 0 && lines[lines.length - 1].replace(/\r$/, '') === '') lines.pop();

  const rows: PlaceRow[] = [];
  const seenIds = new Set<number>();
  let headerSeen = false;

  for (let index = 0; index < lines.length; index += 1) {
    const line = index + 1;
    const raw = lines[index].endsWith('\r') ? lines[index].slice(0, -1) : lines[index];
    if (raw.startsWith('#')) continue;
    if (!headerSeen) {
      if (raw !== CITIES_HEADER) throw malformed(line, 'expected the cities TSV header');
      headerSeen = true;
      continue;
    }
    if (raw === '') throw malformed(line, 'empty row');
    const columns = raw.split('\t');
    if (columns.length !== COLUMNS) throw malformed(line, `expected ${COLUMNS} columns, got ${columns.length}`);
    const [rawId, name, asciiName, countryCode, admin1Code, rawPopulation, timezone, rawAlt] = columns;

    if (!NON_NEGATIVE_INTEGER.test(rawId)) throw malformed(line, `geonameId is not an integer: ${rawId}`);
    const geonameId = Number(rawId);
    if (!Number.isSafeInteger(geonameId)) throw malformed(line, `geonameId is too large: ${rawId}`);
    if (seenIds.has(geonameId)) throw malformed(line, `duplicate geonameId ${geonameId}`);
    if (name === '') throw malformed(line, 'name is empty');
    if (asciiName === '') throw malformed(line, 'asciiName is empty');
    if (!COUNTRY_CODE.test(countryCode)) throw malformed(line, `countryCode is not two capital letters: ${countryCode}`);
    if (!NON_NEGATIVE_INTEGER.test(rawPopulation)) {
      throw malformed(line, `population is not a non-negative integer: ${rawPopulation}`);
    }
    const population = Number(rawPopulation);
    if (!Number.isSafeInteger(population)) throw malformed(line, `population is too large: ${rawPopulation}`);
    if (timezone === '') throw malformed(line, 'timezone is empty');

    const alt = rawAlt === '' ? [] : rawAlt.split('|');
    if (alt.some((value) => value === '')) throw malformed(line, 'alt has an empty entry');

    seenIds.add(geonameId);
    rows.push({ geonameId, name, asciiName, countryCode, admin1Code, population, timezone, alt });
  }

  if (!headerSeen) throw new Error('line 1: missing the cities TSV header');
  return rows;
}
