// Track D is local until L1 (docs/plan.md): nothing here may reach a network database.
// This module never reads .env files; the only inputs are an explicit URL, JB_DATABASE_URL,
// or the local server that scripts/pg-local.mjs started (TCP on loopback).

import { assertLocalDatabaseUrl } from '../scripts/local-url-guard.mjs';
import { url as localServerUrl } from '../scripts/pg-local.mjs';

// The guard lives in scripts/local-url-guard.mjs so the .mjs scripts share it. It validates the
// host the driver will use (parsed with pg's own parser), not the URL authority (D1a-2).
export { assertLocalDatabaseUrl };

/** The same server, another database name. */
export function withDatabaseName(value: string, name: string): string {
  const parsed = new URL(value);
  parsed.pathname = `/${encodeURIComponent(name)}`;
  return parsed.toString();
}

/** Explicit URL, then JB_DATABASE_URL, then the local server. Always asserted local. */
export function resolveDatabaseUrl(explicit?: string): string {
  const value = explicit ?? process.env.JB_DATABASE_URL ?? localServerUrl();
  if (!value) {
    throw new Error('No local Postgres is running. Start it with: npm run db:start');
  }
  assertLocalDatabaseUrl(value);
  return value;
}
