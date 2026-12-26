/**
 * Every number of the cost model, the waves and the shard plan (row D15b) is a named constant here, in data. NOTHING in this file is a measurement: no real fetch duration exists
 * yet (backlog 235e). Each default says how it was derived and is replaced, per ATS, by the history of real durations as soon as an ATS has `MIN_HISTORY_SAMPLES` of them.
 */
const SECOND = 1_000;
const MINUTE = 60 * SECOND;

/** UNMEASURED ASSUMPTION: one request to an ATS API, headers to last byte, as it appears in a poll's duration (typical public JSON feeds answer in 0.2 to 0.8 s; 1 s keeps it conservative). */
export const ASSUMED_REQUEST_MS = SECOND;

/** UNMEASURED ASSUMPTION: everything of a board that is not a feed request: the claim's share, the known-postings read, the commit transaction, the scoped sweeps and the cluster recompute. */
export const PROCESSING_OVERHEAD_MS = SECOND;

/** The ATS history is used only from this many completed fetches on; below it the default table decides (a handful of samples is an anecdote). */
export const MIN_HISTORY_SAMPLES = 5;

/** How many of the most recent completed fetches of each ATS the loader reads. */
export const HISTORY_SAMPLES = 50;

/** The loader looks at fetches started in this window only (it bounds the index range scan; older durations say nothing about today's feeds). */
export const HISTORY_WINDOW_MS = 3 * 24 * 60 * MINUTE;

/** A duration is read only when the board's last fetch finished at most this long after the fetch started: a lease (30 min) is the longest a poll can run (D6). */
export const MAX_SAMPLE_MS = 30 * MINUTE;

/** The estimate is the larger of the 90th percentile and this multiple of the median (the median alone ignores the heavy polls; the p90 alone is one sample at 10 to 50 samples). */
export const MEDIAN_MULTIPLE = 1.5;

/** No estimate is below this (a poll always costs a claim, a commit and a request). */
export const MIN_BOARD_COST_MS = 500;

/**
 * How a host constrains the boards that share it:
 *  - `shared`   many boards of the ATS live on ONE host (`boards-api.greenhouse.io`): the permit store allows 4 live permits per host ACROSS every shard and process, so a shard
 *               can count on `floor(4 / shardCount)` of them (at least 1);
 *  - `private`  one host per board (`{company}.recruitee.com`): nothing to share;
 *  - `serial`   the adapter spaces the request STARTS of a host (Workday: 2 s): two boards of one tenant host run one after the other.
 */
export type HostModel = 'shared' | 'private' | 'serial';

export interface AtsCostDefault {
  /** The cost of the first poll of a board (never healthy yet): the WORST the adapter can do, because an unmeasured default is a safety number and not a typical case (D15b-1). */
  readonly firstPollMs: number;
  /** The cost of a later poll, with no history to say otherwise, and the floor under any estimate taken from the history. */
  readonly repeatPollMs: number;
  /**
   * The cost of a later poll of a board whose jobs were ALL re-stamped (D15b-1): for an index-then-detail feed whose revision is a stamp the feed can move for every job at once, every
   * listed job is owed a detail again, so the repeat poll costs as much as the first. Absent for a feed that cannot do it (one request returns everything). The runner cannot know a
   * re-stamp before it has read the index, so it prices a board with this only when asked (`EstimateOptions.restamp`); the history (p90) and the polite stop cover it in a run.
   */
  readonly restampPollMs?: number;
  /**
   * D27d: the LIST phase of an index-then-detail feed whose list is many requests (Workday: one page of 20 a request, 2 s apart). A run saves NOTHING until its list is whole, so a never-fetched board
   * of such a feed needs a slice that holds the list plus the adapters' polite-stop margin (`planWave`). Absent for a feed whose index is ONE request (Greenhouse, Workable): its minimum slice is `MIN_USEFUL_SLICE_MS` alone.
   */
  readonly list?: ListPhase;
  readonly hostModel: HostModel;
}

