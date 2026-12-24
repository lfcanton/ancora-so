/**
 * Pure folded-name index over the GeoNames cities rows (D10g). Maps the folded
 * `name`, folded `asciiName` and every folded alt to its candidates, each list
 * de-duplicated by `geonameId` and sorted by population descending then
 * `geonameId` ascending. No policy on which candidate to trust lives here:
 * D10b decides ambiguity.
 */
import { foldPlaceName } from './fold.ts';
import type { PlaceCandidate, PlaceRow } from './types.ts';

export interface PlaceIndex {
  /** Distinct folded names in the index. */
  readonly size: number;
  /** Distinct cities in the index. */
  readonly cityCount: number;
  /** The folded-name map (`Map`, never a plain object, so keys like `__proto__` are ordinary misses). */
  readonly entries: ReadonlyMap<string, readonly PlaceCandidate[]>;
}

const EMPTY: readonly PlaceCandidate[] = Object.freeze([]);

export function buildPlaceIndex(rows: readonly PlaceRow[]): PlaceIndex {
  const grouped = new Map<string, Map<number, PlaceCandidate>>();
  const cityIds = new Set<number>();

  for (const row of rows) {
    cityIds.add(row.geonameId);
    const candidate: PlaceCandidate = Object.freeze({
      geonameId: row.geonameId,
      countryCode: row.countryCode,
      admin1Code: row.admin1Code,
      population: row.population,
      name: row.name,
    });
    const keys = new Set<string>();
    for (const raw of [row.name, row.asciiName, ...row.alt]) {
      const folded = foldPlaceName(raw);
      if (folded !== '') keys.add(folded);
    }
    for (const key of keys) {
      let byId = grouped.get(key);
      if (!byId) {
        byId = new Map();
        grouped.set(key, byId);
      }
      if (!byId.has(row.geonameId)) byId.set(row.geonameId, candidate);
    }
  }

  const entries = new Map<string, readonly PlaceCandidate[]>();
  for (const [key, byId] of grouped) {
    const list = [...byId.values()].sort((a, b) => b.population - a.population || a.geonameId - b.geonameId);
    entries.set(key, Object.freeze(list));
  }
  return Object.freeze({ size: entries.size, cityCount: cityIds.size, entries });
}

export function lookupPlace(index: PlaceIndex, name: string): readonly PlaceCandidate[] {
  return index.entries.get(foldPlaceName(name)) ?? EMPTY;
}
