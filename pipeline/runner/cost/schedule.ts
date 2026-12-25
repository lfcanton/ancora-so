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
import { MAX_BOARD_COST_FRACTION, MIN_USEFUL_SLICE_MS, PERMITS_PER_HOST, SKIP_AHEAD_WINDOW, SLICE_LIST_MARGIN_MS, SLICE_NEVER_FITS, WAVE_SAFETY_MS, WAVE_TARGET_FRACTION, type SliceNeverFits } from './constants.ts';
import { defaultCostOf, DEFAULT_COSTS, type CostDefaults } from './estimate.ts';

export interface PlannedBoard {
  readonly id: number;
  readonly ats: string;
  readonly host: string;
  /** The estimated duration of the board's poll, in milliseconds. */
  readonly costMs: number;
  /** The class of the board in the due order (`CLASS_RANK`: 0 active, 1 watching and dormant, 2 candidate); absent is 0. Only the shard PLAN reads it (the claim order is given to a wave). */
  readonly rank?: number;
  /** The board has never had a healthy fetch (D15c): with an index-then-detail ATS it is a NEVER-FETCHED board, safe to start with a slice of time. Absent is false. */
  readonly neverHealthy?: boolean;
  /**
   * D27d: the estimated time of the board's LIST phase (`estimateListMs`), for a board of an ATS whose list is a walk of many requests (Workday). A run saves nothing until its list is whole, so the minimum slice of this board is
   * `max(minSliceMs, listMs + SLICE_LIST_MARGIN_MS)`. Absent (Greenhouse, every other ATS, and a Workday board whose total is not known): the minimum slice alone.
   */
  readonly listMs?: number;
}

export interface ScheduleModel {
  readonly workers: number;
  readonly shardCount: number;
  readonly defaults?: CostDefaults;
  /** Treat a `shared` host as `private` (no permit limit, no dilation): the question "would the shared host permits be what limits this plan?" asks for it (`planShards`). */
  readonly ignoreSharedHosts?: boolean;
}

/** How much longer a request of this board takes on the model's hosts: more shards than the shared host's permits slow every request by `shardCount / permits` (1 for any other host). */
export function dilationOf(board: PlannedBoard, model: ScheduleModel): number {
  const hostModel = defaultCostOf(board.ats, model.defaults ?? DEFAULT_COSTS).hostModel;
  if (hostModel !== 'shared' || model.ignoreSharedHosts === true) return 1;
  return Math.max(1, Math.max(1, Math.floor(model.shardCount)) / PERMITS_PER_HOST);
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
  /** How many boards behind one that does not fit are looked at (default `SKIP_AHEAD_WINDOW`); 0 is the D15b rule (the longest PREFIX that fits). */
  readonly skipAheadWindow?: number;
  /** The least time a never-fetched index-then-detail board needs to be admitted at the price of what is left (default `MIN_USEFUL_SLICE_MS`); `Infinity` turns the admission off (the D15b rule). */
  readonly minSliceMs?: number;
  /** Which ATS are index-then-detail: the registry's flag, GIVEN by the caller (this module is closed and imports no adapter). Absent: none is, and no board is sliced (the D15b rule). */
  readonly isIndexThenDetail?: (ats: string) => boolean;
}

export interface WavePlan {
  /**
   * The boards of the wave IN RUN ORDER: first the boards at their full price, in due order, then the SLICED boards (never-fetched index-then-detail boards admitted at the price of the time that
   * is left), in due order. The claim takes the head of the due order, so the boards of a wave are not always a prefix: `claimCount` says how long a prefix covers them all.
   */
  readonly admitted: readonly PlannedBoard[];
  /** The estimated duration of the wave (the makespan of `admitted`). */
  readonly estimatedMs: number;
  /** What a board's wave may take at most: the budget left minus the safety. */
  readonly limitMs: number;
  /** The ids of the boards admitted as a slice (their price is below their estimate, or they ride in the idle time of the wave): they stop politely at `sliceEndMs`. */
  readonly slicedIds: readonly number[];
  /** D27d: the least slice each sliced board was admitted for (its own minimum, `minSliceOf`): a worker that gets to it with less left than this does not start it (`slice_ended`). */
  readonly sliceMinimums: ReadonlyMap<number, number>;
  /** The instant, in milliseconds from the start of the wave, at which a sliced board must have stopped (0 when no board is sliced). */
  readonly sliceEndMs: number;
  /** The length of the prefix of the ordered list the claim must take to cover every admitted board (the boards inside it that are not admitted are held, not run). 0 for an empty wave. */
  readonly claimCount: number;
  /**
   * D27d: the never-fetched boards the slice rule can NEVER admit: the slice they need (`requiredMs`) is longer than a whole shard budget less the safety margin, so no run, however empty, gives it. Each says why
   * (`SLICE_NEVER_FITS`). They are not admitted by the slice rule at any wave; they stay due and block nobody; one runs only at its FULL price, when its estimate fits.
   */
  readonly neverFits: readonly { readonly id: number; readonly requiredMs: number; readonly reason: SliceNeverFits }[];
}