/** The list walk of a paged index (see `AtsCostDefault.list`): the spacing of its requests, the postings a page holds, the walk of the largest total the adapter accepts and the pages its two walks may take at most. */
export interface ListPhase {
  /** The time between the STARTS of two requests of the board's host. */
  readonly gapMs: number;
  /** Postings a list page holds. */
  readonly pageSize: number;
  /** The largest total the adapter walks (a bigger tenant is a partial run). */
  readonly maxTotal: number;
  /** The most list pages a fetch may need, over both walks (the re-walk when the count drifts): the cost table's pessimistic first poll. The wave planner does NOT price an unknown total from it (D27d). */
  readonly maxPages: number;
}

/**
 * Greenhouse (`adapters/greenhouse/adapter.ts`): the index is ONE request and EVERY owed detail is ONE request, in series, with NO cap. First poll: robots.txt + index + one detail per job.
 * The default is the LARGEST BOARD RECORDED: `docs/research.md` §2.1a (S3a, Greenhouse row, 2026-12-21) saw a board of 732 jobs (`boards-api.greenhouse.io/v1/boards/stripe/jobs`), so the
 * planning figure is 750 jobs: 752 requests plus the overhead (D15b-1; the first version assumed 100 and under-estimated the real worst case seven times). Repeat poll: the index + about 5 new
 * or changed details. RE-STAMP (`restampPollMs`): a feed whose `updated_at` moves for every job (the revision is exactly that stamp, `known` compares it for equality) owes every job a detail
 * again, so the worst repeat poll is the first poll again: 750 jobs.
 */
const GREENHOUSE_PLANNING_JOBS = 750;
const GREENHOUSE_FIRST_REQUESTS = 1 + 1 + GREENHOUSE_PLANNING_JOBS;
const GREENHOUSE_REPEAT_REQUESTS = 1 + 5;

/**
 * Lever, Ashby, Recruitee and Personio return the whole board in ONE request (`indexThenDetail: false` in the registry; each adapter calls `guardedFetch` exactly once: checked in D15b-1),
 * so no board size changes the request count: only its bytes, which the 5 MiB cap bounds. First poll adds the robots.txt read (cached 24 h afterwards). A request that the guard retries
 * (2 retries, 1 s and 3 s apart, 20 s each) can take a minute: that is a failure, priced by the history and cut by the deadlines, not a planning figure.
 */
const SINGLE_REQUEST_FIRST = 1 + 1;
const SINGLE_REQUEST_REPEAT = 1;

/**
 * Workday (`adapters/workday/adapter.ts`, `paging.ts`): the request STARTS of a tenant are 2 s apart (`MIN_REQUEST_GAP_MS`). The WORST FIRST POLL is the adapter's own worst case (D15b-1,
 * pinned by a test to its constants): the robots.txt read, the list walked TWICE when the count drifts mid-walk (`WORKDAY_MAX_RERUNS` 1) up to `WORKDAY_MAX_PAGES` (200 pages over both
 * walks: two walks of the largest accepted total, `WORKDAY_MAX_TOTAL` 2,000 at 20 per page), and `MAX_DETAILS_PER_RUN` (300) details: 1 + 200 + 300 = 501 requests. The seeded tenant of 727
 * postings with a re-walk is 1 + 74 + 300 = 375, which is what the Checker counted. Repeat poll of a converged tenant of 727: two walks of 37 pages + about 5 new details = 79 requests.
 */
export const WORKDAY_GAP_MS = 2 * SECOND;
const WORKDAY_MAX_LIST_PAGES = 200;
/** The list `limit` the adapter asks for and the largest total it walks (`adapters/workday/paging.ts`; a test pins both). */
const WORKDAY_PAGE_SIZE = 20;
const WORKDAY_MAX_TOTAL = 2_000;
const WORKDAY_DETAILS_PER_RUN = 300;
const WORKDAY_REPEAT_PAGES = 2 * 37;
const WORKDAY_REPEAT_DETAILS = 5;

/**
 * Workable (`adapters/workable/adapter.ts`, D26a): the list is ONE request and every owed detail is ONE request, in series, with the Workday-style cap of `MAX_DETAILS_PER_RUN` (100) per run
 * (a pinned test ties this number to the adapter's). First poll, the WORST the adapter can do: robots.txt + list + 100 details = 102 requests at the assumed 1 s each. Repeat poll: the list + about
 * 5 new details. RE-STAMP (`restampPollMs`): the revision is a content stamp of the list entry, so a mass change of the list (a republish, a rename) owes every job a detail again, and the run is still capped at 100: the same cost as the first poll.
 * The shared host `apply.workable.com` serves every board, like Greenhouse's.
 */
