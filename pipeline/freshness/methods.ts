/**
 * How each ATS is checked, and what an answer means (row D22, AC-F5). PURE: an answer arrives as plain values (status, headers, bytes); nothing here makes a request or reads a clock
 * (the poll's `now` is a parameter).
 *
 * THE ONE TABLE, `METHOD_BY_ATS`: per ATS the method, the URL builder, the "open" test and the "closed" test, in one place. The URL builders and the closure tests are the ADAPTERS' OWN
 * (exported from their folders, no copy): the sample asks the very URL the adapter asks and reads "closed" with the evidence of its `notFound.ts`. To use another endpoint for an ATS later
 * (a documented single-job one, say), change its entry here and nowhere else.
 *
 *   greenhouse  `single_job`  `GET boards-api.greenhouse.io/v1/boards/{slug}/jobs/{id}` (the adapter's detail call; `docs/briefs/row-d7-samples/` records its 200 and its 404).
 *   workday     `single_job`  `GET {host}/wday/cxs/{tenant}/{site}{externalPath}` (the adapter's detail call). `externalPath` is NOT stored: it is read back from the public posting URL (UNVERIFIED
 *               live). The adapter never reports a definitive not-found for Workday (D26d-4), so this method can say `open` or `unverifiable`, never `closed`, until a real body is captured.
 *   lever, ashby, recruitee, personio  `board_list`  ONE fresh GET of the board's own public list (the adapter's URL), shared by every sampled posting of the board. No single-job endpoint of these
 *               is recorded in the repo and none is guessed.
 *
 * VERDICTS. `open`: the posting is there. `closed`: a definitive not-found of a single-job call (the adapter's own evidence), or a COMPLETE, usable list that does not name it. `unverifiable`: anything
 * else, with a reason of a closed enum. It is NEVER counted as open or as closed. A list that is empty, or that the classifier's own suspect rule would doubt (`suspectReason`), is `unverifiable` for every
 * posting of the board: an outage or a stale cache must not read as a closure.
 */
import { isDefinitiveNotFound as ashbyNotFound, PROBE_BODY_LIMIT as ASHBY_PROBE_LIMIT } from '../adapters/ashby/notFound.ts';
import { ashbyBoardUrl, ASHBY_HOST, ASHBY_MAX_RESPONSE_BYTES, SLUG_PATTERN as ASHBY_SLUG } from '../adapters/ashby/adapter.ts';
import { parseBoard as parseAshby } from '../adapters/ashby/parse.ts';
import { isDefinitiveNotFound as greenhouseNotFound, PROBE_BODY_LIMIT as GREENHOUSE_PROBE_LIMIT } from '../adapters/greenhouse/notFound.ts';
import { greenhouseJobUrl, GREENHOUSE_HOST, SLUG_PATTERN as GREENHOUSE_SLUG } from '../adapters/greenhouse/adapter.ts';
import { isDefinitiveNotFound as leverNotFound, PROBE_BODY_LIMIT as LEVER_PROBE_LIMIT } from '../adapters/lever/notFound.ts';
import { leverBoardUrl, LEVER_HOSTS, LEVER_MAX_RESPONSE_BYTES, SLUG_PATTERN as LEVER_SLUG } from '../adapters/lever/adapter.ts';
import { parseBoard as parseLever } from '../adapters/lever/parse.ts';
import { isXmlContentType } from '../adapters/personio/contentType.ts';
import { isDefinitiveNotFound as personioNotFound, PROBE_BODY_LIMIT as PERSONIO_PROBE_LIMIT } from '../adapters/personio/notFound.ts';
import { personioBoardUrl, personioHost, PERSONIO_DOMAINS, PERSONIO_MAX_RESPONSE_BYTES, SLUG_PATTERN as PERSONIO_SLUG } from '../adapters/personio/adapter.ts';
import { parseFeedBytes as parsePersonio } from '../adapters/personio/parse.ts';
import { isDefinitiveNotFound as recruiteeNotFound, PROBE_BODY_LIMIT as RECRUITEE_PROBE_LIMIT } from '../adapters/recruitee/notFound.ts';
import { recruiteeBoardUrl, recruiteeHost, RECRUITEE_MAX_RESPONSE_BYTES, SLUG_PATTERN as RECRUITEE_SLUG } from '../adapters/recruitee/adapter.ts';
import { parseBoard as parseRecruitee } from '../adapters/recruitee/parse.ts';
import { isListed as recruiteeIsListed } from '../adapters/recruitee/posting.ts';
import { challengeSign } from '../adapters/workday/challenge.ts';
import { isJsonContentType } from '../adapters/workday/contentType.ts';
import { MIN_REQUEST_GAP_MS as WORKDAY_GAP_MS, workdayDetailUrl } from '../adapters/workday/adapter.ts';
import { isDefinitiveNotFound as workdayNotFound } from '../adapters/workday/notFound.ts';
import { isSafeExternalPath, parseDetail as parseWorkdayDetail } from '../adapters/workday/parse.ts';
import { findTenant } from '../adapters/workday/tenants.ts';
import { suspectReason } from '../core/classifyFetch.ts';
import type { Method, Reason, SampledPosting } from './types.ts';

