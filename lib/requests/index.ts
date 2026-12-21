/**
 * Request-writing ports, validators and hooks (W7, AC-D4, AC-C2). No `next/*`.
 *
 * Server-only pieces (`ipHash.ts`, the route handlers) import `node:crypto`
 * or `lib/data`; client components import `careersUrl.ts`, `client.ts` and
 * the hooks directly, never this barrel.
 */
export {
  MAX_CAREERS_URL_LENGTH,
  SUGGEST_URL_INVALID,
  SUGGEST_URL_REQUIRED,
  nameFromCareersUrl,
  normalizeCareersUrl,
  validateCareersUrl,
} from './careersUrl';
export {
  REPORT_CLOSED_ENDPOINT,
  REQUEST_STATUSES,
  REQUEST_TIMEOUT_MS,
  SUGGEST_COMPANY_ENDPOINT,
  isRequestStatus,
  reportClosed,
  suggestCompany,
  type RequestStatus,
  type SuggestCompanyInput,
  type SuggestCompanyPayload,
} from './client';
export {
  MAX_JOB_ID_LENGTH,
  MAX_REQUEST_BODY_BYTES,
  MAX_SUGGEST_REQUEST_BODY_BYTES,
  isValidJobId,
  retryAfterSeconds,
  stripControlChars,
  utcDay,
} from './http';
export {
  IP_HASH_LENGTH,
  IP_SALT_RETENTION_DAYS,
  clientIpFromRequest,
  hashIp,
  hashRequestIp,
  ipSaltDay,
  resetIpSaltMemoryForTests,
} from './ipHash';
export {
  MAX_RATE_LIMIT_KEYS,
  RATE_LIMIT_DAYS_KEPT,
  RECHECK_DAILY_LIMIT,
  SUGGEST_DAILY_LIMIT,
  DenyAllRateLimiter,
  InMemoryDailyRateLimiter,
  createDefaultDailyRateLimiter,
  rateLimitDay,
  type RateLimiter,
  type RateLimitInput,
} from './rateLimit';
export {
  InMemoryRecheckSink,
  MAX_RECHECK_ENTRIES,
  RECHECK_MERGE_WINDOW_MS,
  UnavailableRecheckSink,
  createDefaultRecheckSink,
  getRecheckSink,
  recheckSinkIsAvailable,
  resetRecheckSink,
  setRecheckSink,
  type RecheckEntry,
  type RecheckInput,
  type RecheckResult,
  type RecheckSink,
} from './recheck';
export {
  InMemorySuggestionSink,
  MAX_SUGGESTION_ENTRIES,
  MAX_SUGGESTION_NAME_LENGTH,
  MAX_SUGGESTION_NOTE_LENGTH,
  MIN_SUGGESTION_NAME_LENGTH,
  UnavailableSuggestionSink,
  createDefaultSuggestionSink,
  getSuggestionSink,
  resetSuggestionSink,
  setSuggestionSink,
  suggestionSinkIsAvailable,
  type SuggestionEntry,
  type SuggestionInput,
  type SuggestionResult,
  type SuggestionSink,
} from './suggestion';
export { useReportClosed, type ReportUiState } from './useReportClosed';
export { useSuggest, type UseSuggestResult, type SuggestUiStatus } from './useSuggest';
export {
  handleReportClosedRequest,
  methodNotAllowedResponse,
  type ReportClosedDeps,
} from './recheckHandler';
export {
  handleSuggestCompanyRequest,
  type SuggestCompanyDeps,
} from './suggestionHandler';