const WORKABLE_DETAILS_PER_RUN = 100;
const WORKABLE_FIRST_REQUESTS = 1 + 1 + WORKABLE_DETAILS_PER_RUN;
const WORKABLE_REPEAT_REQUESTS = 1 + 5;

/**
 * Teamtailor (`adapters/teamtailor/adapter.ts`, D26b): the feed is PAGED, 100 items a page with an overlap of one (offsets 0, 99, 198 ...), ONE request per page, in series, every description in the page (no detail step:
 * `indexThenDetail` false), and a short page is CONFIRMED by one more request (an empty channel at the next unread position). FIRST POLL, the WORST the adapter can do (D15b-1, pinned by a test to `MAX_PAGES`): the robots.txt
 * read plus `MAX_PAGES` (30: the pages AND the confirming request) of a board that never ends = 31 requests at the assumed 1 s each. Only the 7-job board of the capture is known (one page of 39 KB, about 5.6 KB an
 * item), so no recorded board sizes this; the cap does. REPEAT POLL with no history: a planning board of 3 pages (about 200 to 290 jobs, an UNMEASURED assumption: a large employer, far above the captured 7) plus the
 * confirming request = 4 requests; a typical board of under 100 jobs costs 2 (its page and the confirmation). The first 5 completed fetches of an ATS replace it (`MIN_HISTORY_SAMPLES`). There is no re-stamp: nothing in this
 * feed can mark every job as changed (a full body is read every poll), so no `restampPollMs`. One host per company (`{company}.teamtailor.com`): `private`.
 */
const TEAMTAILOR_MAX_PAGES = 30;
const TEAMTAILOR_FIRST_REQUESTS = 1 + TEAMTAILOR_MAX_PAGES;
const TEAMTAILOR_REPEAT_PAGES = 3;
const TEAMTAILOR_REPEAT_REQUESTS = TEAMTAILOR_REPEAT_PAGES + 1; // + the confirming request

/**
 * Pinpoint (`adapters/pinpoint/adapter.ts`, D28a): the whole board is ONE request (`indexThenDetail` false; the feed has no paging, no detail route and no change stamp: the adapter calls `guardedFetch` exactly once),
 * so the single-request numbers apply unchanged: FIRST POLL the robots.txt read plus the feed (2 requests), REPEAT POLL the feed alone (1). They come from the capture, not from the body cap: the one real feed
 * is 22,573 bytes (2 postings, about 11 KB each) and its server time was 0.14 s (`x-runtime`), well under the cost model's assumed 1 s a request; the 16 MiB body cap and the 1,000-posting cap bound the BYTES of a
 * large board, which this model does not price (it prices requests, and a body that would take longer is a failure by the request deadline, not a planning figure). No `restampPollMs`: nothing in the feed can mark
 * every posting as changed (a full body is read every poll). One host per company (`{company}.pinpointhq.com`): `private`. UNVERIFIED: the time of a large real board.
 */
const PINPOINT_FIRST_REQUESTS = SINGLE_REQUEST_FIRST;
const PINPOINT_REPEAT_REQUESTS = SINGLE_REQUEST_REPEAT;

/**
 * Breezy (`adapters/breezy/adapter.ts`, D28c): the whole board is ONE request (`indexThenDetail` false; the list has no paging, no detail route and no change stamp: the
 * adapter calls `guardedFetch` exactly once), so the single-request numbers apply unchanged: FIRST POLL the robots.txt read plus the list (2 requests), REPEAT POLL the
 * list alone (1). They come from the capture, not from the body cap: the one real list is 17,705 bytes (17 postings, about 1 KB each, no description) and its server
 * answered through envoy and CloudFront; the 2 MiB body cap and the 1,000-posting cap bound the BYTES of a large board, which this model does not price (it prices
 * requests, and a body that would take longer is a failure by the request deadline, not a planning figure). No `restampPollMs`: nothing in the feed marks every posting
 * as changed (a full list is read every poll). One host per company (`{company}.breezy.hr`): `private`. The adapter also asks for a 2 s gap between requests to the
 * same host, but a poll is one request: the gap matters across polls, not inside one poll's cost. UNVERIFIED: the time of a large real board.
 */
