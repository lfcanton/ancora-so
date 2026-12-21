/**
 * Anonymous metrics beacon route (W6, AC-M2, AC-M3): `POST /api/beacon`
 * accepts one view or one alert-interest payload and always answers 204 with
 * an empty body, uncached. See `lib/metrics/beaconHandler.ts` for the
 * validation and privacy rules. Every other method answers 405.
 */
import {
  handleBeaconRequest,
  methodNotAllowedResponse,
} from '@/lib/metrics/beaconHandler';

export const dynamic = 'force-dynamic';

export async function POST(request: Request): Promise<Response> {
  return handleBeaconRequest(request);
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
