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
 * D15c RULES (`skipAhead`, `slice`, both off by default: the D15b behaviour, so every D15b assertion keeps its meaning): the real `planWave` decides, with its D15c switches. A never-fetched index-then-detail
 * candidate (Greenhouse: the registry's flag) has WORK, its real first-poll cost (`actualOf`); a run gives it a stretch of time (its slice, or the time until the budget less the adapters' 20 s margin) and it stops
 * politely there: the work it did is KEPT (`progress`), the board stays a candidate and is due again after `deferredDetailsRetryMs` (15 min, the policy's), and it completes (healthy) in the run in which its remaining work
 * fits. Each continuation run repeats the index (`SLICE_RELIST_MS`, 2 s). A sliced board whose slice has less than the minimum left when its worker is free is not started (the runner's `slice_ended`). The boards of
 * the claimed prefix that the plan skipped are HELD: not run, not claimed again by the run, still due.
 *
 * LATENESS of an active board is how long it went without a healthy fetch before it got one: at each commit, the commit instant minus its previous healthy fetch, and at the end of the
 * horizon the age of whatever is still waiting. The visibility window is 8 h (AC-F2): above it the board's postings are hidden.
 */
import { shardOf } from '../../claim/shard.ts';
import { MAX_BOARD_COST_FRACTION, MIN_BOARD_COST_MS, MIN_USEFUL_SLICE_MS, SKIP_PEEK_FACTOR, WAVE_SAFETY_MS } from '../cost/constants.ts';
import { DEFAULT_COSTS, estimateBoardCost, estimateListMs, NO_HISTORY } from '../cost/estimate.ts';
import { MAX_DETAILS_PER_RUN, MIN_REQUEST_GAP_MS } from '../../adapters/workday/adapter.ts';
import { WORKDAY_PAGE_SIZE } from '../../adapters/workday/paging.ts';
import { planShards } from '../cost/plan.ts';
import { dilationOf, listSchedule, planWave, type PlannedBoard } from '../cost/schedule.ts';
import { isIndexThenDetail } from './indexThenDetail.ts';
import { DEFAULT_POLICY } from '../../core/policy.ts';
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
  /** D15c rule 2: look past a board that does not fit (`planWave`'s `skipAheadWindow`). Default false: the longest PREFIX that fits (D15b). */
  readonly skipAhead?: boolean;
  /** D15c rule 1: admit a never-fetched index-then-detail board with the time that is left (`planWave`'s `minSliceMs`), and model its partial progress. Default false (D15b). */
  readonly slice?: boolean;
  /** D15c: the shard plan never answers fewer than 4 shards while it overflows (`planShards`). Default false here (the D15b plan: one shard with a backlog) so the D15b rows keep their meaning; the code's own default is true. */
  readonly shardFloor?: boolean;
  /**
   * D27d: never-fetched WORKDAY tenants, one entry per tenant with its number of postings, that exist from the start. Unlike every other board their work is modelled from the adapter, not from the cost table: a run walks the LIST first
   * (the robots read and one request per 20 postings, 2 s apart), saves NOTHING if the time ends inside it, then fetches details one by one at the same spacing, at most `MAX_DETAILS_PER_RUN` (300) a run, stopping the adapters'
   * 20 s margin before the end of its time; a continuation run walks the list again. Needs `slice: true` (a tenant that runs without a slice runs to the end of the budget). Their planner price is still the cost table's.
   */
  readonly workdayTenants?: readonly number[];
  /** D27d: the planner is given the list time of a Workday tenant whose total is KNOWN (`PlannedBoard.listMs`, from `estimateListMs`), so its minimum slice is `max(3 minutes, list + 20 s)`. A never-fetched tenant's total is not known (what the code does), so on its own this switch changes nothing for it. Default false. */
  readonly listSlice?: boolean;
  /**
   * D27d COUNTERFACTUAL (not built): the total of a tenant is KNOWN to the planner once a run has walked its list (the number a capped run could store in `boards.last_job_count`), so from its second run its minimum slice is
   * `max(3 minutes, list of THAT total + 20 s)`. Needs `listSlice`. Default false: the total of a never-healthy board is never known (what the code does).
   */
  readonly listSliceKnownTotal?: boolean;
  /** Replaces `ACTIVE_MIX` (the share of each ATS among the healthy active boards). */
  readonly activeMix?: Readonly<Record<string, number>>;
}

/** The index (and the overhead) a continuation run of a partly fetched Greenhouse board spends again before its next details: one request plus the processing overhead. UNMEASURED. */
export const SLICE_RELIST_MS = 2_000;

/** The time before its deadline at which an index-then-detail adapter stops asking for details (`DETAIL_TIME_MARGIN_MS` of the Workday slice, the same constant in the Greenhouse adapter). */
const ADAPTER_MARGIN_MS = 20_000;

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
  /** Candidates that became healthy (complete) by the end of the horizon. */
  readonly candidatesCompleted: number;
  /** Candidates that were fetched at all (complete, or with some details saved as `details_deferred`). */
  readonly candidatesStarted: number;
  /** Polite stops: a never-fetched index-then-detail board that saved what it fetched and stopped before its work was done (a terminal state of a claimed board, like committed). */
  readonly partial: number;
  /** D27d: per Workday tenant of the config, the 1-based run in which it became healthy (complete), or null when it had not by the end of the horizon. */
  readonly workdayCompletedRun: readonly (number | null)[];
  /** D27d: per Workday tenant, the runs in which it ran and saved NOTHING (its slice ended inside the list, or no detail fitted), and the runs in which it saved details. */
  readonly workdayStalledRuns: readonly number[];
  readonly workdaySavingRuns: readonly number[];
  /** D27d: per Workday tenant, the details it saved over the horizon. */
  readonly workdaySaved: readonly number[];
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
  /** The work of a never-fetched index-then-detail board that earlier runs already did, in milliseconds of its first-poll cost (D15c). */
  progress: number;
  /** D27d: a Workday tenant with its own work model (see `SimConfig.workdayTenants`). */
  wd?: { readonly postings: number; readonly index: number; saved: number; completedRun: number | null; stalledRuns: number; savingRuns: number };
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
    const ats = pickAts(config.activeMix ?? ACTIVE_MIX, index, config.actives);
    const lastHealthy = -(index % 120) * MINUTE; // spread over the 2 h before the start
    boards.push({ id: index + 1, ats, host: hostOf(ats, index + 1), tier: 'active', nextDue: lastHealthy + 2 * HOUR, lastFetch: lastHealthy, lastHealthy, created: -30 * 24 * HOUR, original: true, everActive: true, progress: 0 });
  }
  let nextId = config.actives + 1;
  let released = 0;
  const release = (count: number, now: number): void => {
    for (let n = 0; n < count && released < config.candidates; n += 1, released += 1) {
      const ats = pickAts(CANDIDATE_MIX, released, config.candidates);
      boards.push({ id: nextId, ats, host: hostOf(ats, nextId), tier: 'candidate', nextDue: null, lastFetch: null, lastHealthy: null, created: now, original: false, everActive: false, progress: 0 });
      nextId += 1;
    }
  };
  if (config.importPerRun === null) release(config.candidates, 0);
  (config.workdayTenants ?? []).forEach((postings, index) => {
    boards.push({ id: nextId, ats: 'workday', host: hostOf('workday', nextId), tier: 'candidate', nextDue: null, lastFetch: null, lastHealthy: null, created: 0, original: false, everActive: false, progress: 0, wd: { postings, index, saved: 0, completedRun: null, stalledRuns: 0, savingRuns: 0 } });
    nextId += 1;
  });

  const gaps: number[] = [];
  let maxAny = 0;
  let maxOriginal = 0;
  let pastEight = 0;
  let fetched = 0;
  let dropped = 0;
  let aborted = 0;
  let partial = 0;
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
    const plan = config.shards === 'planned' ? planShards({ boards: soon, budgetMs, workers, ...(config.shardFloor === true ? {} : { minShardsWhileOverflow: 1 }) }) : null;
    const shardCount = plan === null ? (config.shards as number) : plan.shardCount;
    if (plan?.overflow === true) overflowRuns += 1;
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
      const held: Sim[] = [];
      const wasRun = new Set<number>();
      for (let wave = 0; wave < (config.mode === 'legacy' ? 1 : 50); wave += 1) {
        let take: Sim[] = [];
        let advance = 0; // how many boards of the due order the claim takes (the prefix; the boards of it that are not run are HELD)
        const sliced = new Set<number>();
        const sliceMinimum = new Map<number, number>();
        let sliceEndMs = 0;
        if (config.mode === 'legacy') {
          take = ordered.slice(0, maxBoards);
          advance = take.length;
        } else {
          const remaining = budgetMs - elapsed;
          if (remaining - WAVE_SAFETY_MS < MIN_BOARD_COST_MS) break;
          const switches = {
            isIndexThenDetail,
            ...(config.skipAhead === true ? {} : { skipAheadWindow: 0 }),
            ...(config.slice === true ? {} : { minSliceMs: Number.POSITIVE_INFINITY }),
          };
          const asPlanned = (board: Sim): PlannedBoard => ({
            ...planned(board, estimateOf(board)),
            rank: CLASS_RANK[board.tier],
            neverHealthy: board.lastHealthy === null,
            ...(config.listSlice === true && config.listSliceKnownTotal === true && board.wd !== undefined && board.lastHealthy === null && board.wd.saved > 0 ? { listMs: estimateListMs('workday', board.wd.postings) as number } : {}),
          });
          const peek = ordered.slice(cursor, cursor + (config.skipAhead === true ? maxBoards * SKIP_PEEK_FACTOR : maxBoards)); // D15b peeked the cap
          // D15c-2: the boards this run HOLDS (claimed, passed over, still waiting) are offered FIRST, every wave: a held board of a higher class that does not fit keeps the lower classes out
          const waiting = held.filter((board) => !wasRun.has(board.id));
          const offered = [...waiting, ...peek];
          const plan = offered.length === 0 ? null : planWave(offered.map(asPlanned), { workers, shardCount, remainingMs: remaining, budgetMs, maxBoards, ...switches });
          if (plan === null || plan.admitted.length === 0) break;
          take = plan.admitted.map((one) => byId.get(one.id) as Sim);
          advance = Math.max(0, plan.claimCount - waiting.length);
          for (const id of plan.slicedIds) sliced.add(id);
          sliceEndMs = plan.sliceEndMs;
          for (const [id, required] of plan.sliceMinimums) sliceMinimum.set(id, required);
          const running = new Set(take.map((board) => board.id));
          for (const board of peek.slice(0, advance)) if (!running.has(board.id)) held.push(board); // the boards of the claimed prefix that the plan did not admit are HELD
          for (const board of take) wasRun.add(board.id);
        }
        // THE REAL TIMES, board by board in the run order: a never-fetched index-then-detail board (D15c) has work and stops politely, the others take their real cost
        const model = { workers, shardCount };
        const actual: PlannedBoard[] = [];
        const outcome = new Map<number, 'commit' | 'partial' | 'unstarted'>();
        const done = new Map<number, number>(); // the work a board did in this run
        const wdSaved = new Map<number, number>(); // D27d: the details a Workday tenant saved in this run
        for (const board of take) {
          const itd = config.slice === true && board.lastHealthy === null && isIndexThenDetail(board.ats);
          if (itd && board.wd !== undefined) {
            // D27d: a Workday tenant. The list first (robots read + one request per page, spaced), nothing saved if the time ends inside it; then details one by one, at most 300 a run, until the adapter's margin before the end.
            const wd = board.wd;
            const start = (listSchedule([...actual, planned(board, 0)], model).at(-1) as { start: number }).start;
            const until = (sliced.has(board.id) ? sliceEndMs : budgetMs - elapsed) - ADAPTER_MARGIN_MS;
            if (sliced.has(board.id) && sliceEndMs - start < (sliceMinimum.get(board.id) ?? MIN_USEFUL_SLICE_MS)) {
              outcome.set(board.id, 'unstarted'); // the runner's `slice_ended`
              actual.push(planned(board, 0));
              continue;
            }
            const listMs = (1 + Math.ceil(wd.postings / WORKDAY_PAGE_SIZE)) * MIN_REQUEST_GAP_MS;
            const avail = until + ADAPTER_MARGIN_MS - start; // the list may use the time up to the very end (it stops when no page fits); the details keep the margin
            const owed = wd.postings - wd.saved;
            if (avail <= 0) {
              outcome.set(board.id, 'unstarted');
              actual.push(planned(board, 0));
              continue;
            }
            const fit = avail < listMs ? 0 : Math.max(0, Math.floor((until - start - listMs) / MIN_REQUEST_GAP_MS));
            const saved = Math.min(owed, fit, MAX_DETAILS_PER_RUN);
            wdSaved.set(board.id, saved);
            const work = avail < listMs ? avail : listMs + saved * MIN_REQUEST_GAP_MS;
            done.set(board.id, work);
            outcome.set(board.id, saved === owed ? 'commit' : 'partial');
            actual.push(planned(board, work));
            continue;
          }
          if (!itd) {
            actual.push(planned(board, actualOf(board)));
            continue;
          }
          const start = (listSchedule([...actual, planned(board, 0)], model).at(-1) as { start: number }).start;
          const dilation = dilationOf(planned(board, 0), model);
          const needed = Math.max(0, actualOf(board) - board.progress) + (board.progress > 0 ? SLICE_RELIST_MS : 0);
          const until = (sliced.has(board.id) ? sliceEndMs : budgetMs - elapsed) - ADAPTER_MARGIN_MS; // a slice ends where the plan says, any other board at the budget; the adapters stop politely ADAPTER_MARGIN_MS before it (D15c-3 h)
          if (sliced.has(board.id) && sliceEndMs - start < MIN_USEFUL_SLICE_MS) {
            outcome.set(board.id, 'unstarted'); // the runner's `slice_ended`: not started, still due
            actual.push(planned(board, 0));
            continue;
          }
          const work = Math.max(0, Math.min(needed, (until - start) / dilation));
          if (work <= 0 && needed > 0) {
            outcome.set(board.id, 'unstarted'); // no time left for it at all: dropped, as the budget drops a board that has not started
            actual.push(planned(board, 0));
            continue;
          }
          done.set(board.id, work);
          outcome.set(board.id, work >= needed ? 'commit' : 'partial');
          actual.push(planned(board, work));
        }
        const schedule = listSchedule(actual, model);
        let waveEnd = 0;
        claimedTotal += take.length;
        take.forEach((board, index) => {
          const slot = schedule[index] as { start: number; end: number };
          const kind = outcome.get(board.id);
          if (kind === 'unstarted') {
            dropped += 1;
            return;
          }
          waveEnd = Math.max(waveEnd, slot.end);
          if (elapsed + slot.start >= budgetMs) dropped += 1;
          else if (kind === undefined && elapsed + slot.end > budgetMs) aborted += 1; // still running at the budget: its signal aborts it there, nothing is committed
          else if (kind === 'partial') {
            const at = now + elapsed + slot.end;
            partial += 1;
            if (board.wd !== undefined) {
              const saved = wdSaved.get(board.id) as number;
              board.wd.saved += saved;
              if (saved > 0) board.wd.savingRuns += 1;
              else board.wd.stalledRuns += 1;
            } else board.progress += (done.get(board.id) as number) - (board.progress > 0 ? SLICE_RELIST_MS : 0);
            board.lastFetch = at;
            board.nextDue = at + DEFAULT_POLICY.deferredDetailsRetryMs; // `details_deferred`: looked at again after a short wait, not a failure
          } else {
            if (board.wd !== undefined && board.wd.completedRun === null) {
              board.wd.saved += wdSaved.get(board.id) ?? 0;
              board.wd.savingRuns += 1;
              board.wd.completedRun = run + 1;
            }
            commit(board, now + elapsed + slot.end);
          }
        });
        cursor += advance;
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
    candidatesCompleted: boards.filter((board) => !board.original && board.lastHealthy !== null).length,
    candidatesStarted: boards.filter((board) => !board.original && board.lastFetch !== null).length,
    partial,
    workdayCompletedRun: boards.flatMap((board) => (board.wd === undefined ? [] : [board.wd.completedRun])),
    workdayStalledRuns: boards.flatMap((board) => (board.wd === undefined ? [] : [board.wd.stalledRuns])),
    workdaySavingRuns: boards.flatMap((board) => (board.wd === undefined ? [] : [board.wd.savingRuns])),
    workdaySaved: boards.flatMap((board) => (board.wd === undefined ? [] : [board.wd.saved])),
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
