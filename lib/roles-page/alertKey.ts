/**
 * Alert interest key (row W3a1, FS-02 [12.2]).
 *
 * The resolved query: normalised scope, every filter, the text query and the
 * effective region (including the region derived from location). Stable under
 * parameter order, and two searches that differ in any part get different keys.
 */
import {
  resolveRegionFromLocation,
  type FilterState,
  type Region,
} from '../filters';
import type { Scope } from '../scope';
import { TAXONOMY, type Taxonomy } from '../taxonomy';
import { canonicalQueryPart, canonicalScopePart } from './canonical';

export interface AlertInterestKeyInput {
  scope: Scope;
  filters: FilterState;
  q: string;
  /** Effective region, whether explicit or derived from location. */
  region: Region | string;
  taxonomy?: Taxonomy;
}

export function alertInterestKey(input: AlertInterestKeyInput): string {
  const taxonomy = input.taxonomy ?? TAXONOMY;
  const region = resolveRegionFromLocation(input.region);
  return JSON.stringify([
    canonicalScopePart(input.scope, taxonomy),
    canonicalQueryPart({
      filters: input.filters,
      q: input.q,
      region,
      taxonomy,
    }),
  ]);
}
