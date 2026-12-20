/**
 * One renderer for `/` and the internal bucket route `/r/[bucket]` (W3a2).
 * Resolves the URL state on the server, renders the complete list in the
 * server HTML (AC-R1) from `loadResults`, then hydrates RolesPageClient with
 * the same route and view model.
 */
import { requestNow } from '@/lib/data';
import {
  loadResults,
  type RolesViewModel,
} from '@/lib/roles-page/load';
import RolesPageClient from './RolesPageClient';
import {
  resolveRolesPage,
  type RolesSearchParams,
} from './routeState';

export interface RolesPageProps {
  searchParams: RolesSearchParams;
  pathname?: string;
  regionBucket?: string | null;
  /** Test seam: request time as ISO; production reads the request clock. */
  now?: string;
}

export function RolesPage({
  searchParams,
  pathname = '/',
  regionBucket = null,
  now,
}: RolesPageProps) {
  const resolved = resolveRolesPage({ searchParams, pathname, regionBucket });
  const serverNow = now ?? requestNow().toISOString();
  const initialView: RolesViewModel = loadResults(resolved.state, {
    now: serverNow,
    regionBucket: resolved.regionFromLocation,
  });

  return (
    <RolesPageClient
      initialRoute={resolved.route}
      initialView={initialView}
      regionFromLocation={resolved.regionFromLocation}
      regionBucket={regionBucket}
    />
  );
}

export default RolesPage;
