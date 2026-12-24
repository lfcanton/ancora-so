// `npm run plan:shards` (row D15b): how many parallel ingest jobs the next cycle needs. Reads DATABASE_URL (and ALLOW_REMOTE_DB=1, PLAN_NOW, PLAN_WORKERS, PLAN_BUDGET_MS) and prints ONE JSON
// line on stdout: `{ "shardCount": N, "matrix": [0, ..., N-1], "overflow": false, "worstLatenessHours": 0, "limitedBy": null }`, which D17's workflow reads to build its job matrix. It reads the cost history of
// each ATS and the boards due now or within 2 h in ONE read-only REPEATABLE READ transaction and WRITES NOTHING. With no due board the answer is 4 (the architecture default). `overflow` is true only when one run of the busiest shard cannot get through its boards (and then `worstLatenessHours` is above 0); `limitedBy` says why no shard count fits 80 % of the budget: `shared_host_permits` (more shards would not help: do not run more than `shardCount`), `budget`, or null. It reads at most 50,000 due boards and fails (exit 1) beyond that. Exit code 0 when
// a plan was printed; 1 when the run could not start (a bad environment, a refused host, a database that is not reachable): one line on stderr and nothing on stdout.
//
// TRACK D IS LOCAL-ONLY UNTIL L1: a DATABASE_URL whose host is not this machine is refused unless ALLOW_REMOTE_DB=1 (the same guard as scripts/ingest.ts, purge.ts and report.ts). This script is
// NOT run against any real database in the row that built it. It needs one session for one transaction, so a transaction-mode pooler works too. It never reads `.env*` files.
//
//   DATABASE_URL=postgres://… npm run plan:shards

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { connectionErrorLine, resetConnectionErrorStats, watchClient } from '../pipeline/core/checkout.ts';
import { MAX_BOARD_COST_FRACTION } from '../pipeline/runner/cost/constants.ts';
import { DEFAULT_COSTS, estimateBoardCost } from '../pipeline/runner/cost/estimate.ts';
import { parsePlanEnv } from '../pipeline/runner/cost/env.ts';
import { loadCostHistory, loadPlanBoards } from '../pipeline/runner/cost/load.ts';
import { planShards, type ShardPlan } from '../pipeline/runner/cost/plan.ts';
import { CLASS_RANK } from '../pipeline/scheduling/selectDue.ts';
import { checkHost } from './ingest.ts';

export interface PlanIo {
  readonly stdout?: { write(text: string): unknown };
  readonly stderr?: { write(text: string): unknown };
  /** The clock of the plan when `PLAN_NOW` is absent; the process passes nothing (the system clock). */
  readonly now?: () => Date;
}

/** Plans the matrix of the next cycle from an environment. Returns the exit code; prints the one JSON line. Never throws. */
export async function planShardsCli(env: Readonly<Record<string, string | undefined>>, io: PlanIo = {}): Promise<{ code: number; plan: ShardPlan | null }> {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;
  let client: pg.Client | null = null;
  resetConnectionErrorStats();
  try {
    const config = parsePlanEnv(env);
    checkHost(config.databaseUrl, config.allowRemote);
    client = new pg.Client({ connectionString: config.databaseUrl });
    // A backend killed while idle would otherwise emit an unhandled `error`; the next query surfaces it, and the listener records it (the `pool_errors` line).
    watchClient(client);
    await client.connect();
    const now = config.now ?? (io.now ?? (() => new Date()))();
    let history;
    let due;
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    try {
      history = await loadCostHistory(client, { now });
      due = await loadPlanBoards(client, { now });
    } finally {
      await client.query('ROLLBACK').catch(() => undefined);
    }
    const capMs = MAX_BOARD_COST_FRACTION * config.budgetMs;
    const plan = planShards({
      boards: due.map((board) => ({ id: board.id, ats: board.ats, host: board.host, costMs: Math.min(capMs, estimateBoardCost(history, board.ats, DEFAULT_COSTS, { firstPoll: board.neverHealthy })), rank: Object.hasOwn(CLASS_RANK, board.tier) ? CLASS_RANK[board.tier as keyof typeof CLASS_RANK] : 3 })),
      budgetMs: config.budgetMs,
      workers: config.workers,
    });
    stdout.write(`${JSON.stringify({ shardCount: plan.shardCount, matrix: plan.matrix, overflow: plan.overflow, worstLatenessHours: plan.worstLatenessHours, limitedBy: plan.limitedBy })}\n`);
    return { code: 0, plan };
  } catch (error) {
    stderr.write(`plan:shards could not start: ${error instanceof Error ? error.message : 'unknown error'}\n`);
    return { code: 1, plan: null };
  } finally {
    await client?.end().catch(() => undefined);
    const line = connectionErrorLine();
    if (line !== null) stderr.write(`${line}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  planShardsCli(process.env).then(
    ({ code }) => {
      process.exitCode = code;
    },
    () => {
      process.exitCode = 1;
    },
  );
}
