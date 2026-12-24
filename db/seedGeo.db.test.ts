// Row D10g: `seedGeoCities` on a REAL local PostgreSQL (npm run test:db). It seeds
// pipeline/fields/places/cities.tsv into `geo_cities`, checks the row count, idempotency,
// NULL coordinates and that alternate names are not stored (they live only in the place index).

import { readFileSync } from 'node:fs';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { parseCitiesTsv } from '../pipeline/fields/places/parse.ts';
import { buildPlaceIndex, lookupPlace } from '../pipeline/fields/places/index.ts';
import { migrateTo } from './migrate.ts';
import { CITIES_TSV_PATH, seedGeoCities } from './seedGeo.ts';
import { createTestDatabase, type TestDatabase } from './testing/testDatabase.ts';

const fileRows = parseCitiesTsv(readFileSync(CITIES_TSV_PATH, 'utf8'));

let db: TestDatabase;
let client: pg.Client;

beforeAll(async () => {
  db = await createTestDatabase();
  client = await db.connect();
  await migrateTo(client, 'latest');
});

afterAll(async () => {
  await db?.drop();
});

const snapshot = async () =>
  (
    await client.query(
      `SELECT geoname_id, name, ascii_name, country_code, admin1_code, population, latitude, longitude, timezone
         FROM geo_cities ORDER BY geoname_id`,
    )
  ).rows;

describe('seedGeoCities (D10g)', () => {
  test('seeds every row of cities.tsv with NULL coordinates and the file values', async () => {
    const result = await seedGeoCities(client);
    expect(result.cities).toBe(fileRows.length);

    const counted = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM geo_cities`);
    expect(counted.rows[0].n).toBe(fileRows.length);

    const coords = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM geo_cities WHERE latitude IS NOT NULL OR longitude IS NOT NULL`);
    expect(coords.rows[0].n).toBe(0);

    const sample = await client.query(
      `SELECT geoname_id, name, ascii_name, country_code, admin1_code, population, timezone
         FROM geo_cities WHERE geoname_id IN (2867714, 1277333, 2886242) ORDER BY geoname_id`,
    );
    expect(sample.rows).toEqual([
      { geoname_id: 1277333, name: 'Bengaluru', ascii_name: 'Bengaluru', country_code: 'IN', admin1_code: '19', population: 8495492, timezone: 'Asia/Kolkata' },
      { geoname_id: 2867714, name: 'Munich', ascii_name: 'Munich', country_code: 'DE', admin1_code: '02', population: 1505005, timezone: 'Europe/Berlin' },
      { geoname_id: 2886242, name: 'Köln', ascii_name: 'Koeln', country_code: 'DE', admin1_code: '07', population: 1024621, timezone: 'Europe/Berlin' },
    ]);

    const emptyAdmin1 = await client.query<{ n: number }>(`SELECT count(*)::int AS n FROM geo_cities WHERE admin1_code IS NULL`);
    expect(emptyAdmin1.rows[0].n).toBe(fileRows.filter((row) => row.admin1Code === '').length);
  });

  test('a second run changes nothing (idempotent upsert)', async () => {
    const before = await snapshot();
    const again = await seedGeoCities(client);
    expect(again.cities).toBe(fileRows.length);
    const after = await snapshot();
    expect(after).toEqual(before);
  });

  test('alternate names are not in the table: they live only in the folded place index', async () => {
    // `Bangalore`, `Cologne` and `München` are alternate names of the seeded rows, not names in the table.
    const absent = await client.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM geo_cities WHERE name IN ('Bangalore', 'Cologne', 'München') OR ascii_name IN ('Bangalore', 'Cologne', 'München')`,
    );
    expect(absent.rows[0].n).toBe(0);
    const columns = await client.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns WHERE table_name = 'geo_cities' ORDER BY column_name`,
    );
    expect(columns.rows.map((row) => row.column_name)).toEqual([
      'admin1_code',
      'ascii_name',
      'country_code',
      'geoname_id',
      'latitude',
      'longitude',
      'name',
      'population',
      'timezone',
    ]);

    const index = buildPlaceIndex(fileRows);
    expect(lookupPlace(index, 'Bangalore')[0]).toMatchObject({ geonameId: 1277333, name: 'Bengaluru' });
    expect(lookupPlace(index, 'Cologne')[0]).toMatchObject({ geonameId: 2886242, name: 'Köln' });
    expect(lookupPlace(index, 'München')[0]).toMatchObject({ geonameId: 2867714, name: 'Munich' });

    // In the current GeoNames snapshot `name` and `ascii_name` for 2867714 are the English exonym
    // `Munich` (the brief expected München there with Munich as an alternate); only `München` is absent.
    const munich = await client.query<{ name: string; ascii_name: string }>(`SELECT name, ascii_name FROM geo_cities WHERE geoname_id = 2867714`);
    expect(munich.rows).toEqual([{ name: 'Munich', ascii_name: 'Munich' }]);
  });
});
