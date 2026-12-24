/**
 * The adapter registry, in data (row D15a): `boards.ats` to the adapter that fetches it. One row per source; adding a source is adding a row (and its factory) here.
 * A board whose `ats` is not a key of the registry the runner is given is a typed skip, never an error and never a fetch (`runBoard`).
 */
import type { Adapter } from '../core/adapter.ts';
import type { GuardDeps } from '../etiquette/guardedFetch.ts';
import { createAshbyAdapter, ASHBY_SOURCE } from '../adapters/ashby/index.ts';
import { createGreenhouseAdapter, GREENHOUSE_SOURCE } from '../adapters/greenhouse/index.ts';
import { createLeverAdapter, LEVER_SOURCE } from '../adapters/lever/index.ts';
import { createPersonioAdapter, PERSONIO_SOURCE } from '../adapters/personio/index.ts';
import { createRecruiteeAdapter, RECRUITEE_SOURCE } from '../adapters/recruitee/index.ts';
import type { AdapterEntry } from './types.ts';

interface AdapterRow {
  readonly ats: string;
  readonly create: (deps: GuardDeps) => Adapter;
  /** Greenhouse fetches the index and then the detail of the postings that are new or changed (architecture §4.4); the others return everything in one call. */
  readonly indexThenDetail: boolean;
}

export const ADAPTER_ROWS: readonly AdapterRow[] = Object.freeze([
  { ats: GREENHOUSE_SOURCE, create: createGreenhouseAdapter, indexThenDetail: true },
  { ats: LEVER_SOURCE, create: createLeverAdapter, indexThenDetail: false },
  { ats: ASHBY_SOURCE, create: createAshbyAdapter, indexThenDetail: false },
  { ats: RECRUITEE_SOURCE, create: createRecruiteeAdapter, indexThenDetail: false },
  { ats: PERSONIO_SOURCE, create: createPersonioAdapter, indexThenDetail: false },
]);

/** The five adapters on one `GuardDeps` (one breaker, one policy, one sleep). */
export function createAdapterRegistry(guard: GuardDeps): Record<string, AdapterEntry> {
  const registry: Record<string, AdapterEntry> = {};
  for (const row of ADAPTER_ROWS) registry[row.ats] = { adapter: row.create(guard), indexThenDetail: row.indexThenDetail };
  return registry;
}
