/**
 * Which ATS fetch the list first and the detail of each new or changed posting after (Greenhouse, Workday): the REGISTRY's own flag (`ADAPTER_ROWS[].indexThenDetail`), never a retyped list of names (D15c).
 * Such a board can stop politely before its deadline and save what it fetched as `details_deferred` (`seen_only`: no receipt, no close, never `healthy`), so it is safe to start with little time.
 * The wave planner (`cost/schedule.ts`, pure and closed) is GIVEN this predicate (`WaveInput.isIndexThenDetail`): the runner passes the flag of the registry it was given (`deps.adapters`), the simulation and the tests this one. Test support only: production code never imports it.
 */
import { ADAPTER_ROWS } from '../registry.ts';

export const isIndexThenDetail = (ats: string): boolean => ADAPTER_ROWS.some((row) => row.ats === ats && row.indexThenDetail);
