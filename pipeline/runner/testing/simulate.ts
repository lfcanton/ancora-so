/**
 * The scheduling loop in memory (row D15b, the evidence for backlog 192). NO database, NO clock: time is a number of milliseconds the loop carries. It runs the REAL parts of the
 * pipeline that decide who is fetched when: `selectDueBoards` (the due order the claim mirrors in SQL), `shardOf` (the claim's hash), `planWave`, `listSchedule`, `planShards` and
 * `estimateBoardCost`; what it replaces is the fetch itself, whose duration is the ESTIMATE of the default table (`cost/constants.ts`, the pessimistic edge of each adapter) times `actualFactor`. So it answers "given these costs, how late
 * does an ACTIVE board get", not "what will production do": every cost in it is an assumption until real durations exist.
 *
 * What it models: 12 runs a day (`runEveryMs`), each run being `shardCount` independent shard runs of 15 minutes on 4 workers; the claim takes the most overdue boards of its shard first
 * (`DUE_ORDER`: class first, D15b-3; `order: 'ratio'` is the order before it); a board is processed once per run (a claimed board is not claimed again by its run); a board whose fetch has not STARTED before the budget ends is dropped, one that
 * has started but does not END before it is aborted (nothing committed): both stay due and go first next time. A candidate's first healthy fetch makes it `watching` (daily) or, for one in
 * `activeEvery`, `active` (every 2 h). It does NOT model: failures and backoff, the 8 h unreachable rule, jitter, a board whose fetch takes a different time every run, real host
 * contention beyond the permit model of `makespanMs`, the commit and post-commit work beyond the per-board overhead of the cost table.
 *
 * LATENESS of an active board is how long it went without a healthy fetch before it got one: at each commit, the commit instant minus its previous healthy fetch, and at the end of the
 * horizon the age of whatever is still waiting. The visibility window is 8 h (AC-F2): above it the board's postings are hidden.
 */
import { shardOf } from '../../claim/shard.ts';
import { MAX_BOARD_COST_FRACTION, MIN_BOARD_COST_MS, WAVE_SAFETY_MS } from '../cost/constants.ts';
import { DEFAULT_COSTS, estimateBoardCost, NO_HISTORY } from '../cost/estimate.ts';
import { planShards } from '../cost/plan.ts';
import { listSchedule, planWave, type PlannedBoard } from '../cost/schedule.ts';
import { DEFAULT_SCHEDULE_POLICY, VISIBILITY_WINDOW_MS } from '../../scheduling/policy.ts';
import { CLASS_RANK, overdueRatio, selectDueBoards, TIER_PRIORITY } from '../../scheduling/selectDue.ts';
import type { DueCandidate } from '../../scheduling/types.ts';

const MINUTE = 60_000;
const HOUR = 3_600_000;

/** The ATS mix (share of boards) of the healthy active boards and of the seed candidates. UNVERIFIED: the real mix is the D18 seed's. */
export const ACTIVE_MIX: Readonly<Record<string, number>> = { greenhouse: 0.4, lever: 0.25, ashby: 0.2, recruitee: 0.1, personio: 0.04, workday: 0.01 };
export const CANDIDATE_MIX: Readonly<Record<string, number>> = { greenhouse: 0.5, lever: 0.25, ashby: 0.15, recruitee: 0.06, personio: 0.04 };

export interface SimConfig {
  /** The healthy active boards at the start. */
  readonly actives: number;
  /** The seed candidates (D18). */
  readonly candidates: number;
  /** Candidates released per run (the throttle D18 would implement); null: all at the start. */
  readonly importPerRun: number | null;
  readonly days: number;
  readonly mode: 'waves' | 'legacy';
  /** A number, or `planned`: `planShards` at the start of every run. */
  readonly shards: number | 'planned';
  /** Boards per claim: the claim policy's `maxBoardsDefault`. */
  readonly maxBoards?: number;
  /** The real duration of a poll over its estimate (1: the estimate is right). */
  readonly actualFactor?: number;
  /** One candidate in this many becomes ACTIVE after its first healthy fetch (the others are `watching`). */
  readonly activeEvery?: number;
  readonly workers?: number;
  readonly budgetMs?: number;
  /**
   * The due order (D15b-3): `class` is the order of the code (class rank, then ratio); `ratio` is the order BEFORE D15b-3 (overdue ratio first), kept here as the counterfactual so the table
   * shows what the fix is worth. Default `class`.
   */
  readonly order?: 'class' | 'ratio';
  /** What the PLANNER believes a poll costs, as a multiple of the default table (1: the table, which is the pessimistic edge of each adapter). The real cost is `actualFactor` times the planner's belief at scale 1. */
  readonly estimateScale?: number;
}

