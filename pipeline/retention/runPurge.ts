/**
 * `runPurge` (row D19, AC-P9): runs every retention rule in ONE fixed order and returns a summary of counts (no id, no hash, no URL). The rules are independent: a rule that stops
 * (`busy`, `maxBatches`, `deadline`) or fails does not stop the others, and every rule is idempotent, so an interrupted run leaves a consistent state and the next run finishes.
 * Order: the small tables first (`scheduled_polls`, `fetches`, the two ip-hash rules), the cascading delete (`closed_postings`) last, so a short budget never starves the rules that
 * protect personal data. Time is `options.now` (never `jb_as_of()`); durations and the budget are `options.timer`.
 *
 * ONE PURGE AT A TIME (D19-2). Two purges can deadlock each other through the two foreign keys that reach `recheck_requests` (a deleted fetch sets its requests' reference NULL; a deleted
 * posting deletes its requests): each takes a different request row and waits for the other's. `runPurge` therefore takes a SESSION advisory lock (`pg_try_advisory_lock`, never waiting): a
 * second purge returns `{ skipped: 'already_running' }` and touches no row. A session lock needs the connection to be the one session that runs the whole purge: a DIRECT connection (or one
 * pinned to a session), exactly like `sweepVersion`'s lock; behind a transaction-mode pooler the lock would stay on a pooled server connection, which is why `scripts/purge.ts` refuses a
 * pooled Neon host. (A transaction-scoped lock held by a keeper transaction would work through a pooler but would hold a transaction open across every batch; not built.) The lock is
 * released in `finally`, on abort and on error too, and by the server when the session ends.
 */
import { codeOf, resolve } from './batch.ts';
import { measureGrowth } from './growth.ts';
import { nullRecheckIpHashes, nullSuggestionIpHashes, purgeClosedPostings, purgeFetches, purgeScheduledPolls } from './rules.ts';
import type { PurgeOptions, PurgeSummary, RuleResult } from './types.ts';

export const RULE_ORDER = ['recheck_ip_hashes', 'suggestion_ip_hashes', 'scheduled_polls', 'fetches', 'closed_postings'] as const;

/** The purge lock's key, in its own namespace (the sweep's keys are `ancora.sweep:...`). */
export const PURGE_LOCK_SQL = `SELECT pg_try_advisory_lock(hashtextextended('ancora.purge', 0)) AS locked`;
export const PURGE_UNLOCK_SQL = `SELECT pg_advisory_unlock(hashtextextended('ancora.purge', 0))`;

const RULES: Record<(typeof RULE_ORDER)[number], (options: PurgeOptions) => Promise<RuleResult>> = {
  recheck_ip_hashes: nullRecheckIpHashes,
  suggestion_ip_hashes: nullSuggestionIpHashes,
  scheduled_polls: purgeScheduledPolls,
  fetches: purgeFetches,
  closed_postings: purgeClosedPostings,
};

export async function runPurge(options: PurgeOptions): Promise<PurgeSummary> {
  const context = resolve(options); // validates every option once, before any statement
  const startedAt = options.now();
  const locked = (await options.client.query(PURGE_LOCK_SQL)).rows[0]?.locked === true;
  if (!locked) return { startedAt: startedAt.toISOString(), finishedAt: options.now().toISOString(), skipped: 'already_running', rules: {}, growth: null, errors: [] };
  try {
    const shared: PurgeOptions = context.deadlineAt === null ? options : { ...options, deadlineAt: context.deadlineAt };
    const rules: Record<string, RuleResult> = {};
    const errors: { rule: string; code: string }[] = [];
    for (const name of RULE_ORDER) {
      const result = await RULES[name](shared);
      rules[name] = result;
      if (result.error !== undefined) errors.push({ rule: name, code: result.error.code });
    }
    let growth: PurgeSummary['growth'] = null;
    if (context.deadlineAt !== null && context.timer() >= context.deadlineAt) growth = 'skipped';
    else {
      try {
        growth = await measureGrowth(context);
      } catch (error) {
        errors.push({ rule: 'growth', code: codeOf(error) });
      }
    }
    return { startedAt: startedAt.toISOString(), finishedAt: options.now().toISOString(), rules, growth, errors };
  } finally {
    await options.client.query(PURGE_UNLOCK_SQL).catch(() => undefined);
  }
}
