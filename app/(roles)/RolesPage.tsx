/**
 * One renderer for `/` and the internal bucket route `/r/[bucket]` (W3a2).
 * Resolves the URL state on the server, renders the complete list in the
 * server HTML (AC-R1) from `loadRolesView` (including the empty-state drop
 * suggestion computed server-side), then hydrates RolesPageClient with the
 * same route and view model.
 */
import { requestNow } from '@/lib/data';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import { beaconCountsEvents } from '@/lib/metrics';
import { loadRolesView } from '@/lib/roles-page/empty';
import {
  loadUnavailableView,
  type LoadOptions,
} from '@/lib/roles-page/load';
import type { RolesViewModel } from '@/lib/roles-page/view';
import { TAXONOMY } from '@/lib/taxonomy';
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

/**
 * Async server renderer for `/` and `/r/[bucket]` (row W10a): opens the
 * request's pinned snapshot once (shared with metadata through React cache).
 * When the core cannot load and a pointer was read (AC-RD-9, J165), it renders
 * the delayed state with no rows and blank totals; only no pointer at all
 * renders the generic unavailable state.
 */
export async function RolesPage({
  searchParams,
  pathname = '/',
  regionBucket = null,
  now,
  source,
}: RolesPageProps) {
  const resolved = resolveRolesPage({ searchParams, pathname, regionBucket });
  const serverNow = now ?? requestNow().toISOString();
  const opened = source !== undefined ? null : await getRequestSnapshot();
  let initialView: RolesViewModel;
  if (source !== undefined) {
    initialView = loadRolesView(resolved.state, {
      now: serverNow,
      regionBucket: resolved.regionFromLocation,
      source,
    });
  } else if (opened !== null && opened.ok) {
    initialView = loadRolesView(resolved.state, {
      now: serverNow,
      regionBucket: resolved.regionFromLocation,
      source: opened.source,
    });
  } else {
    initialView = loadUnavailableView({
      now: serverNow,
      cutAt: opened !== null ? opened.cutAt : null,
      taxonomy: TAXONOMY,
    });
  }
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
