/**
 * How long a list of boards takes on the shard's workers, and how many of the most overdue ones a wave can take (row D15b). PURE.
 *
 * PARALLELISM (what `makespanMs` models): the shard's pool starts the next board on the first worker that is free, in claim order (`runShard`), so the duration of a wave is the
 * makespan of a greedy list schedule on `workers` machines. The two limits that are not the workers are the HOSTS: requests, not boards, are what the etiquette bounds. A board
 * waits for its host while it holds its worker (the permit wait is inside the board's poll), so the model keeps, per host, the instants its slots are free:
 *  - `private` hosts (one board per host): no constraint;
 *  - `shared` hosts (every Greenhouse board is on one host): the permit store allows 4 live permits per host across ALL shards, so one shard counts on `floor(4 / shardCount)` of them
 *    (at least 1), and when there are more shards than permits every request is slower in the same proportion (`shardCount / 4`);
 *  - `serial` hosts (Workday: the request STARTS of a tenant are spaced): one board at a time per host.
 * The per-board costs are the estimates of `estimateBoardCost`; the model adds nothing to them and removes nothing. It is an estimate of a schedule, not a measurement of one.
 */
import { MAX_BOARD_COST_FRACTION, PERMITS_PER_HOST, WAVE_SAFETY_MS, WAVE_TARGET_FRACTION } from './constants.ts';
import { defaultCostOf, DEFAULT_COSTS, type CostDefaults } from './estimate.ts';

export interface PlannedBoard {
  readonly id: number;
  readonly ats: string;
  readonly host: string;
  /** The estimated duration of the board's poll, in milliseconds. */
  readonly costMs: number;
  /** The class of the board in the due order (`CLASS_RANK`: 0 active, 1 watching and dormant, 2 candidate); absent is 0. Only the shard PLAN reads it (the claim order is given to a wave). */
  readonly rank?: number;
}

export interface ScheduleModel {
  readonly workers: number;
  readonly shardCount: number;
  readonly defaults?: CostDefaults;
  /** Treat a `shared` host as `private` (no permit limit, no dilation): the question "would the shared host permits be what limits this plan?" asks for it (`planShards`). */
  readonly ignoreSharedHosts?: boolean;
}

/** When each board of a list starts and ends, in milliseconds from the start of the list, in the order of the list: the greedy list schedule of the model (see the file comment). */
export function listSchedule(boards: readonly PlannedBoard[], model: ScheduleModel): { readonly start: number; readonly end: number }[] {
  const defaults = model.defaults ?? DEFAULT_COSTS;
  const workers = Math.max(1, Math.floor(model.workers));
  const shardCount = Math.max(1, Math.floor(model.shardCount));
  const sharedSlots = Math.max(1, Math.floor(PERMITS_PER_HOST / shardCount));
  const dilation = Math.max(1, shardCount / PERMITS_PER_HOST);
  const workerFree = new Array<number>(workers).fill(0);
  const hostSlots = new Map<string, number[]>();
  const out: { start: number; end: number }[] = [];
  for (const board of boards) {
    const hostModel = defaultCostOf(board.ats, defaults).hostModel;
    let worker = 0;
    for (let index = 1; index < workerFree.length; index += 1) if ((workerFree[index] as number) < (workerFree[worker] as number)) worker = index;
    let start = workerFree[worker] as number;
    let cost = board.costMs;
    let slots: number[] | undefined;
    let slot = 0;
    if (hostModel === 'serial' || (hostModel === 'shared' && model.ignoreSharedHosts !== true)) {
      const key = `${hostModel}|${board.host}`;
      slots = hostSlots.get(key);
      if (slots === undefined) {
        slots = new Array<number>(hostModel === 'serial' ? 1 : sharedSlots).fill(0);
        hostSlots.set(key, slots);
      }
      for (let index = 1; index < slots.length; index += 1) if ((slots[index] as number) < (slots[slot] as number)) slot = index;
      start = Math.max(start, slots[slot] as number);
      if (hostModel === 'shared') cost *= dilation;
    }
    const finish = start + cost;
    workerFree[worker] = finish;
    if (slots !== undefined) slots[slot] = finish;
    out.push({ start, end: finish });
  }
  return out;
}

/** The estimated time to run `boards` in this order on `model.workers` workers, in milliseconds (0 for none). */
export function makespanMs(boards: readonly PlannedBoard[], model: ScheduleModel): number {
  let end = 0;
  for (const entry of listSchedule(boards, model)) if (entry.end > end) end = entry.end;
  return Math.round(end);
}

export interface WaveInput extends ScheduleModel {
  /** The shard budget left, in milliseconds. */
  readonly remainingMs: number;
  /** The shard budget in full (the cap of one board's estimate is a share of it). */
  readonly budgetMs: number;
  readonly safetyMs?: number;
  readonly targetFraction?: number;
  /** The most boards of one wave (the claim's per-wave cap). */
  readonly maxBoards: number;
}

export interface WavePlan {
  /** The boards of the wave: the longest PREFIX of the order that fits (the claim takes the head of the due order, so a wave is always a prefix). */
  readonly admitted: readonly PlannedBoard[];
  /** The estimated duration of the wave. */
  readonly estimatedMs: number;
  /** What a board's wave may take at most: the budget left minus the safety. */
  readonly limitMs: number;
}

/**
 * The boards of the next wave, from the most overdue first. A board is admitted while the wave's estimated duration stays within `min(limit, max(target, the dearest board
 * admitted so far))`, where `limit` is the budget left minus the safety margin and `target` is 60 % of the budget left. So a wave of cheap boards takes 60 % of what is left,
 * and a single dear board (a Workday tenant that costs 11 minutes) is still admitted when it fits the limit, with the cheap ones beside it on the other workers. The estimate
 * of one board is capped at 90 % of the shard budget, so a board that costs more than the whole budget is admitted first in a fresh run and never blocks the order for good.
 * The head not fitting means nothing fits: the wave is empty and the boards stay due.
 */
export function planWave(ordered: readonly PlannedBoard[], input: WaveInput): WavePlan {
  const safety = input.safetyMs ?? WAVE_SAFETY_MS;
  const fraction = input.targetFraction ?? WAVE_TARGET_FRACTION;
  const limitMs = Math.max(0, input.remainingMs - safety);
  const targetMs = fraction * Math.max(0, input.remainingMs);
  const capMs = MAX_BOARD_COST_FRACTION * input.budgetMs;
  const admitted: PlannedBoard[] = [];
  let dearest = 0;
  let estimatedMs = 0;
  for (const board of ordered) {
    if (admitted.length >= input.maxBoards) break;
    const capped: PlannedBoard = board.costMs > capMs ? { ...board, costMs: capMs } : board;
    const next = [...admitted, capped];
    const ms = makespanMs(next, input);
    const bound = Math.min(limitMs, Math.max(targetMs, dearest, capped.costMs));
    if (ms > bound) break;
    admitted.push(capped);
    dearest = Math.max(dearest, capped.costMs);
    estimatedMs = ms;
  }
  return { admitted, estimatedMs, limitMs };
}