const BREEZY_FIRST_REQUESTS = SINGLE_REQUEST_FIRST;
const BREEZY_REPEAT_REQUESTS = SINGLE_REQUEST_REPEAT;

/**
 * BambooHR (`adapters/bamboohr/adapter.ts`, D28b): the list is ONE request and every owed detail is ONE request, in series, 2 s apart (`MIN_REQUEST_GAP_MS`: the same polite gap as Workday's, the host states no `Crawl-delay`), with the
 * Workable-style cap of `MAX_DETAILS_PER_RUN` (75) per run (a pinned test ties these numbers to the adapter's). How the numbers were picked: at the 2 s gap each request costs 2 s, not the assumed 1 s of the other feeds, so
 * the first poll, the WORST the adapter can do, is the robots.txt read + the list + 75 details = 77 requests at 2 s = 154 s plus the overhead; 75 is the largest round number whose details (150 s) plus the list fit what
 * `MIN_USEFUL_SLICE_MS` (3 minutes) minus the 20 s polite-stop margin holds (floor(160 s / 2 s) = 80), so a never-fetched board is never cut by the slice end. Repeat poll: the list + about 5 new details (the Workable
 * figure, UNMEASURED: no BambooHR history exists) = 6 requests. RE-STAMP (`restampPollMs`): the revision is a content stamp of the list item, so a mass change of the list (a rename, a re-categorised department) owes every
 * posting a detail again and the run is still capped at 75: the same cost as the first poll. One host per company (`{company}.bamboohr.com`): `private`.
 */
export const BAMBOOHR_GAP_MS = 2 * SECOND;
const BAMBOOHR_DETAILS_PER_RUN = 75;
const BAMBOOHR_FIRST_REQUESTS = 1 + 1 + BAMBOOHR_DETAILS_PER_RUN;
const BAMBOOHR_REPEAT_REQUESTS = 1 + 5;

const feed = (requests: number): number => requests * ASSUMED_REQUEST_MS + PROCESSING_OVERHEAD_MS;

export const DEFAULT_COST_TABLE: Readonly<Record<string, AtsCostDefault>> = Object.freeze({
  greenhouse: { firstPollMs: feed(GREENHOUSE_FIRST_REQUESTS), repeatPollMs: feed(GREENHOUSE_REPEAT_REQUESTS), restampPollMs: feed(GREENHOUSE_FIRST_REQUESTS), hostModel: 'shared' },
  lever: { firstPollMs: feed(SINGLE_REQUEST_FIRST), repeatPollMs: feed(SINGLE_REQUEST_REPEAT), hostModel: 'shared' },
  ashby: { firstPollMs: feed(SINGLE_REQUEST_FIRST), repeatPollMs: feed(SINGLE_REQUEST_REPEAT), hostModel: 'shared' },
  recruitee: { firstPollMs: feed(SINGLE_REQUEST_FIRST), repeatPollMs: feed(SINGLE_REQUEST_REPEAT), hostModel: 'private' },
  personio: { firstPollMs: feed(SINGLE_REQUEST_FIRST), repeatPollMs: feed(SINGLE_REQUEST_REPEAT), hostModel: 'private' },
  workday: {
    firstPollMs: (1 + WORKDAY_MAX_LIST_PAGES + WORKDAY_DETAILS_PER_RUN) * WORKDAY_GAP_MS + PROCESSING_OVERHEAD_MS,
    repeatPollMs: (WORKDAY_REPEAT_PAGES + WORKDAY_REPEAT_DETAILS) * WORKDAY_GAP_MS + PROCESSING_OVERHEAD_MS,
    restampPollMs: (1 + WORKDAY_MAX_LIST_PAGES + WORKDAY_DETAILS_PER_RUN) * WORKDAY_GAP_MS + PROCESSING_OVERHEAD_MS,
    list: { gapMs: WORKDAY_GAP_MS, pageSize: WORKDAY_PAGE_SIZE, maxTotal: WORKDAY_MAX_TOTAL, maxPages: WORKDAY_MAX_LIST_PAGES },
    hostModel: 'serial',
  },
  workable: { firstPollMs: feed(WORKABLE_FIRST_REQUESTS), repeatPollMs: feed(WORKABLE_REPEAT_REQUESTS), restampPollMs: feed(WORKABLE_FIRST_REQUESTS), hostModel: 'shared' },
  teamtailor: { firstPollMs: feed(TEAMTAILOR_FIRST_REQUESTS), repeatPollMs: feed(TEAMTAILOR_REPEAT_REQUESTS), hostModel: 'private' },
  pinpoint: { firstPollMs: feed(PINPOINT_FIRST_REQUESTS), repeatPollMs: feed(PINPOINT_REPEAT_REQUESTS), hostModel: 'private' },
  bamboohr: {
    firstPollMs: BAMBOOHR_FIRST_REQUESTS * BAMBOOHR_GAP_MS + PROCESSING_OVERHEAD_MS,
    repeatPollMs: BAMBOOHR_REPEAT_REQUESTS * BAMBOOHR_GAP_MS + PROCESSING_OVERHEAD_MS,
    restampPollMs: BAMBOOHR_FIRST_REQUESTS * BAMBOOHR_GAP_MS + PROCESSING_OVERHEAD_MS,
    hostModel: 'private',
  },
  breezy: { firstPollMs: feed(BREEZY_FIRST_REQUESTS), repeatPollMs: feed(BREEZY_REPEAT_REQUESTS), hostModel: 'private' },
});

