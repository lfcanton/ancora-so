/**
 * What may leave the runner as text (row D15a, AC-P5, principle 1 and the privacy rule): an error becomes a short kind and a short message with no URL query, no
 * fragment, no userinfo, no token-looking value, no control character and no stack. The summary is printed as one JSON line into logs that other people can read, so
 * nothing that could carry a secret goes into it.
 */
import { ERROR_TEXT_MAX } from './constants.ts';

const URL_PATTERN = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]]+/gi;
/** A header that carries credentials: the rest of its line goes. */
const HEADER_PATTERN = /\b(authorization|proxy-authorization|cookie|set-cookie)\b\s*[:=][^\n]*/gi;
/** A `Bearer` or `Basic` credential anywhere in the text. */
const SCHEME_PATTERN = /\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
/** A `key=value` or `key: value` pair whose key says it is a secret. */
const PAIR_PATTERN = /\b(api[_-]?key|access[_-]?token|token|secret|password|passwd)\b\s*[:=]\s*[^\s,;&]+/gi;
const CONTROL = /[\u0000-\u001f\u007f]/g;

/** `https://user:pw@host/path?token=1#x` becomes `https://host/path`; a string that does not parse becomes `<url>`. */
function scrubUrl(match: string): string {
  try {
    const url = new URL(match);
    return `${url.protocol}//${url.host}${url.pathname}`;
  } catch {
    return '<url>';
  }
}

export function safeText(text: string, max: number = ERROR_TEXT_MAX): string {
  const cleaned = text
    .replace(URL_PATTERN, scrubUrl)
    .replace(HEADER_PATTERN, '$1 <redacted>')
    .replace(SCHEME_PATTERN, '$1 <redacted>')
    .replace(PAIR_PATTERN, '$1 <redacted>')
    .replace(CONTROL, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > max ? `${cleaned.slice(0, max - 1)}…` : cleaned;
}

/** The error class name as a short token (`TypeError`, `RolloutError`), never free text. */
export function errorKind(error: unknown): string {
  const name = typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string' ? (error as { name: string }).name : 'Error';
  return /^[A-Za-z][A-Za-z0-9_.]{0,59}$/.test(name) ? name : 'Error';
}

export function describeError(error: unknown): { readonly kind: string; readonly message: string } {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  return { kind: errorKind(error), message: safeText(raw) };
}
