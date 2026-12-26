// Shared database-URL resolution for the local-first CLIs (D29, D30): local sources always
// assert loopback; the explicit remote path requires DATABASE_URL, ALLOW_REMOTE_DB=1 (exact),
// a direct (non -pooler) host and TLS asked in the URL. No message carries a URL, a user name,
// a password or a token.

import { checkDirect, checkHost } from '../scripts/db-guard.ts';
import { assertLocalDatabaseUrl } from '../scripts/local-url-guard.mjs';
import { url as localServerUrl } from '../scripts/pg-local.mjs';

const TLS_SSLMODES = new Set(['require', 'verify-full', 'verify-ca']);

/** Remote path (D29): a real host (no unix socket, no host override) and TLS asked with an accepted sslmode. */
export function assertRemoteTls(databaseUrl: string): void {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error('Database URL is not a valid URL.');
  }
  for (const key of parsed.searchParams.keys()) {
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'hostaddr') {
      throw new Error(`Refusing a database URL with a "${key}" query parameter on the remote path: the host must be in the URL authority.`);
    }
  }
  let host = parsed.hostname;
  try {
    host = decodeURIComponent(host);
  } catch {
    // keep the raw hostname; the checks below still judge it
  }
  if (host === '' || host.startsWith('/')) {
    throw new Error('Refusing a non-loopback database URL without a network host.');
  }
  const modes = parsed.searchParams.getAll('sslmode');
  const sslmode = modes[modes.length - 1];
  if (sslmode === undefined || !TLS_SSLMODES.has(sslmode)) {
    throw new Error('Refusing a non-loopback database URL that does not ask for TLS: set sslmode to require, verify-ca or verify-full.');
  }
}

export interface RemoteAwareUrlOptions {
  /** The requested command is `down` (rollback): never allowed against a non-loopback database. */
  readonly down?: boolean;
  /** Named in a pooled-host refusal message (default: the migration runner). */
  readonly holder?: string;
  /** Clause after the holder in a pooled-host refusal message. */
  readonly directReason?: string;
}

/**
 * Chooses the database URL of a CLI. Local sources (`--url`, then JB_DATABASE_URL, then the local
 * server when DATABASE_URL is not set) always assert loopback. A non-loopback URL is allowed only
 * from DATABASE_URL, with ALLOW_REMOTE_DB=1, a direct host, TLS in the URL, and never for `down`
 * (D29, D30).
 */
export function resolveRemoteAwareUrl(
  explicitUrl: string | undefined,
  env: Readonly<Record<string, string | undefined>>,
  options: RemoteAwareUrlOptions = {},
): string {
  if (explicitUrl !== undefined) {
    assertLocalDatabaseUrl(explicitUrl);
    return explicitUrl;
  }
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl === '') {
    const value = env.JB_DATABASE_URL ?? localServerUrl();
    if (!value) throw new Error('No local Postgres is running. Start it with: npm run db:start');
    assertLocalDatabaseUrl(value);
    return value;
  }
  try {
    assertLocalDatabaseUrl(databaseUrl);
    return databaseUrl;
  } catch {
    // Not a local URL: apply the remote rules below.
  }
  if (options.down) {
    throw new Error('Refusing "down" against a non-loopback database: down is never allowed against a remote database.');
  }
  checkHost(databaseUrl, env.ALLOW_REMOTE_DB === '1');
  checkDirect(databaseUrl, options.holder ?? 'the migration runner', options.directReason);
  assertRemoteTls(databaseUrl);
  return databaseUrl;
}

/** Removes every URL, user name, password and token form from a message before it is printed. */
export function redactSecrets(message: string, databaseUrl: string | null): string {
  let safe = message;
  const secrets = new Set<string>();
  const users = new Set<string>();
  const decode = (value: string): string => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  if (databaseUrl) {
    secrets.add(databaseUrl);
    try {
      const parsed = new URL(databaseUrl);
      for (const rawUser of [parsed.username, decode(parsed.username)]) {
        if (rawUser) users.add(rawUser);
      }
      for (const rawPassword of [parsed.password, decode(parsed.password)]) {
        if (rawPassword) secrets.add(rawPassword);
      }
      for (const [key, value] of parsed.searchParams.entries()) {
        if (value !== '' && /pass|secret|token|key|auth/i.test(key)) {
          secrets.add(value);
          secrets.add(encodeURIComponent(value));
        }
      }
    } catch {
      // an unparsable URL is still removed as text below
    }
  }
  for (const secret of [...secrets].sort((left, right) => right.length - left.length)) {
    if (secret) safe = safe.split(secret).join('[redacted]');
  }
  for (const user of [...users].sort((left, right) => right.length - left.length)) {
    const escaped = user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    safe = safe.replace(new RegExp(`(?<![\\w])${escaped}(?![\\w])`, 'g'), '[redacted]');
  }
  return safe.replace(/postgres(?:ql)?:\/\/[^\s"']+/gi, 'postgres://[redacted]');
}