/** What one request came to: the final status, the headers, the complete body bytes and the URL of the last request. */
export interface Answer {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  readonly body: Uint8Array;
  readonly finalUrl: string;
}

export type Verdict = { readonly kind: 'open' } | { readonly kind: 'closed' } | { readonly kind: 'unverifiable'; readonly reason: Reason };

/** What a check needs to know about the posting. */
export type Target = Pick<SampledPosting, 'ats' | 'host' | 'slug' | 'externalId' | 'applyUrl'>;
/** What a list check needs to know about the board. */
export interface BoardTarget {
  readonly host: string;
  readonly slug: string;
  readonly lastJobCount: number | null;
}

export interface SingleJobEntry {
  readonly method: 'single_job';
  /** One line: why this method for this ATS and where its URL shape comes from. */
  readonly why: string;
  readonly accept: string;
  /** The adapter's own minimum gap between two requests to the host (Workday), or null. */
  readonly minGapMs: number | null;
  /** The request URL, or null when this posting cannot be checked this way (a host or slug the adapter would refuse, a path that is not known). */
  readonly url: (target: Target) => string | null;
  /** A 200 answer: `'open'`, or the reason it does not say so. */
  readonly open: (answer: Answer, target: Target) => 'open' | Reason;
  /** The ATS's own definitive "no such posting" answer. */
  readonly closed: (answer: Answer) => boolean;
  /** An ATS-specific bot challenge (checked before anything else is read). */
  readonly challenge?: (answer: Answer) => boolean;
}

export type Listed = { readonly ids: readonly string[] } | { readonly reason: Reason };

export interface BoardListEntry {
  readonly method: 'board_list';
  readonly why: string;
  readonly accept: string;
  /** The byte cap of the list, as the adapter's. */
  readonly maxBytes: number;
  readonly url: (board: BoardTarget) => string | null;
  /** A 200 answer: the ids of the postings the list shows as LISTED, or the reason it is not a usable list. */
  readonly listed: (answer: Answer, now: Date) => Listed;
  /** The ATS's own definitive "no such board" answer. */
  readonly boardGone: (answer: Answer) => boolean;
}

export type MethodEntry = SingleJobEntry | BoardListEntry;

// ---------------------------------------------------------------------------------------------------------------------------------------
// Small readers
// ---------------------------------------------------------------------------------------------------------------------------------------

/** The text of the body as `Response.text()` gives it (a leading BOM consumed): what a JSON parser reads. */
const textOf = (answer: Answer): string => new TextDecoder('utf-8').decode(answer.body);
/** The text with a leading BOM kept: what the not-found probes of the adapters read. */
const rawTextOf = (answer: Answer): string => new TextDecoder('utf-8', { ignoreBOM: true }).decode(answer.body);
const contentTypeOf = (answer: Answer): string | null => answer.headers.get('content-type');
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/** The probe body of a 404: the text when it fits the adapter's cap (a longer one is never judged by halves), else null. */
const probeBody = (answer: Answer, limit: number): string | null => {
  const text = rawTextOf(answer);
  return text.length <= limit ? text : null;
};

/**
 * What no ATS-specific rule is needed to see: a redirect (never followed: the sample asks one URL), a bot challenge mark, a 429, a 5xx. `requestedUrl` is the URL asked for: an answer whose final
 * URL differs came from somewhere else and is not evidence about this posting.
 */
