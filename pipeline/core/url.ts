/**
 * URL checks for `RawPosting.url` and `RawPosting.applyUrl` (C1: `apply_url` is `https` only,
 * no credentials). Pure: no network, no DNS, no clock.
 *
 * Whitespace is rejected rather than percent-encoded: an adapter that finds a space in a
 * feed's URL must encode it, so the stored value is exactly what the visitor will be sent to.
 */
export const URL_MAX_LENGTH = 2048;

export const URL_PROBLEMS = [
  'empty',
  'too_long',
  'control_character',
  'whitespace',
  'backslash',
  'not_https',
  'credentials',
  'unparseable',
  'no_host',
] as const;

export type UrlProblem = (typeof URL_PROBLEMS)[number];

/** Returns the first problem found, or null when the URL is acceptable. */
export function checkUrl(value: string): UrlProblem | null {
  if (value.length === 0) return 'empty';
  if (value.length > URL_MAX_LENGTH) return 'too_long';
  if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) return 'control_character';
  if (/\s/.test(value)) return 'whitespace';
  if (value.includes('\\')) return 'backslash';
  if (!/^https:\/\//i.test(value)) return 'not_https';
  // Userinfo is checked on the raw text too: `https://@host/` parses with an empty username.
  const afterScheme = value.slice('https://'.length);
  const authorityEnd = afterScheme.search(/[/?#]/);
  const authority = authorityEnd === -1 ? afterScheme : afterScheme.slice(0, authorityEnd);
  if (authority.includes('@')) return 'credentials';
  // The URL parser would read `https:///jobs/1` as host "jobs"; an empty authority is no host.
  if (authority === '') return 'no_host';
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return 'unparseable';
  }
  if (parsed.protocol !== 'https:') return 'not_https';
  if (parsed.username !== '' || parsed.password !== '') return 'credentials';
  if (parsed.hostname === '') return 'no_host';
  return null;
}
