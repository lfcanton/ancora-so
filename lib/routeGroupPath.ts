/**
 * Route-group / intercepting-route prefix guard (W4b-1).
 *
 * Next mounts the `@peek` interception route under the literal public path
 * segment `(.)jobs`. That path must never be reachable as a plain URL (it
 * bypasses the 410/404 handling), so the proxy answers 404 + noindex for a
 * path whose first segment starts with `(.)` (or any parenthesized route-group
 * prefix), including percent-encoded forms such as `%28.%29`, `%28%2E%29` and
 * double-encoded variants.
 */
const MAX_DECODE_PASSES = 4;

function firstSegment(path: string): string {
  const withoutLeading = path.replace(/^\/+/, '');
  const end = withoutLeading.indexOf('/');
  return end === -1 ? withoutLeading : withoutLeading.slice(0, end);
}

function looksLikeRouteGroupSegment(segment: string): boolean {
  if (segment === '') return false;
  // Parenthesized interception/route-group prefixes, or a parallel-route slot
  // name such as `@peek`: none of them is a public URL.
  if (segment.startsWith('(') || segment.startsWith('@')) return true;
  const lower = segment.toLowerCase();
  if (lower.startsWith('%28')) return true;
  if (lower.startsWith('%2528')) return true;
  if (lower.startsWith('%40')) return true;
  return false;
}

/** True when a raw URL path or pathname targets an internal route-group slot. */
export function isHiddenRouteGroupPath(value: string): boolean {
  const rawPath = value.split(/[?#]/, 1)[0] ?? '';
  if (looksLikeRouteGroupSegment(firstSegment(rawPath))) return true;
  let current = rawPath;
  for (let pass = 0; pass < MAX_DECODE_PASSES; pass += 1) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      break;
    }
    if (decoded === current) break;
    if (looksLikeRouteGroupSegment(firstSegment(decoded))) return true;
    current = decoded;
  }
  return false;
}
