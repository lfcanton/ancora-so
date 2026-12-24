/** Scripted adapters for the runner tests (row D15a): a board's `FetchResult` decided by a function, so every C2 outcome and every failure mode is reachable without HTTP. Test support only. */
import type { Adapter, BoardRef, FetchContext, FetchResult } from '../../core/adapter.ts';
import type { AdapterEntry } from '../types.ts';

export type Script = (board: BoardRef, ctx: FetchContext) => FetchResult | Promise<FetchResult>;

export function scripted(script: Script, source = 'scripted'): Adapter {
  return {
    source,
    async fetchBoard(board, ctx) {
      return script(board, ctx);
    },
    isDefinitiveNotFound: () => false,
  };
}

/** A registry whose every key maps to the given adapter (index-then-detail off). */
export function registryOf(entries: Readonly<Record<string, Adapter>>): Record<string, AdapterEntry> {
  return Object.fromEntries(Object.entries(entries).map(([ats, adapter]) => [ats, { adapter, indexThenDetail: false }]));
}
