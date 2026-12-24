/**
 * What a bot challenge looks like (D26d, W-AC3, J123): PURE. Workday tenants sit behind Cloudflare or Akamai; one tenant answered our
 * client with `429`, `cf-mitigated: challenge` and an HTML page (research §2.1c, NVIDIA). The adapter stops at the FIRST such answer,
 * never retries it in the run, never solves or works around it, and reports `challenged`: the board reads "not checked", never zero jobs.
 *
 * A response is a challenge when ANY of these holds (a one-line table, `CHALLENGE_SIGNS`):
 * - it carries a `cf-mitigated` header, with any value and on any status (Cloudflare's own mark of a mitigation);
 * - its status is 403 (access refused: the adapter does not tell a WAF from a login wall, and either way it does not go on);
 * - it is a 200 whose body is an HTML page where JSON was asked for (the content type says HTML, or the first character of the body is `<`).
 * A JSON body of the WRONG SHAPE is not a challenge: it is a schema change (`schema_changed`, a failure, never an empty board). A 200 with a
 * non-JSON, non-HTML type is `malformed`. A 429 WITHOUT `cf-mitigated` is the ordinary rate limit (`Retry-After` and the host park).
 */
import { isHtmlContentType, isJsonContentType } from './contentType.ts';

export const CHALLENGE_SIGNS = ['cf-mitigated header', 'status 403', 'HTML where JSON was expected'] as const;

export interface ResponseFacts {
  readonly status: number;
  /** `headers.get(name)`: null when the header is absent. */
  readonly header: (name: string) => string | null;
  /** The body text, when it was read (a 200); null otherwise. */
  readonly bodyText: string | null;
}

/** The first character of the body that is not white space starts a tag: an HTML (or XML) page, never JSON. */
export function looksLikeMarkup(bodyText: string): boolean {
  return /^\s*</.test(bodyText);
}

/** The sentence that names the sign (never a body, never a header value), or null when the response is not a challenge. */
export function challengeSign(facts: ResponseFacts): string | null {
  if (facts.header('cf-mitigated') !== null) return `a response carrying cf-mitigated (HTTP ${facts.status}): a bot challenge`;
  if (facts.status === 403) return 'a 403: access refused, read as a bot challenge';
  if (facts.status === 200) {
    const contentType = facts.header('content-type');
    if (isHtmlContentType(contentType)) return 'an HTML page where JSON was expected (HTTP 200): a challenge page';
    if (facts.bodyText !== null && isJsonContentType(contentType) && looksLikeMarkup(facts.bodyText)) {
      return 'an HTML body under a JSON content type (HTTP 200): a challenge page';
    }
  }
  return null;
}
