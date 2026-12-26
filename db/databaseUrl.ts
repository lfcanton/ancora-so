// Shared database-URL resolution for the local-first CLIs (D29, D30): local sources always
// assert loopback; the explicit remote path requires DATABASE_URL, ALLOW_REMOTE_DB=1 (exact),
// a direct (non -pooler) host and TLS asked in the URL. No message carries a URL, a user name,
// a password or a token.

import pg from 'pg';
import { checkDirect, checkHost } from '../scripts/db-guard.ts';
import { assertLocalDatabaseUrl } from '../scripts/local-url-guard.mjs';
import { url as localServerUrl } from '../scripts/pg-local.mjs';

const TLS_SSLMODES = new Set(['require', 'verify-full', 'verify-ca']);

const REFUSED_DRIVER = 'Refusing a database URL that the database driver would read differently from the checks (host, scheme or TLS): write it as a plain URL with the host in the authority and sslmode=require.';
const HOSTNAME = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i;
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * What the DRIVER will use, read the way `pg` reads it (it builds `connectionParameters` from `pg-connection-string`, the same parser, without connecting): the host must be the
 * very host the URL checks judged (not a socket, not `/`-shaped, not loopback, not pooled) and TLS must be on with certificate checks (`ssl` true or an object whose
 * `rejectUnauthorized` is not false). A URL that `URL` reads one way and the driver another fails here with one fixed message that names nothing from the URL.
 */
function assertDriverReadsTheSame(databaseUrl: string, urlHost: string): void {
  let host: string | undefined;
  let ssl: unknown;
  let isDomainSocket: boolean;
  try {
    const parameters = (new pg.Client({ connectionString: databaseUrl }) as unknown as { connectionParameters: { host?: string; ssl?: unknown; isDomainSocket?: boolean } }).connectionParameters;
    host = parameters.host;
    ssl = parameters.ssl;
    isDomainSocket = parameters.isDomainSocket === true;
  } catch {
    throw new Error(REFUSED_DRIVER);
  }
  if (typeof host !== 'string' || isDomainSocket || host.toLowerCase() !== urlHost.toLowerCase() || !HOSTNAME.test(host) || LOOPBACK.has(host.toLowerCase()) || /-pooler(\.|$)/i.test(host)) {
    throw new Error(REFUSED_DRIVER);
  }
  const tlsOn = ssl === true || (typeof ssl === 'object' && ssl !== null && (ssl as { rejectUnauthorized?: unknown }).rejectUnauthorized !== false);
  if (!tlsOn) throw new Error(REFUSED_DRIVER);
}

/** Remote path (D29, L1ACT-3): the scheme, a real host (no unix socket, no host override) and TLS asked with an accepted sslmode, all judged on what the driver will use. */
export function assertRemoteTls(databaseUrl: string): void {
  if (typeof databaseUrl !== 'string' || !/^postgres(?:ql)?:\/\//.test(databaseUrl)) {
    throw new Error('Refusing a non-loopback database URL whose scheme is not postgres or postgresql (lowercase, no leading space).');
  }
  if (/[\s\p{Cc}]/u.test(databaseUrl)) {
    throw new Error('Refusing a database URL that contains whitespace or control characters: encode them.');
  }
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
    // The parser reads these files from disk while it parses: never from a remote URL.
    if (lower === 'sslcert' || lower === 'sslkey' || lower === 'sslrootcert') {
      throw new Error('Refusing a database URL with a TLS file parameter on the remote path.');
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
  assertDriverReadsTheSame(databaseUrl, host);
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
        // The driver also reads the user from the query (`?user=`): it is as private as the one in the authority.
        if (value !== '' && /^(user|username)$/i.test(key)) {
          users.add(value);
          users.add(decode(value));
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