/** An ATS with no row (a board that no adapter fetches: it is skipped in one statement): the cheapest single-request feed. */
export const FALLBACK_COST: AtsCostDefault = Object.freeze({ firstPollMs: feed(SINGLE_REQUEST_FIRST), repeatPollMs: feed(SINGLE_REQUEST_REPEAT), hostModel: 'private' });

/** The permit store allows this many live permits per host across every shard (`etiquette/policy.ts`, `maxPermitsPerHost`; a test pins the equality). */
export const PERMITS_PER_HOST = 4;

// ---------------------------------------------------------------------------------------------------------------------------------------
// Waves (runShard)
// ---------------------------------------------------------------------------------------------------------------------------------------

/** A wave is planned to take at most this share of the budget that is left: the other share is the slack for estimates that are wrong, and for the next wave. */
export const WAVE_TARGET_FRACTION = 0.6;

/** A wave starts only when the budget left minus this still holds the board it would add (the commit, the post-commit phases and the final cleanup are not budgeted otherwise). */
export const WAVE_SAFETY_MS = 30 * SECOND;

/** No board is estimated above this share of the shard budget: a board that costs more than the budget could never be admitted, and would sit at the head of the order for ever. */
export const MAX_BOARD_COST_FRACTION = 0.9;

/**
 * D15c: the least time a never-fetched index-then-detail board (Greenhouse, Workday) must be able to run before the wave planner admits it at the price of "what is left" (`planWave`).
 * UNMEASURED, DERIVED from the adapters' own pieces, not tuned: the robots.txt read and the index take 2 requests (about 2 s at the assumed 1 s a request); the adapters stop politely
 * `DETAIL_TIME_MARGIN_MS` (20 s) before their deadline; a Greenhouse board then saves about 1 detail a second (one shared-host permit, 1 s a request), so 3 minutes leave about 150 details of its
 * first poll; a Workday tenant of the seeded size (727 postings: the robots read, 37 list pages 2 s apart, 75 s) leaves 3 minutes - 75 s - 20 s = 85 s, about 40 details at its 2 s gap. A slice
 * shorter than that would spend its list walk and save almost nothing. D27d: for a board whose LIST is a walk of many requests (Workday) the minimum is per board, `max(this, its list time + SLICE_LIST_MARGIN_MS)`, priced from the board's KNOWN total only (`estimateListMs`); a board with no known total keeps this minimum exactly.
 * A test pins the arithmetic to the adapters' constants.
 */
export const MIN_USEFUL_SLICE_MS = 3 * MINUTE;

