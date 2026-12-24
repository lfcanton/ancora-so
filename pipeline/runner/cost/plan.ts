/**
 * The shard plan (row D15b): how many parallel ingest jobs the next cycle needs, from the boards that are due now or soon and their estimated costs. PURE.
 *
 * `planShards` takes the smallest N in [1, 8] such that the BUSIEST shard's estimated duration fits `PLAN_BUDGET_FRACTION` (0.8) of the shard budget, where a board belongs to the shard
 * `shardOf(boardId, N)` (the claim's own hash, imported and never retyped) and a shard's duration is the makespan of its boards on `workers` workers (`makespanMs`), the boards in the
 * order the claim takes them: by class (`rank`: active first, candidates last), the dearest first inside a class.
 *
 * When NO N fits (D15b-4), it does not answer "8" blindly. More shards are not always better: a shared API host has 4 permits across ALL shards, so on a plan dominated by one such host
 * the busiest shard stops shrinking after a few shards (the model slows every request by `N / 4` beyond 4). The plan returns the smallest N whose busiest shard is within 1 % of the best
 * any N achieves (and never fewer than 4 while it overflows: D15c), says WHY it cannot fit (`limitedBy`: `shared_host_permits` when the same plan without the shared-host limit would fit, else `budget`), and says whether even that one
 * run cannot get through its boards (`overflow`: the busiest shard is longer than the budget less the safety margin). Only then it estimates how late the worst board will be: the busiest
 * shard needs `ceil(load / capacity)` runs, each one cycle (2 h) after the other, and the last board waits `(runs - 1)` cycles. A sustained overload grows the backlog every cycle: the
 * number is the first-pass lateness, a floor and not a ceiling. `overflow` and a lateness of 0 never go together.
 */
import { shardOf } from '../../claim/shard.ts';
import { DEFAULT_SHARD_COUNT, MAX_SHARDS, MIN_SHARDS, MIN_SHARDS_WHILE_OVERFLOW, PLAN_BUDGET_FRACTION, PLAN_CYCLE_MS, PLAN_GAIN_TOLERANCE, WAVE_SAFETY_MS } from './constants.ts';
import { makespanMs, type PlannedBoard, type ScheduleModel } from './schedule.ts';

export interface PlanInput {
  /** The boards due now or soon, with their estimated costs (and, for the order, their class `rank`). */
  readonly boards: readonly PlannedBoard[];
  /** The shard budget in milliseconds (AC-P7: 15 minutes). */
  readonly budgetMs: number;
  readonly workers: number;
  readonly model?: Pick<ScheduleModel, 'defaults'>;
  readonly minShards?: number;
  readonly maxShards?: number;
  readonly fraction?: number;
  readonly cycleMs?: number;
  /** The fewest shards while the plan overflows (default `MIN_SHARDS_WHILE_OVERFLOW`, 4); 1 is the D15b answer, kept for the simulation's counterfactual. */
  readonly minShardsWhileOverflow?: number;
}

export interface ShardPlan {
  readonly shardCount: number;
  /** `[0 .. shardCount - 1]`: the matrix of the workflow. */
  readonly matrix: readonly number[];
  /** One run of the busiest shard cannot get through its boards inside the budget (less the safety margin): some board waits for a later run. */
  readonly overflow: boolean;
  /** The estimated lateness of the worst board in hours: 0 when `overflow` is false, above 0 when it is true. */
  readonly worstLatenessHours: number;
  /** Why no shard count fits 80 % of the budget: `shared_host_permits` (more shards would not help), `budget` (the load is simply more than the shards hold), or null when the plan fits. */
  readonly limitedBy: 'shared_host_permits' | 'budget' | null;
  /** The estimated duration of each shard, by index, for the shard count chosen. */
  readonly shardMs: readonly number[];
}

const matrixOf = (count: number): number[] => Array.from({ length: count }, (_, index) => index);

/** The boards of each shard, in their given order. */
export function assignShards(boards: readonly PlannedBoard[], shardCount: number): PlannedBoard[][] {
  const shards: PlannedBoard[][] = Array.from({ length: shardCount }, () => []);
  for (const board of boards) shards[shardOf(board.id, shardCount)]?.push(board);
  return shards;
}

