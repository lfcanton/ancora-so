/**
 * Click-out route (W5, AC-M1): `/out/{id}?loc={n}` resolves the original
 * posting's apply link from the pinned snapshot and answers 302, uncached.
 * See `lib/out/handler.ts` for the status mapping and privacy rules.
 */
import { handleOutRequest } from '@/lib/out/handler';

export const dynamic = 'force-dynamic';

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return handleOutRequest(request, id);
}
