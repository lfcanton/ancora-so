/**
 * The canonical apply target of a posting (row D9b, contracts C4: "a verified shared canonical apply target"). Pure: it
 * parses a string and NEVER fetches the URL.
 *
 * Rules, in order (any failure is `null`: no target, so no edge):
 * 1. the URL passes the core's own URL check (`checkUrl`, `pipeline/core/url.ts`: the one adapters go through): so shorthand
 *    `https:host`, empty userinfo, an over-long URL, a control character, whitespace inside, a backslash and every scheme but
 *    `https` have no target (D9b-9). Leading and trailing blanks are trimmed first;
 * 2. no credentials and NO PORT: `new URL` already drops the default 443, and ANY other port means another service, so it has
 *    no target (the brief said "no port"; this is the stricter reading: a port that is not the default is a different page);
 * 3. host lower case with ONE leading `www.` removed (only when something with a dot follows it: `www.com` stays);
 * 4. path without trailing slashes, and NOT empty: a root-only target is a careers home page, not a posting;
 * 5. fragment dropped; the query is read pair by pair, case-insensitively on the key (D9b-2):
 *    - a key on `APPLY_TARGET_KEPT_PARAMS` is kept, with its LOWER-CASE name, unless its value is empty (no id, no evidence);
 *    - a kept key that appears MORE than once (any case: `GH_JID=1&gh_jid=2`) is ambiguous: no target;
 *    - a value that is not valid percent-encoding, or that decodes to U+FFFD, is no target (two different bad encodings must
 *      not read as one value);
 *    - a key on `APPLY_TARGET_TRACKING_PARAMS` or with a prefix of `APPLY_TARGET_TRACKING_PREFIXES` is dropped;
 *    - ANY OTHER key is unknown and may select the posting (`postingId=1` versus `postingId=2` on one route): no target;
 * 6. a target must be POSTING-SPECIFIC (D9b-1): a kept query key with a non-empty value, OR a last non-empty path segment with
 *    at least one ASCII digit (percent-escapes do not count: `%20` is not a digit). `/careers`, `/jobs` and
 *    `/jobs/index.html` are shared landing pages, so they give no target; `/jobs/12345` and `/o/3f2a...` and
 *    `/careers?gh_jid=123` do.
 *
 * NOT normalised, on purpose (a missed merge is safe: the two postings stay two cards; a false merge shows one posting where
 * there are two and cannot be undone by the reader):
 * - the case of the path (`/Jobs/1` and `/jobs/1` stay different);
 * - the spelling of percent-encoding in the path (`%7e` and `~` stay different) and in kept values (they are decoded to compare
 *   and re-encoded with `encodeURIComponent`, so `%41` and `A` do agree there, and nothing else is folded);
 * - a DNS trailing dot (`acme.com.` and `acme.com` stay different hosts);
 * - accents in locations or titles (`Zurich` and `Zuerich` are different texts: see `text.ts`).
 *
 * The result is `host/path[?k=v&...]` (no scheme: it is always https), kept pairs sorted by key then value.
 */
import { checkUrl } from '../core/url.ts';
import { APPLY_TARGET_KEPT_PARAMS, APPLY_TARGET_TRACKING_PARAMS, APPLY_TARGET_TRACKING_PREFIXES } from './applyTargetData.ts';

const KEPT = new Set(APPLY_TARGET_KEPT_PARAMS);
const TRACKING = new Set(APPLY_TARGET_TRACKING_PARAMS);
const REPLACEMENT_CHARACTER = '\uFFFD';
const PERCENT_ESCAPE = /%[0-9a-f]{2}/giu;
const ASCII_DIGIT = /[0-9]/u;

/** Form-decodes one key or value (`+` is a space, as in `URLSearchParams`), or `null` when it is not valid or carries U+FFFD. */
function decodePart(part: string): string | null {
  try {
    const decoded = decodeURIComponent(part.replace(/\+/gu, ' '));
    return decoded.includes(REPLACEMENT_CHARACTER) ? null : decoded;
  } catch {
    return null;
  }
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

export function normaliseApplyTarget(url: string | null | undefined): string | null {
  if (typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (trimmed === '' || checkUrl(trimmed) !== null) return null;
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null;
  const host = parsed.hostname.startsWith('www.') && parsed.hostname.indexOf('.', 4) > 0 ? parsed.hostname.slice(4) : parsed.hostname;
  if (host === '') return null;
  const path = parsed.pathname.replace(/\/+$/u, '');
  if (path === '') return null;

  const pairs: [string, string][] = [];
  const seen = new Set<string>();
  for (const part of parsed.search.slice(1).split('&')) {
    if (part === '') continue;
    const equals = part.indexOf('=');
    const key = decodePart(equals < 0 ? part : part.slice(0, equals));
    if (key === null) return null;
    const lower = key.toLowerCase();
    if (KEPT.has(lower)) {
      if (seen.has(lower)) return null;
      seen.add(lower);
      const value = decodePart(equals < 0 ? '' : part.slice(equals + 1));
      if (value === null) return null;
      if (value !== '') pairs.push([lower, value]);
    } else if (!TRACKING.has(lower) && !APPLY_TARGET_TRACKING_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
      return null;
    }
  }

  const lastSegment = path.slice(path.lastIndexOf('/') + 1);
  if (pairs.length === 0 && !ASCII_DIGIT.test(lastSegment.replace(PERCENT_ESCAPE, ''))) return null;

  pairs.sort((a, b) => compare(a[0], b[0]) || compare(a[1], b[1]));
  const query = pairs.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join('&');
  return query === '' ? `${host}${path}` : `${host}${path}?${query}`;
}
