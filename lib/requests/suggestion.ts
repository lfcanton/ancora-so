/**
 * Company-suggestion port (W7, AC-C2, §4.3). No `next/*` here.
 *
 * Suggestions are stored with status `"new"`. The daily limit is 5 per salted
 * IP hash per UTC day; a duplicate careers URL already stored answers
 * `duplicate` without consuming a limit slot. The port never sees a raw IP:
 * only the 16-hex salted hash.
 *
 * Redis does not exist yet (S1). The dev/test default is a bounded in-memory
 * sink; the production default stores nothing and the route answers
 * `{ status: 'unavailable' }`, never `sent`.
 */
import {
  getOrRegisterSeamSuggestionSink,
  isE2eEnabled,
  type SeamEnv,
} from '../e2e/seam';
import { normalizeCareersUrl } from './careersUrl';
import { isValidDay, stripControlChars } from './http';
import {
  InMemoryDailyRateLimiter,
  SUGGEST_DAILY_LIMIT,
  type RateLimiter,
} from './rateLimit';

export interface SuggestionInput {
  /** UTC calendar day, `YYYY-MM-DD`, from the server clock. */
  day: string;
  /** Company name, already trimmed and control-stripped by the handler. */
  name: string;
  /** Normalised https careers URL, already validated by the handler. */
  careersUrl: string;
  /** Optional note, already trimmed/control-stripped ('' when absent). */
  note: string;
  /** 16 lowercase hex HMAC-SHA-256 hash of the client IP; never the raw IP. */
  ipHash: string;
}

export type SuggestionResult = 'created' | 'limited' | 'duplicate';

export interface SuggestionSink {
  recordSuggestion(
    input: SuggestionInput,
  ): SuggestionResult | Promise<SuggestionResult>;
}

export const REQUEST_IP_HASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_SUGGESTION_ENTRIES = 1000;
export const MAX_SUGGESTION_NAME_LENGTH = 120;
export const MIN_SUGGESTION_NAME_LENGTH = 2;
export const MAX_SUGGESTION_NOTE_LENGTH = 500;

const IP_HASH_PATTERN = /^[0-9a-f]{16}$/;

function isValidSuggestionInput(
  input: SuggestionInput | null | undefined,
): input is SuggestionInput {
  if (!input || typeof input !== 'object') return false;
  const { day, name, careersUrl, note, ipHash } = input;
  if (!isValidDay(day)) return false;
  if (typeof name !== 'string') return false;
  const trimmedName = stripControlChars(name).trim();
  if (
    trimmedName.length < MIN_SUGGESTION_NAME_LENGTH ||
    trimmedName.length > MAX_SUGGESTION_NAME_LENGTH
  ) {
    return false;
  }
  if (typeof careersUrl !== 'string') return false;
  const normalized = normalizeCareersUrl(careersUrl);
  if (normalized === null) return false;
  if (typeof note !== 'string') return false;
  if (note.length > MAX_SUGGESTION_NOTE_LENGTH) return false;
  return typeof ipHash === 'string' && IP_HASH_PATTERN.test(ipHash);
}

export interface SuggestionEntry {
  day: string;
  name: string;
  careersUrl: string;
  note: string;
  /** Dropped to null once the suggestion is 7 days old. */
  ipHash: string | null;
  /** AC-C2: every new suggestion is stored with status "new". */
  status: 'new';
  recordedAtMs: number;
}

export interface InMemorySuggestionSinkOptions {
  /** Defaults to a bounded in-memory daily limiter with limit 5. */
  limiter?: RateLimiter;
  /** Clock for 7-day hash retention and entries. */
  now?: () => number;
  limit?: number;
}

/**
 * Bounded in-memory sink for dev and tests (never the production sink before
 * S1). Extra identifier fields are ignored and never stored. Entries older
 * than 7 days keep the suggestion but lose their IP hash.
 */
export class InMemorySuggestionSink implements SuggestionSink {
  private items: SuggestionEntry[] = [];
  private readonly limiter: RateLimiter;
  private readonly now: () => number;

  constructor(options: InMemorySuggestionSinkOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.limiter =
      options.limiter ??
      new InMemoryDailyRateLimiter(options.limit ?? SUGGEST_DAILY_LIMIT);
  }

  recordSuggestion(input: SuggestionInput): SuggestionResult {
    if (!isValidSuggestionInput(input)) return 'limited';
    const nowMs = this.now();
    if (!Number.isFinite(nowMs)) return 'limited';
    this.dropOldHashes(nowMs);

    const normalizedUrl = normalizeCareersUrl(input.careersUrl) as string;
    const duplicate = this.items.find(
      (entry) => entry.careersUrl === normalizedUrl,
    );
    if (duplicate !== undefined) return 'duplicate';

    const allowed = this.limiter.allow({ ipHash: input.ipHash, nowMs });
    if (!allowed) return 'limited';

    if (this.items.length >= MAX_SUGGESTION_ENTRIES) {
      this.items.shift();
    }
    this.items.push({
      day: input.day,
      name: stripControlChars(input.name).trim(),
      careersUrl: normalizedUrl,
      note: stripControlChars(input.note).trim(),
      ipHash: input.ipHash,
      status: 'new',
      recordedAtMs: nowMs,
    });
    return 'created';
  }

  private dropOldHashes(nowMs: number): void {
    for (const entry of this.items) {
      if (
        entry.ipHash !== null &&
        nowMs - entry.recordedAtMs >= REQUEST_IP_HASH_RETENTION_MS
      ) {
        entry.ipHash = null;
      }
    }
  }

  /** Read-only view for tests and dev introspection; never contains a raw IP. */
  entries(): SuggestionEntry[] {
    return this.items.map((entry) => ({ ...entry }));
  }

  get size(): number {
    return this.items.length;
  }

  clear(): void {
    this.items = [];
    (this.limiter as { clear?: () => void }).clear?.();
  }
}

/**
 * Production default until S1: stores nothing. The route checks
 * `suggestionSinkIsAvailable` and answers `{ status: 'unavailable' }`; if
 * called directly this safe fallback refuses the write (`limited`).
 */
export class UnavailableSuggestionSink implements SuggestionSink {
  recordSuggestion(): SuggestionResult {
    return 'limited';
  }
}

/** True when the sink actually keeps suggestions (false for the production default). */
export function suggestionSinkIsAvailable(sink: SuggestionSink): boolean {
  return !(sink instanceof UnavailableSuggestionSink);
}

/** Single swap point for the active sink. S1 replaces the production branch. */
export function createDefaultSuggestionSink(
  nodeEnv: string | undefined = process.env.NODE_ENV,
  env: SeamEnv = process.env,
): SuggestionSink {
  if (isE2eEnabled(env)) {
    return getOrRegisterSeamSuggestionSink(
      () =>
        new InMemorySuggestionSink({
          limiter: new InMemoryDailyRateLimiter(SUGGEST_DAILY_LIMIT),
        }),
    );
  }
  if (nodeEnv === 'production') return new UnavailableSuggestionSink();
  return new InMemorySuggestionSink({
    limiter: new InMemoryDailyRateLimiter(SUGGEST_DAILY_LIMIT),
  });
}

let activeSuggestionSink: SuggestionSink = createDefaultSuggestionSink();

export function getSuggestionSink(): SuggestionSink {
  return activeSuggestionSink;
}

/** Test/S1 seam: replace the active sink. */
export function setSuggestionSink(sink: SuggestionSink): void {
  activeSuggestionSink = sink;
}

/** Restore the environment default (tests). */
export function resetSuggestionSink(): void {
  activeSuggestionSink = createDefaultSuggestionSink();
}