export interface SimResult {
  /** The longest an original active board went without a healthy fetch, per simulated day (hours): it shows whether lateness is a level or a slope. */
  readonly latenessByDay: readonly number[];
  /** Boards claimed by every shard run, and what became of each (one terminal state each: committed, dropped before it started, or aborted at the budget). */
  readonly claimed: number;
  readonly committed: number;
  /** The longest any shard run was busy, in milliseconds: the budget bounds it (a fetch still running at the budget is aborted). */
  readonly maxShardRunMs: number;
  /** The longest an ORIGINAL active board went without a healthy fetch, in hours. */
  readonly maxActiveLatenessHours: number;
  /** The same for every board that was active at any time (the promoted candidates too). */
  readonly maxAnyActiveLatenessHours: number;
  /** Commits of original active boards that came more than 8 h after their previous one. */
  readonly originalCommitsPast8h: number;
  /** The 99th percentile of the original active boards' gaps, hours. */
  readonly p99ActiveLatenessHours: number;
  readonly shardCounts: readonly number[];
  readonly overflowRuns: number;
  readonly candidatesLeft: number;
  readonly fetched: number;
  readonly dropped: number;
  readonly aborted: number;
  readonly runs: number;
}

interface Sim {
  readonly id: number;
  readonly ats: string;
  readonly host: string;
  tier: 'active' | 'watching' | 'candidate';
  nextDue: number | null;
  lastFetch: number | null;
  lastHealthy: number | null;
  readonly created: number;
  readonly original: boolean;
  everActive: boolean;
}

/** The ATS of the `index`-th board of `total`: the mix, spread through the sequence (a golden-ratio sequence, so the ids are NOT blocks of one ATS: the real seed is a mix, and the claim order breaks ties by id). */
function pickAts(mix: Readonly<Record<string, number>>, index: number, total: number): string {
  let acc = 0;
  void total;
  const position = ((index + 1) * 0.6180339887498949) % 1;
  for (const [ats, share] of Object.entries(mix)) {
    acc += share;
    if (position <= acc + 1e-9) return ats;
  }
  return Object.keys(mix).at(-1) as string;
}