export function commonReason(answer: Answer, requestedUrl: string): Reason | null {
  if (answer.finalUrl !== requestedUrl) return 'redirect';
  if (answer.status >= 300 && answer.status <= 399) return 'redirect';
  if (answer.headers.get('cf-mitigated') !== null) return 'challenge';
  if (answer.status === 429) return 'rate_limited';
  if (answer.status >= 500) return 'server_error';
  return null;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// Workday's path
// ---------------------------------------------------------------------------------------------------------------------------------------

/**
 * The `externalPath` of a Workday posting (`/job/{place}/{title}_{id}`), read back from its public URL (`https://{host}/{locale}/{site}/job/...`): the adapter stores the URL, not the path.
 * UNVERIFIED live (the recorded fixtures are synthetic): a URL of another shape gives null and the posting is `unverifiable: no_check_url`, never a guessed path.
 */
export function workdayExternalPath(applyUrl: string | null, host: string, slug: string): string | null {
  if (applyUrl === null) return null;
  let url: URL;
  try {
    url = new URL(applyUrl);
  } catch {
    return null;
  }
  if (url.hostname.toLowerCase() !== host) return null;
  const marker = `/${slug}/job/`;
  const at = url.pathname.indexOf(marker);
  if (at < 0) return null;
  const path = url.pathname.slice(at + slug.length + 1);
  return isSafeExternalPath(path) ? path : null;
}

// ---------------------------------------------------------------------------------------------------------------------------------------
// THE TABLE
// ---------------------------------------------------------------------------------------------------------------------------------------

const JSON_ACCEPT = 'application/json';

const greenhouse: SingleJobEntry = {
  method: 'single_job',
  why: 'the Job Board API has a per-job endpoint that the adapter already calls (greenhouse/adapter.ts); its 200 and its 404 are recorded in docs/briefs/row-d7-samples/ (detail-*.sample.json, not-found.sample.json)',
  accept: JSON_ACCEPT,
  minGapMs: null,
  url: (t) => (t.host === GREENHOUSE_HOST && GREENHOUSE_SLUG.test(t.slug) && /^\d{1,20}$/.test(t.externalId) ? greenhouseJobUrl(t.slug, t.externalId) : null),
  open: (answer, target) => {
    if (!isJsonContentType(contentTypeOf(answer))) return 'content_type';
    let body: unknown;
    try {
      body = JSON.parse(textOf(answer));
    } catch {
      return 'malformed';
    }
    if (!isRecord(body) || typeof body.id !== 'number' || !Number.isSafeInteger(body.id)) return 'malformed';
    return String(body.id) === target.externalId ? 'open' : 'wrong_posting';
  },
  closed: (answer) => answer.status === 404 && greenhouseNotFound({ status: answer.status, contentType: contentTypeOf(answer), bodyText: probeBody(answer, GREENHOUSE_PROBE_LIMIT) }),
};

const workday: SingleJobEntry = {
  method: 'single_job',
  why: 'the career site has a per-posting JSON endpoint that the adapter already calls (workday/adapter.ts); the path is read back from the posting URL (unverified live), and no real answer is recorded (the fixtures are synthetic)',
  accept: JSON_ACCEPT,
  minGapMs: WORKDAY_GAP_MS,
  url: (t) => {
    if (findTenant(t.host, t.slug) === undefined) return null;
    const path = workdayExternalPath(t.applyUrl, t.host, t.slug);
    return path === null ? null : workdayDetailUrl(t.host, t.slug, path);
  },
  challenge: (answer) => challengeSign({ status: answer.status, header: (name) => answer.headers.get(name), bodyText: answer.status === 200 ? textOf(answer) : null }) !== null,
  open: (answer, target) => {
    if (!isJsonContentType(contentTypeOf(answer))) return 'content_type';
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(answer.body);
    } catch {
      return 'malformed';
    }
    const parsed = parseWorkdayDetail(text);
    if (parsed.kind !== 'ok') return 'malformed';
    const id = parsed.value.jobReqId;
    return id !== null && id !== target.externalId ? 'wrong_posting' : 'open';
  },
  // The adapter never reports a definitive not-found for Workday (D26d-4): its answer is false for every input, so a 404 here is `unverifiable: not_found_unconfirmed`.
  closed: (answer) => workdayNotFound({ status: answer.status, contentType: contentTypeOf(answer), bodyText: null }),
};

/** A JSON list: the content type must say JSON, the body must parse with the adapter's own parser. */
function jsonList(answer: Answer, ids: (text: string) => readonly string[] | null): Listed {
  if (!isJsonContentType(contentTypeOf(answer))) return { reason: 'content_type' };
  const found = ids(textOf(answer));
  return found === null ? { reason: 'malformed' } : { ids: found };
}

