/** `pipeline/adapters`: one folder per source; `common/` holds what two or more of them share. */
export * from './common/htmlText.ts';
export * from './greenhouse/index.ts';
// Lever (D8a): the names that are its own, plus the whole module as a namespace (its `parseBoard`, `toRawPosting`, `isDefinitiveNotFound`, `SLUG_PATTERN` ... share names with Greenhouse's).
export { createLeverAdapter, LEVER_EU_HOST, LEVER_HOST, LEVER_HOSTS, LEVER_MAX_RESPONSE_BYTES, LEVER_SOURCE } from './lever/index.ts';
export * as lever from './lever/index.ts';