export function simulate(config: SimConfig): SimResult {
  const workers = config.workers ?? 4;
  const budgetMs = config.budgetMs ?? 15 * MINUTE;
  const maxBoards = config.maxBoards ?? 60;
  const factor = config.actualFactor ?? 1;
  const activeEvery = config.activeEvery ?? 10;
  const runEvery = 2 * HOUR;
  const policy = DEFAULT_SCHEDULE_POLICY;
  const capMs = MAX_BOARD_COST_FRACTION * budgetMs;

  const boards: Sim[] = [];
  const shardCache = new Map<number, Map<number, number>>(); // shardCount -> id -> shard
  const shardFor = (id: number, count: number): number => {
    let byId = shardCache.get(count);
    if (byId === undefined) shardCache.set(count, (byId = new Map()));
    let shard = byId.get(id);
    if (shard === undefined) byId.set(id, (shard = shardOf(id, count)));
    return shard;
  };
  const hostOf = (ats: string, id: number): string => (ats === 'greenhouse' ? 'boards-api.greenhouse.io' : ats === 'lever' ? 'api.lever.co' : ats === 'ashby' ? 'api.ashbyhq.com' : `${ats}-${id}.example`);

  for (let index = 0; index < config.actives; index += 1) {
    const ats = pickAts(ACTIVE_MIX, index, config.actives);
    const lastHealthy = -(index % 120) * MINUTE; // spread over the 2 h before the start
    boards.push({ id: index + 1, ats, host: hostOf(ats, index + 1), tier: 'active', nextDue: lastHealthy + 2 * HOUR, lastFetch: lastHealthy, lastHealthy, created: -30 * 24 * HOUR, original: true, everActive: true });
  }
  let nextId = config.actives + 1;
  let released = 0;
  const release = (count: number, now: number): void => {
    for (let n = 0; n < count && released < config.candidates; n += 1, released += 1) {
      const ats = pickAts(CANDIDATE_MIX, released, config.candidates);
      boards.push({ id: nextId, ats, host: hostOf(ats, nextId), tier: 'candidate', nextDue: null, lastFetch: null, lastHealthy: null, created: now, original: false, everActive: false });
      nextId += 1;
    }
  };
  if (config.importPerRun === null) release(config.candidates, 0);

  const gaps: number[] = [];
  let maxAny = 0;
  let maxOriginal = 0;
  let pastEight = 0;
  let fetched = 0;
  let dropped = 0;
  let aborted = 0;
  let claimedTotal = 0;
  let maxShardRunMs = 0;
  const dayMax: number[] = Array.from({ length: Math.ceil(config.days) }, () => 0);
  let overflowRuns = 0;
  const shardCounts: number[] = [];

  const estimateScale = config.estimateScale ?? 1;
  const tableCost = (board: Sim): number => Math.min(capMs, estimateBoardCost(NO_HISTORY, board.ats, DEFAULT_COSTS, { firstPoll: board.lastHealthy === null }));
  const estimateOf = (board: Sim): number => Math.round(tableCost(board) * estimateScale);
  /** What the poll REALLY takes: `factor` times its estimate (1: the estimate is right; 1.5 and 2: it is too low; below 1: the estimate is the pessimistic worst case and the typical board is cheaper). */
  const actualOf = (board: Sim): number => Math.round(tableCost(board) * factor);
  const planned = (board: Sim, costMs: number): PlannedBoard => ({ id: board.id, ats: board.ats, host: board.host, costMs });

  const commit = (board: Sim, at: number): void => {
    if (board.lastHealthy !== null && board.everActive) {
      const gap = at - board.lastHealthy;
      if (board.tier === 'active' || board.original) {
        maxAny = Math.max(maxAny, gap);
        if (board.original) {
          const day = Math.min(dayMax.length - 1, Math.max(0, Math.floor(at / (24 * HOUR))));
          dayMax[day] = Math.max(dayMax[day] as number, gap);
          maxOriginal = Math.max(maxOriginal, gap);
          gaps.push(gap);
          if (gap > VISIBILITY_WINDOW_MS) pastEight += 1;
        }
      }
    }
    fetched += 1;
    board.lastFetch = at;
    board.lastHealthy = at;
    if (board.tier === 'candidate') {
      const active = board.id % activeEvery === 0;
      board.tier = active ? 'active' : 'watching';
      if (active) board.everActive = true;
    }
    board.nextDue = at + policy.cadenceMs[board.tier];
  };

  const totalRuns = Math.round((config.days * 24 * HOUR) / runEvery);
  for (let run = 0; run < totalRuns; run += 1) {
    const now = run * runEvery;
    if (config.importPerRun !== null) release(config.importPerRun, now);

    // the plan of this run: the boards due now or within 2 h, with their estimates
    const horizon = now + runEvery;
    const soon: PlannedBoard[] = [];
    for (const board of boards) {
      const due = board.nextDue === null ? board.lastFetch === null : board.nextDue <= horizon;
      if (due) soon.push({ ...planned(board, estimateOf(board)), rank: CLASS_RANK[board.tier] });
    }
    const shardCount = config.shards === 'planned' ? planShards({ boards: soon, budgetMs, workers }).shardCount : config.shards;
    if (config.shards === 'planned' && planShards({ boards: soon, budgetMs, workers }).overflow) overflowRuns += 1;
    shardCounts.push(shardCount);

    const byShard: Sim[][] = Array.from({ length: shardCount }, () => []);
    for (const board of boards) {
      const due = board.nextDue === null ? board.lastFetch === null : board.nextDue <= now;
      if (due) byShard[shardFor(board.id, shardCount)]?.push(board);
    }
    const byId = new Map<number, Sim>(boards.map((board) => [board.id, board]));

    for (const members of byShard) {
      if (members.length === 0) continue;
      const candidates: DueCandidate[] = members.map((board) => ({ id: board.id, tier: board.tier, nextDueAt: board.nextDue === null ? null : new Date(board.nextDue), lastFetchAt: board.lastFetch === null ? null : new Date(board.lastFetch), leaseUntil: null, createdAt: new Date(board.created) }));
      const ordered = (config.order === 'ratio' ? ratioFirst(candidates, new Date(now)) : selectDueBoards(candidates, new Date(now), { maxBoards: candidates.length }, policy).selected).map((candidate) => byId.get(candidate.id) as Sim);
      let cursor = 0;
      let elapsed = 0;
      for (let wave = 0; wave < (config.mode === 'legacy' ? 1 : 50); wave += 1) {
        let take: Sim[];
        if (config.mode === 'legacy') {
          take = ordered.slice(0, maxBoards);
        } else {
          const remaining = budgetMs - elapsed;
          if (remaining - WAVE_SAFETY_MS < MIN_BOARD_COST_MS) break;
          const peek = ordered.slice(cursor, cursor + maxBoards);
          if (peek.length === 0) break;
          const plan = planWave(peek.map((board) => planned(board, estimateOf(board))), { workers, shardCount, remainingMs: remaining, budgetMs, maxBoards });
          if (plan.admitted.length === 0) break;
          take = peek.slice(0, plan.admitted.length);
        }
        const schedule = listSchedule(take.map((board) => planned(board, actualOf(board))), { workers, shardCount });
        let waveEnd = 0;
        claimedTotal += take.length;
        take.forEach((board, index) => {
          const slot = schedule[index] as { start: number; end: number };
          waveEnd = Math.max(waveEnd, slot.end);
          if (elapsed + slot.start >= budgetMs) dropped += 1;
          else if (elapsed + slot.end > budgetMs) aborted += 1; // still running at the budget: its signal aborts it there, nothing is committed
          else commit(board, now + elapsed + slot.end);
        });
        cursor += take.length;
        elapsed = Math.min(budgetMs, elapsed + waveEnd); // a fetch is aborted at the budget: the shard is never busy longer
        if (elapsed >= budgetMs) break;
      }
      maxShardRunMs = Math.max(maxShardRunMs, elapsed);
    }
  }

  // what is still waiting at the end of the horizon counts as lateness too
  const end = totalRuns * runEvery;
  for (const board of boards) {
    if (board.lastHealthy !== null && board.everActive && (board.tier === 'active' || board.original)) {
      maxAny = Math.max(maxAny, end - board.lastHealthy);
      if (board.original) maxOriginal = Math.max(maxOriginal, end - board.lastHealthy);
    }
  }
  const sorted = [...gaps].sort((a, b) => a - b);
  const p99 = sorted.length === 0 ? 0 : (sorted[Math.min(sorted.length - 1, Math.ceil(0.99 * sorted.length) - 1)] as number);
  const round = (ms: number): number => Math.round((ms / HOUR) * 100) / 100;
  return {
    latenessByDay: dayMax.map(round),
    claimed: claimedTotal,
    committed: fetched,
    maxShardRunMs,
    maxActiveLatenessHours: round(maxOriginal),
    maxAnyActiveLatenessHours: round(maxAny),
    originalCommitsPast8h: pastEight,
    p99ActiveLatenessHours: round(p99),
    shardCounts,
    overflowRuns,
    candidatesLeft: boards.filter((board) => board.tier === 'candidate').length + (config.candidates - released),
    fetched,
    dropped,
    aborted,
    runs: totalRuns,
  };
}

/** The due order BEFORE D15b-3, for the counterfactual: overdue ratio first, then tier priority, older due date, lower id. */
function ratioFirst(candidates: readonly DueCandidate[], now: Date): DueCandidate[] {
  const policy = DEFAULT_SCHEDULE_POLICY;
  return candidates
    .filter((board) => board.tier !== 'gone')
    .map((board) => ({ board, ratio: overdueRatio(board, now, policy), priority: TIER_PRIORITY.indexOf(board.tier as (typeof TIER_PRIORITY)[number]), due: board.nextDueAt === null ? Number.NEGATIVE_INFINITY : board.nextDueAt.getTime() }))
    .sort((a, b) => b.ratio - a.ratio || a.priority - b.priority || (a.due === b.due ? 0 : a.due < b.due ? -1 : 1) || a.board.id - b.board.id)
    .map((entry) => entry.board);
}