const lever: BoardListEntry = {
  method: 'board_list',
  why: 'no single-posting endpoint is recorded for Lever; one fresh GET of the board feed the adapter reads (lever/adapter.ts, docs/briefs/row-d8a-samples/)',
  accept: JSON_ACCEPT,
  maxBytes: LEVER_MAX_RESPONSE_BYTES,
  url: (b) => (LEVER_HOSTS.includes(b.host) && LEVER_SLUG.test(b.slug) ? leverBoardUrl(b.host, b.slug) : null),
  listed: (answer) =>
    jsonList(answer, (text) => {
      const parsed = parseLever(text);
      return parsed.kind === 'ok' ? parsed.value.map((posting) => posting.id) : null;
    }),
  boardGone: (answer) => answer.status === 404 && leverNotFound({ status: answer.status, contentType: contentTypeOf(answer), bodyText: probeBody(answer, LEVER_PROBE_LIMIT) }),
};

const ashby: BoardListEntry = {
  method: 'board_list',
  why: 'no single-posting endpoint is recorded for Ashby; one fresh GET of the board feed the adapter reads (ashby/adapter.ts, docs/briefs/row-d8b-samples/); an unlisted job counts as not there',
  accept: JSON_ACCEPT,
  maxBytes: ASHBY_MAX_RESPONSE_BYTES,
  url: (b) => (b.host === ASHBY_HOST && ASHBY_SLUG.test(b.slug) ? ashbyBoardUrl(b.host, b.slug) : null),
  listed: (answer) =>
    jsonList(answer, (text) => {
      const parsed = parseAshby(text);
      return parsed.kind === 'ok' ? parsed.value.filter((posting) => posting.isListed).map((posting) => posting.id) : null;
    }),
  boardGone: (answer) => answer.status === 404 && ashbyNotFound({ status: answer.status, contentType: contentTypeOf(answer), bodyText: probeBody(answer, ASHBY_PROBE_LIMIT), headers: answer.headers }),
};

const recruitee: BoardListEntry = {
  method: 'board_list',
  why: 'no single-posting endpoint is recorded for Recruitee; one fresh GET of the offers feed the adapter reads (recruitee/adapter.ts, docs/briefs/row-d8c-samples/); an offer that is not published or is past its close time counts as not there',
  accept: JSON_ACCEPT,
  maxBytes: RECRUITEE_MAX_RESPONSE_BYTES,
  url: (b) => (RECRUITEE_SLUG.test(b.slug) && b.host === recruiteeHost(b.slug) ? recruiteeBoardUrl(b.host) : null),
  listed: (answer, now) =>
    jsonList(answer, (text) => {
      const parsed = parseRecruitee(text);
      return parsed.kind === 'ok' ? parsed.value.filter((offer) => recruiteeIsListed(offer, now)).map((offer) => String(offer.id)) : null;
    }),
  boardGone: (answer) => answer.status === 404 && recruiteeNotFound({ status: answer.status, contentType: contentTypeOf(answer), bodyText: probeBody(answer, RECRUITEE_PROBE_LIMIT), headers: answer.headers }),
};

const personio: BoardListEntry = {
  method: 'board_list',
  why: 'no single-posting endpoint is recorded for Personio; one fresh GET of the XML feed the adapter reads (personio/adapter.ts, docs/briefs/row-d8d-samples/)',
  accept: 'application/xml, text/xml',
  maxBytes: PERSONIO_MAX_RESPONSE_BYTES,
  url: (b) => (PERSONIO_SLUG.test(b.slug) && PERSONIO_DOMAINS.some((domain) => b.host === personioHost(b.slug, domain)) ? personioBoardUrl(b.host) : null),
  listed: (answer) => {
    if (!isXmlContentType(contentTypeOf(answer))) return { reason: 'content_type' };
    const parsed = parsePersonio(answer.body);
    return parsed.kind === 'ok' ? { ids: parsed.value.map((position) => position.id) } : { reason: 'malformed' };
  },
  boardGone: (answer) => answer.status === 404 && personioNotFound({ status: answer.status, contentType: contentTypeOf(answer), bodyText: probeBody(answer, PERSONIO_PROBE_LIMIT), headers: answer.headers }),
};

