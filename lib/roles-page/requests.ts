/**
 * Request gate and stable request key (row W3a1, AC-F7 / FS-07).
 *
 * A response is applied only when it belongs to the latest request token and
 * its key still equals the key of that request. Sequence A -> B -> A: the late
 * response for the first A is rejected; the third request's response is
 * accepted even though its key equals the first request's key.
 */
import type { FilterState, Region } from '../filters';
import type { Scope } from '../scope';
import { TAXONOMY, type Taxonomy } from '../taxonomy';
import { canonicalQueryPart, canonicalScopePart } from './canonical';

export type RequestToken = number;

export interface RequestGate {
  /** Start a request for `key`; returns the token to present on completion. */
  begin(key: string): RequestToken;
  /** True only for the latest token AND a key equal to the latest key. */
  accept(token: RequestToken, key: string): boolean;
}

export function createRequestGate(): RequestGate {
  let nextToken = 0;
  let latestToken: RequestToken | null = null;
  let latestKey: string | null = null;

  return {
    begin(key: string): RequestToken {
      nextToken += 1;
      latestToken = nextToken;
      latestKey = key;
      return latestToken;
    },
    accept(token: RequestToken, key: string): boolean {
      return latestToken !== null && token === latestToken && key === latestKey;
    },
  };
}

export interface RequestKeyInput {
  scope: Scope;
  filters: FilterState;
  q: string;
  resolvedRegion: Region;
  snapshotRevision: string | number;
  taxonomyRevision: string;
  taxonomy?: Taxonomy;
}

/**
 * One stable string bound to a response: normalised scope, every filter, the
 * text query, the resolved region and both revisions (snapshot + taxonomy).
 * Ordering of input values never changes the key.
 */
export function requestKey(input: RequestKeyInput): string {
  const taxonomy = input.taxonomy ?? TAXONOMY;
  return JSON.stringify([
    canonicalScopePart(input.scope, taxonomy),
    canonicalQueryPart({
      filters: input.filters,
      q: input.q,
      region: input.resolvedRegion,
      taxonomy,
    }),
    input.resolvedRegion,
    String(input.snapshotRevision),
    String(input.taxonomyRevision),
  ]);
}
