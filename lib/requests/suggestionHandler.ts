/**
 * `/api/suggest-company` route logic (W7, AC-C2, §4.3), kept out of `next/*`.
 *
 * Accepts only `{ name, careersUrl, note?, website? }` as JSON, at most 4 KB.
 * `website` is the honeypot: when non-empty the route answers `{ status: 'sent' }`
 * neutrally and stores nothing, so a bot cannot tell. `name` is 2–120 chars
 * after stripping control characters and trimming; `careersUrl` is re-validated
 * and normalised on the server via the shared `validateCareersUrl`; `note` is
 * at most 500 chars with control characters stripped. New suggestions are
 * stored with status "new"; the daily limit is 5 per salted IP hash (HTTP 429
 * with `Retry-After`). With the production no-store default the answer is
 * `{ status: 'unavailable' }` (HTTP 503), never `sent`.
 *
 * Every response is small JSON `{ status }`, `Cache-Control: no-store`, never
 * echoes input and never carries a raw IP.
 */
import { recordSeamRejection } from '../e2e/seam';
import { normalizeCareersUrl } from './careersUrl';
import {
  MAX_SUGGEST_REQUEST_BODY_BYTES,
  methodNotAllowedResponse,
  readJsonObject,
  retryAfterSeconds,
  statusResponse,
  stripControlChars,
  utcDay,
} from './http';
import { clientIpFromRequest, hashIp } from './ipHash';
import { requestNow } from '../data';
import {
  MAX_SUGGESTION_NAME_LENGTH,
  MAX_SUGGESTION_NOTE_LENGTH,
  MIN_SUGGESTION_NAME_LENGTH,
  getSuggestionSink,
  suggestionSinkIsAvailable,
  type SuggestionSink,
} from './suggestion';

export { methodNotAllowedResponse };

export interface SuggestCompanyDeps {
  now?: () => Date;
  sink?: SuggestionSink;
  hashIp?: (ip: string, now: Date) => string;
  clientIp?: (request: Request) => string;
}

function defaultDeps(): Required<SuggestCompanyDeps> {
  return {
    now: requestNow,
    sink: getSuggestionSink(),
    hashIp,
    clientIp: clientIpFromRequest,
  };
}

const ALLOWED_KEYS: ReadonlySet<string> = new Set([
  'name',
  'careersUrl',
  'note',
  'website',
]);

export async function handleSuggestCompanyRequest(
  request: Request,
  overrides?: SuggestCompanyDeps,
): Promise<Response> {
  if (request.method !== 'POST') return methodNotAllowedResponse();
  try {
    const deps: Required<SuggestCompanyDeps> = {
      ...defaultDeps(),
      ...overrides,
    };
    const parsed = await readJsonObject(request, MAX_SUGGEST_REQUEST_BODY_BYTES);
    if (!parsed.ok) {
      recordSeamRejection('suggestion');
      return statusResponse(400, 'error');
    }
    const record = parsed.value;
    for (const key of Object.keys(record)) {
      if (!ALLOWED_KEYS.has(key)) {
        recordSeamRejection('suggestion');
        return statusResponse(400, 'error');
      }
    }

    // Honeypot: a non-empty `website` answers sent neutrally, stores nothing.
    if ('website' in record && record.website !== undefined) {
      if (typeof record.website !== 'string') {
        recordSeamRejection('suggestion');
        return statusResponse(400, 'error');
      }
      if (record.website.length > 0) {
        recordSeamRejection('suggestion');
        return statusResponse(200, 'sent');
      }
    }

    if (typeof record.name !== 'string') {
      recordSeamRejection('suggestion');
      return statusResponse(400, 'error');
    }
    const name = stripControlChars(record.name).trim();
    if (
      name.length < MIN_SUGGESTION_NAME_LENGTH ||
      name.length > MAX_SUGGESTION_NAME_LENGTH
    ) {
      recordSeamRejection('suggestion');
      return statusResponse(400, 'error');
    }

    if (typeof record.careersUrl !== 'string') {
      recordSeamRejection('suggestion');
      return statusResponse(400, 'error');
    }
    const careersUrl = normalizeCareersUrl(record.careersUrl);
    if (careersUrl === null) {
      recordSeamRejection('suggestion');
      return statusResponse(400, 'error');
    }

    let note = '';
    if ('note' in record && record.note !== undefined) {
      if (typeof record.note !== 'string') {
        recordSeamRejection('suggestion');
        return statusResponse(400, 'error');
      }
      note = stripControlChars(record.note).trim();
      if (note.length > MAX_SUGGESTION_NOTE_LENGTH) {
        recordSeamRejection('suggestion');
        return statusResponse(400, 'error');
      }
    }

    const now = deps.now();
    const day = utcDay(now);
    if (day === null) {
      recordSeamRejection('suggestion');
      return statusResponse(500, 'error');
    }

    const sink = deps.sink;
    if (!suggestionSinkIsAvailable(sink)) {
      recordSeamRejection('suggestion');
      return statusResponse(503, 'unavailable');
    }
    const ipHash = deps.hashIp(deps.clientIp(request), now);
    const outcome = await sink.recordSuggestion({
      day,
      name,
      careersUrl,
      note,
      ipHash,
    });
    if (outcome === 'created' || outcome === 'duplicate') {
      return statusResponse(200, 'sent');
    }
    if (outcome === 'limited') {
      recordSeamRejection('suggestion');
      return statusResponse(429, 'limited', {
        'Retry-After': retryAfterSeconds(now),
      });
    }
    recordSeamRejection('suggestion');
    return statusResponse(500, 'error');
  } catch {
    // Never echo input or leak an error: answer the small neutral JSON shape.
    recordSeamRejection('suggestion');
    return statusResponse(500, 'error');
  }
}
