import { getResults } from '../lib/data';
import { allRolesFilters } from '../lib/filters';

export function readPostings(now: string) {
  return getResults({ filters: allRolesFilters() }, { now });
}