/** The minimum slice of one board: the planner's minimum, and for a board with a list phase also the list and the polite-stop margin after it (D27d). `Infinity` (the rule off) stays `Infinity`. */
const minSliceOf = (board: PlannedBoard, minSliceMs: number): number => (board.listMs === undefined ? minSliceMs : Math.max(minSliceMs, board.listMs + SLICE_LIST_MARGIN_MS));

/**
 * The boards of the next wave, from the most overdue first. Three rules:
 *
 * 1. FIT (D15b). A board is admitted while the wave's estimated duration stays within `min(limit, max(target, the dearest board admitted so far))`, where `limit` is the budget left minus the safety
 *    margin and `target` is 60 % of the budget left. So a wave of cheap boards takes 60 % of what is left, and a single dear board (a Workday tenant that costs 11 minutes) is still admitted when
 *    it fits the limit. The estimate of one board is capped at 90 % of the shard budget, so a board that costs more than the whole budget is admitted first in a fresh run.
 *
 * 2. SKIP AHEAD (D15c, backlog 245 h). A board that does not fit no longer ends the wave: the next boards are looked at, up to `SKIP_AHEAD_WINDOW` of them (counted over the whole wave, from the first
 *    board that did not fit; a never-fetched index-then-detail board, rule 3, is not counted: the peek, at most `SKIP_PEEK_FACTOR` times the claim's cap, bounds those), and the ones that fit are admitted.
 *    WHICH BOARDS MAY BE OVERTAKEN: a board that does not fit is passed over by boards of ITS OWN CLASS only (`rank`: a dear ACTIVE board is
 *    never overtaken by a candidate, a dear candidate may be by cheaper candidates), with one exception: a NEVER-FETCHED INDEX-THEN-DETAIL board (rule 3) that does not get admitted blocks nobody, because
 *    whether it runs depends on the time left and not on a priority. The skipped board stays due and keeps its place: it is the head of the next run, which starts with the whole budget, where a
 *    board capped at 90 % of it always fits, so no board starves. The scan stops at the first board of another class after an overtaking, and at `maxBoards` admitted boards.
 *
 * 3. SLICE (D15c, backlog 245). A NEVER-FETCHED index-then-detail board (`neverHealthy`, the registry's `indexThenDetail` flag: Greenhouse, Workday) that did not fit at its full price is admitted anyway
 *    when at least `MIN_USEFUL_SLICE_MS` is left for it, at the price `min(its estimate, the time until `sliceEndMs`)`. Both adapters stop politely before their deadline and save what they fetched as
 *    `details_deferred` (`seen_only`: never `healthy`, no close, no receipt), so a board that cannot finish still makes progress and converges over a few runs; it stays invisible until it completes.
 *    A sliced board is placed AFTER every board at full price (the schedule starts it on the first worker that is free once those are placed), so it takes no worker slot from a board the same wave
 *    could finish. `sliceEndMs` is where the slice ends: the END OF THE WAVE the full-price boards need (their makespan), so a slice never makes the wave longer than the work of the regular boards
 *    and the next wave is not delayed by it; when the wave has NO full-price board it is the limit (the budget left minus the safety): the time that is left is all the slice has. The price is
 *    `min(estimate, end - start)`, which is the time the board will really occupy its worker (it runs until it is done or until the end, never less when the work is there, never more), and the
 *    board stops politely at the end (the runner gives the adapter that instant as its `timeLeftMs`). D27d: the minimum is per board: `MIN_USEFUL_SLICE_MS`, or for a board with a LIST phase (Workday: a run saves nothing until the list is whole) its list time plus `SLICE_LIST_MARGIN_MS`; a board whose minimum is more
 *    than a whole shard budget less the safety margin is reported in `neverFits` and never admitted by this rule. A wave that has regular boards and no idle worker time of that minimum admits no
 *    slice: those boards are HELD, and are offered again at the head of EVERY later wave of the run (`runShard`): the wave in which nothing else is left to claim gives them the time that is left.
 *
 * The head not fitting and nothing else fitting: the wave is empty and the boards stay due.
 */
