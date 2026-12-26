// Shared database-host guards for the CLI entry points (Track D is local-only until L1;
// row D29 lets db/migrate.ts use the same explicit ALLOW_REMOTE_DB=1 switch as the other
// scripts). A message names a host only when needed, never the URL, its user or password.

import { assertLocalDatabaseUrl } from './local-url-guard.mjs';

/**
 * Track D is local-only until L1: a database whose host is not this machine is refused unless `ALLOW_REMOTE_DB=1`. The message names the refused host and never the URL
 * (it may hold a password). `assertLocal` is the guard of the other entry points (`scripts/local-url-guard.mjs`); a test passes a stub.
 */
export function checkHost(databaseUrl: string, allowRemote: boolean, assertLocal: (url: string) => void = assertLocalDatabaseUrl): void {
  try {
    assertLocal(databaseUrl);
  } catch (error) {
    if (!allowRemote) {
      throw new Error(`refusing a database that is not on this machine (${error instanceof Error ? error.message.split(':')[0] : 'not local'}): Track D is local-only until L1; set ALLOW_REMOTE_DB=1 to override`);
    }
  }
}

/**
 * `runPurge` holds a SESSION advisory lock for the whole run (one purge at a time), which a transaction-mode pooler would leave on a pooled server connection. A Neon pooled endpoint
 * names itself `-pooler` in its host: refused, with the host and never the URL in the message. (A heuristic on Neon's naming; D17 must hand the purge the direct URL.)
 * `holder` names the caller in the refusal (default: the purge; db/migrate.ts passes the migration runner) and
 * `reason` is the clause after it.
 */
export function checkDirect(databaseUrl: string, holder = 'the purge', reason = 'holds a session advisory lock and needs a direct DATABASE_URL'): void {
  let host = '';
  try {
    host = new URL(databaseUrl).hostname;
  } catch {
    return; // an unparsable URL is the guard's to refuse
  }
  // Decode the host the way assertRemoteTls and the pg parser do (backlog 259 b): `%2D` is a hyphen, so `ep-x%2Dpooler` is the pooled host `ep-x-pooler`.
  try {
    host = decodeURIComponent(host);
  } catch {
    // keep the raw hostname; the check below still judges it
  }
  if (/-pooler(\.|$)/i.test(host)) throw new Error(`refusing a pooled connection (${host}): ${holder} ${reason}`);
}
