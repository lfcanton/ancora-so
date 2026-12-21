/**
 * Test-only seam state route (W11, AC-A3): `GET /api/__e2e/state` returns the
 * aggregate in-memory counters only when `JB_E2E=1` is set; otherwise 404.
 * Thin wrapper over `lib/e2e/seam.ts`.
 */
import { seamStateResponse } from '@/lib/e2e/seam';

export const dynamic = 'force-dynamic';

export function GET(): Response {
  return seamStateResponse();
}