export function planWave(ordered: readonly PlannedBoard[], input: WaveInput): WavePlan {
  const safety = input.safetyMs ?? WAVE_SAFETY_MS;
  const fraction = input.targetFraction ?? WAVE_TARGET_FRACTION;
  const window = input.skipAheadWindow ?? SKIP_AHEAD_WINDOW;
  const minSliceMs = input.minSliceMs ?? MIN_USEFUL_SLICE_MS;
  const itd = input.isIndexThenDetail ?? ((): boolean => false);
  const limitMs = Math.max(0, input.remainingMs - safety);
  const targetMs = fraction * Math.max(0, input.remainingMs);
  const capMs = MAX_BOARD_COST_FRACTION * input.budgetMs;
  const regular: PlannedBoard[] = [];
  const sliceable: { readonly board: PlannedBoard; readonly index: number }[] = [];
  let estimatedMs = 0;
  let lastRegular = -1;
  let classLimit: number | null = null; // after a board that is not a never-fetched index-then-detail one did not fit: only its own class may follow
  let looked = 0; // boards looked at after the first one that did not fit
  let skipping = false;
  for (let index = 0; index < ordered.length; index += 1) {
    if (regular.length >= input.maxBoards) break;
    const board = ordered[index] as PlannedBoard;
    const slicable = board.neverHealthy === true && itd(board.ats);
    if (skipping) {
      if (looked >= window) break;
      if (!slicable) looked += 1; // a never-fetched index-then-detail board costs the window nothing: it may be passed over for want of time without hiding the boards behind it (a seed in blocks of one ATS)
      if (classLimit !== null && (board.rank ?? 0) !== classLimit) break; // the order is by class: nothing of the class follows
    }
    const capped: PlannedBoard = board.costMs > capMs ? { ...board, costMs: capMs } : board;
    const trial = [...regular, capped];
    const trialSchedule = listSchedule(trial, input);
    const ms = Math.round(trialSchedule.reduce((end, entry) => Math.max(end, entry.end), 0));
    // The wave may take as long as its DEAR boards need: the END of the dearest board of the trial, not its cost. A dear board that starts a moment after the cheap ones in front of it (a Workday tenant of
    // 11 minutes behind four cheap boards, which start first on the four workers) ends a moment after its cost, and under the old bound (`its cost`) it never fitted: it was passed over and held (D15c-2).
    const dearEnd = trial.reduce((end, one, position) => (one.costMs > targetMs ? Math.max(end, (trialSchedule[position] as { end: number }).end) : end), 0);
    const bound = Math.min(limitMs, Math.max(targetMs, dearEnd));
    if (ms <= bound) {
      regular.push(capped);
      estimatedMs = ms;
      lastRegular = index;
      continue;
    }
    skipping = true;
    if (slicable) sliceable.push({ board: capped, index });
    else if (classLimit === null) classLimit = board.rank ?? 0;
  }

  // the slice: after the boards at full price, on the first worker that is free, until the end of their wave (or the limit when there is none)
  const sliceEndMs = regular.length > 0 ? Math.min(limitMs, estimatedMs) : limitMs;
  const sliced: PlannedBoard[] = [];
  const sliceMinimums = new Map<number, number>();
  const neverFits: { id: number; requiredMs: number; reason: SliceNeverFits }[] = [];
  let lastSliced = -1;
  for (const { board, index } of sliceable) {
    const required = minSliceOf(board, minSliceMs);
    // D27d: a board with a KNOWN list whose slice is longer than the whole shard budget less the safety margin is never offered one, in any run: the plan says so, by name, and the board is not offered a slice it could not use
    if (board.listMs !== undefined && Number.isFinite(required) && required > Math.max(0, input.budgetMs - safety)) {
      neverFits.push({ id: board.id, requiredMs: required, reason: SLICE_NEVER_FITS });
      continue;
    }
    const trial = [...regular, ...sliced];
    if (trial.length >= input.maxBoards) break;
    const schedule = listSchedule([...trial, { ...board, costMs: 0 }], input);
    const start = (schedule.at(-1) as { start: number }).start;
    const room = sliceEndMs - start;
    if (!(room >= required)) continue;
    sliced.push({ ...board, costMs: Math.max(1, Math.min(board.costMs, Math.floor(room / dilationOf(board, input)))) });
    sliceMinimums.set(board.id, required);
    lastSliced = Math.max(lastSliced, index);
  }
  const admitted = [...regular, ...sliced];
  return {
    admitted,
    estimatedMs: sliced.length === 0 ? estimatedMs : makespanMs(admitted, input),
    limitMs,
    slicedIds: sliced.map((board) => board.id),
    sliceMinimums,
    sliceEndMs: sliced.length === 0 ? 0 : sliceEndMs,
    claimCount: admitted.length === 0 ? 0 : Math.max(lastRegular, lastSliced) + 1,
    neverFits,
  };
}
