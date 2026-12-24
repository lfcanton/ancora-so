/**
 * What the sample and its checklist may say about a posting's link (row D22). PURE.
 *
 * The public apply link is `https` only, carries no credentials, no query string and no fragment (a tracking token or a session id is a person's, not ours to print), and is
 * never a LinkedIn host (the project never links to, scrapes or reads LinkedIn: CLAUDE.md ground rules). Anything else is `null`: the checklist skips the posting.
 */

/** The host of a URL in lower case, or null when it does not parse as an http(s) URL. */
export function hostOfUrl(raw: string | null): string | null {
  if (raw === null) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    return url.hostname === '' ? null : url.hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** LinkedIn's hosts: the site, its subdomains and its short-link domain. */
export function isLinkedInHost(host: string): boolean {
  const h = host.toLowerCase();
  return h === 'linkedin.com' || h.endsWith('.linkedin.com') || h === 'lnkd.in' || h.endsWith('.lnkd.in');
}

export function publicApplyUrl(raw: string | null): string | null {
  if (raw === null) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '' || isLinkedInHost(url.hostname)) return null;
  url.search = '';
  url.hash = '';
  return url.href;
}
