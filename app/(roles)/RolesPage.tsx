/**
 * One renderer for `/` and the internal bucket route `/r/[bucket]` (W3a2).
 * Resolves the URL state on the server, renders the complete list in the
 * server HTML (AC-R1) from `loadRolesView` (including the empty-state drop
 * suggestion computed server-side), then hydrates RolesPageClient with the
 * same route and view model.
 */
import { requestNow } from '@/lib/data';
import { beaconCountsEvents } from '@/lib/metrics';
import { loadRolesView } from '@/lib/roles-page/empty';
import type { LoadOptions } from '@/lib/roles-page/load';
import type { RolesViewModel } from '@/lib/roles-page/view';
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
  /** Test seam: snapshot source; production reads the default fixture source. */
  source?: LoadOptions['source'];
}

export function RolesPage({
  searchParams,
  pathname = '/',
  regionBucket = null,
  now,
  source,
}: RolesPageProps) {
  const resolved = resolveRolesPage({ searchParams, pathname, regionBucket });
  const serverNow = now ?? requestNow().toISOString();
  const initialView: RolesViewModel = loadRolesView(resolved.state, {
    now: serverNow,
    regionBucket: resolved.regionFromLocation,
    ...(source !== undefined ? { source } : {}),
  });
  const countsEvents = beaconCountsEvents();

  return (
    <RolesPageClient
      initialRoute={resolved.route}
      initialView={initialView}
      regionFromLocation={resolved.regionFromLocation}
      regionBucket={regionBucket}
      beaconCountsEvents={countsEvents}
    />
  );
}

export default RolesPage;
