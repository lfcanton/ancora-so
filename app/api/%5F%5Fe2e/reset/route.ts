/**
 * Test-only seam reset route (W11, AC-A3): `POST /api/__e2e/reset` clears the
 * in-memory counters only when `JB_E2E=1` is set; otherwise 404. Thin wrapper
 * over `lib/e2e/seam.ts`.
 */
import { seamResetResponse } from '@/lib/e2e/seam';

export const dynamic = 'force-dynamic';

export function POST(): Response {
  return seamResetResponse();
}
