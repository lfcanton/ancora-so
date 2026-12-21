/**
 * Shared careers-page URL validator (W7, backlog 82). No `next/*` and no
 * Node-only APIs: used by SuggestForm in the browser and by the
 * `/api/suggest-company` route on the server (re-validated there).
 *
 * Rules: https only, no credentials, no localhost/private hosts, no IP
 * literals (IPv4 or IPv6), a dotted host name, at most 300 characters, and a
 * normalised result for storage (`URL.toString()`, which lowercases the host
 * and removes a default port and dot segments).
 */

export const SUGGEST_URL_REQUIRED = 'Paste the careers page address first.';
export const SUGGEST_URL_INVALID =
  "That doesn't look like a web address. Check it starts with https:// and try again.";

export const MAX_CAREERS_URL_LENGTH = 300;

// Whitespace, C0/C1 controls and backslashes never belong in a pasted URL.
const BAD_URL_CHARS = /[\s\u0000-\u001f\u007f-\u009f\\]/;

function isIpLiteralHost(hostname: string): boolean {
  const host =
    hostname.startsWith('[') && hostname.endsWith(']')
      ? hostname.slice(1, -1)
      : hostname;
  if (host.includes(':')) return true; // IPv6 literal (with or without brackets)
  if (/^\d+$/.test(host)) return true; // numeric host, e.g. 2130706433
  if (/^\d+(?:\.\d+)+$/.test(host)) return true; // dotted numeric IPv4 form
  return false;
}

function isLocalOrPrivateNamespace(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'home.arpa' ||
    host.endsWith('.home.arpa')
  );
}

function isPrivateIpv4(hostname: string): boolean {
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  const parts = hostname.split('.').map((part) => Number(part));
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return true;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19))
  );
}

export function validateCareersUrl(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return SUGGEST_URL_REQUIRED;
  if (trimmed.length > MAX_CAREERS_URL_LENGTH) return SUGGEST_URL_INVALID;
  if (BAD_URL_CHARS.test(trimmed)) return SUGGEST_URL_INVALID;
  if (!/^https:\/\//i.test(trimmed)) return SUGGEST_URL_INVALID;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return SUGGEST_URL_INVALID;
    if (parsed.username !== '' || parsed.password !== '') {
      return SUGGEST_URL_INVALID;
    }
    // Reject even an empty `@` in the authority (e.g. https://@host).
    const authority = trimmed.slice('https://'.length).split(/[/?#]/, 1)[0];
    if (authority.includes('@')) return SUGGEST_URL_INVALID;
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname.length === 0 ||
      !hostname.includes('.') ||
      hostname.startsWith('.') ||
      hostname.endsWith('.') ||
      hostname.includes('..')
    ) {
      return SUGGEST_URL_INVALID;
    }
    if (isIpLiteralHost(hostname) || isLocalOrPrivateNamespace(hostname)) {
      return SUGGEST_URL_INVALID;
    }
    if (isPrivateIpv4(hostname)) return SUGGEST_URL_INVALID;
    const normalized = parsed.toString();
    if (normalized.length > MAX_CAREERS_URL_LENGTH) {
      return SUGGEST_URL_INVALID;
    }
    return null;
  } catch {
    return SUGGEST_URL_INVALID;
  }
}

/**
 * Canonical form stored for a valid careers URL, or null when invalid.
 * Uses `URL.toString()` on the trimmed value.
 */
export function normalizeCareersUrl(value: string): string | null {
  if (typeof value !== 'string' || validateCareersUrl(value) !== null) {
    return null;
  }
  try {
    return new URL(value.trim()).toString();
  } catch {
    return null;
  }
}

/**
 * Best-effort company name derived from a careers URL for the SuggestForm,
 * which has no company-name field. The server still stores the validated
 * suggestion text; this only fills the API's `name` field from the hostname
 * (for example `jobs.example.com`). Returns '' when the URL cannot be parsed.
 */
export function nameFromCareersUrl(value: string): string {
  if (typeof value !== 'string') return '';
  try {
    const parsed = new URL(value.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    return host.slice(0, 120);
  } catch {
    return '';
  }
}
