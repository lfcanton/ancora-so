// Reference data, never part of a migration (J17, J102). Idempotent: it inserts missing
// rows only, so it never flips a family that someone enabled later, and it can run again.
// Also loads geo_cities from pipeline/fields/places/cities.tsv (D10g, upsert).
//
//   node db/seed.ts [--url postgres://…]    default: the local server

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { FIELDS, ROLES } from '../lib/taxonomy.ts';
import { resolveDatabaseUrl } from './connection.ts';
import type { Queryable } from './migrate.ts';
import { seedGeoCities } from './seedGeo.ts';

/** The five sources whose terms were read in S3a–e (docs/research.md §2.1a). */
export const SEEDED_SOURCES = ['greenhouse', 'lever', 'ashby', 'recruitee', 'personio'] as const;

/**
 * role_taxonomy from lib/taxonomy.ts (one source of roles): every role of every configured
 * field, enabled only when the field is live. In R1 that is the design family alone (J17).
 * ats_terms: one row per seeded source with `allow_summary = false` (J102).
 */
export async function seedReferenceData(client: Queryable): Promise<{ roles: number; sources: number }> {
  const liveFields = new Set(FIELDS.filter((field) => field.status === 'live').map((field) => field.key));
  let roles = 0;
  for (const role of ROLES) {
    const result = await client.query(
      `INSERT INTO role_taxonomy (family, role, enabled) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`,
      [role.field, role.key, liveFields.has(role.field)],
    );
    roles += result.rowCount ?? 0;
  }
  let sources = 0;
  for (const ats of SEEDED_SOURCES) {
    const result = await client.query(
      `INSERT INTO ats_terms (ats, allow_summary, notes) VALUES ($1, false, $2) ON CONFLICT DO NOTHING`,
      [ats, 'Seeded off (J102). Terms verdict: docs/research.md §2.1a. Turn on only after a terms check passes.'],
    );
    sources += result.rowCount ?? 0;
  }
  return { roles, sources };
}

async function main(): Promise<void> {
  const index = process.argv.indexOf('--url');
  const client = new pg.Client({ connectionString: resolveDatabaseUrl(index > -1 ? process.argv[index + 1] : undefined) });
  await client.connect();
  try {
    const { roles, sources } = await seedReferenceData(client);
    const { cities } = await seedGeoCities(client);
    console.log(`seeded ${roles} role(s), ${sources} source(s), ${cities} geonames city row(s)`);
  } finally {
    await client.end();
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