/** The order a shard takes its boards in: the claim's classes first, the dearest first inside a class (the longest boards start earliest). */
const claimLike = (a: PlannedBoard, b: PlannedBoard): number => (a.rank ?? 0) - (b.rank ?? 0) || b.costMs - a.costMs;

export function planShards(input: PlanInput): ShardPlan {
  const minShards = input.minShards ?? MIN_SHARDS;
  const maxShards = input.maxShards ?? MAX_SHARDS;
  const fraction = input.fraction ?? PLAN_BUDGET_FRACTION;
  const cycleMs = input.cycleMs ?? PLAN_CYCLE_MS;
  if (input.boards.length === 0) {
    const shardCount = Math.min(maxShards, Math.max(minShards, DEFAULT_SHARD_COUNT));
    return { shardCount, matrix: matrixOf(shardCount), overflow: false, worstLatenessHours: 0, limitedBy: null, shardMs: new Array<number>(shardCount).fill(0) };
  }
  const durations = (shardCount: number, ignoreSharedHosts = false): number[] =>
    assignShards(input.boards, shardCount).map((shard) =>
      makespanMs([...shard].sort(claimLike), { workers: input.workers, shardCount, ...(input.model?.defaults === undefined ? {} : { defaults: input.model.defaults }), ...(ignoreSharedHosts ? { ignoreSharedHosts } : {}) }),
    );
  const all = new Map<number, number[]>();
  for (let shardCount = minShards; shardCount <= maxShards; shardCount += 1) {
    const shardMs = durations(shardCount);
    all.set(shardCount, shardMs);
    if (Math.max(...shardMs) <= fraction * input.budgetMs) return { shardCount, matrix: matrixOf(shardCount), overflow: false, worstLatenessHours: 0, limitedBy: null, shardMs };
  }
  // NO count fits: the smallest one whose busiest shard is as good as the best any count gets
  const busiest = (count: number): number => Math.max(...(all.get(count) as number[]));
  const best = Math.min(...[...all.keys()].map(busiest));
  let chosen = maxShards;
  for (let shardCount = minShards; shardCount <= maxShards; shardCount += 1) {
    if (busiest(shardCount) <= best * (1 + PLAN_GAIN_TOLERANCE)) {
      chosen = shardCount;
      break;
    }
  }
  // D15c (backlog 245 a): a plan that cannot get through its boards in one run (a backlog) never goes below `MIN_SHARDS_WHILE_OVERFLOW` shards: the count is lifted to it (within `maxShards`)
  // and the overflow is read at the count that is answered. A plan that fits its boards at the lifted count is no longer an overflow, and says so.
  if (busiest(chosen) > Math.max(1, input.budgetMs - WAVE_SAFETY_MS)) chosen = Math.max(chosen, Math.min(input.minShardsWhileOverflow ?? MIN_SHARDS_WHILE_OVERFLOW, maxShards));
  const shardMs = all.get(chosen) as number[];
  // would the plan fit if the shared host permits were not a limit? then they are what stops more shards from helping
  let withoutHostLimit = Number.POSITIVE_INFINITY;
  for (let shardCount = minShards; shardCount <= maxShards; shardCount += 1) withoutHostLimit = Math.min(withoutHostLimit, Math.max(...durations(shardCount, true)));
  const limitedBy = withoutHostLimit <= fraction * input.budgetMs ? 'shared_host_permits' : 'budget';
  const capacityMs = Math.max(1, input.budgetMs - WAVE_SAFETY_MS);
  const overflow = busiest(chosen) > capacityMs;
  const runs = Math.max(1, Math.ceil(busiest(chosen) / capacityMs));
  const worstLatenessHours = overflow ? Math.round(((runs - 1) * cycleMs * 100) / 3_600_000) / 100 : 0;
  return { shardCount: chosen, matrix: matrixOf(chosen), overflow, worstLatenessHours, limitedBy, shardMs };
}
