/**
 * Server-only shared secret for the internal closed-job render/rewrite
 * handshake (W4b-1/W4b-5).
 *
 * Outsiders cannot choose the value: `JB_INTERNAL_SECRET` is used when the
 * deployment sets it, otherwise one random 256-bit secret is generated per
 * process and cached on `globalThis` so the proxy and route handler bundles
 * (which can be loaded as separate modules in the same server process) agree.
 * Comparison hashes both values and uses a constant-time equality check so a
 * forged marker can never be distinguished from a missing one.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const CLOSED_RENDER_HEADER = 'x-jb-closed-render';
export const CLOSED_REWRITE_HEADER = 'x-jb-closed-rewrite';

const GLOBAL_KEY = Symbol.for('jb.internalSecret');

type SecretGlobal = typeof globalThis & {
  [GLOBAL_KEY]?: string;
};

function processSecret(): string {
  const fromEnv = process.env.JB_INTERNAL_SECRET;
  if (typeof fromEnv === 'string' && fromEnv.length > 0) return fromEnv;
  const globals = globalThis as SecretGlobal;
  let secret = globals[GLOBAL_KEY];
  if (!secret) {
    secret = randomBytes(32).toString('hex');
    globals[GLOBAL_KEY] = secret;
  }
  return secret;
}

/** The per-process (or env-configured) secret shared by proxy and routes. */
export function internalSecret(): string {
  return processSecret();
}

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** Constant-time check of a submitted internal marker against the secret. */
export function matchesInternalToken(token: string | null | undefined): boolean {
  if (typeof token !== 'string' || token.length === 0) return false;
  return timingSafeEqual(digest(token), digest(processSecret()));
}

/** Copy request headers without any inbound copy of the internal markers. */
export function stripInternalHeaders(headers: Headers): Headers {
  const clean = new Headers(headers);
  clean.delete(CLOSED_RENDER_HEADER);
  clean.delete(CLOSED_REWRITE_HEADER);
  return clean;
}
