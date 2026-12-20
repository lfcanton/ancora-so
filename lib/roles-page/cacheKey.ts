/**
 * Results cache key (row W3a1, GC-2 / backlog 88).
 *
 * One string covering the public scope path, the canonical query (including an
 * explicit region whenever the route carries one), the effective region bucket
 * and both revisions. Equal states are byte-equal; any single differing part
 * produces a different key.
 */
import { serialiseRoute, type RouteState } from '../filters';
import type { Region } from '../filters';
import { TAXONOMY, type Taxonomy } from '../taxonomy';

export interface ResultsCacheKeyInput {
  route: RouteState;
  bucket: Region;
  snapshotRevision: string | number;
  taxonomyRevision: string;
  taxonomy?: Taxonomy;
}

export function resultsCacheKey(input: ResultsCacheKeyInput): string {
  const taxonomy = input.taxonomy ?? TAXONOMY;
  const canonical = serialiseRoute(input.route, taxonomy).canonical;
  return JSON.stringify([
    canonical.pathname,
    canonical.search,
    input.bucket,
    String(input.snapshotRevision),
    String(input.taxonomyRevision),
  ]);
}
