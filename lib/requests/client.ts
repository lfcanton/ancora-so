/**
 * Client hooks for the two request-writing routes (W7, AC-D4, AC-C2).
 * No `next/*` and no Node-only APIs here.
 *
 * Both calls POST small JSON with `credentials: 'omit'` (no cookies),
 * `referrerPolicy: 'no-referrer'`, an 8-second timeout and nothing stored on
 * the device. A failure, timeout, abort or unreadable answer resolves to the
 * status `'error'`; callers may only show "sent" when the API answered `sent`.
 * A second call with the same key while the first is in flight shares that
 * promise instead of issuing another request.
 */
import { nameFromCareersUrl } from './careersUrl';
import { isRequestStatus, type RequestStatus } from './status';

export {
  REQUEST_STATUSES,
  isRequestStatus,
  type RequestStatus,
} from './status';

export const REPORT_CLOSED_ENDPOINT = '/api/report-closed';
export const SUGGEST_COMPANY_ENDPOINT = '/api/suggest-company';
export const REQUEST_TIMEOUT_MS = 8000;

const inFlight = new Map<string, Promise<RequestStatus>>();

function postJson(
  endpoint: string,
  body: Record<string, unknown>,
  key: string,
): Promise<RequestStatus> {
  const existing = inFlight.get(key);
  if (existing !== undefined) return existing;

  const promise = new Promise<RequestStatus>((resolve) => {
    let settled = false;
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;

    const finish = (status: RequestStatus) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(status);
    };

    const timer = setTimeout(() => {
      controller?.abort();
      finish('error');
    }, REQUEST_TIMEOUT_MS);

    void (async () => {
      try {
        if (typeof fetch !== 'function') {
          finish('error');
          return;
        }
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          signal: controller?.signal,
        });
        let data: unknown;
        try {
          data = await response.json();
        } catch {
          finish('error');
          return;
        }
        if (
          typeof data === 'object' &&
          data !== null &&
          !Array.isArray(data)
        ) {
          const status = (data as Record<string, unknown>).status;
          if (isRequestStatus(status)) {
            finish(status);
            return;
          }
        }
        finish('error');
      } catch {
        finish('error');
      }
    })();
  });

  inFlight.set(key, promise);
  void promise.finally(() => {
    if (inFlight.get(key) === promise) inFlight.delete(key);
  });
  return promise;
}

/** Report a posting as closed; resolves to the route's response status. */
export function reportClosed(id: string): Promise<RequestStatus> {
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    id.length > 128 ||
    /[\u0000-\u001f\u007f-\u009f]/.test(id)
  ) {
    return Promise.resolve('error');
  }
  return postJson(REPORT_CLOSED_ENDPOINT, { id }, `report:${id}`);
}

/**
 * Accepts either the API-shaped `{ name, careersUrl, note?, website? }` or
 * the SuggestForm values `{ url, note, honeypot }`. The form has no company
 * name field, so when `name` is omitted it is derived from the careers URL's
 * hostname; `honeypot` maps to `website`. The server validates and normalises
 * everything again.
 */
export interface SuggestCompanyInput {
  name?: string;
  careersUrl?: string;
  note?: string;
  website?: string;
  /** SuggestForm alias for `careersUrl`. */
  url?: string;
  /** SuggestForm alias for `website`. */
  honeypot?: string;
}

export interface SuggestCompanyPayload {
  name: string;
  careersUrl: string;
  note: string;
  website: string;
}

function resolveSuggestPayload(
  input: SuggestCompanyInput,
): SuggestCompanyPayload | null {
  if (!input || typeof input !== 'object') return null;
  const careersUrl =
    typeof input.careersUrl === 'string'
      ? input.careersUrl
      : typeof input.url === 'string'
        ? input.url
        : '';
  if (careersUrl.trim() === '') return null;
  const website =
    typeof input.website === 'string'
      ? input.website
      : typeof input.honeypot === 'string'
        ? input.honeypot
        : '';
  const note = typeof input.note === 'string' ? input.note : '';
  const explicitName =
    typeof input.name === 'string' ? input.name.trim() : '';
  const name =
    explicitName.length > 0 ? explicitName : nameFromCareersUrl(careersUrl);
  return { name, careersUrl: careersUrl.trim(), note, website };
}

/** Suggest a company; resolves to the route's response status. */
export function suggestCompany(input: SuggestCompanyInput): Promise<RequestStatus> {
  const payload = resolveSuggestPayload(input);
  if (payload === null) return Promise.resolve('error');
  const key = `suggest:${JSON.stringify(payload)}`;
  return postJson(SUGGEST_COMPANY_ENDPOINT, { ...payload }, key);
}