/** THE table. An ATS that is not a key is not checked (`unverifiable: no_method`). */
export const METHOD_BY_ATS: Readonly<Record<string, MethodEntry>> = Object.freeze({ greenhouse, workday, lever, ashby, recruitee, personio });

export const methodOf = (ats: string): MethodEntry | null => (Object.hasOwn(METHOD_BY_ATS, ats) ? (METHOD_BY_ATS[ats] as MethodEntry) : null);

// ---------------------------------------------------------------------------------------------------------------------------------------
// Verdicts
// ---------------------------------------------------------------------------------------------------------------------------------------

const unverifiable = (reason: Reason): Verdict => ({ kind: 'unverifiable', reason });
const OPEN: Verdict = { kind: 'open' };
const CLOSED: Verdict = { kind: 'closed' };

/** The verdict of one `single_job` answer. */
export function judgeSingle(entry: SingleJobEntry, answer: Answer, target: Target, requestedUrl: string): Verdict {
  const common = commonReason(answer, requestedUrl);
  if (common !== null) return unverifiable(common);
  if (entry.challenge?.(answer) === true) return unverifiable('challenge');
  if (answer.status === 200) {
    const result = entry.open(answer, target);
    return result === 'open' ? OPEN : unverifiable(result);
  }
  if (entry.closed(answer)) return CLOSED;
  if (answer.status === 404 || answer.status === 410) return unverifiable('not_found_unconfirmed');
  return unverifiable('unexpected_status');
}

/** What one list answer says about the whole board. */
export type ListJudgement = { readonly kind: 'listed'; readonly ids: ReadonlySet<string> } | { readonly kind: 'unverifiable'; readonly reason: Reason };

/**
 * The verdict of one `board_list` answer about the BOARD. A list is usable only when it is a 200 of the right type that the adapter's own parser reads, is not empty, and is not a count the
 * classifier would call suspect against the board's last accepted count (`suspectReason`: the same rule that holds back a closure in the real pipeline).
 */
export function judgeBoardList(entry: BoardListEntry, answer: Answer, board: BoardTarget, requestedUrl: string, now: Date): ListJudgement {
  const common = commonReason(answer, requestedUrl);
  if (common !== null) return { kind: 'unverifiable', reason: common };
  if (answer.status === 200) {
    const listed = entry.listed(answer, now);
    if ('reason' in listed) return { kind: 'unverifiable', reason: listed.reason };
    const ids = new Set(listed.ids);
    if (ids.size === 0) return { kind: 'unverifiable', reason: 'empty_list' };
    if (suspectReason(board.lastJobCount, ids.size) !== null) return { kind: 'unverifiable', reason: 'suspect_list' };
    return { kind: 'listed', ids };
  }
  if (entry.boardGone(answer)) return { kind: 'unverifiable', reason: 'board_gone' };
  if (answer.status === 404 || answer.status === 410) return { kind: 'unverifiable', reason: 'not_found_unconfirmed' };
  return { kind: 'unverifiable', reason: 'unexpected_status' };
}

/** One posting's verdict from its board's list: named by a complete list is `open`, absent from one is `closed`. */
export function verdictFromList(judgement: ListJudgement, externalId: string): Verdict {
  if (judgement.kind === 'unverifiable') return unverifiable(judgement.reason);
  return judgement.ids.has(externalId) ? OPEN : CLOSED;
}

export const unverifiableVerdict = unverifiable;

// ---------------------------------------------------------------------------------------------------------------------------------------
// The plan (what a run would do; no request)
// ---------------------------------------------------------------------------------------------------------------------------------------

export interface CheckPlan {
  readonly method: Method;
  /** The URL of the request, or null; for `board_list` it is the board's, shared by every posting of it. */
  readonly url: string | null;
  readonly reason: Reason | null;
  readonly entry: MethodEntry | null;
}

/** What one posting's check would be: the method of its ATS and the URL it would ask, or why there is none. */
export function planOne(posting: Target & { readonly boardLastJobCount: number | null }): CheckPlan {
  const entry = methodOf(posting.ats);
  if (entry === null) return { method: 'none', url: null, reason: 'no_method', entry: null };
  const url = entry.method === 'single_job' ? entry.url(posting) : entry.url({ host: posting.host, slug: posting.slug, lastJobCount: posting.boardLastJobCount });
  return { method: entry.method, url, reason: url === null ? 'no_check_url' : null, entry };
}
