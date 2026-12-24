/**
 * Test support for the field rules (row D10b): the real place index and the paths the version guard reads. Test-side only, so it may use `node:*`; it sits OUTSIDE
 * `pipeline/fields/` for the same reason `sourceHash.ts` does (the package itself stays free of `node:*`, `pipeline/core/neutral.test.ts`).
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlaceIndex, type PlaceIndex } from '../fields/places/index.ts';
import { parseCitiesTsv } from '../fields/places/parse.ts';
import type { PlaceRow } from '../fields/places/types.ts';

/** `pipeline/fields/`, the directory the fields guard covers. */
export const FIELDS_DIR = join(dirname(fileURLToPath(import.meta.url)), '../fields');
export const CITIES_PATH = join(FIELDS_DIR, 'places/cities.tsv');

/** The files of `pipeline/fields/` that are data, not code: the stored history chain and the place file (the digest holds the SHA-256 of the latter), by path relative to the directory. */
export const FIELDS_NON_SOURCE_FILES: readonly string[] = ['rules.history.json', 'places/cities.tsv'];

let cached: { rows: PlaceRow[]; index: PlaceIndex } | null = null;

/** The rows and the index of the real `cities.tsv`, built once per process. */
export function loadPlaces(): { rows: PlaceRow[]; index: PlaceIndex } {
  if (cached === null) {
    const rows = parseCitiesTsv(readFileSync(CITIES_PATH, 'utf8'));
    cached = { rows, index: buildPlaceIndex(rows) };
  }
  return cached;
}

export const loadPlaceIndex = (): PlaceIndex => loadPlaces().index;

/** The SHA-256 of the raw bytes of `places/cities.tsv`. */
export const citiesSha256 = (): string => createHash('sha256').update(readFileSync(CITIES_PATH)).digest('hex');
