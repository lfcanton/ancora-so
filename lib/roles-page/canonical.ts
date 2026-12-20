/**
 * Canonical key building blocks shared by the page controller, request gate,
 * cache key and alert key (row W3a1).
 *
 * Pure and deterministic: no clock, no DOM and no framework imports.
 */
import {
  filtersToSearchParams,
  resolveRegionFromLocation,
  type FilterState,
  type Region,
} from '../filters';
import { normaliseScope, type Scope } from '../scope';
import { TAXONOMY, type Taxonomy } from '../taxonomy';

export interface CanonicalQueryInput {
  filters: FilterState;
  q: string;
  region?: Region | string | null;
  taxonomy?: Taxonomy;
}

/** Stable canonical text for a scope: normalised fields and roles, in taxonomy order. */
export function canonicalScopePart(
  scope: Scope,
  taxonomy: Taxonomy = TAXONOMY,
): string {
  const normalised = normaliseScope(scope, taxonomy).scope;
  return JSON.stringify([normalised.fields, normalised.roles]);
}

/**
 * Canonical query text for every filter, the text query and the effective
 * region (always written, so two regions never collide). Role narrowing lives
 * in the scope part and is kept out of the filter query to avoid duplication.
 */
export function canonicalQueryPart(input: CanonicalQueryInput): string {
  const taxonomy = input.taxonomy ?? TAXONOMY;
  const filters: FilterState = {
    ...input.filters,
    roles: [],
    region: resolveRegionFromLocation(
      input.region ?? input.filters.region,
    ),
  };
  return filtersToSearchParams(
    filters,
    input.q,
    { regionExplicit: true },
    taxonomy,
  ).toString();
}