/**
 * D27d (backlog 248 i): the minimum slice of a board whose list is a walk of many requests (Workday) AND whose total is known is `max(MIN_USEFUL_SLICE_MS, its list time + SLICE_LIST_MARGIN_MS)`: a run saves nothing until its
 * list is whole, so a slice shorter than the list spends the whole walk and saves nothing (backlog 248 i feared 17 runs for 727 postings and a tenant above about 1,600 never fitting; the D27d simulation shows the rule helps only where the total is known: with an unknown total a pessimistic list held boards back longer than the 3 minutes did).
 * The margin is the adapters' own polite-stop margin (`DETAIL_TIME_MARGIN_MS`, 20 s: a test pins the equality): the time the run keeps clear of its deadline after the list, enough for the first detail to be asked.
 */
export const SLICE_LIST_MARGIN_MS = 20 * SECOND;

/**
 * D27d: why `planWave` does not admit a never-fetched board by the slice rule: even a whole shard budget (less the safety margin), with nothing else on it, holds less than the slice the board needs. Said in the plan
 * (`WavePlan.neverFits`) and in the run summary (`convergence.neverFits`), never a candidate that silently never runs. A board with this reason stays due; it can run only at its FULL price (when its estimate fits).
 */
export const SLICE_NEVER_FITS = 'slice_longer_than_shard_budget';
export type SliceNeverFits = typeof SLICE_NEVER_FITS;

/**
 * D15c: when a board of the head of the order does not fit the wave, the planner may look at this many boards BEHIND it (cumulative over the wave, counted from the first board that did not
 * fit) for ones that do. A bound, so one wave never reads the whole queue (the peek is at most the claim's cap, 60 by default, anyway). Which boards may be overtaken is `planWave`'s comment.
 */
export const SKIP_AHEAD_WINDOW = 25;

/**
 * D15c: the peek reads this many times the claim's cap of boards (`maxBoards`, 60 by default). The cap bounds the boards a wave RUNS; the peek must be deeper, or a block of never-fetched index-then-detail
 * boards at the head of the queue (one that does not fit, is passed over, stays due and so stays at the head for ever) fills the whole peek and hides every cheap board behind it. The boards of the
 * claimed prefix that are not run are HELD, so the claim can take up to this many times the cap. UNMEASURED: 4 is the smallest factor that reached the cheap boards in the simulation.
 */
export const SKIP_PEEK_FACTOR = 4;

/** A run claims in at most this many waves (each wave claims at least one board and a claimed board is not claimed again by its own run: this is only the last guard). */
export const MAX_WAVES = 50;

// ---------------------------------------------------------------------------------------------------------------------------------------
// The shard plan (planShards, `npm run plan:shards`)
// ---------------------------------------------------------------------------------------------------------------------------------------

/** Architecture §4.4: N = 4 to start. The plan of a database with no due board, and the default of the workflow. */
export const DEFAULT_SHARD_COUNT = 4;
export const MIN_SHARDS = 1;
/** D15c (backlog 245 a): while the plan overflows (a backlog exists that one run per shard cannot get through) it never answers fewer shards than this: a backlog is worked off by shards, and a plan that says 1 would starve it. */
export const MIN_SHARDS_WHILE_OVERFLOW = 4;
/** The largest matrix the plan asks for (the same cap as D17's workflow: more jobs would only multiply the Neon connections and the Actions minutes). */
export const MAX_SHARDS = 8;
/** The busiest shard of a plan must fit this share of the shard budget. */
export const PLAN_BUDGET_FRACTION = 0.8;
/** The plan counts the boards that are due now and those that fall due within this window (one cycle of the active tier: 2 h). */
export const PLAN_LOOKAHEAD_MS = 2 * 60 * MINUTE;
/** The time between two runs of one shard (12 runs a day), the unit of the plan's lateness estimate. */
export const PLAN_CYCLE_MS = 2 * 60 * MINUTE;
/** The most due boards the plan reads (a hard cap that fails loudly): about three times the largest world this product plans for (10,000 candidates and the active boards). */
export const PLAN_MAX_BOARDS = 50_000;
/** A shard count is "as good as the best" when its busiest shard is within this share of the best busiest shard of any count: more shards than that add nothing (the shared host permits are the limit). */
export const PLAN_GAIN_TOLERANCE = 0.01;
