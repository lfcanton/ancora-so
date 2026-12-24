// Seeds `geo_cities` from pipeline/fields/places/cities.tsv (D10g). Idempotent upsert by
// geoname_id in batches of 1,000, so it can run again after a GeoNames refresh.
//
// The table has latitude and longitude columns, but the TSV carries none (D10g keeps only
// the place-index columns), so both are inserted as NULL and updated to NULL.
// Alternate names are NOT stored here: they live only in the folded place index
// (pipeline/fields/places), so a query for e.g. `Munich` as a stored `name` finds nothing.

import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCitiesTsv } from '../pipeline/fields/places/parse.ts';
import type { Queryable } from './migrate.ts';

export const CITIES_TSV_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  '../pipeline/fields/places/cities.tsv',
);
export const GEO_BATCH_SIZE = 1_000;
const COLUMNS = 9;

/** Upserts every city of the TSV into `geo_cities`; returns the number of rows written. */
export async function seedGeoCities(client: Queryable): Promise<{ cities: number }> {
  const rows = parseCitiesTsv(readFileSync(CITIES_TSV_PATH, 'utf8'));
  for (let start = 0; start < rows.length; start += GEO_BATCH_SIZE) {
    const batch = rows.slice(start, start + GEO_BATCH_SIZE);
    const params: unknown[] = [];
    const tuples = batch.map((row, index) => {
      const base = index * COLUMNS;
      params.push(
        row.geonameId,
        row.name,
        row.asciiName,
        row.countryCode,
        row.admin1Code === '' ? null : row.admin1Code,
        row.population,
        null, // latitude: the TSV has no coordinates
        null, // longitude: the TSV has no coordinates
        row.timezone,
      );
      return `(${Array.from({ length: COLUMNS }, (_, offset) => `$${base + offset + 1}`).join(', ')})`;
    });
    await client.query(
      `INSERT INTO geo_cities (geoname_id, name, ascii_name, country_code, admin1_code, population, latitude, longitude, timezone)
       VALUES ${tuples.join(', ')}
       ON CONFLICT (geoname_id) DO UPDATE SET
         name = EXCLUDED.name,
         ascii_name = EXCLUDED.ascii_name,
         country_code = EXCLUDED.country_code,
         admin1_code = EXCLUDED.admin1_code,
         population = EXCLUDED.population,
         latitude = EXCLUDED.latitude,
         longitude = EXCLUDED.longitude,
         timezone = EXCLUDED.timezone`,
      params,
    );
  }
  return { cities: rows.length };
}
