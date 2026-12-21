/**
 * Report-closed route (W7, AC-D4): `POST /api/report-closed` accepts one
 * `{ "id": string }` body (max 1 KB JSON) and answers small JSON `{ status }`,
 * uncached. See `lib/requests/recheckHandler.ts` for validation and privacy
 * rules. Every other method answers 405.
 */
import {
  handleReportClosedRequest,
  methodNotAllowedResponse,
} from '@/lib/requests/recheckHandler';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return handleReportClosedRequest(request);
}

export function GET(): Response {
  return methodNotAllowedResponse();
}

export function HEAD(): Response {
  return methodNotAllowedResponse();
}

export function PUT(): Response {
  return methodNotAllowedResponse();
}

export function PATCH(): Response {
  return methodNotAllowedResponse();
}

export function DELETE(): Response {
  return methodNotAllowedResponse();
}

export function OPTIONS(): Response {
  return methodNotAllowedResponse();
}
