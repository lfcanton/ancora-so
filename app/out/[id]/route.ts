/**
 * Click-out route (W5, AC-M1): `/out/{id}?loc={n}` resolves the original
 * posting's apply link from the pinned snapshot and answers 302, uncached.
 * See `lib/out/handler.ts` for the status mapping and privacy rules.
 */
import { getJob, requestNow, resolveOut } from '@/lib/data';
import { getRequestSnapshot } from '@/app/requestSnapshot';
import {
  handleOutRequest,
  outUnavailableResponse,
} from '@/lib/out/handler';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  const now = requestNow();
  const opened = await getRequestSnapshot();
  if (!opened.ok) return outUnavailableResponse();
  const ready = await opened.ensureDetails([id]);
  if (!ready) return outUnavailableResponse();
  return handleOutRequest(request, id, {
    now: () => now,
    resolveOut: (targetId, loc, options) =>
      resolveOut(targetId, loc, { now: options.now, source: opened.source }),
    getJob: (targetId, options) =>
      getJob(targetId, { now: options.now, source: opened.source }),
  });
}
