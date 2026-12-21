/**
 * Suggest-company route (W7, AC-C2): `POST /api/suggest-company` accepts one
 * `{ name, careersUrl, note?, website? }` body (max 4 KB JSON, `website` is
 * the honeypot) and answers small JSON `{ status }`, uncached. See
 * `lib/requests/suggestionHandler.ts` for validation and privacy rules. Every
 * other method answers 405.
 */
import {
  handleSuggestCompanyRequest,
  methodNotAllowedResponse,
} from '@/lib/requests/suggestionHandler';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return handleSuggestCompanyRequest(request);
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
