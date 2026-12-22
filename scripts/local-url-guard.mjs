// Track D is local until L1 (docs/plan.md): nothing may reach a network database.
// One guard for every entry point (db/connection.ts, db/migrate.ts, scripts/test-db.mjs,
// scripts/pg-local.mjs url). It validates the host the DRIVER will use, not the URL authority:
// the URL is parsed with `pg-connection-string`, the parser `pg` itself uses, so a `?host=` or
// `?hostaddr=` query parameter cannot send the connection somewhere the authority does not say.
// This module never reads .env files.

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import parseConnectionString from 'pg-connection-string';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The repo's local cluster directory (git-ignored). A unix socket is accepted only inside it. */
export const PGDATA_DIR = path.join(ROOT, '.pgdata');

export const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

const SCHEME = /^postgres(?:ql)?:\/\//;

/** Query parameters of the URL, read the way `pg-connection-string` reads them (dummy host for `@/`). */
function queryParameters(value) {
  let url;
  try {
    url = new URL(value, 'postgres://base');
  } catch {
    try {
      url = new URL(value.replace('@/', '@___DUMMY___/'), 'postgres://base');
    } catch {
      throw new Error('Database URL is not a valid URL.');
    }
  }
  return url.searchParams;
}

function insideLocalCluster(socketDirectory) {
  const resolved = path.resolve(socketDirectory);
  return resolved.startsWith(`${PGDATA_DIR}${path.sep}`);
}

/**
 * Throws unless the connection the driver would open stays on this machine: a loopback host
 * (`127.0.0.1`, `localhost`, `::1`) or a unix socket directory inside `.pgdata/`. A `host` or
 * `hostaddr` query parameter is refused outright (it would override the authority), and so is a
 * URL with no explicit host (the driver would fall back to PGHOST or its default).
 */
export function assertLocalDatabaseUrl(value) {
  if (typeof value !== 'string' || !SCHEME.test(value)) {
    throw new Error('Database URL must be a postgres:// or postgresql:// URL.');
  }

  const parameters = queryParameters(value);
  for (const key of parameters.keys()) {
    const lower = key.toLowerCase();
    if (lower === 'host' || lower === 'hostaddr') {
      throw new Error(
        `Refusing a database URL with a "${key}" query parameter: it overrides the host (Track D is local-only until L1).`,
      );
    }
    // The parser reads these files from disk while it parses; a local server needs no TLS files.
    if (lower === 'sslcert' || lower === 'sslkey' || lower === 'sslrootcert') {
      throw new Error(`Refusing a database URL with a "${key}" parameter: the local server uses no TLS files.`);
    }
  }

  let config;
  try {
    config = parseConnectionString(value);
  } catch {
    throw new Error('Database URL is not a valid URL.');
  }
  if (config.hostaddr !== undefined) {
    throw new Error('Refusing a database URL with a "hostaddr" parameter (Track D is local-only until L1).');
  }

  // The host the driver will use: what pg-connection-string returns, then `pg` takes it as is.
  const host = typeof config.host === 'string' ? config.host : '';
  if (host === '') {
    throw new Error('Database URL must name its host explicitly (127.0.0.1, localhost or ::1).');
  }
  if (host.startsWith('/')) {
    if (!insideLocalCluster(host)) {
      throw new Error(`Refusing unix socket "${host}": only sockets inside ${PGDATA_DIR} are local-only safe.`);
    }
    return;
  }
  if (!LOCAL_HOSTS.has(host.toLowerCase())) {
    throw new Error(`Refusing to use database host "${host}": Track D is local-only until L1 (loopback only).`);
  }
}
