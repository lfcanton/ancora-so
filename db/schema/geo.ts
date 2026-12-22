import { sql } from 'drizzle-orm';
import { check, doublePrecision, integer, pgTable, text } from 'drizzle-orm/pg-core';

/** GeoNames `cities15000` subset (CC BY 4.0), architecture §1. Loaded by a later row (places). */
export const geoCities = pgTable(
  'geo_cities',
  {
    geonameId: integer('geoname_id').primaryKey(),
    name: text('name').notNull(),
    asciiName: text('ascii_name').notNull(),
    /** ISO 3166-1 alpha-2. */
    countryCode: text('country_code').notNull(),
    admin1Code: text('admin1_code'),
    population: integer('population'),
    latitude: doublePrecision('latitude'),
    longitude: doublePrecision('longitude'),
    timezone: text('timezone'),
  },
  (t) => [
    check('geo_cities_country_code_check', sql`${t.countryCode} ~ '^[A-Z]{2}$'`),
    check('geo_cities_population_check', sql`${t.population} IS NULL OR ${t.population} >= 0`),
  ],
);
